// jvm_threads_scanner: detecta inyección observando los HILOS de la JVM.
//
// Cubre dos cosas que ni el handle scanner ni el module scanner ven de forma
// fiable:
//
//   A) Inyección NATIVA de hilo remoto. Un CreateRemoteThread sobre shellcode o
//      una DLL mapeada a mano (reflective/manual map) arranca un hilo cuya
//      "start address" cae en memoria NO respaldada por una imagen (MEM_PRIVATE
//      o MEM_MAPPED no-imagen, committed + ejecutable). Un hilo legítimo de la
//      JVM SIEMPRE arranca dentro de un módulo (jvm.dll, java.dll, ntdll,
//      kernel32…), así que un start en memoria privada ejecutable es anómalo.
//      — La inyección por LoadLibrary clásica deja la DLL como MEM_IMAGE y la
//        pilla `scan_jvm_modules`; acá NO la duplicamos. Esto es complementario:
//        cubre el caso que el module scanner no puede ver (sin entry de módulo).
//      — Heurística → señal id=0, report-only (software legítimo —overlays,
//        RTSS, AV— rara vez, pero puede, crear hilos raros).
//
//   B) Attach Java puro (el vector "Doomsday"). Cuando alguien hace
//      VirtualMachine.attach(pid)+loadAgent, HotSpot arranca de forma perezosa
//      un hilo llamado "Attach Listener" que persiste toda la vida de la JVM.
//      Una Minecraft normal NUNCA lo tiene; con -XX:+DisableAttachMechanism
//      puesto, su mera presencia es manipulación. El nombre del hilo es legible
//      cross-process vía GetThreadDescription (HotSpot lo setea con
//      SetThreadDescription en Win10+ / Java 21). Persistente → timing-
//      independiente, a diferencia del handle del attach (que vive ms).
//      — ALTA confianza → id reservado (SIG_ID_ATTACH_LISTENER), enforce.
//
// Coste: O(#hilos de la JVM) (decenas). Una pasada toma <5 ms.

#include "eth/security/anticheat.hpp"
#include "eth/log.hpp"

#include <cstdio>
#include <string>
#include <vector>

#if defined(_WIN32)
  #include <windows.h>
  #include <tlhelp32.h>
  #include <winternl.h>

  // ThreadQuerySetWin32StartAddress no está en el enum público de winternl.h.
  #ifndef ThreadQuerySetWin32StartAddress
    #define ThreadQuerySetWin32StartAddress static_cast<THREADINFOCLASS>(9)
  #endif

  using NtQueryInformationThread_fn = NTSTATUS (NTAPI*)(
      HANDLE, THREADINFOCLASS, PVOID, ULONG, PULONG);

  // GetThreadDescription existe desde Win10 1607 pero puede no estar en SDKs
  // viejos; lo resolvemos dinámicamente para no romper el link.
  using GetThreadDescription_fn = HRESULT (WINAPI*)(HANDLE, PWSTR*);
#endif

namespace eth::security {

namespace {

#if defined(_WIN32)

std::string wide_to_utf8(const wchar_t* w) {
    if (!w || !*w) return {};
    const int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
    if (n <= 1) return {};
    std::string s(static_cast<std::size_t>(n - 1), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w, -1, s.data(), n, nullptr, nullptr);
    return s;
}

NtQueryInformationThread_fn resolve_nt_query_thread() {
    static NtQueryInformationThread_fn fn = []() -> NtQueryInformationThread_fn {
        HMODULE h = GetModuleHandleW(L"ntdll.dll");
        if (!h) return nullptr;
        return reinterpret_cast<NtQueryInformationThread_fn>(
            GetProcAddress(h, "NtQueryInformationThread"));
    }();
    return fn;
}

GetThreadDescription_fn resolve_get_thread_desc() {
    static GetThreadDescription_fn fn = []() -> GetThreadDescription_fn {
        // GetThreadDescription vive en kernelbase.dll; kernel32 la reexporta en
        // Win10+. Probamos kernel32 (siempre cargado) y caemos a kernelbase.
        HMODULE h = GetModuleHandleW(L"kernel32.dll");
        if (h) {
            if (auto p = GetProcAddress(h, "GetThreadDescription"))
                return reinterpret_cast<GetThreadDescription_fn>(p);
        }
        h = GetModuleHandleW(L"kernelbase.dll");
        if (h) {
            if (auto p = GetProcAddress(h, "GetThreadDescription"))
                return reinterpret_cast<GetThreadDescription_fn>(p);
        }
        return nullptr;
    }();
    return fn;
}

std::string hex_ptr(const void* p) {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "0x%llX",
                  static_cast<unsigned long long>(reinterpret_cast<std::uintptr_t>(p)));
    return std::string(buf);
}

// Lee la start address Win32 de un hilo. nullptr si no se pudo.
void* thread_start_address(HANDLE thread) {
    auto fn = resolve_nt_query_thread();
    if (!fn) return nullptr;
    void* addr = nullptr;
    ULONG ret_len = 0;
    NTSTATUS st = fn(thread, ThreadQuerySetWin32StartAddress,
                     &addr, sizeof(addr), &ret_len);
    if (st < 0) return nullptr;
    return addr;
}

// Lee el nombre (description) de un hilo. "" si no tiene o no se pudo.
std::string thread_description(HANDLE thread) {
    auto fn = resolve_get_thread_desc();
    if (!fn) return {};
    PWSTR desc = nullptr;
    if (FAILED(fn(thread, &desc)) || !desc) return {};
    std::string out = wide_to_utf8(desc);
    LocalFree(desc);
    return out;
}

// true si la dirección, dentro del proceso `proc`, cae en una región committed,
// ejecutable y NO respaldada por una imagen (módulo). Eso es shellcode / DLL
// mapeada a mano: un start address de hilo así = inyección nativa.
bool start_addr_is_unbacked_exec(HANDLE proc, void* addr) {
    if (!addr) return false;
    MEMORY_BASIC_INFORMATION mbi{};
    if (VirtualQueryEx(proc, addr, &mbi, sizeof(mbi)) != sizeof(mbi)) return false;
    if (mbi.State != MEM_COMMIT) return false;
    // MEM_IMAGE = respaldado por un módulo en disco (legítimo, o DLL inyectada
    // por LoadLibrary que `scan_jvm_modules` ya cubre). Solo nos interesa lo que
    // NO es imagen.
    if (mbi.Type == MEM_IMAGE) return false;
    const DWORD exec_mask = PAGE_EXECUTE | PAGE_EXECUTE_READ
                          | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY;
    return (mbi.Protect & exec_mask) != 0;
}

#endif // _WIN32

} // anonymous namespace

#if defined(_WIN32)

std::vector<Detection> scan_jvm_threads(const JvmTarget& target) {
    std::vector<Detection> hits;
    if (target.pid == 0) return hits;

    HANDLE proc = OpenProcess(PROCESS_QUERY_INFORMATION, FALSE, target.pid);
    if (!proc) return hits;

    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
    if (snap == INVALID_HANDLE_VALUE) {
        CloseHandle(proc);
        return hits;
    }

    THREADENTRY32 te{};
    te.dwSize = sizeof(te);
    if (!Thread32First(snap, &te)) {
        CloseHandle(snap);
        CloseHandle(proc);
        return hits;
    }

    bool attach_listener_seen = false;

    do {
        // THREADENTRY32 trae más campos de los que dwSize cubre en algunas
        // versiones; validar que el campo que usamos está presente.
        if (te.dwSize < FIELD_OFFSET(THREADENTRY32, th32OwnerProcessID) + sizeof(DWORD)) {
            continue;
        }
        if (te.th32OwnerProcessID != target.pid) continue;

        HANDLE thread = OpenThread(THREAD_QUERY_INFORMATION, FALSE, te.th32ThreadID);
        if (!thread) continue;

        // (B) Nombre del hilo → "Attach Listener" = alguien hizo attach.
        if (!attach_listener_seen) {
            const std::string name = thread_description(thread);
            if (name == "Attach Listener") {
                attach_listener_seen = true;

                Signature s{};
                s.id         = SIG_ID_ATTACH_LISTENER;
                s.type       = SignatureType::JvmAttachListener;
                s.pattern    = "attach-listener";
                s.cheat_name = "JVM Attach injection";
                s.severity   = 5;

                Detection d;
                d.signature   = std::move(s);
                d.evidence    = "jvm_pid=" + std::to_string(target.pid)
                              + " thread=" + std::to_string(te.th32ThreadID)
                              + " name=Attach Listener";
                d.detected_at = std::chrono::system_clock::now();
                hits.push_back(std::move(d));
            }
        }

        // (A) Start address no respaldada por imagen = inyección nativa.
        void* start = thread_start_address(thread);
        if (start_addr_is_unbacked_exec(proc, start)) {
            Signature s{};
            s.id         = 0;  // heurística → report-only
            s.type       = SignatureType::JvmThreadInject;
            s.pattern    = hex_ptr(start);
            s.cheat_name = "JVM injected thread";
            s.severity   = 5;

            Detection d;
            d.signature   = std::move(s);
            d.evidence    = "jvm_pid=" + std::to_string(target.pid)
                          + " thread=" + std::to_string(te.th32ThreadID)
                          + " start=" + hex_ptr(start) + " (unbacked exec)";
            d.detected_at = std::chrono::system_clock::now();
            hits.push_back(std::move(d));
        }

        CloseHandle(thread);
    } while (Thread32Next(snap, &te));

    CloseHandle(snap);
    CloseHandle(proc);
    return hits;
}

#else  // Linux/macOS stub

std::vector<Detection> scan_jvm_threads(const JvmTarget& /*target*/) {
    return {};
}

#endif

} // namespace eth::security
