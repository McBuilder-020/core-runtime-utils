// Anti-cheat module — detección de injectores externos al JVM de Minecraft
// (Vape, Wurst external, Sigma loader, LiquidBounce launcher, etc.).
//
// Filosofía:
//   - Igual que anti_debug: silencio total. Detectar → reportar → abortar.
//     Nunca decirle al user/attacker qué check falló.
//   - Signature-based, no heurística. La lista vive en el API
//     (GET /api/anticheat/signatures) + bootstrap embebido como fallback.
//   - Polling cada 5s en thread separado. Bloquear el IPC de Bigotes Anticheat con un
//     scan caro sería DoS contra el loader.
//   - Reporte fire-and-forget al API; abort local no bloquea la red.
//
// Plataformas: Windows-only en F1. Linux/macOS sigue compilando pero los
// scanners retornan vacío (stub).

#pragma once

#include <chrono>
#include <cstdint>
#include <memory>
#include <string>
#include <thread>
#include <vector>

namespace eth::security {

// ─────────────────────────────────────────────────────────────────────────────
// Signature: una pista de cheat conocido. Múltiples tipos para cubrir distintas
// formas de injection (process renombrado, overlay window, módulo .dll).
// ─────────────────────────────────────────────────────────────────────────────
enum class SignatureType : std::uint8_t {
    // Match exacto (case-insensitive) o substring contra el filename del .exe
    // del proceso. Ej. "vape.exe", "novoline" (matchea novoline-launcher.exe).
    ProcessName = 0,

    // Substring case-insensitive contra el path completo del binario del proceso.
    // Útil cuando el cheat se entrega con paths característicos sin importar el
    // filename. Ej. "\\AppData\\Roaming\\Vape\\".
    ProcessPath = 1,

    // Match exacto contra la window class. EnumWindows + GetClassName. Las
    // ventanas overlay de cheats suelen usar nombres característicos:
    // "VAPE", "Doomsday_overlay", "LBNG-overlay".
    WindowClass = 2,

    // Substring case-insensitive contra el window title.
    WindowTitle = 3,

    // Substring contra el nombre de un módulo cargado en el JVM del Minecraft.
    // EnumProcessModulesEx. Ej. "weave-loader.dll", "agent.dll". Si el módulo
    // está fuera de paths confiables (System32, JDK, MC dir), se reporta como
    // signature sintética `__unknown_jvm_module__` (no necesita estar en DB).
    JvmModuleName = 4,

    // Pseudo-tipo emitido por el handle scanner cuando un proceso externo abre
    // un handle peligroso (VM_WRITE/CREATE_THREAD/VM_OPERATION) al JVM. La
    // signature es sintética — no se matchea desde DB, se genera al detectar.
    // Pattern lleva el nombre del proceso owner del handle.
    JvmHandleInject = 5,

    // Pseudo-tipo emitido cuando el JVM tiene un módulo cargado fuera de los
    // paths confiables. Pattern lleva el filename del módulo.
    JvmUnknownModule = 6,

    // Pseudo-tipo emitido por el thread scanner cuando un hilo de la JVM arranca
    // en una dirección NO respaldada por un módulo de imagen (MEM_PRIVATE /
    // MEM_MAPPED no-imagen) o en una DLL fuera de la allowlist. Señal de
    // inyección NATIVA de hilo remoto (CreateRemoteThread + shellcode / DLL
    // mapeada a mano). Heurística — id=0, report-only (FP con overlays/RTSS/AV
    // que crean hilos legítimos). Pattern = dirección de arranque + región.
    JvmThreadInject = 7,

    // Emitido cuando la JVM del juego tiene un hilo llamado "Attach Listener".
    // HotSpot solo arranca ese hilo cuando ALGUIEN hace attach vía la Attach API
    // (VirtualMachine.attach + loadAgent) — el vector "Doomsday". Una Minecraft
    // normal nunca lo tiene, y con -XX:+DisableAttachMechanism puesto su mera
    // presencia es manipulación. ALTA confianza → id reservado, enforce.
    JvmAttachListener = 8,

    // Emitido cuando existe un java(w).exe ajeno a nuestro árbol (no es el JVM
    // target ni hijo del launcher) con attach.dll cargado: el proveedor nativo
    // de la Attach API vive en el proceso ATACANTE, no en una JVM normal.
    // REPORT-ONLY (id=0): el scan es global a todo el sistema, así que un IDE
    // Java legítimo abierto mientras se juega (IntelliJ/Eclipse/etc, que usan la
    // Attach API + JNA) dispara la señal. Banear por eso castigaría a devs. Sirve
    // como telemetría; el enforce real lo da JvmAttachListener sobre NUESTRA JVM.
    // Pattern = nombre del proceso atacante.
    JvmAttachInjector = 9,
};

// ID sintético reservado para la ÚNICA señal de attach que hace enforce:
// JvmAttachListener (hilo "Attach Listener" en nuestra JVM). Va fuera del rango
// AUTO_INCREMENT real de cheat_signatures (server-side) para no colisionar; el
// server siembra esa fila con id explícito. Tener id != 0 es lo que la habilita
// a banear (POST /report exige signature_id) y a matar Minecraft (el gate de
// anticheat_loop exige id != 0). Es FP-safe en producción: la JVM del juego se
// lanza con -XX:+DisableAttachMechanism, así que el hilo solo puede aparecer si
// hubo un attach real (manipulación). Las demás señales (JvmThreadInject,
// JvmAttachInjector, JvmHandleInject, JvmUnknownModule) van con id=0 → report-only.
constexpr std::uint64_t SIG_ID_ATTACH_LISTENER = 900001;

struct Signature {
    std::uint64_t id;          // ID server-side para tracking de bans
    SignatureType type;
    std::string pattern;       // valor a comparar (lowercased al cargar)
    std::string cheat_name;    // p.ej. "Vape Lite", "Wurst External"
    std::uint8_t severity;     // 1 = sospechoso (solo report), 5 = ban inmediato
};

// ─────────────────────────────────────────────────────────────────────────────
// Detection: un hit positivo. Se manda al API y motiva el abort_silently().
// ─────────────────────────────────────────────────────────────────────────────
struct Detection {
    Signature signature;
    std::string evidence;      // PID, HWND, path, depende del tipo
    std::chrono::system_clock::time_point detected_at;
};

// ─────────────────────────────────────────────────────────────────────────────
// SignatureDb: carga + acceso a la lista de signatures activas.
// ─────────────────────────────────────────────────────────────────────────────
class SignatureDb {
public:
    SignatureDb();

    // Reemplaza la DB con el bootstrap embebido (Top 10 + variantes de Vape).
    // Idempotente.
    void load_bootstrap();

    // Reemplaza la DB con el JSON crudo del endpoint /api/anticheat/signatures.
    // Si el parse falla mantiene la DB anterior y retorna false.
    [[nodiscard]] bool load_from_json(std::string_view json_text);

    [[nodiscard]] std::size_t size() const noexcept { return entries_.size(); }
    [[nodiscard]] const std::vector<Signature>& entries() const noexcept { return entries_; }

private:
    std::vector<Signature> entries_;
};

// ─────────────────────────────────────────────────────────────────────────────
// Scanners — cada uno consulta el OS y retorna las Detection que matchee.
// Implementaciones platform-specific en process_scanner.cpp / window_scanner.cpp.
// ─────────────────────────────────────────────────────────────────────────────
[[nodiscard]] std::vector<Detection> scan_processes(const SignatureDb& db);

// Escanea ventanas top-level. Necesita el PID de la JVM y el del launcher:
// el título de una ventana es CONTENIDO del usuario salvo en la ventana del
// propio Minecraft, así que solo ahí puede sancionar. En cualquier otro proceso
// el hit sale report-only (id = 0, severity mínima). Ver la cabecera de
// window_scanner.cpp para el incidente que motivó esta política.
// Pasar 0 en cualquiera de los dos degrada al lado seguro (todo report-only).
[[nodiscard]] std::vector<Detection> scan_windows(const SignatureDb& db,
                                                  std::uint32_t jvm_pid,
                                                  std::uint32_t launcher_pid);

// ─────────────────────────────────────────────────────────────────────────────
// JvmTarget — info del proceso JVM hijo del launcher. Se resuelve una vez al
// arrancar el scan. PID = 0 significa "no encontrado todavía"; los scanners
// JVM retornan vacío en ese caso (sin error).
// ─────────────────────────────────────────────────────────────────────────────
struct JvmTarget {
    std::uint32_t pid = 0;
    std::string   exe_path;     // path completo del javaw.exe / java.exe
    std::uint32_t launcher_pid = 0;  // parent PID (launcher Tauri)
};

// Localiza el JVM child del launcher. Bigotes Anticheat conoce su parent (el launcher
// Tauri); de ahí busca un proceso hijo cuyo .exe filename sea java(w).exe.
[[nodiscard]] JvmTarget find_jvm_target();

// Detecta handles peligrosos a target.pid abiertos por procesos externos.
[[nodiscard]] std::vector<Detection> scan_jvm_handles(const JvmTarget& target);

// Detecta DLLs cargadas en target.pid cuyo path no está en la allowlist
// (System32, JDK runtime, dir de Minecraft).
[[nodiscard]] std::vector<Detection> scan_jvm_modules(const JvmTarget& target);

// Detecta inyección vía hilos en target.pid:
//   - hilos cuya start address no está respaldada por un módulo de imagen, o
//     cae en una DLL fuera de la allowlist → inyección NATIVA (id=0, report).
//   - presencia del hilo "Attach Listener" → attach Java puro (id reservado,
//     enforce); el vector "Doomsday".
[[nodiscard]] std::vector<Detection> scan_jvm_threads(const JvmTarget& target);

// ─────────────────────────────────────────────────────────────────────────────
// Anti-cheat loop — corre en thread separado. Cada `interval_sec`:
//   1. scan_processes + scan_windows
//   2. Por cada Detection: POST a `/api/anticheat/report` (sin bloquear si red caída)
//   3. Si severity ≥ 5: abort_silently()
// El loop se inicia con `start_anticheat_thread()` y se detiene cuando el proceso
// termina (no hay shutdown limpio — silent abort por diseño).
// ─────────────────────────────────────────────────────────────────────────────
struct AntiCheatConfig {
    std::string api_base_url;        // ej. "https://api.ethernalstudios.com"
    std::string user_uuid;           // UUID Mojang del user logueado
    std::string session_token;       // bearer MC token para auth de /report
    std::chrono::seconds interval{ 5 };
    bool enforce_bans = true;        // si false, solo reporta (modo dev)
};

void start_anticheat_thread(AntiCheatConfig cfg);

} // namespace eth::security
