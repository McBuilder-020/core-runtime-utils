#include "eth/security/anti_debug.hpp"

#include <cstdlib>  // std::_Exit (no llamado por handlers atexit) — needed en non-MSVC

#if defined(_WIN32)
  #include <windows.h>
  #include <winternl.h>
  #include <intrin.h>
#endif

namespace eth::security {

#if defined(_WIN32)

namespace {

// Acceso al PEB sin ir por la API IsDebuggerPresent (que es hookeable).
// En x64 Windows: TEB en gs:[0x30], PEB en TEB+0x60.
inline PPEB current_peb() noexcept {
    #if defined(_M_X64) || defined(__x86_64__)
        return reinterpret_cast<PPEB>(__readgsqword(0x60));
    #elif defined(_M_IX86) || defined(__i386__)
        return reinterpret_cast<PPEB>(__readfsdword(0x30));
    #else
        // Fallback: NtCurrentTeb() → ->ProcessEnvironmentBlock.
        return NtCurrentTeb()->ProcessEnvironmentBlock;
    #endif
}

// PEB.NtGlobalFlag offset varía por arquitectura. En x64 = 0xBC.
// Si CUALQUIERA de FLG_HEAP_ENABLE_TAIL_CHECK | FLG_HEAP_ENABLE_FREE_CHECK |
// FLG_HEAP_VALIDATE_PARAMETERS está set, hay un debugger (probablemente).
inline bool nt_global_flag_suggests_debugger() noexcept {
    PPEB peb = current_peb();
    if (!peb) return false;
    #if defined(_M_X64) || defined(__x86_64__)
        const auto flag = *reinterpret_cast<const ULONG*>(reinterpret_cast<const BYTE*>(peb) + 0xBC);
    #else
        const auto flag = *reinterpret_cast<const ULONG*>(reinterpret_cast<const BYTE*>(peb) + 0x68);
    #endif
    constexpr ULONG kDebugFlags = 0x70u; // tail check + free check + validate params
    return (flag & kDebugFlags) != 0;
}

// HW breakpoints viven en los registers DR0-DR3 del thread context. Si CUAL-
// QUIERA está non-zero, hay un breakpoint activo.
inline bool hardware_breakpoints_set() noexcept {
    CONTEXT ctx{};
    ctx.ContextFlags = CONTEXT_DEBUG_REGISTERS;
    if (!GetThreadContext(GetCurrentThread(), &ctx)) return false;
    return (ctx.Dr0 | ctx.Dr1 | ctx.Dr2 | ctx.Dr3) != 0;
}

inline bool remote_debugger_attached() noexcept {
    BOOL present = FALSE;
    if (!CheckRemoteDebuggerPresent(GetCurrentProcess(), &present)) return false;
    return present == TRUE;
}

} // anonymous namespace

bool any_debugger_attached() noexcept {
    // Orden: del más barato al más caro. Si uno tira true, corto-circuito.
    if (IsDebuggerPresent()) return true;

    if (PPEB peb = current_peb(); peb && peb->BeingDebugged) return true;

    if (nt_global_flag_suggests_debugger()) return true;

    if (remote_debugger_attached()) return true;

    if (hardware_breakpoints_set()) return true;

    return false;
}

void hide_thread_from_debugger() noexcept {
    // Reducción de falsos positivos de antivirus (2026-10): esto llamaba a NtSetInformationThread(ThreadHideFromDebugger)
    // resuelta en caliente con GetProcAddress sobre ntdll.dll — un patrón sin equivalente en la API estándar (no hay un
    // "IsDebuggerPresent inverso") y uno de los IOCs heurísticos más comunes para anti-análisis/malware: resolver por
    // nombre funciones Nt* no documentadas es exactamente lo que buscan los motores de varios antivirus. Su valor real
    // era marginal (solo oculta UN thread de ciertas APIs de depuración; any_debugger_attached() ya cubre la detección
    // real con IsDebuggerPresent + CheckRemoteDebuggerPresent + PEB.BeingDebugged + NtGlobalFlag + hardware breakpoints,
    // que siguen intactos). No-op a propósito.
}

[[noreturn]] void abort_silently(int exit_code) noexcept {
    // TerminateProcess no corre destructors ni atexit handlers — exactamente
    // lo que queremos para no dar al attacker oportunidad de interceptar
    // ningún cleanup.
    TerminateProcess(GetCurrentProcess(), static_cast<UINT>(exit_code));
    // Por si TerminateProcess fallara (no debería pero…), forzamos exit duro.
    ExitProcess(static_cast<UINT>(exit_code));
}

#else // !_WIN32

// macOS/Linux: no-op por ahora. F2: PtraceCheck/ptrace(PT_DENY_ATTACH).

bool any_debugger_attached() noexcept { return false; }
void hide_thread_from_debugger() noexcept {}

[[noreturn]] void abort_silently(int exit_code) noexcept {
    std::_Exit(exit_code);
}

#endif

void enforce_no_debugger() noexcept {
    hide_thread_from_debugger();
    if (any_debugger_attached()) {
        abort_silently();
    }
}

} // namespace eth::security
