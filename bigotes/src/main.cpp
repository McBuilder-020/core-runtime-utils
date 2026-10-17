// Bigotes Anticheat — entry point.
//
// F1 entrega un esqueleto funcional: parsea args, levanta el pipe server,
// responde PING→PONG. Sin crypto, sin HTTP, sin anti-debug todavía — eso
// llega en F2/F3/F4.
//
// Args esperados:
//   --pipe-name <NAME>   nombre del pipe/socket (sin el prefijo del SO)
//   --auth-token <HEX>   key HMAC compartida con el loader (futuro F2; ignored ahora)
//
// El launcher Rust spawna este binario con `--pipe-name eth_<random>` y le
// pasa el auth-token por stdin (no por argv, para no exponerlo en `ps`).
// F1 acepta ambos por argv para facilitar test manual.

#include "eth/version.hpp"
#include "eth/capture/metadata.hpp"
#include "eth/log.hpp"
#include "eth/ipc/frame.hpp"
#include "eth/ipc/pipe_server.hpp"
#include "eth/crypto/crypto.hpp"
#include "eth/platform/hwid.hpp"
#include "eth/net/handshake.hpp"
#include "eth/bundle/reader.hpp"
#include "eth/bundle/merge.hpp"
#include "eth/bundle/store.hpp"
#include "eth/security/anti_debug.hpp"
#include "eth/security/secure_mem.hpp"
#include "eth/security/anticheat.hpp"

#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <memory>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#if defined(_WIN32)
#  include <windows.h>   // --scan-pid: resolver el path del proceso target
#endif

// Bandera global de shutdown — se setea desde el handler de SIGINT/SIGTERM o
// desde el handler del frame SHUTDOWN. main() polls cada N ms.
static std::atomic<bool> g_shutdown_requested{false};

static void install_signal_handlers() {
#if defined(_WIN32)
    // En Windows, signal() es limitado. Ctrl+C llega como SIGINT pero
    // SIGTERM no existe — el launcher mata el proceso con TerminateProcess o
    // mandando el frame SHUTDOWN. Suficiente para F1.
    std::signal(SIGINT, [](int) { g_shutdown_requested.store(true); });
#else
    std::signal(SIGINT,  [](int) { g_shutdown_requested.store(true); });
    std::signal(SIGTERM, [](int) { g_shutdown_requested.store(true); });
    std::signal(SIGPIPE, SIG_IGN);  // read/write fallan con EPIPE; no queremos crash
#endif
}

// ─────────────────────────────────────────────────────────────────────────────
// Args parsing — minimal, sin argparse. Soporta `--flag value`.
// ─────────────────────────────────────────────────────────────────────────────
struct CliArgs {
    std::string pipe_name;
    std::string auth_token;       // hex (reservado para HMAC del IPC, F4)
    bool        show_help = false;
    bool        self_test = false;
    bool        cache_self_test = false;   // ida y vuelta de la cache local del bundle (ver bundle_cache_self_test)
    bool        merge_self_test = false;   // prueba de fusion de modpack v2 en un solo .ethmodpkg
    // Handshake-test mode (E2E con el server, NO abre pipe — útil para CI):
    bool        handshake_test = false;
    // Producción: hace handshake + deja el pipe corriendo para el loader fork.
    bool        full_mode = false;
    std::string api_base_url = "https://api.ethernalstudios.com";
    std::string mojang_bearer;
    std::string instance_id = "test-instance";
    // Dev-only: corre los scanners JVM una vez contra este PID y termina.
    // 0 = desactivado.
    std::uint32_t scan_pid = 0;
};

static CliArgs parse_args(int argc, char** argv) {
    CliArgs a{};
    for (int i = 1; i < argc; ++i) {
        std::string_view k = argv[i];
        if (k == "--pipe-name" && i + 1 < argc) { a.pipe_name = argv[++i]; }
        else if (k == "--auth-token" && i + 1 < argc) { a.auth_token = argv[++i]; }
        else if (k == "--self-test") { a.self_test = true; }
        else if (k == "--cache-self-test") { a.cache_self_test = true; }
        else if (k == "--merge-self-test") { a.merge_self_test = true; }
        else if (k == "--handshake-test") { a.handshake_test = true; }
        else if (k == "--full") { a.full_mode = true; }
        else if (k == "--api-base" && i + 1 < argc) { a.api_base_url = argv[++i]; }
        else if (k == "--mojang-bearer" && i + 1 < argc) { a.mojang_bearer = argv[++i]; }
        else if (k == "--instance-id" && i + 1 < argc) { a.instance_id = argv[++i]; }
        else if (k == "--scan-pid" && i + 1 < argc) {
            a.scan_pid = static_cast<std::uint32_t>(std::strtoul(argv[++i], nullptr, 10));
        }
        else if (k == "-h" || k == "--help") { a.show_help = true; }
        else { ETH_WARN("arg desconocido ignorado: " << k); }
    }
    // El token de Mojang NO viaja por argv (sería visible en la lista de procesos
    // / Task Manager / Win32_Process.CommandLine para cualquier proceso local).
    // El launcher lo inyecta por la env var ETH_MOJANG_BEARER; lo leemos y lo
    // BORRAMOS del environment del proceso para minimizar la ventana en que otro
    // proceso podría leer nuestro bloque de entorno. (argv se mantiene como
    // fallback solo para uso manual de --handshake-test desde la CLI.)
    if (a.mojang_bearer.empty()) {
        if (const char* env = std::getenv("ETH_MOJANG_BEARER")) {
            a.mojang_bearer = env;
#if defined(_WIN32)
            _putenv_s("ETH_MOJANG_BEARER", "");
#else
            ::unsetenv("ETH_MOJANG_BEARER");
#endif
        }
    }
    return a;
}

static void print_help() {
    std::cerr <<
        "bigotes_anticheat " << eth::VERSION_STRING << "\n"
        "Uso:\n"
        "  bigotes_anticheat --pipe-name <NAME> [--auth-token <HEX>]\n"
        "  bigotes_anticheat --self-test\n"
        "  bigotes_anticheat --handshake-test --mojang-bearer <TOKEN> [--instance-id <ID>]\n"
        "  bigotes_anticheat --full --pipe-name <NAME> --mojang-bearer <TOKEN> [--instance-id <ID>]\n"
        "\n"
        "Args:\n"
        "  --pipe-name      nombre del pipe/socket (sin prefijo OS).\n"
        "                   Windows:  \\\\.\\pipe\\<NAME>\n"
        "                   Unix:     /tmp/<NAME>.sock\n"
        "  --auth-token     hex de 32 bytes para HMAC (reservado F4).\n"
        "  --self-test      tests de crypto + HWID, sin red ni pipe.\n"
        "  --cache-self-test  ida y vuelta de la cache local del bundle (usa %LOCALAPPDATA% o $HOME).\n"
        "  --merge-self-test  prueba de fusion del modpack v2 en un solo archivo .ethmodpkg.\n"
        "  --scan-pid <PID> dev: corre los scanners JVM (handles/módulos/threads)\n"
        "                   una vez contra <PID> e imprime los hits. Sin launcher.\n"
        "  --handshake-test e2e contra el server: POST /auth + GET /bundle,\n"
        "                   parsea el manifest, lista mods. NO abre pipe.\n"
        "  --full           handshake + bundle en RAM + pipe server abierto.\n"
        "                   Flujo de producción para el loader fork.\n"
        "  --api-base       base URL del API (default api.ethernalstudios.com)\n"
        "  --mojang-bearer  access_token Mojang (requerido para --handshake-test)\n"
        "  --instance-id    instance id en el server (default test-instance)\n"
        << std::endl;
}

// ─────────────────────────────────────────────────────────────────────────────
// Handshake test — flow completo contra el server real
// ─────────────────────────────────────────────────────────────────────────────
static int run_handshake_test(const CliArgs& args) {
    if (args.mojang_bearer.empty()) {
        ETH_ERR("handshake-test: falta --mojang-bearer <TOKEN>");
        return 6;
    }
    ETH_INFO("=== handshake test ===");
    ETH_INFO("  api_base    = " << args.api_base_url);
    ETH_INFO("  instance_id = " << args.instance_id);

    const auto hwid = eth::platform::compute_hwid();
    ETH_INFO("  hwid (trunc) = " << hwid.short_hex());

    eth::net::HandshakeOptions opts;
    opts.api_base_url    = args.api_base_url;
    opts.mojang_bearer   = args.mojang_bearer;
    opts.hwid            = hwid.bytes;
    opts.instance_id     = args.instance_id;
    opts.bigotes_version = eth::VERSION_STRING;
    // Mismos avisos que en --full, para poder ver el progreso de una descarga real sin lanzar el anticheat.
    opts.on_phase = [](std::string_view p) {
        std::cout << "BIGOTES_PHASE " << p << std::endl;
    };
    opts.on_download_progress = [](std::uint64_t n, std::uint64_t t) {
        std::cout << "BIGOTES_PROGRESS bytes=" << n << " total=" << t << std::endl;
    };

    eth::net::HandshakeResult result;
    if (!eth::net::do_handshake(opts, result)) {
        ETH_ERR("handshake FAILED");
        return 7;
    }
    ETH_INFO("handshake OK · session_id=" << result.session_id.substr(0, 8) << "…");
    ETH_INFO("bundle: " << result.bundle.size() << " bytes en RAM");

    // Modpack v2: se fusionan los paquetes por-mod en un solo modpack.
    if (result.is_modpack) {
        std::vector<eth::bundle::ModpackPart> parts;
        std::vector<std::unique_ptr<eth::bundle::Reader>> fresh_readers;
        const std::span<const std::uint8_t, 32> session_key(result.session_key.bytes.data(), 32);
        for (auto& p : result.packs) {
            eth::bundle::ModpackPart part;
            part.pack_sha256 = p.pack_sha256;
            if (p.resident) {
                part.fresh = nullptr;
            } else {
                auto r = std::make_unique<eth::bundle::Reader>();
                if (!r->open_memory(std::move(p.bytes), session_key)) {
                    ETH_ERR("Reader.open_memory falló para " << p.id << " — session_key incorrecta o paquete tampered");
                    return 9;
                }
                part.fresh = r.get();
                fresh_readers.push_back(std::move(r));
            }
            parts.push_back(std::move(part));
        }
        eth::bundle::MergeOutcome outcome;
        if (!eth::bundle::merge_modpack(result.local_modpack.get(), parts, session_key, outcome)) {
            ETH_ERR("merge_modpack falló en handshake-test");
            return 9;
        }
        ETH_INFO("modpack fusionado OK · " << outcome.mods << " mods (" << outcome.mods_from_local << " locales, "
                 << outcome.mods_from_fresh << " nuevos) · " << outcome.entries << " entries"
                 << (outcome.unchanged ? " [sin cambios]" : ""));
        ETH_INFO("=== handshake-test PASS ===");
        return 0;
    }

    // Escribir bundle a disco temporal y abrirlo con el Reader para verificar
    // que la session_key es correcta (sino, el HMAC tail falla).
    const char* tmp_path = "bigotes_handshake_test.ethmodpkg";
    {
        std::ofstream of(tmp_path, std::ios::binary | std::ios::trunc);
        if (!of) {
            ETH_ERR("no se pudo escribir " << tmp_path);
            return 8;
        }
        of.write(reinterpret_cast<const char*>(result.bundle.data()),
                  static_cast<std::streamsize>(result.bundle.size()));
    }

    eth::bundle::Reader rdr;
    if (!rdr.open(tmp_path,
            std::span<const std::uint8_t, 32>(result.session_key.bytes.data(), 32)))
    {
        ETH_ERR("Reader.open falló — session_key incorrecta o bundle tampered");
        return 9;
    }
    const auto& m = rdr.manifest();
    std::size_t total_entries = 0;
    for (const auto& mod : m.mods) total_entries += mod.entries.size();
    ETH_INFO("bundle decifrado OK · " << m.mods.size() << " mods · "
             << total_entries << " entries");
    for (const auto& mod : m.mods) {
        ETH_INFO("  - " << mod.id << " (" << mod.entries.size() << " entries)");
        (void)mod;  // Release silencia ETH_INFO → mod queda sin usar; MSVC ignora [[maybe_unused]] en for-range.
    }
    ETH_INFO("=== handshake-test PASS ===");
    return 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Payload helper: GET_CLASS/GET_RESOURCE = u16 mod_id_len LE + mod_id + path
// ─────────────────────────────────────────────────────────────────────────────
//
// El loader fork (Java) envía estos bytes en orden. Esto evita un separador
// con caracteres especiales en paths Java (que tienen `/`, `$`, dollars en
// inner classes, etc.) y es trivial de generar/parsear en ambos lados.
static bool parse_modid_path(std::span<const std::uint8_t> payload,
                              std::string& mod_id_out, std::string& path_out)
{
    if (payload.size() < 2) return false;
    const std::uint16_t mlen = static_cast<std::uint16_t>(
        payload[0] | (payload[1] << 8));
    if (mlen == 0 || mlen + 2u > payload.size()) return false;
    mod_id_out.assign(
        reinterpret_cast<const char*>(payload.data() + 2),
        static_cast<std::size_t>(mlen));
    path_out.assign(
        reinterpret_cast<const char*>(payload.data() + 2 + mlen),
        payload.size() - 2u - mlen);
    if (path_out.empty()) return false;
    return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Latido hacia el launcher durante las fases LOCALES largas del arranque.
//
// El launcher espera el token READY con un plazo de INACTIVIDAD: cada línea BIGOTES_PHASE / BIGOTES_PROGRESS lo renueva. La
// descarga ya avisa por bytes, pero escribir la caché de ~540 MB en un disco lento o verificar el HMAC de un bundle de ~2 GB
// no tienen progreso medible y podrían pasar de ese plazo. Mientras dura una de esas fases se repite su línea cada 5 s.
// A propósito NO se usa en las fases de red (auth, descarga): ahí mandan los plazos de libcurl/WinHTTP, y un latido taparía
// un cuelgue real.
// ─────────────────────────────────────────────────────────────────────────────
//
// Estas líneas van por un pipe que lee el launcher. Si el launcher se cierra o se cae mientras el Bigotes aún no está listo, ese
// pipe se rompe y escribir falla: el Bigotes sale en ese momento en vez de seguir descargando, cacheando y quedando residente
// sin nadie que lo use ni lo mate (antes la espera duraba 90 s; ahora puede ser mucho más larga).
static void emit_launcher_line(const std::string& line) {
    std::cout << line << std::endl;
    if (!std::cout) std::_Exit(9);
}

class PhaseHeartbeat {
public:
    ~PhaseHeartbeat() { stop(); }

    void start(std::string phase) {
        stop();
        phase_ = std::move(phase);
        running_.store(true);
        thread_ = std::thread([this] {
            for (;;) {
                for (int i = 0; i < 50 && running_.load(); ++i) {
                    std::this_thread::sleep_for(std::chrono::milliseconds(100));
                }
                if (!running_.load()) return;
                emit_launcher_line("BIGOTES_PHASE " + phase_);
            }
        });
    }

    void stop() {
        running_.store(false);
        if (thread_.joinable()) thread_.join();
    }

private:
    std::atomic<bool> running_{false};
    std::thread       thread_;
    std::string       phase_;
};

// ─────────────────────────────────────────────────────────────────────────────
// Handler de frames — PING/SHUTDOWN + LIST_MODS / GET_CLASS / GET_RESOURCE
// ─────────────────────────────────────────────────────────────────────────────
static void handle_frame(eth::ipc::IConnection& conn, const eth::ipc::Frame& f) {
    using eth::ipc::MsgType;
    using eth::ipc::Frame;

    auto& store = eth::bundle::BundleStore::instance();

    switch (f.type) {
        case MsgType::PING: {
            Frame pong;
            pong.type = MsgType::PONG;
            pong.payload = f.payload;
            conn.send(pong);
            break;
        }
        case MsgType::SHUTDOWN: {
            ETH_INFO("frame SHUTDOWN recibido");
            g_shutdown_requested.store(true);
            break;
        }
        case MsgType::LIST_MODS: {
            const std::string json = store.list_mods_json();
            if (json.empty()) {
                Frame rej; rej.type = MsgType::NOT_FOUND;
                conn.send(rej);
                break;
            }
            Frame resp;
            resp.type = MsgType::MOD_LIST;
            resp.payload.assign(json.begin(), json.end());
            conn.send(resp);
            ETH_DBG("LIST_MODS → " << json.size() << " bytes JSON");
            break;
        }
        case MsgType::GET_CLASS:
        case MsgType::GET_RESOURCE: {
            std::string mod_id, path;
            if (!parse_modid_path(
                    std::span<const std::uint8_t>(f.payload.data(), f.payload.size()),
                    mod_id, path))
            {
                ETH_WARN("payload de " << eth::ipc::type_name(f.type) << " inválido");
                Frame rej; rej.type = MsgType::REJECT;
                conn.send(rej);
                break;
            }
            std::vector<std::uint8_t> bytes;
            if (!store.read_entry(mod_id, path, bytes)) {
                Frame nf; nf.type = MsgType::NOT_FOUND;
                conn.send(nf);
                ETH_DBG("NOT_FOUND mod=" << mod_id << " path=" << path);
                break;
            }
            Frame resp;
            resp.type = (f.type == MsgType::GET_CLASS)
                            ? MsgType::CLASS_BYTES
                            : MsgType::RES_BYTES;
            resp.payload = std::move(bytes);
            conn.send(resp);
            ETH_DBG("served mod=" << mod_id << " path=" << path
                    << " bytes=" << resp.payload.size());
            break;
        }
        case MsgType::GET_MOD_JAR: {
            // Payload: u16 mod_id_len LE + mod_id UTF-8.
            const auto& payload = f.payload;
            if (payload.size() < 2) {
                Frame rej; rej.type = MsgType::REJECT;
                conn.send(rej); break;
            }
            const std::uint16_t mlen = static_cast<std::uint16_t>(
                payload[0] | (payload[1] << 8));
            if (mlen == 0 || 2u + mlen > payload.size()) {
                Frame rej; rej.type = MsgType::REJECT;
                conn.send(rej); break;
            }
            const std::string mod_id(
                reinterpret_cast<const char*>(payload.data() + 2), mlen);
            std::vector<std::uint8_t> jar_bytes;
            if (!store.build_mod_jar(mod_id, jar_bytes)) {
                Frame nf; nf.type = MsgType::NOT_FOUND;
                conn.send(nf);
                ETH_DBG("GET_MOD_JAR NOT_FOUND mod=" << mod_id);
                break;
            }
            Frame resp;
            resp.type = MsgType::MOD_JAR_BYTES;
            resp.payload = std::move(jar_bytes);
            conn.send(resp);
            ETH_DBG("served mod_jar mod=" << mod_id
                    << " bytes=" << resp.payload.size());
            break;
        }
        default: {
            ETH_WARN("frame type no soportado: "
                     << eth::ipc::type_name(f.type)
                     << " (0x" << std::hex << static_cast<int>(f.type) << std::dec << ")");
            Frame rej;
            rej.type = MsgType::REJECT;
            conn.send(rej);
            break;
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Dev tooling: --scan-pid
//
// Corre los tres scanners JVM una sola vez contra un PID arbitrario e imprime
// los hits. No requiere launcher, bearer ni bundle — sirve para validar la
// detección de inyección (attach listener, hilos inyectados, módulos) de forma
// aislada. Útil para reproducir el vector "Doomsday": arrancar una JVM de prueba
// SIN -XX:+DisableAttachMechanism, hacerle attach, y ver las señales aquí.
//
// Nota: scan_jvm_modules reporta como "unknown" cualquier DLL fuera de la
// allowlist; sin el contexto del launcher el dir del JDK de dev puede no estar
// en ella → algo de ruido en [jvm_modules] es esperado. Las señales de attach
// ([jvm_handles]/[jvm_threads]) NO dependen de ese contexto.
// ─────────────────────────────────────────────────────────────────────────────
static int run_scan_pid(const CliArgs& args) {
    eth::security::JvmTarget t{};
    t.pid          = args.scan_pid;
    t.launcher_pid = 0;
#if defined(_WIN32)
    if (HANDLE h = ::OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, args.scan_pid)) {
        wchar_t buf[1024];
        DWORD len = sizeof(buf) / sizeof(buf[0]);
        if (::QueryFullProcessImageNameW(h, 0, buf, &len)) {
            const int n = ::WideCharToMultiByte(CP_UTF8, 0, buf, -1, nullptr, 0, nullptr, nullptr);
            if (n > 1) {
                std::string s(static_cast<std::size_t>(n - 1), '\0');
                ::WideCharToMultiByte(CP_UTF8, 0, buf, -1, s.data(), n, nullptr, nullptr);
                t.exe_path = std::move(s);
            }
        }
        ::CloseHandle(h);
    }
#endif

    std::cout << "=== bigotes_anticheat scan-pid " << args.scan_pid;
    if (!t.exe_path.empty()) std::cout << " (" << t.exe_path << ")";
    std::cout << " ===" << std::endl;

    auto dump = [](const char* tag, const std::vector<eth::security::Detection>& hits) {
        std::cout << "[" << tag << "] " << hits.size() << " hit(s)" << std::endl;
        for (const auto& d : hits) {
            std::cout << "   - " << d.signature.cheat_name
                      << "  (type=" << static_cast<int>(d.signature.type)
                      << " id="     << d.signature.id
                      << " sev="    << static_cast<int>(d.signature.severity) << ")\n"
                      << "     evidence: " << d.evidence << std::endl;
        }
    };

    dump("jvm_handles", eth::security::scan_jvm_handles(t));
    dump("jvm_modules", eth::security::scan_jvm_modules(t));
    dump("jvm_threads", eth::security::scan_jvm_threads(t));
    return 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// main
// ─────────────────────────────────────────────────────────────────────────────
int main(int argc, char** argv) {
    const int capture_status = eth::capture::run_cli(argc, argv);
    if (capture_status >= 0) return capture_status;
    install_signal_handlers();

    // Security gate: anti-debug check antes de hacer nada. Si detecta debugger,
    // TerminateProcess sin loguear nada (no le damos pista al attacker). Solo
    // aplica en modo --full (producción real); los modes de dev tooling
    // (--self-test, --handshake-test) se ejecutan libres para debug normal.
    const auto args = parse_args(argc, argv);
    if (args.show_help) { print_help(); return 0; }
    if (args.full_mode) {
        eth::security::enforce_no_debugger();
    }

    // RNG: necesario para self-test y para arranque normal (genera nonces).
    // Falla aquí → no podemos hacer nada útil.
    if (!eth::crypto::rng_init()) {
        ETH_ERR("rng_init falló — abortando");
        return 4;
    }

    // Self-test: ejecuta y termina. Util para CI y para verificar que la
    // build está OK sin tener que setup un pipe.
    if (args.self_test) {
        ETH_INFO("=== bigotes_anticheat self-test ===");
        const auto hwid = eth::platform::compute_hwid();
        ETH_INFO("HWID (truncado): " << hwid.short_hex());
        if (!eth::crypto::self_test()) {
            ETH_ERR("self-test FALLÓ");
            return 5;
        }
        std::string merge_err;
        if (!eth::bundle::merge_self_test(merge_err)) {
            ETH_ERR("merge self-test FALLÓ: " << merge_err);
            return 5;
        }
        ETH_INFO("=== self-test PASS ===");
        return 0;
    }

    if (args.merge_self_test) {
        std::string detalle;
        const bool ok = eth::bundle::merge_self_test(detalle);
        std::cout << (ok ? "MERGE_SELFTEST PASS" : "MERGE_SELFTEST FAIL ") << detalle << std::endl;
        return ok ? 0 : 6;
    }

    // Prueba de la cache local con la ruta de usuario real del entorno (CI y dev). Imprime una sola linea parseable por stdout.
    if (args.cache_self_test) {
        std::string detalle;
        const bool ok = eth::net::bundle_cache_self_test(detalle);
        std::cout << (ok ? "CACHE_SELFTEST PASS" : "CACHE_SELFTEST FAIL ") << detalle << std::endl;
        return ok ? 0 : 6;
    }

    if (args.handshake_test) {
        return run_handshake_test(args);
    }

    // Dev: scan único contra un PID (sin pipe/bearer/bundle). Ver run_scan_pid.
    if (args.scan_pid != 0) {
        return run_scan_pid(args);
    }

    // ─────────────────────────────────────────────────────────────────────
    // Full mode: handshake → instala bundle en BundleStore (en RAM) → abre
    // pipe server → espera al loader fork. Es el flow real de producción.
    // ─────────────────────────────────────────────────────────────────────
    if (args.full_mode) {
        if (args.mojang_bearer.empty()) {
            ETH_ERR("--full: falta --mojang-bearer <TOKEN>");
            return 6;
        }
        if (args.pipe_name.empty()) {
            ETH_ERR("--full: falta --pipe-name <NAME>");
            return 2;
        }

        const auto hwid = eth::platform::compute_hwid();
        ETH_INFO("hwid (trunc) = " << hwid.short_hex());

        eth::net::HandshakeOptions opts;
        opts.api_base_url     = args.api_base_url;
        opts.mojang_bearer    = args.mojang_bearer;
        opts.hwid             = hwid.bytes;
        opts.instance_id      = args.instance_id;
        opts.bigotes_version = eth::VERSION_STRING;
        // Solo pruebas: ajusta la espera máxima a que el servidor termine de reconstruir el bundle (por defecto 15 min; admite
        // de 1 ms a 60 min). Se lee solo en --full.
        if (const char* e = std::getenv("ETH_BIGOTES_PENDING_MAX_MS")) {
            const unsigned long v = std::strtoul(e, nullptr, 10);
            if (v > 0 && v <= 3600000UL) opts.pending_max_wait_ms = static_cast<std::uint32_t>(v);
        }

        // El launcher lee estas líneas de stdout: cada una le dice que seguimos vivos (renueva su plazo de inactividad, de modo
        // que una primera descarga lenta del bundle de cientos de MB no se corta) y alimenta el progreso que ve el usuario.
        // Protocolo: «BIGOTES_PHASE <auth|download|cache|verify>» y «BIGOTES_PROGRESS bytes=<n> total=<m>».
        PhaseHeartbeat heartbeat;
        opts.on_phase = [&heartbeat](std::string_view p) {
            heartbeat.stop();
            emit_launcher_line("BIGOTES_PHASE " + std::string(p));
            // Fases locales largas y sin progreso medible: escribir la caché y leerla del disco.
            if (p == "cache" || p == "cache-read") heartbeat.start(std::string(p));
        };
        opts.on_download_progress = [](std::uint64_t n, std::uint64_t t) {
            emit_launcher_line("BIGOTES_PROGRESS bytes=" + std::to_string(n) + " total=" + std::to_string(t));
        };

        // El primer intento usa la caché local del bundle. Si el bundle CACHEADO no pasa la verificación (fichero dañado: un apagón
        // justo tras escribirlo, un disco con fallos, un antivirus que lo tocó) se borra y se baja otra vez, UNA sola vez. Sin esto
        // el mismo fichero roto se reutilizaría en cada arranque y ese jugador caería siempre al respaldo en claro.
        eth::net::HandshakeResult result;
        std::vector<std::unique_ptr<eth::bundle::Reader>> readers;
        // Con el modpack (un paquete por mod) los fallos de verificación se curan borrando SOLO el paquete dañado, así que los demás
        // siguen en caché en el segundo intento. Con el bundle monolítico se vuelve a bajar entero, como siempre.
        bool keep_cache_on_retry = false;
        auto t_open_start = std::chrono::steady_clock::now();
        for (int attempt = 0; readers.empty(); ++attempt) {
            opts.use_cache = (attempt == 0) || keep_cache_on_retry;
            result = eth::net::HandshakeResult{};
            if (!eth::net::do_handshake(opts, result)) {
                heartbeat.stop();
                ETH_ERR("handshake falló — abortando");
                return 7;
            }

            // Abrir EN MEMORIA, NUNCA toca disco.
            heartbeat.stop();
            emit_launcher_line("BIGOTES_PHASE verify");
            heartbeat.start("verify");   // verificar el HMAC de los paquetes completos: sin progreso medible
            t_open_start = std::chrono::steady_clock::now();
            const std::span<const std::uint8_t, 32> session_key(result.session_key.bytes.data(), 32);

            if (result.is_modpack) {
                if (result.packs.empty()) {
                    heartbeat.stop();
                    ETH_ERR("el modpack no trae ningun paquete");
                    return 8;
                }
                ETH_INFO("preparando modpack de " << result.packs.size() << " mods…");
                std::vector<std::unique_ptr<eth::bundle::Reader>> fresh_readers;
                std::vector<eth::bundle::ModpackPart> parts;
                bool fresh_failed = false;
                for (auto& p : result.packs) {
                    eth::bundle::ModpackPart part;
                    part.pack_sha256 = p.pack_sha256;
                    if (p.resident) {
                        part.fresh = nullptr;
                    } else {
                        auto r = std::make_unique<eth::bundle::Reader>();
                        if (!r->open_memory(std::move(p.bytes), session_key)) {
                            ETH_ERR("Reader.open_memory falló para el paquete recién descargado " << p.id);
                            fresh_failed = true;
                            break;
                        }
                        part.fresh = r.get();
                        fresh_readers.push_back(std::move(r));
                    }
                    parts.push_back(std::move(part));
                }
                if (fresh_failed) {
                    eth::security::secure_zero(result.session_key.bytes.data(), result.session_key.bytes.size());
                    heartbeat.stop();
                    ETH_ERR("paquete recién descargado no pasó la verificación");
                    return 8;
                }

                eth::bundle::MergeOutcome outcome;
                if (!eth::bundle::merge_modpack(result.local_modpack.get(), parts, session_key, outcome)) {
                    eth::security::secure_zero(result.session_key.bytes.data(), result.session_key.bytes.size());
                    heartbeat.stop();
                    if (attempt == 0 && result.local_modpack != nullptr) {
                        ETH_ERR("merge_modpack falló con archivo local: descartando caché y reintentando");
                        eth::net::discard_cached_bundle(result.modpack_file);
                        emit_launcher_line("BIGOTES_PHASE cache-invalid");
                        continue;
                    }
                    ETH_ERR("merge_modpack falló");
                    return 8;
                }

                if (outcome.unchanged) {
                    ETH_INFO("modpack local sin cambios · " << outcome.mods << " mods verificados");
                    readers.push_back(std::move(result.local_modpack));
                    continue;
                }

                // Guardar a disco el .ethmodpkg único atómicamente
                emit_launcher_line("BIGOTES_PHASE cache");
                if (!eth::net::save_modpack_file(result.modpack_file, outcome.bytes)) {
                    ETH_WARN("no se pudo guardar el .ethmodpkg en cache local (se reintentara en el proximo arranque)");
                }

                auto merged_reader = std::make_unique<eth::bundle::Reader>();
                if (!merged_reader->open_memory(std::move(outcome.bytes), session_key)) {
                    eth::security::secure_zero(result.session_key.bytes.data(), result.session_key.bytes.size());
                    heartbeat.stop();
                    eth::net::discard_cached_bundle(result.modpack_file);
                    ETH_ERR("el modpack fusionado no pudo abrirse con el Reader");
                    return 8;
                }
                ETH_INFO("modpack fusionado OK · " << outcome.mods << " mods (" << outcome.mods_from_local << " locales, "
                         << outcome.mods_from_fresh << " nuevos) · " << outcome.entries << " entries");
                readers.push_back(std::move(merged_reader));
                continue;
            }

            ETH_INFO("abriendo bundle de " << result.bundle.size() << " bytes en RAM…");
            auto candidate = std::make_unique<eth::bundle::Reader>();
            if (candidate->open_memory(std::move(result.bundle), session_key)) {
                readers.push_back(std::move(candidate));
                continue;   // readers ya no esta vacio: sale del bucle
            }
            // Wipear la session_key antes de salir — incluso en error path.
            eth::security::secure_zero(result.session_key.bytes.data(),
                                         result.session_key.bytes.size());
            heartbeat.stop();
            // Un bundle que no verifica no se queda en la caché, venga de donde venga.
            eth::net::discard_cached_bundle(result.cache_file);
            if (!result.from_cache || attempt > 0) {
                ETH_ERR("Reader.open_memory falló");
                return 8;
            }
            ETH_ERR("el bundle de la cache local no paso la verificacion: se borra y se vuelve a descargar");
            emit_launcher_line("BIGOTES_PHASE cache-invalid");
        }
        // Reader.open_memory ya derivó AES/HMAC keys internamente. La session_key
        // plain ya no se necesita — wipear para que un dump del proceso no la
        // encuentre viva en RAM.
        eth::security::secure_zero(result.session_key.bytes.data(),
                                     result.session_key.bytes.size());
        heartbeat.stop();
        const auto t_open_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - t_open_start).count();
        ETH_INFO("Reader.open_memory OK en " << t_open_ms << " ms");
        (void)t_open_ms;  // En Release ETH_INFO es void(0) → silencia C4189.
        eth::bundle::BundleStore::instance().install_many(std::move(readers));
        ETH_INFO("bundle cargado en RAM, listo para servir vía pipe");

        // Lanzar anti-cheat thread — solo en --full mode (producción real).
        // Scaneo de procesos + ventanas cada 5s contra signatures de injectores
        // conocidos (Vape, Wurst, Sigma, etc.). Reporta al API y aborta silente
        // si severity ≥ 5. Detached: termina con el proceso vía abort_silently
        // o cuando el launcher mata al guardian al cerrar Minecraft.
        eth::security::AntiCheatConfig ac_cfg{};
        ac_cfg.api_base_url  = args.api_base_url;
        ac_cfg.session_token = args.mojang_bearer;
        // user_uuid lo deriva el backend del bearer token (vía getAuthenticatedUser).
        ac_cfg.user_uuid     = "";
        ac_cfg.interval      = std::chrono::seconds(5);
        ac_cfg.enforce_bans  = true;
        eth::security::start_anticheat_thread(std::move(ac_cfg));

        // Caemos al flujo de pipe_name normal abajo.
    }

    // Helper: tras `server.start()` señalamos al launcher que el pipe está
    // listo escribiendo una línea fija a stdout. El launcher lo espera con un
    // line-read antes de spawnear Java con ETH_PIPE seteada.
    //
    // stdout (no stderr) porque los logs ETH_INFO/ETH_DBG van a stderr; stdout
    // queda limpio para este señalizador único.
    auto print_ready = [&]() {
        if (args.full_mode) {
            std::cout << "BIGOTES_READY pipe=" << args.pipe_name << std::endl;
            std::cout.flush();
        }
    };

    // En --full mode ya verificamos arriba; en modo legacy (solo pipe) lo
    // verificamos aquí. Si llegamos a este punto sin pipe_name, error.
    if (args.pipe_name.empty()) {
        ETH_ERR("falta --pipe-name");
        print_help();
        return 2;
    }
    if (!args.auth_token.empty()) {
        // F2: validar formato hex. F1: solo log y seguir.
        ETH_DBG("auth-token recibido (len=" << args.auth_token.size() << ")");
    }

    ETH_INFO("Bigotes Anticheat " << eth::VERSION_STRING
             << " arrancando · pipe=" << args.pipe_name);

    eth::ipc::PipeServer::Options opts{};
    opts.pipe_name = args.pipe_name;
    opts.on_frame  = handle_frame;

    eth::ipc::PipeServer server(std::move(opts));
    if (!server.start()) {
        ETH_ERR("PipeServer.start() falló — saliendo");
        return 3;
    }
    // Pipe arriba. Si fue --full, señalamos al launcher.
    print_ready();

    // Main loop: solo poll del shutdown flag. El I/O lo hace el thread interno.
    while (!g_shutdown_requested.load()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }

    ETH_INFO("shutdown solicitado, cerrando server");
    server.stop();
    ETH_INFO("bye");
    return 0;
}
