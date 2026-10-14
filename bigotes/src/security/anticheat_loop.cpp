// anticheat_loop: thread principal del anti-cheat.
//
// Ciclo cada `interval_sec`:
//   1. Si la DB remota está stale (cada N rondas), GET /api/anticheat/signatures
//      para refrescar (silencio si falla — seguimos con la DB anterior).
//   2. scan_processes + scan_windows.
//   3. Por cada hit:
//        a. POST /api/anticheat/report (best-effort, no bloqueamos si falla).
//        b. Si severity >= 5 y enforce_bans: marcar para abort tras este ciclo.
//   4. Si hay abort pending: abort_silently().
//
// El thread se detacha — no hay shutdown limpio porque Bigotes Anticheat termina con
// SIGTERM/TerminateProcess cuando el launcher cierra Minecraft.

#include "eth/security/anticheat.hpp"
#include "eth/security/anti_debug.hpp"
#include "eth/net/http_client.hpp"
#include "eth/log.hpp"

#include <nlohmann/json.hpp>
#include <atomic>
#include <chrono>
#include <thread>
#include <utility>
#include <set>

#ifdef _WIN32
#  include <windows.h>
#else
#  include <signal.h>
#  include <sys/types.h>
#endif

namespace eth::security {

namespace {

constexpr int REFRESH_EVERY_ROUNDS = 12;  // ~60s con interval=5s

// Cierra el proceso de Minecraft (JVM) al confirmar un ban. El POST a /report
// banea la CUENTA en el server, pero NO termina la sesión en curso: sin matar el
// JVM el jugador sigue jugando con el injector cargado hasta que cierra el juego
// a mano. Bigotes Anticheat conoce el PID del JVM (find_jvm_target) y corre como el
// mismo usuario, así que tiene permiso para terminarlo.
void terminate_minecraft(std::uint32_t pid) {
    if (pid == 0) return;
#ifdef _WIN32
    HANDLE h = ::OpenProcess(PROCESS_TERMINATE, FALSE, static_cast<DWORD>(pid));
    if (h) {
        ::TerminateProcess(h, 0xDEADC0DE);
        ::CloseHandle(h);
    }
#else
    ::kill(static_cast<pid_t>(pid), SIGKILL);
#endif
}

const char* type_to_string(SignatureType t) {
    switch (t) {
        case SignatureType::ProcessName:      return "process_name";
        case SignatureType::ProcessPath:      return "process_path";
        case SignatureType::WindowClass:      return "window_class";
        case SignatureType::WindowTitle:      return "window_title";
        case SignatureType::JvmModuleName:    return "jvm_module_name";
        case SignatureType::JvmHandleInject:  return "jvm_handle_inject";
        case SignatureType::JvmUnknownModule: return "jvm_unknown_module";
        case SignatureType::JvmThreadInject:  return "jvm_thread_inject";
        case SignatureType::JvmAttachListener:return "jvm_attach_listener";
        case SignatureType::JvmAttachInjector:return "jvm_attach_injector";
    }
    return "unknown";
}

// Body JSON para POST /api/anticheat/report.
std::vector<std::uint8_t> serialize_report(const std::string& user_uuid, const Detection& d) {
    nlohmann::json j;
    j["uuid"]         = user_uuid;
    j["signature_id"] = d.signature.id;
    j["cheat_name"]   = d.signature.cheat_name;
    j["type"]         = type_to_string(d.signature.type);
    j["severity"]     = d.signature.severity;
    j["evidence"]     = d.evidence;
    const auto epoch = std::chrono::duration_cast<std::chrono::milliseconds>(
                          d.detected_at.time_since_epoch()).count();
    j["detected_at"] = epoch;

    const std::string body = j.dump();
    return { body.begin(), body.end() };
}

bool fetch_remote_signatures(eth::net::HttpClient& http, SignatureDb& db) {
    std::vector<eth::net::HttpHeader> headers = {
        { "Accept", "application/json" },
    };
    eth::net::HttpResponse resp;
    if (!http.get("/api/anticheat/signatures", headers, resp)) {
        ETH_INFO("anticheat: GET signatures network error, keeping current DB");
        return false;
    }
    if (resp.status != 200) {
        ETH_INFO("anticheat: GET signatures HTTP " << resp.status << ", keeping current DB");
        return false;
    }
    std::string_view body(reinterpret_cast<const char*>(resp.body.data()), resp.body.size());
    return db.load_from_json(body);
}

void send_report(eth::net::HttpClient& http,
                 const std::string& user_uuid,
                 const std::string& session_token,
                 const Detection& d) {
    const auto body = serialize_report(user_uuid, d);
    std::vector<eth::net::HttpHeader> headers = {
        { "Content-Type",  "application/json" },
        { "Authorization", "Bearer " + session_token },
    };
    eth::net::HttpResponse resp;
    if (!http.post("/api/anticheat/report", headers, body, resp)) {
        // Silencio total: no logueamos detalles para no exponer si el report
        // se aceptó (un attacker offline puede saber qué pillamos).
        return;
    }
    // Lo mismo arriba — no logueamos resp.status ni body.
    (void)resp;
}

void anticheat_main_loop(AntiCheatConfig cfg) {
    ETH_INFO("anticheat: thread arrancando · interval=" << cfg.interval.count()
             << "s · enforce=" << (cfg.enforce_bans ? "yes" : "no")
             << " · api=" << cfg.api_base_url);

    SignatureDb db;
    // El ctor de DB hace load_bootstrap. Eso garantiza signatures aún sin red.

    std::unique_ptr<eth::net::HttpClient> http;
    try {
        http = std::make_unique<eth::net::HttpClient>(cfg.api_base_url, "BigotesAnticheat/0.1");
        http->set_timeout_ms(5000);   // bajo — no queremos bloquear el loop si el API cuelga
    } catch (const std::exception& ex) {
        ETH_WARN("anticheat: HttpClient init failed: " << ex.what() << " — solo bootstrap DB, sin reports");
    }

    // Para no spammear el endpoint con detections repetidas en cada round
    // (el cheat sigue corriendo hasta que el user lo cierra), recordamos los
    // hits ya reportados en esta sesión. Reseteamos el set si la DB cambia
    // (un cheat antes whitelisted se revoca → debe re-reportarse).
    //
    // Para los pseudo-tipos (JvmHandleInject, JvmUnknownModule) la id es 0 y
    // la dedup se hace por (type, pattern) — un hash chico string-keyed.
    std::set<std::uint64_t>   reported_sig_ids;
    std::set<std::string>     reported_synthetic;  // "type:pattern"

    // JvmTarget se resuelve dinámicamente — el launcher arranca el JVM DESPUÉS
    // de Bigotes Anticheat, así que las primeras N rondas target.pid puede ser 0.
    // Re-buscamos hasta encontrarlo, después cacheamos.
    JvmTarget jvm{};

    int round = 0;
    while (true) {
        ++round;

        // 1. Refresh DB cada N rondas.
        if (http && (round == 1 || (round % REFRESH_EVERY_ROUNDS) == 0)) {
            if (fetch_remote_signatures(*http, db)) {
                reported_sig_ids.clear();
            }
        }

        // 1.5 Resolver JVM target si todavía no.
        if (jvm.pid == 0) {
            jvm = find_jvm_target();
            if (jvm.pid != 0) {
                ETH_INFO("anticheat: JVM target encontrado · pid=" << jvm.pid
                         << " path=" << jvm.exe_path);
            }
        }

        // 2. Scan
        auto hits = scan_processes(db);
        // El scanner de ventanas necesita saber cuál es la JVM (única ventana
        // cuyo título es identidad de software) y cuál es el launcher (su WebView
        // muestra HTML nuestro). Mientras jvm.pid siga en 0 degrada al lado
        // seguro: todos los matches de título salen report-only.
        auto win_hits = scan_windows(db, jvm.pid, jvm.launcher_pid);
        hits.insert(hits.end(),
                    std::make_move_iterator(win_hits.begin()),
                    std::make_move_iterator(win_hits.end()));

        // 2.5 Scans específicos al JVM (solo si el target está resuelto).
        if (jvm.pid != 0) {
            auto h_hits = scan_jvm_handles(jvm);
            auto m_hits = scan_jvm_modules(jvm);
            auto t_hits = scan_jvm_threads(jvm);
            hits.insert(hits.end(),
                        std::make_move_iterator(h_hits.begin()),
                        std::make_move_iterator(h_hits.end()));
            hits.insert(hits.end(),
                        std::make_move_iterator(m_hits.begin()),
                        std::make_move_iterator(m_hits.end()));
            hits.insert(hits.end(),
                        std::make_move_iterator(t_hits.begin()),
                        std::make_move_iterator(t_hits.end()));
        }

        bool should_abort = false;
        for (const auto& d : hits) {
            bool already_reported;
            if (d.signature.id != 0) {
                already_reported = reported_sig_ids.count(d.signature.id) > 0;
            } else {
                // Pseudo-signatures (handle inject / unknown module) — dedup
                // por (type, pattern) ya que id=0 colisionaría siempre.
                const std::string key = std::string(type_to_string(d.signature.type)) + ":" + d.signature.pattern;
                already_reported = reported_synthetic.count(key) > 0;
                if (!already_reported) reported_synthetic.insert(key);
            }
            if (!already_reported) {
                if (http) {
                    send_report(*http, cfg.user_uuid, cfg.session_token, d);
                }
                if (d.signature.id != 0) reported_sig_ids.insert(d.signature.id);
            }
            // Solo las firmas REALES del DB (id != 0: vape.exe, sigma.exe, etc.)
            // pueden matar/banear. Las pseudo-firmas heuristicas (id == 0:
            // jvm_handle_inject / jvm_unknown_module) NO enforce: dan falsos
            // positivos con software legitimo que abre un handle o inyecta un DLL
            // en la JVM (overlay de NVIDIA/Discord/OBS, MSI Afterburner/RTSS,
            // software RGB, antivirus...). Ademas el server YA rechaza esos
            // reportes (signature_id=0 -> 400 en /anticheat/report), asi que
            // banear/matar por ellos en el cliente desalineaba al cliente del
            // server: mataba Minecraft sin que el server llegara a banear.
            if (cfg.enforce_bans && d.signature.severity >= 5 && d.signature.id != 0) {
                should_abort = true;
            }
        }

        if (should_abort) {
            // Silent abort — no logueamos cuál signature triggereó.
            // Le damos ~250ms al thread del reporter HTTP para que se vacíe
            // (HttpClient es síncrono pero los socket buffers del OS no).
            std::this_thread::sleep_for(std::chrono::milliseconds(250));
            // Cerrar Minecraft: el report ya baneó la cuenta, pero la sesión en
            // curso sigue viva. Sin esto el jugador seguía jugando con el
            // injector cargado. Último intento de resolver el PID si aún no lo
            // teníamos (p. ej. el hit vino de un scan de proceso/ventana antes
            // de ubicar el JVM).
            if (jvm.pid == 0) jvm = find_jvm_target();
            terminate_minecraft(jvm.pid);
            abort_silently(0xDEADC0DE);
        }

        std::this_thread::sleep_for(cfg.interval);
    }
}

} // anonymous namespace

void start_anticheat_thread(AntiCheatConfig cfg) {
    std::thread(anticheat_main_loop, std::move(cfg)).detach();
}

} // namespace eth::security
