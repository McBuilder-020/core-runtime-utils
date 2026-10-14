// window_scanner: enumera ventanas top-level del sistema y matchea contra
// la SignatureDb (tipos WindowClass y WindowTitle).
//
// Implementación Windows: EnumWindows + GetClassNameW + GetWindowTextW.
// El overhead típico es ~50-200 ventanas a iterar; muy barato.
//
// Linux/macOS: stub. Phase 2 requiere distinción X11 (xlib EnumWindows) vs
// Wayland (no enumerable cross-process por diseño del protocolo).
//
// ─── Política de WindowTitle (reescrita tras el incidente de 2026-07) ────────
// El título de una ventana NO es identidad de software: es CONTENIDO que el
// usuario mira o escribe. Antes se matcheaba por substring contra TODA ventana
// visible, sin mirar de quién era. Consecuencias reales en producción:
//
//   · Un jugador viendo un video de YouTube tenía la pestaña
//     "…vape v4.19 update | triggerbot… - youtube - google chrome" → baneo
//     permanente automático. Otro cayó por BUSCAR "vape v4 1.21.1" en Google.
//   · Peor: `document.title` lo controla cualquier página y Chrome lo copia al
//     título de la ventana top-level. Un enlace compartido por Discord bastaba
//     para banear a cualquiera que lo abriese con el launcher corriendo. Deja
//     de ser un falso positivo accidental y pasa a ser una primitiva de baneo
//     remoto contra cualquier jugador.
//   · Además el título íntegro viajaba al server y se almacenaba para siempre
//     en cheat_detections.evidence y en users.ban_reason — o sea historial de
//     navegación del usuario (minimización de datos: Ley 1581 / GDPR).
//
// Reglas nuevas, en cascada:
//   1. Resolvemos el proceso DUEÑO del HWND antes de leer el título
//      (GetWindowThreadProcessId + OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)
//      + QueryFullProcessImageNameW; mismo patrón que process_scanner.cpp).
//      Si no resuelve → no leemos el título. Sin dueño no hay a quién atribuirle
//      nada, y menos un baneo permanente.
//   2. Si el dueño es una SUPERFICIE DE CONTENIDO (navegador, chat, reproductor,
//      editor, terminal, explorador, OBS, Steam, el propio launcher…) NUNCA
//      leemos su título. No es solo que no matchee: el historial de navegación
//      del usuario jamás entra en la memoria de Bigotes Anticheat, así que no puede
//      filtrarse al evidence ni al ban_reason.
//   3. El ÚNICO sitio donde el título sí es identidad de software es la ventana
//      de NUESTRA JVM (comparación por PID exacto): Wurst/Sigma/Future/Inertia
//      reescriben el título de Minecraft al cargarse, y ese string solo lo puede
//      poner código corriendo dentro del juego. Ahí el match conserva su id y su
//      severity — es el único caso en que un título puede sancionar.
//   4. Cualquier otro dueño → REPORT-ONLY: el hit sale con id = 0 y severity = 1.
//      Con id = 0 el loop no puede abortar ni matar Minecraft (anticheat_loop.cpp
//      exige id != 0) y la dedup va por (type, pattern) en vez de por id — esto
//      último es deliberado: si conservara el id real, un atacante podría abrir
//      una ventana señuelo titulada "sigma client" en un proceso cualquiera para
//      envenenar la dedup y suprimir el reporte legítimo posterior de la JVM.
//
// Gracias a (4) la lista de (2) deja de ser un punto único de fallo: si sale un
// navegador que no está listado, el peor caso es un hit report-only con su exe
// en el evidence — no un baneo.
//
// No perdemos detección real: toda firma WindowTitle del bootstrap tiene hermana
// ProcessName (vape v4 ↔ vape-v4.exe, sigma client ↔ sigma.exe, …), y un cheat
// que de verdad inyecta cae por WindowClass y por los scanners de la JVM.
//
// NOTA sobre la lectura del título: se mantiene GetWindowTextW a propósito. Para
// ventanas de OTRO proceso no envía WM_GETTEXT — devuelve el caption cacheado
// por el sistema, así que ya es inmune a que el dueño no bombee mensajes.
// Cambiarlo por SendMessageTimeoutW empeoraría tres cosas: introduce un WM_GETTEXT
// cross-process que un cheat puede hookear para detectar a Bigotes Anticheat (rompe el
// "silencio total" del módulo), permite quemar el timeout por cada ventana que
// no responda, y expone el buffer a un largo devuelto por el atacante.

#include "eth/security/anticheat.hpp"
#include "eth/log.hpp"

#include <algorithm>
#include <cctype>

#if defined(_WIN32)
  #include <windows.h>
  #include <string>
  #include <string_view>
  #include <unordered_map>
  #include <utility>
  #include <vector>
#endif

namespace eth::security {

namespace {

std::string lower_copy(std::string_view s) {
    std::string out(s);
    std::transform(out.begin(), out.end(), out.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return out;
}

#if defined(_WIN32)

// Severity a la que se degradan los matches de título sobre ventanas que no son
// la JVM. Por debajo del umbral de sanción del loop local y del server.
constexpr std::uint8_t TITLE_UNVERIFIED_SEVERITY = 1;

std::string wide_to_utf8(const wchar_t* w, int wlen = -1) {
    if (!w || (wlen == 0)) return {};
    const int n = WideCharToMultiByte(CP_UTF8, 0, w, wlen, nullptr, 0, nullptr, nullptr);
    if (n <= 0) return {};
    std::string s(static_cast<std::size_t>((wlen == -1) ? n - 1 : n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w, wlen, s.data(), n, nullptr, nullptr);
    return s;
}

// Path completo del .exe dueño de un PID. "" si no se pudo resolver.
// Mismo patrón que process_scanner.cpp::get_process_path.
std::string get_process_path(DWORD pid) {
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!h) return {};

    wchar_t buf[MAX_PATH * 2];
    DWORD len = sizeof(buf) / sizeof(buf[0]);
    const BOOL ok = QueryFullProcessImageNameW(h, 0, buf, &len);
    CloseHandle(h);

    if (!ok || len == 0) return {};
    return wide_to_utf8(buf);
}

std::string basename_lc(const std::string& path) {
    const auto pos = path.find_last_of("\\/");
    return lower_copy(pos == std::string::npos ? path : path.substr(pos + 1));
}

// Aplicaciones cuyo título de ventana refleja CONTENIDO que el usuario abre, no
// el software en sí. Nunca se les lee el título.
//
// No pretende ser exhaustiva y no necesita serlo: por la regla (4) un dueño que
// falte aquí solo produce un hit report-only, nunca una sanción. Si aparece un
// navegador nuevo, el propio reporte trae su exe y basta con agregarlo.
bool is_content_surface(std::string_view exe_lc) {
    static const std::vector<std::string_view> kContentApps = {
        // Navegadores — el caso del incidente. El título lleva <document.title>,
        // controlado por cualquier web.
        "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe",
        "opera_gx.exe", "vivaldi.exe", "arc.exe", "chromium.exe", "iexplore.exe",
        "safari.exe", "librewolf.exe", "waterfox.exe", "zen.exe", "floorp.exe",
        "yandex.exe", "whale.exe", "maxthon.exe", "ucbrowser.exe",
        // Chat / redes — el título lleva el nombre del canal o del contacto.
        "discord.exe", "discordptb.exe", "discordcanary.exe", "slack.exe",
        "telegram.exe", "whatsapp.exe", "teams.exe", "ms-teams.exe", "signal.exe",
        "element.exe", "revolt.exe", "guilded.exe", "skype.exe",
        // Multimedia — el título lleva el nombre del archivo o del video.
        "vlc.exe", "mpv.exe", "mpc-hc.exe", "mpc-hc64.exe", "potplayermini64.exe",
        "spotify.exe", "wmplayer.exe", "musicbee.exe", "foobar2000.exe", "aimp.exe",
        // Editores / IDEs / ofimática — el título lleva el nombre del documento.
        "code.exe", "cursor.exe", "notepad.exe", "notepad++.exe",
        "sublime_text.exe", "atom.exe", "winword.exe", "excel.exe", "powerpnt.exe",
        "onenote.exe", "acrobat.exe", "acrord32.exe", "idea64.exe", "pycharm64.exe",
        "clion64.exe", "rider64.exe", "studio64.exe", "devenv.exe", "obsidian.exe",
        "notion.exe", "typora.exe", "wordpad.exe",
        // Terminales / shells — el título lleva el comando en ejecución.
        "windowsterminal.exe", "cmd.exe", "powershell.exe", "pwsh.exe",
        "conhost.exe", "mintty.exe", "alacritty.exe", "wezterm-gui.exe", "putty.exe",
        // Shell del sistema / gestores de archivos — el título es el nombre de
        // la carpeta o del archivo que el usuario abrió.
        "explorer.exe", "totalcmd.exe", "totalcmd64.exe", "7zfm.exe", "winrar.exe",
        // Streaming / captura — el título lleva el nombre de la escena.
        "obs64.exe", "obs32.exe", "xsplit.core.exe",
        // Tiendas / launchers de terceros — títulos con nombres de juegos.
        "steam.exe", "steamwebhelper.exe", "epicgameslauncher.exe",
        "battle.net.exe", "galaxyclient.exe", "itch.exe",
        // Nosotros mismos: el WebView del launcher y el propio Bigotes Anticheat.
        "ethernal-client.exe", "ethernal_guardian.exe", "bigotes_anticheat.exe",
        "msedgewebview2.exe",
    };
    for (const auto& a : kContentApps) {
        if (exe_lc == a) return true;
    }
    return false;
}

// Estado del scan compartido entre el callback de EnumWindows y el caller.
struct ScanCtx {
    std::vector<const Signature*> class_sigs;
    std::vector<const Signature*> title_sigs;
    std::vector<Detection>* hits = nullptr;
    DWORD jvm_pid = 0;          // ventana de confianza para títulos
    DWORD launcher_pid = 0;     // el WebView del launcher: nunca inspeccionar
    // Cache PID → (exe_lc, es_superficie_de_contenido) para no repetir
    // OpenProcess por cada ventana del mismo proceso (Chrome abre muchas).
    std::unordered_map<DWORD, std::pair<std::string, bool>>* proc_cache = nullptr;
};

BOOL CALLBACK enum_window_proc(HWND hwnd, LPARAM lparam) {
    auto* ctx = reinterpret_cast<ScanCtx*>(lparam);

    // Filtrar ventanas invisibles para no enumerar todo el chrome del shell.
    // Algunos overlays son TopMost no-Visible, pero los cheats que dependen de
    // overlay típicamente son visible-pero-transparente; sigue marcando.
    if (!IsWindowVisible(hwnd)) return TRUE;

    // ── Resolver el proceso dueño ANTES de tocar el título ──────────────────
    DWORD owner_pid = 0;
    GetWindowThreadProcessId(hwnd, &owner_pid);

    std::string owner_exe_lc;
    bool owner_is_content = false;
    bool owner_resolved = false;
    if (owner_pid != 0 && ctx->proc_cache != nullptr) {
        auto it = ctx->proc_cache->find(owner_pid);
        if (it == ctx->proc_cache->end()) {
            const std::string path = get_process_path(owner_pid);
            std::pair<std::string, bool> entry{ basename_lc(path), false };
            entry.second = !entry.first.empty() && is_content_surface(entry.first);
            it = ctx->proc_cache->emplace(owner_pid, std::move(entry)).first;
        }
        owner_exe_lc     = it->second.first;
        owner_is_content = it->second.second;
        owner_resolved   = !owner_exe_lc.empty();
    }

    // El WebView del launcher renderiza HTML nuestro (changelogs, noticias) que
    // puede mencionar nombres de cheats. Nunca se inspecciona.
    const bool owner_is_launcher = (ctx->launcher_pid != 0 && owner_pid == ctx->launcher_pid);

    wchar_t class_buf[256] = {};
    const int class_len = GetClassNameW(hwnd, class_buf, sizeof(class_buf) / sizeof(class_buf[0]));
    const std::string class_lc = (class_len > 0) ? lower_copy(wide_to_utf8(class_buf, class_len)) : std::string{};

    for (const auto* sp : ctx->class_sigs) {
        if (!class_lc.empty() && class_lc == sp->pattern) {
            Detection d;
            d.signature   = *sp;
            // La window class no es contenido (no la controla una web), así que
            // conserva su severity. Adjuntamos el exe dueño para que un admin
            // pueda distinguir un overlay de cheat de un programa cualquiera que
            // registrase esa clase a propósito para incriminar al usuario.
            d.evidence    = "class=" + class_lc + ";owner=" +
                            (owner_resolved ? owner_exe_lc : std::string("?")) +
                            ";pid=" + std::to_string(owner_pid);
            d.detected_at = std::chrono::system_clock::now();
            ctx->hits->push_back(std::move(d));
        }
    }

    if (ctx->title_sigs.empty()) return TRUE;

    // ── Reglas 1 y 2: sin dueño resuelto, o dueño que muestra contenido del
    // usuario → el título ni siquiera se lee.
    if (!owner_resolved || owner_is_content || owner_is_launcher) return TRUE;

    wchar_t title_buf[512] = {};
    const int title_len = GetWindowTextW(hwnd, title_buf, sizeof(title_buf) / sizeof(title_buf[0]));
    if (title_len <= 0) return TRUE;
    const std::string title_lc = lower_copy(wide_to_utf8(title_buf, title_len));
    if (title_lc.empty()) return TRUE;

    // Regla 3: solo la ventana de nuestra JVM permite sancionar por título.
    const bool trusted_surface = (ctx->jvm_pid != 0 && owner_pid == ctx->jvm_pid);

    for (const auto* sp : ctx->title_sigs) {
        const auto off = title_lc.find(sp->pattern);
        if (off == std::string::npos) continue;

        Detection d;
        d.signature = *sp;
        if (!trusted_surface) {
            // Regla 4: report-only. id = 0 impide sancionar Y evita que este hit
            // envenene la dedup por id del hit legítimo de la JVM.
            d.signature.id       = 0;
            d.signature.severity = TITLE_UNVERIFIED_SEVERITY;
        }
        // Evidencia minimizada: NUNCA el título. Solo nuestro propio patrón, el
        // exe dueño (filename, no el path — el path lleva C:\Users\<nombre>), y
        // dos números que le dan al admin el discriminador forense que importa:
        // un título de 7 chars que empieza en 0 es la ventana del cheat; uno de
        // 90 chars con el match a mitad es una cadena enterrada en contenido.
        d.evidence = "pattern=" + sp->pattern +
                     ";owner=" + owner_exe_lc +
                     ";pid=" + std::to_string(owner_pid) +
                     ";title_len=" + std::to_string(title_lc.size()) +
                     ";match_off=" + std::to_string(off) +
                     ";surface=" + (trusted_surface ? "jvm" : "unverified");
        d.detected_at = std::chrono::system_clock::now();
        ctx->hits->push_back(std::move(d));
    }

    return TRUE;
}

#endif // _WIN32

} // anonymous namespace

#if defined(_WIN32)

std::vector<Detection> scan_windows(const SignatureDb& db,
                                    std::uint32_t jvm_pid,
                                    std::uint32_t launcher_pid) {
    std::vector<Detection> hits;
    std::unordered_map<DWORD, std::pair<std::string, bool>> proc_cache;

    ScanCtx ctx;
    ctx.hits         = &hits;
    ctx.jvm_pid      = static_cast<DWORD>(jvm_pid);
    ctx.launcher_pid = static_cast<DWORD>(launcher_pid);
    ctx.proc_cache   = &proc_cache;

    for (const auto& s : db.entries()) {
        if (s.type == SignatureType::WindowClass) ctx.class_sigs.push_back(&s);
        else if (s.type == SignatureType::WindowTitle) ctx.title_sigs.push_back(&s);
    }

    if (ctx.class_sigs.empty() && ctx.title_sigs.empty()) {
        return hits;
    }

    if (!EnumWindows(&enum_window_proc, reinterpret_cast<LPARAM>(&ctx))) {
        ETH_WARN("anticheat: EnumWindows aborted (LastError=" << GetLastError() << ")");
    }
    return hits;
}

#else

std::vector<Detection> scan_windows(const SignatureDb& /*db*/,
                                    std::uint32_t /*jvm_pid*/,
                                    std::uint32_t /*launcher_pid*/) {
    return {};
}

#endif

} // namespace eth::security
