// Writer: empaqueta jars en .ethmodpkg.
//
// Flujo:
//   1. Derivar aes_key, hmac_key del session_key.
//   2. Por cada .jar:
//      - Abrir con miniz.
//      - Por cada entry interesante (no dir, no signature):
//        - Leer plaintext a RAM (el jar suele ser <100MB, no es problema).
//        - Generar nonce random (12B).
//        - AES-GCM encrypt → ciphertext + tag.
//        - Escribir blob (nonce + ct + tag) a un buffer temporal en RAM (o a
//          archivo temporal si excede límite — versión inicial: todo a RAM).
//        - Anotar Entry{path, is_class, offset_absoluto, size_total}.
//   3. Serializar Manifest a JSON, cifrarlo como un blob más.
//   4. Construir Header con index_offset + index_size.
//   5. Escribir todo al archivo final: header (con hmac_tail = ceros) +
//      blobs + index_blob.
//   6. Re-leer el archivo entero y calcular HMAC-SHA256 sobre todo EXCEPTO
//      los 32 bytes del hmac_tail (que fueron ceros durante la lectura),
//      escribir el HMAC en su lugar.
//
// La parte (6) puede optimizarse calculando HMAC incrementalmente al escribir,
// pero por ahora elegimos simplicidad. Para bundles de 200MB la re-lectura es
// despreciable.

#include "eth/bundle/writer.hpp"
#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <miniz/miniz.h>

#include <algorithm>
#include <array>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <vector>

namespace eth::bundle {

namespace {

bool is_signature_path(std::string_view path) noexcept {
    auto ends_with = [&](std::string_view suf) {
        return path.size() >= suf.size()
            && std::equal(path.end() - static_cast<std::ptrdiff_t>(suf.size()),
                           path.end(), suf.begin());
    };
    // Por convención del JAR sig spec: META-INF/*.SF, *.RSA, *.DSA, *.EC
    if (path.rfind("META-INF/", 0) != 0) return false;
    return ends_with(".SF") || ends_with(".RSA")
        || ends_with(".DSA") || ends_with(".EC")
        || path == "META-INF/MANIFEST.MF";
}

bool ends_with_ci(std::string_view s, std::string_view suf) noexcept {
    if (s.size() < suf.size()) return false;
    for (std::size_t i = 0; i < suf.size(); ++i) {
        char a = s[s.size() - suf.size() + i];
        char b = suf[i];
        if (a >= 'A' && a <= 'Z') a = char(a - 'A' + 'a');
        if (b >= 'A' && b <= 'Z') b = char(b - 'A' + 'a');
        if (a != b) return false;
    }
    return true;
}

// Deriva un id legible para el mod desde el filename. Sin garantía de unicidad
// en F1 — el caller debe pasar ids únicos si los tiene desde un fabric.mod.json.
std::string mod_id_from_filename(const std::filesystem::path& p) {
    auto stem = p.filename().string();
    auto ext_dot = stem.rfind('.');
    if (ext_dot != std::string::npos) stem = stem.substr(0, ext_dot);
    return stem;
}

// Lee TODOS los bytes de un archivo a un vector. Para read-back del HMAC.
[[nodiscard]] bool read_all_file(const std::filesystem::path& p,
                                    std::vector<std::uint8_t>& out) {
    std::ifstream f(p, std::ios::binary);
    if (!f) {
        ETH_ERR("no se pudo abrir para leer: " << p.string());
        return false;
    }
    f.seekg(0, std::ios::end);
    const auto sz = f.tellg();
    if (sz < 0) { ETH_ERR("tellg() < 0 en " << p.string()); return false; }
    f.seekg(0, std::ios::beg);
    out.resize(static_cast<std::size_t>(sz));
    if (sz > 0) {
        f.read(reinterpret_cast<char*>(out.data()), sz);
        if (!f) { ETH_ERR("read truncado en " << p.string()); return false; }
    }
    return true;
}

// Cifra `plaintext` como un blob: nonce(12) || ct(N) || tag(16). Append-only
// al buffer dst, devuelve tamaño total escrito.
[[nodiscard]] bool encrypt_blob_append(
    const eth::crypto::Aes256Key& key,
    std::span<const std::uint8_t> aad,
    std::span<const std::uint8_t> plaintext,
    std::vector<std::uint8_t>& dst,
    std::uint32_t* out_blob_size)
{
    std::array<std::uint8_t, eth::crypto::AES_NONCE_LEN> nonce{};
    if (!eth::crypto::random_bytes(std::span<std::uint8_t>(nonce.data(), nonce.size()))) {
        ETH_ERR("random nonce falló");
        return false;
    }
    const std::size_t start = dst.size();
    dst.resize(start + nonce.size() + plaintext.size() + eth::crypto::AES_TAG_LEN);
    std::uint8_t* dst_nonce = dst.data() + start;
    std::uint8_t* dst_ct    = dst_nonce + nonce.size();
    std::uint8_t* dst_tag   = dst_ct + plaintext.size();
    std::memcpy(dst_nonce, nonce.data(), nonce.size());

    if (!eth::crypto::aes_gcm_encrypt(
            key,
            std::span<const std::uint8_t, eth::crypto::AES_NONCE_LEN>(nonce.data(), eth::crypto::AES_NONCE_LEN),
            aad,
            plaintext,
            std::span<std::uint8_t>(dst_ct, plaintext.size()),
            std::span<std::uint8_t, eth::crypto::AES_TAG_LEN>(dst_tag, eth::crypto::AES_TAG_LEN)))
    {
        ETH_ERR("encrypt_blob_append: aes_gcm_encrypt falló");
        return false;
    }
    *out_blob_size = static_cast<std::uint32_t>(
        nonce.size() + plaintext.size() + eth::crypto::AES_TAG_LEN);
    return true;
}

} // anonymous namespace

bool write_bundle(const WriteOptions& opts, WriteStats* stats_out) {
    WriteStats stats{};

    if (opts.mod_jars.empty()) {
        ETH_ERR("write_bundle: 0 mods en la lista");
        return false;
    }
    if (opts.output.empty()) {
        ETH_ERR("write_bundle: output path vacío");
        return false;
    }
    if (!eth::crypto::rng_init()) return false;

    DerivedKeys keys;
    if (!derive_keys(
            std::span<const std::uint8_t, 32>(opts.session_key.data(), 32),
            keys))
    {
        return false;
    }

    // Buffer en RAM con todos los blobs concatenados. Para bundles típicos
    // (50-200MB) cabe sin problema; si crecemos a multi-gigabyte, refactorizamos
    // a streaming a archivo temporal.
    std::vector<std::uint8_t> blobs_section;
    blobs_section.reserve(64 * 1024 * 1024);

    Manifest manifest;

    // Offset absoluto del primer blob = HEADER_LEN.
    std::uint64_t current_abs_offset = HEADER_LEN;

    for (const auto& jar_path : opts.mod_jars) {
        mz_zip_archive zip{};
        if (!mz_zip_reader_init_file(&zip, jar_path.string().c_str(), 0)) {
            ETH_ERR("no se pudo abrir jar: " << jar_path.string());
            return false;
        }

        Mod mod;
        mod.id   = mod_id_from_filename(jar_path);
        mod.name = mod.id;
        mod.version = "";  // F2: parsear de fabric.mod.json

        const mz_uint n = mz_zip_reader_get_num_files(&zip);
        for (mz_uint i = 0; i < n; ++i) {
            mz_zip_archive_file_stat fs{};
            if (!mz_zip_reader_file_stat(&zip, i, &fs)) {
                ETH_WARN("file_stat fallido idx " << i << " en " << jar_path.string());
                continue;
            }
            if (mz_zip_reader_is_file_a_directory(&zip, i)) continue;
            const std::string_view name(fs.m_filename);
            if (is_signature_path(name)) continue;
            // Si jar tiene .ethmodpkg signature stuff o lo que sea, no lo
            // empaquetamos a recursividad.
            if (ends_with_ci(name, ".ethmodpkg")) {
                ETH_WARN("skipping anidado .ethmodpkg dentro de " << jar_path.string());
                continue;
            }

            // Extract a heap. Para entries grandes (>10MB) miniz puede chunk;
            // por ahora bastecemos plain extract (miniz lo maneja).
            std::vector<std::uint8_t> plaintext(static_cast<std::size_t>(fs.m_uncomp_size));
            if (fs.m_uncomp_size > 0) {
                if (!mz_zip_reader_extract_to_mem(
                        &zip, i, plaintext.data(), plaintext.size(), 0)) {
                    ETH_WARN("extract_to_mem fallido para " << name
                             << " en " << jar_path.string());
                    continue;
                }
            }
            // AAD opcional para este blob: el path. Eso ata el ciphertext al
            // nombre lógico — si alguien renombra un blob el tag falla.
            // (No es defensa fuerte pero es gratis.)
            std::vector<std::uint8_t> aad(name.begin(), name.end());

            std::uint32_t blob_size = 0;
            if (!encrypt_blob_append(keys.aes,
                                       std::span<const std::uint8_t>(aad.data(), aad.size()),
                                       std::span<const std::uint8_t>(plaintext.data(), plaintext.size()),
                                       blobs_section, &blob_size))
            {
                mz_zip_reader_end(&zip);
                return false;
            }

            Entry e;
            e.path     = std::string(name);
            e.is_class = ends_with_ci(name, ".class");
            e.offset   = current_abs_offset;
            e.size     = blob_size;
            mod.entries.push_back(std::move(e));

            current_abs_offset += blob_size;
            stats.entries_packed++;
            stats.plaintext_bytes += plaintext.size();
            stats.ciphertext_bytes += blob_size;
        }
        mz_zip_reader_end(&zip);

        if (opts.verbose) {
            std::fprintf(stderr, "  packed %s (%zu entries)\n",
                          jar_path.filename().string().c_str(),
                          mod.entries.size());
        }
        manifest.mods.push_back(std::move(mod));
        stats.mods_packed++;
    }

    // Serializar manifest y cifrarlo como blob al final.
    const std::string manifest_json = serialize_manifest_to_json(manifest);
    const std::uint64_t index_offset = current_abs_offset;
    {
        // AAD del index: el magic. Vincula el index al formato concreto.
        const auto& magic = MAGIC;
        std::uint32_t index_blob_size = 0;
        std::vector<std::uint8_t> index_section;
        if (!encrypt_blob_append(keys.aes,
                std::span<const std::uint8_t>(magic.data(), magic.size()),
                std::span<const std::uint8_t>(
                    reinterpret_cast<const std::uint8_t*>(manifest_json.data()),
                    manifest_json.size()),
                index_section, &index_blob_size))
        {
            return false;
        }
        blobs_section.insert(blobs_section.end(),
                              index_section.begin(), index_section.end());

        // Construir header SIN hmac_tail aún (queda en ceros).
        Header h;
        h.format_version = CURRENT_FORMAT_VERSION;
        h.flags          = BF_NONE;
        h.index_offset   = index_offset;
        h.index_size     = index_blob_size;
        // h.hmac_tail queda {0...} de momento.
        const auto header_bytes = h.to_bytes();

        // Escribir archivo final: header || blobs_section || index_section.
        // index_section ya fue concatenado a blobs_section arriba.
        std::ofstream out(opts.output, std::ios::binary | std::ios::trunc);
        if (!out) {
            ETH_ERR("no se pudo abrir output para escribir: " << opts.output.string());
            return false;
        }
        out.write(reinterpret_cast<const char*>(header_bytes.data()),
                  header_bytes.size());
        out.write(reinterpret_cast<const char*>(blobs_section.data()),
                  static_cast<std::streamsize>(blobs_section.size()));
        if (!out) {
            ETH_ERR("write falló: " << opts.output.string());
            return false;
        }
    } // out.close() implicit

    // Re-leer el archivo y calcular HMAC. Ponemos a cero los 32 bytes del
    // slot del hmac antes de hashear; eso garantiza determinismo.
    std::vector<std::uint8_t> file_bytes;
    if (!read_all_file(opts.output, file_bytes)) return false;
    std::memset(file_bytes.data() + HMAC_OFFSET_IN_HEADER, 0, 32);

    std::array<std::uint8_t, eth::crypto::HMAC_LEN> tail{};
    if (!eth::crypto::hmac_sha256(
            keys.hmac,
            std::span<const std::uint8_t>(file_bytes.data(), file_bytes.size()),
            std::span<std::uint8_t, eth::crypto::HMAC_LEN>(tail.data(), tail.size())))
    {
        ETH_ERR("hmac_sha256 falló");
        return false;
    }

    // Reabrir output y patchear los 32 bytes del hmac in place.
    {
        std::fstream f(opts.output, std::ios::in | std::ios::out | std::ios::binary);
        if (!f) {
            ETH_ERR("no se pudo reabrir para patchear hmac: " << opts.output.string());
            return false;
        }
        f.seekp(static_cast<std::streamoff>(HMAC_OFFSET_IN_HEADER));
        f.write(reinterpret_cast<const char*>(tail.data()), tail.size());
        if (!f) {
            ETH_ERR("write hmac falló");
            return false;
        }
    }

    stats.output_file_size = file_bytes.size();
    if (stats_out) *stats_out = stats;
    return true;
}

} // namespace eth::bundle
