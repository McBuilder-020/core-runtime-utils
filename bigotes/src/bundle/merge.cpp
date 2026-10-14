// Fusión del modpack v2 en UN solo .ethmodpkg local. Ver merge.hpp para el diseño.

#include "eth/bundle/merge.hpp"
#include "eth/bundle/format.hpp"
#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <array>
#include <cstring>
#include <memory>
#include <unordered_map>

namespace eth::bundle {

namespace {

// Una entry del archivo que se va a escribir: de dónde sale su blob cifrado.
struct PlannedEntry {
    Entry entry;                              // path / is_class / size; el offset se recalcula al escribir
    Reader* reader = nullptr;                 // el blob se copia de este Reader...
    const std::vector<std::uint8_t>* raw = nullptr;   // ...o de estos bytes (solo lo usa el auto-test)
};

struct PlannedMod {
    Mod mod;                                  // metadatos; `mod.entries` se rellena al escribir
    std::vector<PlannedEntry> entries;
};

// Escribe header || blobs || índice cifrado y sella el HMAC global. Mismo formato que writer.cpp (y que el packer de TS): el Reader
// de siempre lo abre sin saber que viene de una fusión.
[[nodiscard]] bool assemble(std::vector<PlannedMod>& plan, const DerivedKeys& keys,
                            std::vector<std::uint8_t>& out, std::size_t& total_entries)
{
    std::uint64_t total = HEADER_LEN;
    for (const auto& pm : plan) for (const auto& pe : pm.entries) total += pe.entry.size;
    if (total > 0xFFFFFFFFull * 4ull) { ETH_ERR("merge: el modpack es demasiado grande"); return false; }

    out.clear();
    out.reserve(static_cast<std::size_t>(total) + 64 * 1024);
    out.resize(HEADER_LEN, 0);

    Manifest manifest;
    total_entries = 0;
    for (auto& pm : plan) {
        Mod m = pm.mod;
        m.entries.clear();
        for (auto& pe : pm.entries) {
            const std::size_t off = out.size();
            out.resize(off + pe.entry.size);
            if (pe.reader) {
                if (!pe.reader->read_blob(pe.entry, out.data() + off)) {
                    ETH_ERR("merge: no se pudo leer el blob de " << m.id << " :: " << pe.entry.path);
                    return false;
                }
            } else if (pe.raw && pe.raw->size() == pe.entry.size) {
                std::memcpy(out.data() + off, pe.raw->data(), pe.raw->size());
            } else {
                ETH_ERR("merge: entry sin origen: " << m.id << " :: " << pe.entry.path);
                return false;
            }
            Entry e = pe.entry;
            e.offset = off;
            m.entries.push_back(std::move(e));
            ++total_entries;
        }
        manifest.mods.push_back(std::move(m));
    }

    // Índice: mismo blob que en writer.cpp (nonce || ct || tag), AAD = magic.
    const std::string json = serialize_manifest_to_json(manifest);
    const std::uint64_t index_offset = out.size();
    std::array<std::uint8_t, eth::crypto::AES_NONCE_LEN> nonce{};
    if (!eth::crypto::random_bytes(std::span<std::uint8_t>(nonce.data(), nonce.size()))) {
        ETH_ERR("merge: random nonce fallo");
        return false;
    }
    const std::size_t start = out.size();
    out.resize(start + nonce.size() + json.size() + eth::crypto::AES_TAG_LEN);
    std::uint8_t* dst_nonce = out.data() + start;
    std::uint8_t* dst_ct    = dst_nonce + nonce.size();
    std::uint8_t* dst_tag   = dst_ct + json.size();
    std::memcpy(dst_nonce, nonce.data(), nonce.size());
    if (!eth::crypto::aes_gcm_encrypt(
            keys.aes,
            std::span<const std::uint8_t, eth::crypto::AES_NONCE_LEN>(nonce.data(), eth::crypto::AES_NONCE_LEN),
            std::span<const std::uint8_t>(MAGIC.data(), MAGIC.size()),
            std::span<const std::uint8_t>(reinterpret_cast<const std::uint8_t*>(json.data()), json.size()),
            std::span<std::uint8_t>(dst_ct, json.size()),
            std::span<std::uint8_t, eth::crypto::AES_TAG_LEN>(dst_tag, eth::crypto::AES_TAG_LEN)))
    {
        ETH_ERR("merge: cifrar el indice fallo");
        return false;
    }

    Header h;
    h.format_version = CURRENT_FORMAT_VERSION;
    h.flags          = BF_NONE;
    h.index_offset   = index_offset;
    h.index_size     = static_cast<std::uint32_t>(nonce.size() + json.size() + eth::crypto::AES_TAG_LEN);
    const auto header_bytes = h.to_bytes();
    std::memcpy(out.data(), header_bytes.data(), HEADER_LEN);   // el slot del HMAC queda a cero

    std::array<std::uint8_t, eth::crypto::HMAC_LEN> tail{};
    if (!eth::crypto::hmac_sha256(keys.hmac, std::span<const std::uint8_t>(out.data(), out.size()),
                                  std::span<std::uint8_t, eth::crypto::HMAC_LEN>(tail.data(), tail.size())))
    {
        ETH_ERR("merge: hmac_sha256 fallo");
        return false;
    }
    std::memcpy(out.data() + HMAC_OFFSET_IN_HEADER, tail.data(), tail.size());
    return true;
}

void plan_mod(std::vector<PlannedMod>& plan, const Mod& src, Reader* reader, const std::string& pack_sha256) {
    PlannedMod pm;
    pm.mod = src;
    pm.mod.pack_sha256 = pack_sha256;
    for (const auto& e : src.entries) {
        PlannedEntry pe;
        pe.entry = e;
        pe.reader = reader;
        pm.entries.push_back(std::move(pe));
    }
    plan.push_back(std::move(pm));
}

} // anonymous namespace

bool merge_modpack(Reader* local, const std::vector<ModpackPart>& parts,
                   std::span<const std::uint8_t, 32> session_key, MergeOutcome& out)
{
    out = MergeOutcome{};
    DerivedKeys keys;
    if (!derive_keys(session_key, keys)) return false;
    if (!eth::crypto::rng_init()) return false;

    // pack_sha256 -> mods del archivo local que vinieron de ese paquete.
    std::unordered_map<std::string, std::vector<const Mod*>> local_by_hash;
    std::size_t local_mods = 0;
    if (local) {
        for (const auto& m : local->manifest().mods) {
            ++local_mods;
            if (!m.pack_sha256.empty()) local_by_hash[m.pack_sha256].push_back(&m);
        }
    }

    std::vector<PlannedMod> plan;
    bool all_resident = true;
    std::size_t used_local = 0;
    for (const auto& part : parts) {
        if (part.fresh) {
            all_resident = false;
            for (const auto& m : part.fresh->manifest().mods) {
                plan_mod(plan, m, part.fresh, part.pack_sha256);
                ++out.mods_from_fresh;
            }
        } else {
            const auto it = local ? local_by_hash.find(part.pack_sha256) : local_by_hash.end();
            if (it == local_by_hash.end()) {
                ETH_ERR("merge: el paquete " << part.pack_sha256.substr(0, 12) << " no esta ni bajado ni en el archivo local");
                return false;
            }
            for (const Mod* m : it->second) {
                plan_mod(plan, *m, local, part.pack_sha256);
                ++out.mods_from_local;
                ++used_local;
            }
        }
    }

    out.mods = plan.size();
    for (const auto& pm : plan) out.entries += pm.entries.size();

    // Todo viene del archivo local y no sobra nada en él: ya es exactamente este modpack.
    if (all_resident && local && used_local == local_mods) {
        out.unchanged = true;
        return true;
    }
    std::size_t total_entries = 0;
    if (!assemble(plan, keys, out.bytes, total_entries)) { out.bytes.clear(); return false; }
    out.entries = total_entries;
    return true;
}

// ─── Auto-test ────────────────────────────────────────────────────────────────
// Todo en RAM (sin tocar disco: una ruta de usuario con caracteres raros no puede falsear la prueba). Los paquetes por-mod se
// construyen con el mismo ensamblador pero con blobs cifrados aquí mismo, y se abren con el Reader real.

namespace {

struct TestFile { std::string path; std::string data; };

bool encrypt_test_blob(const DerivedKeys& keys, const TestFile& f, std::vector<std::uint8_t>& blob) {
    std::array<std::uint8_t, eth::crypto::AES_NONCE_LEN> nonce{};
    if (!eth::crypto::random_bytes(std::span<std::uint8_t>(nonce.data(), nonce.size()))) return false;
    blob.assign(nonce.size() + f.data.size() + eth::crypto::AES_TAG_LEN, 0);
    std::memcpy(blob.data(), nonce.data(), nonce.size());
    std::uint8_t* ct  = blob.data() + nonce.size();
    std::uint8_t* tag = ct + f.data.size();
    return eth::crypto::aes_gcm_encrypt(
        keys.aes,
        std::span<const std::uint8_t, eth::crypto::AES_NONCE_LEN>(nonce.data(), eth::crypto::AES_NONCE_LEN),
        std::span<const std::uint8_t>(reinterpret_cast<const std::uint8_t*>(f.path.data()), f.path.size()),
        std::span<const std::uint8_t>(reinterpret_cast<const std::uint8_t*>(f.data.data()), f.data.size()),
        std::span<std::uint8_t>(ct, f.data.size()),
        std::span<std::uint8_t, eth::crypto::AES_TAG_LEN>(tag, eth::crypto::AES_TAG_LEN));
}

// Un paquete de UN mod, como el que reparte el servidor.
bool make_test_pack(const DerivedKeys& keys, const std::string& mod_id, const std::vector<TestFile>& files,
                    std::vector<std::uint8_t>& out)
{
    std::vector<std::vector<std::uint8_t>> blobs(files.size());
    std::vector<PlannedMod> plan(1);
    plan[0].mod.id = mod_id;
    plan[0].mod.name = mod_id;
    plan[0].mod.version = "1.0";
    for (std::size_t i = 0; i < files.size(); ++i) {
        if (!encrypt_test_blob(keys, files[i], blobs[i])) return false;
        PlannedEntry pe;
        pe.entry.path = files[i].path;
        pe.entry.is_class = files[i].path.size() > 6 && files[i].path.rfind(".class") == files[i].path.size() - 6;
        pe.entry.size = static_cast<std::uint32_t>(blobs[i].size());
        pe.raw = &blobs[i];
        plan[0].entries.push_back(std::move(pe));
    }
    std::size_t n = 0;
    return assemble(plan, keys, out, n);
}

std::unique_ptr<Reader> open_copy(const std::vector<std::uint8_t>& bytes, std::span<const std::uint8_t, 32> key) {
    auto r = std::make_unique<Reader>();
    std::vector<std::uint8_t> copy = bytes;
    if (!r->open_memory(std::move(copy), key)) return nullptr;
    return r;
}

bool entry_equals(Reader& r, const std::string& mod, const TestFile& f) {
    std::vector<std::uint8_t> got;
    if (!r.read_entry_by_path(mod, f.path, got)) return false;
    return got.size() == f.data.size() && (got.empty() || std::memcmp(got.data(), f.data.data(), got.size()) == 0);
}

const Mod* find_mod(const Reader& r, const std::string& id) {
    for (const auto& m : r.manifest().mods) if (m.id == id) return &m;
    return nullptr;
}

} // anonymous namespace

bool merge_self_test(std::string& detalle) {
    const auto fail = [&](const char* msg) { detalle = msg; return false; };
    if (!eth::crypto::rng_init()) return fail("rng_init");

    std::array<std::uint8_t, 32> key{};
    for (std::size_t i = 0; i < key.size(); ++i) key[i] = static_cast<std::uint8_t>(i * 7 + 1);
    const std::span<const std::uint8_t, 32> key_span(key.data(), 32);
    DerivedKeys keys;
    if (!derive_keys(key_span, keys)) return fail("derive_keys");

    const std::string hA = std::string(64, 'a'), hB = std::string(64, 'b'), hB2 = std::string(64, '2'), hC = std::string(64, 'c');
    const TestFile a1{"net/a/Main.class", std::string(5000, 'A')}, a2{"assets/a/lang.json", "{\"a\":1}"};
    const TestFile b1{"b/Core.class", std::string(3000, 'B')};
    const TestFile b1v2{"b/Core.class", std::string(3500, 'Z')};
    const TestFile c1{"c/One.class", "c1"}, c2{"c/Two.class", "c2"}, c3{"assets/c/x.png", std::string(100, 'c')};

    std::vector<std::uint8_t> pa, pb, pb2, pc;
    if (!make_test_pack(keys, "mod-a", {a1, a2}, pa) || !make_test_pack(keys, "mod-b", {b1}, pb) ||
        !make_test_pack(keys, "mod-b", {b1v2}, pb2) || !make_test_pack(keys, "mod-c", {c1, c2, c3}, pc))
        return fail("no se pudieron construir los paquetes de prueba");
    auto rA = open_copy(pa, key_span), rB = open_copy(pb, key_span), rB2 = open_copy(pb2, key_span), rC = open_copy(pc, key_span);
    if (!rA || !rB || !rB2 || !rC) return fail("el Reader no abre un paquete por-mod de prueba");

    // 1. Desde cero: 3 mods nuevos, ninguno en el archivo local.
    MergeOutcome o1;
    if (!merge_modpack(nullptr, {{hA, rA.get()}, {hB, rB.get()}, {hC, rC.get()}}, key_span, o1)) return fail("fusion desde cero fallo");
    if (o1.unchanged || o1.mods != 3 || o1.entries != 6 || o1.mods_from_fresh != 3 || o1.mods_from_local != 0) return fail("fusion desde cero: cuentas erroneas");
    auto L1 = open_copy(o1.bytes, key_span);
    if (!L1) return fail("el archivo unico no verifica (HMAC/indice)");
    if (L1->manifest().mods.size() != 3) return fail("el archivo unico no tiene 3 mods");
    if (!find_mod(*L1, "mod-a") || find_mod(*L1, "mod-a")->pack_sha256 != hA || find_mod(*L1, "mod-c")->pack_sha256 != hC)
        return fail("el pack_sha256 no quedo anotado en el indice");
    if (!entry_equals(*L1, "mod-a", a1) || !entry_equals(*L1, "mod-a", a2) || !entry_equals(*L1, "mod-b", b1) ||
        !entry_equals(*L1, "mod-c", c1) || !entry_equals(*L1, "mod-c", c2) || !entry_equals(*L1, "mod-c", c3))
        return fail("el contenido descifrado del archivo unico no coincide");

    // 2. Cambia B (otro hash) y se borra C: A sale del archivo local, B2 del paquete nuevo, C desaparece.
    MergeOutcome o2;
    if (!merge_modpack(L1.get(), {{hA, nullptr}, {hB2, rB2.get()}}, key_span, o2)) return fail("fusion con un mod cambiado fallo");
    if (o2.unchanged || o2.mods != 2 || o2.mods_from_local != 1 || o2.mods_from_fresh != 1) return fail("fusion incremental: cuentas erroneas");
    auto L2 = open_copy(o2.bytes, key_span);
    if (!L2) return fail("el archivo unico incremental no verifica");
    if (!entry_equals(*L2, "mod-a", a1) || !entry_equals(*L2, "mod-a", a2)) return fail("mod reutilizado: contenido distinto");
    if (!entry_equals(*L2, "mod-b", b1v2) || entry_equals(*L2, "mod-b", b1)) return fail("mod cambiado: no quedo la version nueva");
    if (find_mod(*L2, "mod-c")) return fail("mod borrado: sigue en el archivo");
    if (find_mod(*L2, "mod-b")->pack_sha256 != hB2) return fail("mod cambiado: pack_sha256 viejo");

    // 3. Nada cambio: no hay que reescribir.
    MergeOutcome o3;
    if (!merge_modpack(L2.get(), {{hA, nullptr}, {hB2, nullptr}}, key_span, o3)) return fail("fusion sin cambios fallo");
    if (!o3.unchanged || !o3.bytes.empty() || o3.mods != 2) return fail("sin cambios: deberia ser unchanged");

    // 4. Sobra un mod en el archivo local: se reescribe sin el.
    MergeOutcome o4;
    if (!merge_modpack(L2.get(), {{hA, nullptr}}, key_span, o4)) return fail("fusion quitando un mod fallo");
    if (o4.unchanged || o4.mods != 1) return fail("quitar un mod: deberia reescribir con 1 mod");

    // 5. Un paquete residente que no esta en el archivo local es un error, no un archivo a medias.
    MergeOutcome o5;
    if (merge_modpack(L2.get(), {{hA, nullptr}, {std::string(64, 'e'), nullptr}}, key_span, o5)) return fail("acepto un paquete residente inexistente");

    // 6. Manipular un byte o usar otra key invalida el archivo (el HMAC global lo detecta).
    {
        auto bad = o2.bytes;
        bad[bad.size() / 2] ^= 0x01;
        if (open_copy(bad, key_span)) return fail("un archivo manipulado verifico");
        std::array<std::uint8_t, 32> other = key;
        other[0] ^= 0xFF;
        if (open_copy(o2.bytes, std::span<const std::uint8_t, 32>(other.data(), 32))) return fail("verifico con otra key");
    }
    return true;
}

} // namespace eth::bundle
