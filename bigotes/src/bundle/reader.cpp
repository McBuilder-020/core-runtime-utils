// Bundle reader — verifica HMAC global, descifra index, sirve entries lazy.
// Soporta dos backends: File (mmap-like via ifstream) y Memory (bytes ya en RAM).

#include "eth/bundle/reader.hpp"
#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <algorithm>
#include <array>
#include <cstring>
#include <vector>

namespace eth::bundle {

Reader::Reader() = default;
Reader::~Reader() { if (opened_ && backend_ == Backend::File) file_.close(); }
Reader::Reader(Reader&&) noexcept = default;
Reader& Reader::operator=(Reader&&) noexcept = default;

namespace {

bool read_file_at(std::ifstream& f, std::uint64_t offset, std::size_t n,
                   std::uint8_t* dst)
{
    f.clear();
    f.seekg(static_cast<std::streamoff>(offset), std::ios::beg);
    if (!f) return false;
    f.read(reinterpret_cast<char*>(dst), static_cast<std::streamsize>(n));
    return static_cast<std::size_t>(f.gcount()) == n;
}

} // anonymous namespace

bool Reader::read_at(std::uint64_t offset, std::size_t n, std::uint8_t* dst) {
    switch (backend_) {
    case Backend::File:
        return read_file_at(file_, offset, n, dst);
    case Backend::Memory:
        if (offset > mem_.size() || n > mem_.size() - offset) return false;
        std::memcpy(dst, mem_.data() + offset, n);
        return true;
    case Backend::None:
        return false;
    }
    return false;
}

bool Reader::open(const std::filesystem::path& path,
                   std::span<const std::uint8_t, 32> session_key)
{
    if (opened_) { if (backend_ == Backend::File) file_.close(); opened_ = false; }

    file_.open(path, std::ios::binary);
    if (!file_) {
        ETH_ERR("Reader: no se pudo abrir " << path.string());
        return false;
    }
    path_    = path;
    backend_ = Backend::File;

    file_.seekg(0, std::ios::end);
    const std::uint64_t file_size = static_cast<std::uint64_t>(file_.tellg());
    if (file_size < HEADER_LEN) {
        ETH_ERR("Reader: archivo más pequeño que el header (corrupto)");
        return false;
    }
    std::vector<std::uint8_t> whole(file_size);
    if (!read_file_at(file_, 0, file_size, whole.data())) {
        ETH_ERR("Reader: no se pudo leer todo el archivo");
        return false;
    }
    return finish_open(std::move(whole), session_key);
}

bool Reader::open_memory(std::vector<std::uint8_t>&& bundle_bytes,
                          std::span<const std::uint8_t, 32> session_key)
{
    if (opened_) { if (backend_ == Backend::File) file_.close(); opened_ = false; }

    if (bundle_bytes.size() < HEADER_LEN) {
        ETH_ERR("Reader::open_memory: buffer más chico que el header");
        return false;
    }
    // Mover sin copia. Para el HMAC en el path Memory, modificamos `mem_`
    // in-place (zero out de los 32B del HMAC slot), computamos HMAC, restauramos.
    // Evita una copia de N MiB que con bundles de >100 MiB se nota mucho — la
    // versión anterior duplicaba el bundle entero solo para poder zero-outear
    // 32 bytes. Path File sigue por finish_open con una copia (todavía cabe
    // ahí porque ya leímos el archivo entero a `whole`).
    mem_ = std::move(bundle_bytes);
    backend_ = Backend::Memory;
    path_.clear();

    return finish_open_inplace(session_key);
}

bool Reader::finish_open_inplace(std::span<const std::uint8_t, 32> session_key)
{
    // 1. Header desde mem_.
    if (!Header::from_bytes(
            std::span<const std::uint8_t>(mem_.data(), mem_.size()),
            header_))
    {
        return false;
    }

    // 2. Keys.
    if (!derive_keys(session_key, keys_)) return false;

    // 3. HMAC tail: save 32 bytes, zero out, HMAC, restore.
    std::array<std::uint8_t, 32> expected_hmac{};
    std::memcpy(expected_hmac.data(),
                mem_.data() + HMAC_OFFSET_IN_HEADER, 32);
    std::memset(mem_.data() + HMAC_OFFSET_IN_HEADER, 0, 32);

    const bool hmac_ok = eth::crypto::hmac_verify(
        keys_.hmac,
        std::span<const std::uint8_t>(mem_.data(), mem_.size()),
        std::span<const std::uint8_t, 32>(expected_hmac.data(), 32));

    // Siempre restaurar los 32 bytes — incluso si el verify falló, para que
    // mem_ quede en estado consistente (otros caminos lo leen).
    std::memcpy(mem_.data() + HMAC_OFFSET_IN_HEADER,
                expected_hmac.data(), 32);

    if (!hmac_ok) {
        ETH_ERR("Reader: HMAC tail no matchea — bundle modificado o key incorrecta");
        return false;
    }

    // 4. Descifrar el index blob desde mem_.
    if (header_.index_offset + header_.index_size > mem_.size()) {
        ETH_ERR("Reader: index_offset+size pasa del fin");
        return false;
    }
    if (header_.index_size < BLOB_OVERHEAD) {
        ETH_ERR("Reader: index_size < blob_overhead");
        return false;
    }
    const std::uint64_t ct_len = header_.index_size - BLOB_OVERHEAD;
    const std::uint8_t* index_blob = mem_.data() + header_.index_offset;
    const std::uint8_t* nonce = index_blob;
    const std::uint8_t* ct    = nonce + eth::crypto::AES_NONCE_LEN;
    const std::uint8_t* tag   = ct + ct_len;

    std::vector<std::uint8_t> json_plain(static_cast<std::size_t>(ct_len));
    if (!eth::crypto::aes_gcm_decrypt(
            keys_.aes,
            std::span<const std::uint8_t, eth::crypto::AES_NONCE_LEN>(nonce, eth::crypto::AES_NONCE_LEN),
            std::span<const std::uint8_t>(MAGIC.data(), MAGIC.size()),
            std::span<const std::uint8_t>(ct, static_cast<std::size_t>(ct_len)),
            std::span<const std::uint8_t, eth::crypto::AES_TAG_LEN>(tag, eth::crypto::AES_TAG_LEN),
            std::span<std::uint8_t>(json_plain.data(), json_plain.size())))
    {
        ETH_ERR("Reader: index decrypt falló");
        return false;
    }

    // 5. Parsear manifest.
    const std::string_view json_sv(
        reinterpret_cast<const char*>(json_plain.data()), json_plain.size());
    if (!parse_manifest_from_json(json_sv, manifest_)) {
        ETH_ERR("Reader: manifest parse falló");
        return false;
    }
    opened_ = true;
    return true;
}

bool Reader::finish_open(std::vector<std::uint8_t>&& whole,
                          std::span<const std::uint8_t, 32> session_key)
{
    // 1. Header.
    if (!Header::from_bytes(
            std::span<const std::uint8_t>(whole.data(), whole.size()),
            header_))
    {
        return false;
    }

    // 2. Keys.
    if (!derive_keys(session_key, keys_)) return false;

    // 3. HMAC tail. Copiamos los 32 bytes del slot, ponemos a cero, recomputamos.
    std::array<std::uint8_t, 32> expected_hmac{};
    std::memcpy(expected_hmac.data(),
                whole.data() + HMAC_OFFSET_IN_HEADER, 32);
    std::memset(whole.data() + HMAC_OFFSET_IN_HEADER, 0, 32);

    if (!eth::crypto::hmac_verify(
            keys_.hmac,
            std::span<const std::uint8_t>(whole.data(), whole.size()),
            std::span<const std::uint8_t, 32>(expected_hmac.data(), 32)))
    {
        ETH_ERR("Reader: HMAC tail no matchea — bundle modificado o key incorrecta");
        return false;
    }

    // 4. Descifrar el index blob.
    if (header_.index_offset + header_.index_size > whole.size()) {
        ETH_ERR("Reader: index_offset+size pasa del fin");
        return false;
    }
    if (header_.index_size < BLOB_OVERHEAD) {
        ETH_ERR("Reader: index_size < blob_overhead");
        return false;
    }
    const std::uint64_t ct_len = header_.index_size - BLOB_OVERHEAD;
    const std::uint8_t* index_blob = whole.data() + header_.index_offset;
    const std::uint8_t* nonce = index_blob;
    const std::uint8_t* ct    = nonce + eth::crypto::AES_NONCE_LEN;
    const std::uint8_t* tag   = ct + ct_len;

    std::vector<std::uint8_t> json_plain(static_cast<std::size_t>(ct_len));
    if (!eth::crypto::aes_gcm_decrypt(
            keys_.aes,
            std::span<const std::uint8_t, eth::crypto::AES_NONCE_LEN>(nonce, eth::crypto::AES_NONCE_LEN),
            std::span<const std::uint8_t>(MAGIC.data(), MAGIC.size()),
            std::span<const std::uint8_t>(ct, static_cast<std::size_t>(ct_len)),
            std::span<const std::uint8_t, eth::crypto::AES_TAG_LEN>(tag, eth::crypto::AES_TAG_LEN),
            std::span<std::uint8_t>(json_plain.data(), json_plain.size())))
    {
        ETH_ERR("Reader: index decrypt falló");
        return false;
    }

    // 5. Parsear JSON.
    const std::string_view json_sv(
        reinterpret_cast<const char*>(json_plain.data()), json_plain.size());
    if (!parse_manifest_from_json(json_sv, manifest_)) return false;

    opened_ = true;
    return true;
}

bool Reader::read_entry(const Entry& e, std::vector<std::uint8_t>& plaintext_out) {
    if (!opened_) {
        ETH_ERR("read_entry sin open()");
        return false;
    }
    if (e.size < BLOB_OVERHEAD) {
        ETH_ERR("entry " << e.path << ": size < BLOB_OVERHEAD");
        return false;
    }
    const std::uint32_t ct_len = e.size - BLOB_OVERHEAD;
    std::vector<std::uint8_t> blob(e.size);
    if (!read_at(e.offset, e.size, blob.data())) {
        ETH_ERR("entry " << e.path << ": read_at falló");
        return false;
    }
    const std::uint8_t* nonce = blob.data();
    const std::uint8_t* ct    = nonce + eth::crypto::AES_NONCE_LEN;
    const std::uint8_t* tag   = ct + ct_len;

    plaintext_out.resize(ct_len);
    std::vector<std::uint8_t> aad(e.path.begin(), e.path.end());
    if (!eth::crypto::aes_gcm_decrypt(
            keys_.aes,
            std::span<const std::uint8_t, eth::crypto::AES_NONCE_LEN>(nonce, eth::crypto::AES_NONCE_LEN),
            std::span<const std::uint8_t>(aad.data(), aad.size()),
            std::span<const std::uint8_t>(ct, ct_len),
            std::span<const std::uint8_t, eth::crypto::AES_TAG_LEN>(tag, eth::crypto::AES_TAG_LEN),
            std::span<std::uint8_t>(plaintext_out.data(), plaintext_out.size())))
    {
        ETH_ERR("entry " << e.path << ": aes-gcm decrypt falló");
        return false;
    }
    return true;
}

bool Reader::read_entry_by_path(std::string_view mod_id, std::string_view path,
                                  std::vector<std::uint8_t>& plaintext_out)
{
    if (!opened_) return false;
    for (const auto& mod : manifest_.mods) {
        if (mod.id != mod_id) continue;
        for (const auto& e : mod.entries) {
            if (e.path == path) {
                return read_entry(e, plaintext_out);
            }
        }
        return false;  // mod encontrado, path no encontrado
    }
    return false;  // mod no encontrado
}

} // namespace eth::bundle
