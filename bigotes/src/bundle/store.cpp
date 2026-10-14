#include "eth/bundle/store.hpp"
#include "eth/log.hpp"

#include <miniz/miniz.h>

namespace eth::bundle {

BundleStore& BundleStore::instance() noexcept {
    static BundleStore inst;
    return inst;
}

void BundleStore::install(std::unique_ptr<Reader> reader) {
    std::vector<std::unique_ptr<Reader>> one;
    if (reader) one.push_back(std::move(reader));
    install_many(std::move(one));
}

void BundleStore::install_many(std::vector<std::unique_ptr<Reader>> readers) {
    std::lock_guard lock(mu_);
    readers_ = std::move(readers);
    by_mod_.clear();
    for (const auto& r : readers_) {
        for (const auto& m : r->manifest().mods) {
            if (!by_mod_.emplace(m.id, r.get()).second) ETH_WARN("BundleStore: mod_id duplicado entre paquetes: " << m.id << " (se usa el primero)");
        }
    }
    ETH_INFO("BundleStore: " << readers_.size() << " reader(s) instalado(s), " << by_mod_.size() << " mods");
}

Reader* BundleStore::find_reader(std::string_view mod_id) const {
    const auto it = by_mod_.find(std::string(mod_id));
    return it == by_mod_.end() ? nullptr : it->second;
}

bool BundleStore::has_reader() const noexcept {
    std::lock_guard lock(mu_);
    return !readers_.empty();
}

std::string BundleStore::list_mods_json() const {
    std::lock_guard lock(mu_);
    if (readers_.empty()) return {};
    Manifest merged;
    for (const auto& r : readers_) {
        for (const auto& m : r->manifest().mods) merged.mods.push_back(m);
    }
    return serialize_manifest_to_json(merged);
}

bool BundleStore::read_entry(std::string_view mod_id,
                              std::string_view path,
                              std::vector<std::uint8_t>& out) const
{
    std::lock_guard lock(mu_);
    Reader* r = find_reader(mod_id);
    if (!r) return false;
    return r->read_entry_by_path(mod_id, path, out);
}

namespace {

// ─── Custom ZIP writer (STORE only, spec-compliant) ──────────────────────────
// Miniz pone el "data descriptor" bit (GP flag bit 3) en STORE entries cuando
// hace store-fallback automático (e.g. cuando deflate no comprime suficientemente).
// Eso viola la spec ZIP — `ZipInputStream` de Java tira `ZipException: only
// DEFLATED entries can have EXT descriptor`. `MZ_ZIP_FLAG_WRITE_HEADER_SET_SIZE`
// supuestamente lo evita pero no funciona para algunas entries (probado: TACZ,
// explosive-enhancement). Implementamos un writer mínimo nosotros para tener
// control bit-exacto y cero EXT descriptors.
//
// Layout escrito (todo little-endian):
//   Por cada entry: Local File Header (30B + name) || raw bytes
//   Al final:       Central Directory (46B + name por entry)
//                   End of Central Directory Record (22B)

inline void w_u16(std::vector<std::uint8_t>& dst, std::uint16_t v) {
    dst.push_back(static_cast<std::uint8_t>(v & 0xFF));
    dst.push_back(static_cast<std::uint8_t>((v >> 8) & 0xFF));
}
inline void w_u32(std::vector<std::uint8_t>& dst, std::uint32_t v) {
    dst.push_back(static_cast<std::uint8_t>(v & 0xFF));
    dst.push_back(static_cast<std::uint8_t>((v >> 8) & 0xFF));
    dst.push_back(static_cast<std::uint8_t>((v >> 16) & 0xFF));
    dst.push_back(static_cast<std::uint8_t>((v >> 24) & 0xFF));
}

struct ZipCdEntry {
    std::string name;
    std::uint32_t crc32;
    std::uint32_t size;       // store only: comp_size == uncomp_size
    std::uint32_t lfh_offset; // offset al inicio del LFH dentro del file
};

void write_local_file_header(
    std::vector<std::uint8_t>& dst,
    const std::string& name,
    std::uint32_t crc32,
    std::uint32_t size)
{
    w_u32(dst, 0x04034b50);   // local file header signature
    w_u16(dst, 20);           // version needed (2.0 = STORE/DEFLATE)
    w_u16(dst, 0);            // general purpose flag — bit 3 = 0 (NO data descriptor)
    w_u16(dst, 0);            // compression method = STORE
    w_u16(dst, 0);            // last mod time (0 = 00:00:00)
    w_u16(dst, 0x0021);       // last mod date (0x0021 = 1980-01-01, fecha "epoch" para reproducibilidad)
    w_u32(dst, crc32);
    w_u32(dst, size);         // compressed size
    w_u32(dst, size);         // uncompressed size
    w_u16(dst, static_cast<std::uint16_t>(name.size()));
    w_u16(dst, 0);            // extra field length
    dst.insert(dst.end(), name.begin(), name.end());
}

void write_central_dir_entry(
    std::vector<std::uint8_t>& dst,
    const ZipCdEntry& e)
{
    w_u32(dst, 0x02014b50);   // central dir signature
    w_u16(dst, (0 << 8) | 20);// version made by (host=0 / version=2.0)
    w_u16(dst, 20);           // version needed
    w_u16(dst, 0);            // GP flag
    w_u16(dst, 0);            // method = STORE
    w_u16(dst, 0);            // last mod time
    w_u16(dst, 0x0021);       // last mod date
    w_u32(dst, e.crc32);
    w_u32(dst, e.size);       // comp_size
    w_u32(dst, e.size);       // uncomp_size
    w_u16(dst, static_cast<std::uint16_t>(e.name.size()));
    w_u16(dst, 0);            // extra field length
    w_u16(dst, 0);            // comment length
    w_u16(dst, 0);            // disk start
    w_u16(dst, 0);            // internal attrs
    w_u32(dst, 0);            // external attrs
    w_u32(dst, e.lfh_offset);
    dst.insert(dst.end(), e.name.begin(), e.name.end());
}

void write_eocdr(
    std::vector<std::uint8_t>& dst,
    std::uint16_t entries,
    std::uint32_t cd_size,
    std::uint32_t cd_offset)
{
    w_u32(dst, 0x06054b50);   // EOCDR signature
    w_u16(dst, 0);            // disk number
    w_u16(dst, 0);            // disk where CD starts
    w_u16(dst, entries);      // CD entries on this disk
    w_u16(dst, entries);      // total CD entries
    w_u32(dst, cd_size);
    w_u32(dst, cd_offset);
    w_u16(dst, 0);            // comment length
}

} // anonymous namespace

bool BundleStore::build_mod_jar(std::string_view mod_id,
                                  std::vector<std::uint8_t>& out) const
{
    std::lock_guard lock(mu_);
    Reader* owner = find_reader(mod_id);
    const Mod* target = nullptr;
    if (owner) {
        for (const auto& m : owner->manifest().mods) {
            if (m.id == mod_id) { target = &m; break; }
        }
    }
    if (!target) {
        ETH_DBG("build_mod_jar: mod_id no encontrado: " << std::string(mod_id));
        return false;
    }

    out.clear();
    out.reserve(2 * 1024 * 1024);

    std::vector<ZipCdEntry> cd_entries;
    cd_entries.reserve(target->entries.size());

    std::vector<std::uint8_t> entry_buf;
    entry_buf.reserve(64 * 1024);

    for (const auto& e : target->entries) {
        entry_buf.clear();
        if (!owner->read_entry_by_path(target->id, e.path, entry_buf)) {
            ETH_WARN("build_mod_jar: decrypt fail para " << target->id << " :: " << e.path);
            continue;
        }
        // ZIP usa u32 para sizes en local + central dir; capamos en 4 GiB.
        if (entry_buf.size() > 0xFFFFFFFFu) {
            ETH_WARN("build_mod_jar: entry > 4 GiB no soportada (skip): " << e.path);
            continue;
        }
        const std::uint32_t crc = static_cast<std::uint32_t>(
            mz_crc32(0, entry_buf.data(), entry_buf.size()));
        const std::uint32_t lfh_off = static_cast<std::uint32_t>(out.size());

        write_local_file_header(out, e.path, crc, static_cast<std::uint32_t>(entry_buf.size()));
        out.insert(out.end(), entry_buf.begin(), entry_buf.end());

        cd_entries.push_back({
            e.path,
            crc,
            static_cast<std::uint32_t>(entry_buf.size()),
            lfh_off,
        });
    }

    // Central Directory + EOCDR.
    const std::uint32_t cd_offset = static_cast<std::uint32_t>(out.size());
    for (const auto& ce : cd_entries) {
        write_central_dir_entry(out, ce);
    }
    const std::uint32_t cd_size = static_cast<std::uint32_t>(out.size()) - cd_offset;
    write_eocdr(out,
                static_cast<std::uint16_t>(cd_entries.size()),
                cd_size,
                cd_offset);

    return true;
}

} // namespace eth::bundle
