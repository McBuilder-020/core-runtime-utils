// Handshake. Hace POST /auth + GET /bundle, parsea JSON, devuelve session_key
// binary + bundle bytes.

#include "eth/net/handshake.hpp"
#include "eth/net/http_client.hpp"
#include "eth/log.hpp"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <atomic>
#include <mutex>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#if defined(_WIN32)
    #ifndef NOMINMAX
        #define NOMINMAX
    #endif
    #ifndef WIN32_LEAN_AND_MEAN
        #define WIN32_LEAN_AND_MEAN
    #endif
    #include <windows.h>
#else
    #include <fcntl.h>
    #include <unistd.h>
#endif

namespace eth::net {

namespace {

std::string hex_of(std::span<const std::uint8_t> bytes) {
    static const char* H = "0123456789abcdef";
    std::string out;
    out.resize(bytes.size() * 2);
    for (std::size_t i = 0; i < bytes.size(); ++i) {
        out[i * 2]     = H[(bytes[i] >> 4) & 0xF];
        out[i * 2 + 1] = H[bytes[i] & 0xF];
    }
    return out;
}

bool from_hex_pair(char hi, char lo, std::uint8_t& out) noexcept {
    auto d = [](char c, int& v) {
        if (c >= '0' && c <= '9') { v = c - '0'; return true; }
        if (c >= 'a' && c <= 'f') { v = c - 'a' + 10; return true; }
        if (c >= 'A' && c <= 'F') { v = c - 'A' + 10; return true; }
        return false;
    };
    int hi_v, lo_v;
    if (!d(hi, hi_v) || !d(lo, lo_v)) return false;
    out = static_cast<std::uint8_t>((hi_v << 4) | lo_v);
    return true;
}

bool parse_hex64_to_32bytes(std::string_view hex, std::array<std::uint8_t, 32>& out) noexcept {
    if (hex.size() != 64) return false;
    for (std::size_t i = 0; i < 32; ++i) {
        if (!from_hex_pair(hex[i * 2], hex[i * 2 + 1], out[i])) return false;
    }
    return true;
}

// ─── Cache local del bundle cifrado ──────────────────────────────────────────
// El .ethmodpkg (cifrado) se guarda en disco del cliente para NO re-descargar
// los ~538 MB en cada launch. La key NUNCA se cachea (viene del /auth
// autenticado), así que el cache es inútil sin autenticarse → misma protección.

bool has_magic(const std::vector<std::uint8_t>& b) {
    static constexpr std::uint8_t MAGIC9[9] = {'E','T','H','M','O','D','P','K','G'};
    return b.size() >= 9 && std::memcmp(b.data(), MAGIC9, 9) == 0;
}

// Sanea un componente de path (instance_id / etag) para nombre de archivo seguro.
std::string sanitize_component(std::string_view s) {
    std::string out;
    out.reserve(s.size());
    for (char c : s) {
        const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
                     || (c >= '0' && c <= '9') || c == '-' || c == '_';
        out += ok ? c : '_';
    }
    if (out.empty()) out = "_";
    if (out.size() > 80) out.resize(80);
    return out;
}

// Raíz del cache: %LOCALAPPDATA%\.ethernalclient\guardian-bundle-cache (Win) o
// $HOME/.ethernalclient/guardian-bundle-cache. Vacío si no se puede resolver.
std::filesystem::path bigotes_cache_root() {
#if defined(_WIN32)
    // En ANCHO (UTF-16), no con getenv: getenv devuelve el valor convertido a la pagina de codigos ANSI del sistema, y un perfil
    // cuyo nombre tiene caracteres que esa pagina no tiene (cirilico o japones en un Windows 1252, emoji...) llega con «?» en su
    // lugar: la ruta resultante no existe, la cache no se guarda ni se encuentra y el bundle de ~540 MB se baja en cada arranque.
    if (const wchar_t* la = _wgetenv(L"LOCALAPPDATA"))
        return std::filesystem::path(la) / ".ethernalclient" / "guardian-bundle-cache";
#else
    if (const char* h = std::getenv("HOME"))
        return std::filesystem::path(h) / ".ethernalclient" / "guardian-bundle-cache";
#endif
    return {};
}

// Path del archivo cache para (instance, etag). Vacío si falta etag o root.
std::filesystem::path bundle_cache_file(const std::string& instance_id, const std::string& etag) {
    if (etag.empty()) return {};
    const auto root = bigotes_cache_root();
    if (root.empty()) return {};
    return root / sanitize_component(instance_id)
                / ("bundle-" + sanitize_component(etag) + ".ethmodpkg");
}

// Carga el bundle cacheado si existe y es válido (tamaño esperado + magic).
bool load_cached_bundle(const std::filesystem::path& file, std::uint64_t expected_size,
                        std::vector<std::uint8_t>& out) {
    if (file.empty()) return false;
    std::error_code ec;
    if (!std::filesystem::exists(file, ec) || ec) return false;
    const auto fsize = std::filesystem::file_size(file, ec);
    if (ec) return false;
    if (expected_size != 0 && fsize != expected_size) {
        ETH_INFO("handshake: cache size mismatch (" << fsize << " vs " << expected_size << ") — re-descarga");
        return false;
    }
    std::ifstream in(file, std::ios::binary);
    if (!in) return false;
    out.resize(static_cast<std::size_t>(fsize));
    in.read(reinterpret_cast<char*>(out.data()), static_cast<std::streamsize>(fsize));
    if (!in || static_cast<std::uint64_t>(in.gcount()) != fsize || !has_magic(out)) {
        out.clear();
        return false;
    }
    return true;
}

// Fuerza a disco el contenido de un fichero ya escrito. Sin esto, un apagón o un cuelgue justo después de guardar la caché puede
// dejar el fichero con el tamaño final pero con la cola sin escribir: pasaría la comprobación de tamaño y de magic y se
// reutilizaría roto en cada arranque. Best-effort.
void flush_file_to_disk(const std::filesystem::path& file) {
#if defined(_WIN32)
    HANDLE h = CreateFileW(file.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                           OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) return;
    FlushFileBuffers(h);
    CloseHandle(h);
#else
    const int fd = ::open(file.c_str(), O_RDONLY);
    if (fd < 0) return;
#if defined(__APPLE__)
    // En macOS fsync no vacía la caché de escritura del propio disco; F_FULLFSYNC sí (si no existe, se cae a fsync).
    if (::fcntl(fd, F_FULLFSYNC, 0) == -1) ::fsync(fd);
#else
    ::fsync(fd);
#endif
    ::close(fd);
#endif
}

// Guarda el bundle al cache (atómico: .tmp + rename) y borra los bundles viejos
// (otro etag) de la misma instancia. Best-effort: nunca falla el handshake.
void save_bundle_to_cache(const std::filesystem::path& file, const std::vector<std::uint8_t>& bundle) {
    if (file.empty()) return;
    std::error_code ec;
    std::filesystem::create_directories(file.parent_path(), ec);
    if (ec) { ETH_INFO("handshake: cache mkdir falló — skip"); return; }
    // Borrar bundles viejos (otro etag) de esta instancia.
    for (auto it = std::filesystem::directory_iterator(file.parent_path(), ec);
         !ec && it != std::filesystem::directory_iterator(); it.increment(ec)) {
        const auto name = it->path().filename().string();
        if (name.rfind("bundle-", 0) == 0 && it->path() != file) {
            std::error_code r; std::filesystem::remove(it->path(), r);
        }
    }
    std::filesystem::path tmp = file;   // como ruta: file.string() convertiria a ANSI y rompe los caracteres fuera de esa pagina
    tmp += ".tmp";
    {
        std::ofstream o(tmp, std::ios::binary | std::ios::trunc);
        if (!o) { ETH_INFO("handshake: cache .tmp open falló — skip"); return; }
        o.write(reinterpret_cast<const char*>(bundle.data()), static_cast<std::streamsize>(bundle.size()));
        o.close();   // el volcado final de la cola ocurre aquí: si falla, la caché NO se publica
        if (!o) { std::error_code r; std::filesystem::remove(tmp, r); ETH_INFO("handshake: cache write falló — skip"); return; }
    }
    flush_file_to_disk(tmp);
    std::filesystem::rename(tmp, file, ec);
    if (ec) { std::error_code r; std::filesystem::remove(tmp, r); ETH_INFO("handshake: cache rename falló — skip"); return; }
    ETH_INFO("handshake: bundle guardado en cache local (" << bundle.size() << " bytes)");
}

// ─── Modpack v2: un paquete .ethmodpkg por mod ───────────────────────────────
// El servidor manda la lista de mods con el SHA-256 de cada paquete cifrado. Cada paquete se guarda en la caché como
// <instancia>/packs/<pack_sha256>.ethmodpkg: el nombre ES el hash del contenido, así que «tengo el paquete» significa «tengo
// exactamente esos bytes». Solo se baja lo que falta; un mod que cambió de código tiene otro hash y se baja solo él. Lo que ya está
// en caché NO se vuelve a hashear al leerlo: el HMAC del propio .ethmodpkg (que verifica el Reader al abrirlo) detecta cualquier
// corrupción, y en ese caso main descarta ese fichero y lo baja otra vez.

std::filesystem::path modpack_cache_file(const std::string& instance_id) {
    const auto root = bigotes_cache_root();
    if (root.empty()) return {};
    return root / sanitize_component(instance_id) / "modpack.ethmodpkg";
}

bool is_hex64(const std::string& s) {
    if (s.size() != 64) return false;
    for (const char c : s) {
        const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
        if (!ok) return false;
    }
    return true;
}

std::string lower_ascii(std::string s) {
    for (auto& c : s) if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    return s;
}

bool sha256_matches(const std::vector<std::uint8_t>& bytes, const std::string& expected_hex) {
    std::array<std::uint8_t, eth::crypto::SHA256_LEN> digest{};
    if (!eth::crypto::sha256(std::span<const std::uint8_t>(bytes.data(), bytes.size()),
                              std::span<std::uint8_t, eth::crypto::SHA256_LEN>(digest.data(), digest.size()))) {
        return false;
    }
    return hex_of(std::span<const std::uint8_t>(digest.data(), digest.size())) == lower_ascii(expected_hex);
}

// Lee el bloque "modpack" de /auth. La url puede ser relativa o absoluta del mismo host (como bundle_url).
bool parse_modpack(const nlohmann::json& mp, const HandshakeOptions& opts, HandshakeResult& out) {
    const std::string& api_base_url = opts.api_base_url;
    try {
        out.modpack_id = mp.value("modpack_id", std::string{});
        for (const auto& m : mp.at("mods")) {
            ModpackPack p;
            p.id          = m.at("id").get<std::string>();
            p.name        = m.value("name", std::string{});
            p.version     = m.value("version", std::string{});
            p.file        = m.value("file", std::string{});
            p.sha256      = m.value("sha256", std::string{});
            p.pack_sha256 = lower_ascii(m.at("pack_sha256").get<std::string>());
            p.size        = m.value("size", std::uint64_t{0});
            p.pack_size   = m.at("pack_size").get<std::uint64_t>();
            p.url         = m.at("url").get<std::string>();
            if (!is_hex64(p.pack_sha256)) {
                ETH_ERR("handshake: modpack: pack_sha256 invalido para " << p.id);
                return false;
            }
            if (p.pack_size == 0) {
                ETH_ERR("handshake: modpack: pack_size 0 para " << p.id);
                return false;
            }
            if (p.url.rfind("https://", 0) == 0) {
                if (p.url.rfind(api_base_url, 0) != 0) {
                    ETH_ERR("handshake: modpack: url apunta a host distinto del base — rechazada (" << p.id << ")");
                    return false;
                }
                p.url = p.url.substr(api_base_url.size());
            }
            if (p.url.empty() || p.url.front() != '/') {
                ETH_ERR("handshake: modpack: url invalida para " << p.id);
                return false;
            }
            out.packs.push_back(std::move(p));
        }
    } catch (const std::exception& e) {
        ETH_ERR("handshake: parseando modpack: " << e.what());
        return false;
    }
    return true;
}

// Baja UN paquete, hasta 3 intentos. Comprueba tamaño, magic y SHA-256 antes de aceptarlo en RAM. `got`
// acumula los bytes recibidos de todos los paquetes (los intentos fallidos se restan para que el progreso no pase del total).
bool download_pack(const HandshakeOptions& opts, ModpackPack& p, std::atomic<std::uint64_t>& got,
                   const std::function<void()>& on_progress)
{
    for (int attempt = 0; attempt < 3; ++attempt) {
        std::uint64_t last = 0;
        try {
            HttpClient http(opts.api_base_url);
            http.set_timeout_ms(45000);
            http.set_progress_callback([&](std::uint64_t received, std::uint64_t) {
                if (received > last) { got += received - last; last = received; }
                on_progress();
            });
            HttpResponse resp{};
            const HttpHeader headers[] = { { "Accept", "application/octet-stream" } };
            const bool sent = http.get(p.url, std::span<const HttpHeader>(headers, std::size(headers)), resp);
            if (!sent) {
                ETH_ERR("handshake: modpack: error de red bajando " << p.id << " (intento " << (attempt + 1) << ")");
            } else if (resp.status != 200) {
                ETH_ERR("handshake: modpack: " << p.id << " HTTP " << resp.status << " (intento " << (attempt + 1) << ")");
            } else if (resp.body.size() != p.pack_size) {
                ETH_ERR("handshake: modpack: " << p.id << " incompleto: " << resp.body.size() << " de " << p.pack_size);
            } else if (!has_magic(resp.body)) {
                ETH_ERR("handshake: modpack: " << p.id << " no tiene magic ETHMODPKG");
            } else if (!sha256_matches(resp.body, p.pack_sha256)) {
                ETH_ERR("handshake: modpack: " << p.id << " no coincide con el SHA-256 anunciado — descartado");
            } else {
                p.bytes = std::move(resp.body);
                return true;
            }
        } catch (const std::exception& e) {
            ETH_ERR("handshake: modpack: excepcion bajando " << p.id << ": " << e.what());
        }
        got -= last;   // el intento fallido no cuenta
        std::this_thread::sleep_for(std::chrono::milliseconds(1000 * (attempt + 1)));
    }
    return false;
}

// Limpia restos de la caché: la carpeta packs/ si quedó de versiones anteriores, restos .tmp y los bundles monolíticos
// del flujo anterior de esta instancia (cientos de MB que ya no se usarán). Best-effort.
void prune_legacy_cache(const std::string& instance_id) {
    const auto root = bigotes_cache_root();
    if (root.empty()) return;
    const auto dir = root / sanitize_component(instance_id);
    std::error_code ec;
    std::filesystem::remove_all(dir / "packs", ec);
    ec.clear();
    for (auto it = std::filesystem::directory_iterator(dir, ec); !ec && it != std::filesystem::directory_iterator(); it.increment(ec)) {
        if (!it->is_regular_file(ec)) continue;
        const auto name = it->path().filename().string();
        if (name.rfind("bundle-", 0) == 0 || (name.size() > 4 && name.rfind(".tmp") == name.size() - 4)) {
            std::error_code r;
            std::filesystem::remove(it->path(), r);
        }
    }
}

// Lee el .ethmodpkg único local (si lo hay y verifica con la key de ESTA sesión), averigua qué mods trae ya dentro y baja en paralelo
// SOLO los que faltan. Los paquetes bajados se quedan en RAM: main los fusiona con el archivo local y guarda el resultado (un solo
// archivo). Devuelve false (con ETH_ERR) si algún paquete no se pudo obtener.
bool fetch_modpack(const HandshakeOptions& opts, HandshakeResult& out) {
    auto& packs = out.packs;
    out.modpack_file = modpack_cache_file(opts.instance_id);

    std::unordered_set<std::string> resident;   // pack_sha256 de los mods que el archivo local ya trae
    if (opts.use_cache && !out.modpack_file.empty()) {
        std::error_code ec;
        if (std::filesystem::exists(out.modpack_file, ec) && !ec) {
            if (opts.on_phase) opts.on_phase("cache-read");   // leer y verificar cientos de MB puede tardar
            std::vector<std::uint8_t> bytes;
            auto local = std::make_unique<eth::bundle::Reader>();
            if (load_cached_bundle(out.modpack_file, 0, bytes) &&
                local->open_memory(std::move(bytes), std::span<const std::uint8_t, 32>(out.session_key.bytes.data(), 32)))
            {
                for (const auto& m : local->manifest().mods) {
                    if (!m.pack_sha256.empty()) resident.insert(m.pack_sha256);
                }
                out.local_modpack = std::move(local);
            } else {
                // Roto, manipulado o cifrado con otra key (el servidor la rotó): no sirve para nada. Se descarta y se baja todo UNA vez.
                ETH_ERR("handshake: el .ethmodpkg local no verifica con la key actual — se descarta y se baja de nuevo");
                if (opts.on_phase) opts.on_phase("cache-invalid");
                discard_cached_bundle(out.modpack_file);
            }
        }
    }

    std::uint64_t total_to_download = 0;
    std::vector<std::size_t> todo;
    for (std::size_t i = 0; i < packs.size(); ++i) {
        auto& p = packs[i];
        if (resident.count(p.pack_sha256) != 0) {
            p.resident = true;
            continue;
        }
        // C1: el caller (do_handshake, al reintentar tras una session perdida) puede haber rellenado `bytes` con lo que ya se
        // bajó en el intento anterior. NO se marca resident=true: a diferencia del caso de arriba, este paquete no está dentro
        // del .ethmodpkg local — igual que uno recién bajado, hay que fusionarlo (abrir un Reader sobre `bytes`), solo que no
        // hace falta pedirlo otra vez a la red.
        if (!p.bytes.empty()) continue;
        todo.push_back(i);
        total_to_download += p.pack_size;
    }
    ETH_INFO("handshake: modpack " << out.modpack_id.substr(0, 12) << " · " << packs.size() << " mods · "
             << (packs.size() - todo.size()) << " ya disponibles (caché local o intento anterior) · " << todo.size() << " por bajar (" << total_to_download << " bytes)");

    if (!todo.empty()) {
        if (opts.on_phase) opts.on_phase("download");
        std::atomic<std::uint64_t> got{0};
        std::atomic<bool> failed{false};
        std::atomic<std::size_t> next{0};
        std::mutex emit_mu;
        using Clock = std::chrono::steady_clock;
        auto last_emit = Clock::now() - std::chrono::seconds(10);
        const auto emit = [&](bool force) {
            if (!opts.on_download_progress) return;
            std::lock_guard lock(emit_mu);
            const auto now = Clock::now();
            if (!force && now - last_emit < std::chrono::milliseconds(1000)) return;
            last_emit = now;
            opts.on_download_progress(std::min<std::uint64_t>(got.load(), total_to_download), total_to_download);
        };
        emit(true);

        const auto worker = [&]() {
            for (;;) {
                if (failed.load()) return;
                const std::size_t k = next.fetch_add(1);
                if (k >= todo.size()) return;
                if (!download_pack(opts, packs[todo[k]], got, [&]() { emit(false); })) {
                    failed.store(true);
                    return;
                }
            }
        };
        const unsigned n = std::max(1u, std::min<unsigned>(opts.modpack_parallel, static_cast<unsigned>(todo.size())));
        std::vector<std::thread> threads;
        threads.reserve(n);
        for (unsigned t = 0; t < n; ++t) threads.emplace_back(worker);
        for (auto& t : threads) t.join();
        if (failed.load()) {
            ETH_ERR("handshake: no se pudieron bajar todos los paquetes del modpack");
            return false;
        }
        emit(true);
    }

    prune_legacy_cache(opts.instance_id);
    out.is_modpack = true;
    return true;
}


} // anonymous namespace

void discard_cached_bundle(const std::filesystem::path& file) {
    if (file.empty()) return;
    std::error_code ec;
    const bool existed = std::filesystem::remove(file, ec);
    if (ec) {
        // No se pudo borrar (permisos, otro proceso lo tiene abierto). Se deja a 0 bytes para que su tamaño ya no case con el que
        // anuncia /auth y el siguiente arranque no reutilice el fichero roto.
        ETH_ERR("handshake: no se pudo borrar la cache local (" << ec.message() << ") — se vacia");
        std::error_code ec2;
        std::filesystem::resize_file(file, 0, ec2);
        return;
    }
    if (existed) ETH_INFO("handshake: bundle descartado de la cache local");
}

bool save_modpack_file(const std::filesystem::path& file, const std::vector<std::uint8_t>& bytes) {
    if (file.empty() || bytes.empty()) return false;
    save_bundle_to_cache(file, bytes);   // atómico (.tmp + flush + rename); best-effort, así que se comprueba aparte
    std::error_code ec;
    const auto size = std::filesystem::file_size(file, ec);
    return !ec && size == bytes.size();
}

bool bundle_cache_self_test(std::string& detalle) {
    detalle.clear();
    const auto fail = [&detalle](const char* que) { detalle = que; return false; };

    const auto raiz = bigotes_cache_root();
    if (raiz.empty()) return fail("no se pudo resolver la raiz de la cache");

#if defined(_WIN32)
    const unsigned long pid = static_cast<unsigned long>(GetCurrentProcessId());
#else
    const unsigned long pid = static_cast<unsigned long>(::getpid());
#endif
    const auto fichero = bundle_cache_file("_selftest_" + std::to_string(pid), "etagprueba");
    if (fichero.empty()) return fail("no se pudo construir la ruta del fichero de la cache");
    const auto carpeta = fichero.parent_path();

    // Un «bundle» de mentira: el magic y bytes variados (si la cola se perdiera o se desordenara, la comparacion lo vería).
    std::vector<std::uint8_t> original = {'E','T','H','M','O','D','P','K','G'};
    for (std::uint32_t i = 0; i < 70000; ++i) original.push_back(static_cast<std::uint8_t>((i * 131u + (i >> 8)) & 0xFFu));

    bool ok = true;
    std::error_code ec;
    do {
        save_bundle_to_cache(fichero, original);
        if (!std::filesystem::exists(fichero, ec) || ec) { ok = fail("el fichero de la cache no existe despues de guardar"); break; }
        // No debe quedar ningun .tmp (ni con el nombre viejo ni con el nuevo).
        bool quedo_tmp = false;
        for (auto it = std::filesystem::directory_iterator(carpeta, ec); !ec && it != std::filesystem::directory_iterator(); it.increment(ec)) {
            const auto ext = it->path().extension();
            if (ext == ".tmp") quedo_tmp = true;
        }
        if (quedo_tmp) { ok = fail("quedo un .tmp sin renombrar"); break; }

        std::vector<std::uint8_t> leido;
        if (!load_cached_bundle(fichero, original.size(), leido)) { ok = fail("no se pudo leer de vuelta la cache"); break; }
        if (leido != original) { ok = fail("el contenido leido no coincide con el guardado"); break; }

        // Con otro tamaño anunciado debe rechazarla (es lo que invalida una cache vieja).
        std::vector<std::uint8_t> otro;
        if (load_cached_bundle(fichero, original.size() + 1, otro)) { ok = fail("acepto una cache con el tamano equivocado"); break; }

        discard_cached_bundle(fichero);
        if (std::filesystem::exists(fichero, ec)) { ok = fail("el fichero sigue existiendo despues de descartarlo"); break; }
    } while (false);

    // Limpieza: solo la carpeta propia de la prueba.
    std::filesystem::remove_all(carpeta, ec);
    return ok;
}

bool do_handshake(const HandshakeOptions& opts, HandshakeResult& out) {
    if (opts.api_base_url.empty()) {
        ETH_ERR("handshake: api_base_url vacío");
        return false;
    }
    if (opts.mojang_bearer.empty()) {
        ETH_ERR("handshake: mojang_bearer vacío");
        return false;
    }
    if (opts.instance_id.empty()) {
        ETH_ERR("handshake: instance_id vacío");
        return false;
    }

    // Cliente HTTP — re-usable para los 2 requests.
    std::unique_ptr<HttpClient> http;
    try {
        http = std::make_unique<HttpClient>(opts.api_base_url);
    } catch (const std::exception& e) {
        ETH_ERR("handshake: HttpClient ctor falló: " << e.what());
        return false;
    }
    http->set_timeout_ms(45000);
    const auto phase = [&opts](std::string_view p) { if (opts.on_phase) opts.on_phase(p); };

    // ─── 1. POST /api/guardian/auth ─────────────────────────────────────────
    const std::string hwid_hex = hex_of(
        std::span<const std::uint8_t>(opts.hwid.data(), opts.hwid.size()));
    const std::string auth_header_value = "Bearer " + opts.mojang_bearer;
    const HttpHeader auth_headers[] = {
        { "Content-Type",   "application/json" },
        { "Authorization",  auth_header_value },
        { "Accept",         "application/json" },
    };

    std::string bundle_url;
    std::string bundle_etag;
    std::uint64_t bundle_size = 0;
    nlohmann::json modpack_json;   // solo si el servidor ofrece el modpack v2

    // POST /auth + espera de un posible 202 + parseo de la respuesta, de principio a fin. Devuelve false (con ETH_ERR) si
    // cualquier paso falla. Vive en una lambda — y no en el cuerpo de do_handshake, como antes — para poder repetirla una vez
    // completa (una SESSION nueva) si el modpack v2 pierde la suya a mitad de la descarga (ver más abajo, C1).
    const auto auth_once = [&]() -> bool {
        nlohmann::json body_json = {
            {"hwid_hex",         hwid_hex},
            {"instance_id",      opts.instance_id},
            {"bigotes_version", opts.bigotes_version},
            // Sabemos esperar: si el bundle de la instancia está reconstruyéndose el servidor contesta 202 en vez de dejar la
            // petición colgada minutos (ver el bucle de abajo). Un servidor antiguo ignora el campo y bloquea como siempre.
            {"accepts_pending", true},
            // Sabemos usar el modpack v2 (un paquete por mod): el servidor responde con la lista de mods en vez de un bundle único.
            {"accepts_modpack_v2", opts.accepts_modpack_v2},
        };
        const std::string body_str = body_json.dump();

        phase("auth");
        HttpResponse resp{};
        // El servidor contesta 202 mientras reconstruye el bundle de esta instancia (cambiaron sus mods). Hay que esperar a la
        // versión NUEVA: nunca se sirve una vieja, en un evento todos tienen que jugar con lo último. Se pregunta de nuevo cada
        // pocos segundos y cada pregunta avisa al launcher de que seguimos vivos y de que esperamos al servidor, para que lo
        // enseñe al jugador.
        //
        // La espera puede durar minutos y son decenas de preguntas: un fallo puntual (corte de red, el servidor reiniciándose,
        // un 429 o un 5xx) NO debe tirar a la basura lo esperado. Una vez que el servidor ya dijo «preparando», esos fallos se
        // reintentan hasta kMaxTransientFailures seguidos (se reinicia con cada 202). Antes del primer 202, un fallo sigue
        // siendo inmediato, como siempre.
        constexpr int kMaxTransientFailures = 6;
        const auto t_pending = std::chrono::steady_clock::now();
        bool seen_pending = false;
        int transient_failures = 0;
        std::uint32_t retry_hint_ms = 5000u;   // el último intervalo que sugirió el servidor; también rige los reintentos por fallo
        for (;;) {
            resp = HttpResponse{};
            const bool sent = http->post("/api/bigotes/auth",
                    std::span<const HttpHeader>(auth_headers, std::size(auth_headers)),
                    std::span<const std::uint8_t>(
                        reinterpret_cast<const std::uint8_t*>(body_str.data()),
                        body_str.size()),
                    resp);
            bool transient = false;
            if (!sent) {
                if (!seen_pending) {
                    ETH_ERR("handshake: POST /auth network error");
                    return false;
                }
                transient = true;
            } else if (resp.status == 202) {
                seen_pending = true;
                transient_failures = 0;
            } else if (seen_pending && (resp.status == 429 || resp.status >= 500)) {
                transient = true;
            } else {
                break;   // 200 u otro estado definitivo: lo trata el código de abajo
            }

            if (transient && ++transient_failures > kMaxTransientFailures) {
                ETH_ERR("handshake: el servidor dejo de responder mientras preparaba el bundle ("
                        << transient_failures << " fallos seguidos, ultimo: " << (sent ? "HTTP " + std::to_string(resp.status) : std::string("sin respuesta")) << ")");
                return false;
            }
            if (std::chrono::steady_clock::now() - t_pending >= std::chrono::milliseconds(opts.pending_max_wait_ms)) {
                ETH_ERR("handshake: el servidor no termino de preparar el bundle en " << (opts.pending_max_wait_ms / 1000u) << " s");
                return false;
            }
            if (!transient) {
                try {
                    retry_hint_ms = nlohmann::json::parse(resp.body).value("retry_after_ms", 5000u);
                } catch (const std::exception&) { retry_hint_ms = 5000u; /* cuerpo ilegible: intervalo por defecto */ }
            }
            const std::uint32_t retry_ms = std::clamp<std::uint32_t>(retry_hint_ms, 1000u, 15000u);
            phase("server-prepare");   // también en los reintentos por fallo: el launcher sabe que seguimos vivos
            std::this_thread::sleep_for(std::chrono::milliseconds(retry_ms));
        }
        if (resp.status != 200) {
            ETH_ERR("handshake: /auth HTTP " << resp.status
                    << " body=" << std::string(resp.body.begin(), resp.body.end()).substr(0, 256));
            return false;
        }

        // Parse JSON.
        std::string session_key_hex;
        modpack_json = nlohmann::json{};
        try {
            const auto j = nlohmann::json::parse(resp.body);
            out.session_id = j.at("session_id").get<std::string>();
            session_key_hex = j.at("session_key").get<std::string>();
            bundle_url     = j.at("bundle_url").get<std::string>();
            // Opcionales (server <= la versión que agrega el cache no los manda):
            bundle_etag    = j.value("bundle_etag", std::string{});
            bundle_size    = j.value("bundle_size", std::uint64_t{0});
            if (opts.accepts_modpack_v2 && j.contains("modpack") && j.at("modpack").is_object()) modpack_json = j.at("modpack");
        } catch (const std::exception& e) {
            ETH_ERR("handshake: parseando JSON /auth: " << e.what());
            return false;
        }

        if (!parse_hex64_to_32bytes(session_key_hex,
                                       reinterpret_cast<std::array<std::uint8_t, 32>&>(out.session_key.bytes)))
        {
            ETH_ERR("handshake: session_key inválida (esperaba 64 hex chars)");
            return false;
        }

        ETH_INFO("handshake: /auth OK · session_id="
                 << out.session_id.substr(0, 8) << "… bundle_url=" << bundle_url);
        return true;
    };

    if (!auth_once()) return false;

    // ─── 1.4 Modpack v2: un paquete por mod, solo se baja lo que falta ─────────
    if (!modpack_json.is_null()) {
        if (!parse_modpack(modpack_json, opts, out)) return false;
        if (fetch_modpack(opts, out)) return true;
        // C1: la causa más probable de un fallo aquí (tras los 3 reintentos de download_pack) es que la SESSION murió a mitad
        // de la descarga — expiró, o el API se reinició y perdió su estado en memoria — y cada paquete pendiente recibe 404 del
        // servidor sin que ningún reintento sobre la MISMA url pueda arreglarlo. En vez de rendirse, se repite el /auth UNA vez
        // (session nueva, manifest nuevo con urls nuevas) y se reintenta la descarga completa. Los paquetes que ya se habían
        // bajado en el intento anterior se vuelven a pedir — perder ese trabajo es aceptable frente a perder el handshake entero
        // y caer al respaldo en claro. Acotado a un solo reintento: si la session también se cae en el segundo intento, el
        // problema es otra cosa (red, servidor) y seguir repitiendo no ayudaría.
        ETH_ERR("handshake: modpack: fallo bajando paquetes — reintentando el handshake completo UNA vez (posible session perdida)");

        // No se descarta el trabajo ya hecho: los paquetes que SÍ se bajaron en el intento anterior (algún worker pudo
        // terminar antes de que otro detectara el fallo) se guardan por pack_sha256 y se devuelven a fetch_modpack tras el
        // reintento — evita perder progreso real si la descarga total está cerca del tope de sesión (ver bigotes-sessions.ts).
        std::unordered_map<std::string, std::vector<std::uint8_t>> ya_bajados;
        for (auto& p : out.packs) {
            if (!p.bytes.empty()) ya_bajados.emplace(p.pack_sha256, std::move(p.bytes));
        }
        out.packs.clear();

        // Si el fallo fue justo porque el API se estaba reiniciando, el PRIMER intento de /auth del reintento puede caer en
        // mitad del reinicio (conexión rechazada, o un 502/503 puntual) sin que haya llegado a verse ningún 202 — auth_once no
        // tolera eso (es intencional para el intento NORMAL: un fallo inmediato en frío debe fallar rápido). Aquí sí conviene
        // insistir un poco: hasta 3 intentos con una espera breve, solo para este reintento de recuperación.
        bool reautenticado = false;
        for (int intento = 0; intento < 3 && !reautenticado; ++intento) {
            if (intento > 0) std::this_thread::sleep_for(std::chrono::milliseconds(3000));
            reautenticado = auth_once();
        }
        if (!reautenticado) return false;
        if (modpack_json.is_null()) {
            ETH_ERR("handshake: modpack: el servidor ya no ofrece modpack v2 en el reintento");
            return false;
        }
        if (!parse_modpack(modpack_json, opts, out)) return false;
        if (!ya_bajados.empty()) {
            std::size_t reaprovechados = 0;
            for (auto& p : out.packs) {
                auto it = ya_bajados.find(p.pack_sha256);
                if (it != ya_bajados.end()) { p.bytes = std::move(it->second); ++reaprovechados; }
            }
            ETH_INFO("handshake: modpack: reintento reaprovecha " << reaprovechados << " paquete(s) ya bajados antes");
        }
        return fetch_modpack(opts, out);
    }

    // ─── 1.5 Cache local: si ya tenemos el bundle de este ETag, no bajamos ───
    // los ~538 MB. La session de /auth queda sin usar (expira sola) — OK.
    const std::filesystem::path cache_file = bundle_cache_file(opts.instance_id, bundle_etag);
    out.cache_file = cache_file;
    out.from_cache = false;
    if (opts.use_cache) {
        std::error_code cache_ec;
        if (std::filesystem::exists(cache_file, cache_ec)) phase("cache-read");   // leer hasta ~1,8 GB del disco puede tardar
        std::vector<std::uint8_t> cached;
        if (load_cached_bundle(cache_file, bundle_size, cached)) {
            out.bundle = std::move(cached);
            out.from_cache = true;
            ETH_INFO("handshake: bundle CACHE HIT · " << out.bundle.size()
                     << " bytes (SIN descarga) etag=" << bundle_etag.substr(0, 12));
            return true;
        }
    }

    // ─── 2. GET <bundle_url> ────────────────────────────────────────────────
    // bundle_url puede ser path relativo ("/api/guardian/bundle/...") o
    // absoluto. WinHTTP necesita path relativo a base_url, así que si es
    // absoluto y matchea el base, lo recortamos.
    std::string path = bundle_url;
    if (path.rfind("https://", 0) == 0) {
        // Recortar el scheme+host del base_url si matchea.
        if (path.rfind(opts.api_base_url, 0) == 0) {
            path = path.substr(opts.api_base_url.size());
        } else {
            ETH_ERR("handshake: bundle_url apunta a host distinto del base — rechazado");
            return false;
        }
    }
    if (path.empty() || path.front() != '/') {
        ETH_ERR("handshake: bundle_url inválida tras normalizar: " << path);
        return false;
    }

    phase("download");
    // Avisos de progreso, como mucho uno por segundo (el cliente HTTP llama con mucha más frecuencia).
    using Clock = std::chrono::steady_clock;
    auto last_emit = Clock::now() - std::chrono::seconds(10);
    if (opts.on_download_progress) {
        http->set_progress_callback([&](std::uint64_t got, std::uint64_t total) {
            if (total == 0) total = bundle_size;
            const auto now = Clock::now();
            const bool done = total != 0 && got >= total;
            if (!done && now - last_emit < std::chrono::milliseconds(1000)) return;
            last_emit = now;
            opts.on_download_progress(got, total);
        });
    }
    HttpResponse bundle_resp{};
    const HttpHeader bundle_headers[] = {
        { "Accept", "application/octet-stream" },
    };
    if (!http->get(path,
            std::span<const HttpHeader>(bundle_headers, std::size(bundle_headers)),
            bundle_resp))
    {
        ETH_ERR("handshake: GET bundle network error");
        return false;
    }
    if (bundle_resp.status != 200) {
        ETH_ERR("handshake: bundle HTTP " << bundle_resp.status);
        return false;
    }
    // El server anuncia el tamaño exacto en /auth (es el mismo dato con el que se valida la caché). Una descarga más corta no
    // se cachea ni se avisa como completa: se rechaza ahora y no tras escribir cientos de MB y fallar en la verificación.
    if (bundle_size != 0 && bundle_resp.body.size() != bundle_size) {
        ETH_ERR("handshake: bundle incompleto: " << bundle_resp.body.size() << " de " << bundle_size << " bytes");
        return false;
    }
    out.bundle = std::move(bundle_resp.body);
    if (opts.on_download_progress) opts.on_download_progress(out.bundle.size(), out.bundle.size());

    // Sanity check del magic "ETHMODPKG".
    if (!has_magic(out.bundle)) {
        ETH_ERR("handshake: bundle bajado NO tiene magic ETHMODPKG (size=" << out.bundle.size() << ")");
        return false;
    }
    // Guardar al cache local para el próximo launch (best-effort, no bloquea).
    phase("cache");
    save_bundle_to_cache(cache_file, out.bundle);
    ETH_INFO("handshake: bundle OK · " << out.bundle.size() << " bytes");
    return true;
}

} // namespace eth::net
