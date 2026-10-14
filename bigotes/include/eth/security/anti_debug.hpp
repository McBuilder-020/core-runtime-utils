// Anti-debug checks + helpers de hardening.
//
// Filosofía:
//   - Silencio total. Si detecta debugger NO loguea "debugger detectado" — eso
//     le da pista a un attacker para saber qué check pasó/falló. Solo
//     TerminateProcess() silencioso.
//   - Multi-método. Una sola API (IsDebuggerPresent) es trivial de hookear con
//     SetWindowsHookEx o IAT patching. Combinamos varias fuentes para que
//     un hook tenga que sabotearlas TODAS coherentemente.
//   - Sin falsos positivos en setups normales. NO checks contra VMs (la gente
//     que juega Minecraft en VM es legítima).
//
// Plataformas: Windows-only por ahora. En macOS/Linux es no-op (siempre OK).

#pragma once

namespace eth::security {

// Combinación de checks:
//   1. IsDebuggerPresent (API, hookeable)
//   2. PEB.BeingDebugged (lectura directa, harder to hide)
//   3. PEB.NtGlobalFlag check (debuggers setean ciertos flags en el heap)
//   4. CheckRemoteDebuggerPresent (detecta debuggers remotos vía DebugPort)
//   5. HW breakpoints (DR0-DR3 registers via GetThreadContext)
//
// Retorna true si CUALQUIERA detecta debugger. False si limpio.
[[nodiscard]] bool any_debugger_attached() noexcept;

// No-op a propósito desde 2026-10 (reducción de falsos positivos de antivirus): llamaba a
// NtSetInformationThread(ThreadHideFromDebugger) resuelta con GetProcAddress sobre ntdll.dll, un patrón de anti-análisis
// sin equivalente en la API estándar y un IOC heurístico común. Su valor real era marginal frente a any_debugger_attached(),
// que sigue intacta. Se mantiene la función (en vez de borrar la llamada) para no tocar más superficie de la necesaria.
void hide_thread_from_debugger() noexcept;

// Terminate inmediato sin cleanup. Usado cuando detectamos manipulation:
// no queremos correr destructors (que podrían leakear state interesante a
// debuggers) ni dar tiempo al attacker a hacer nada más. Equivalente a
// TerminateProcess(GetCurrentProcess(), exit_code) en Windows.
[[noreturn]] void abort_silently(int exit_code = 0xDEADC0DE) noexcept;

// Conveniencia: corre checks; si detecta debugger, hide+abort.
void enforce_no_debugger() noexcept;

} // namespace eth::security
