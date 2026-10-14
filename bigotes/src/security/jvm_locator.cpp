// jvm_locator: encuentra el proceso JVM hijo del launcher Tauri.
//
// Bigotes Anticheat es spawneado por el launcher como child. Luego el launcher
// spawnea el JVM como otro child suyo (sibling de Bigotes Anticheat). El árbol queda:
//
//   ethernal-client.exe (PID_L)        ← launcher Tauri
//     ├── ethernal_guardian.exe (PID_G)   ← nosotros
//     └── javaw.exe (PID_J)               ← el JVM target del scan
//
// Algoritmo:
//   1. Obtenemos nuestro PID y nuestro parent (=PID_L) con NtQueryInformationProcess.
//   2. Enumeramos procesos con Toolhelp32; tomamos los que sean hijos de PID_L
//      y cuyo exe sea java.exe / javaw.exe.
//   3. Si hay >1, devolvemos el más recientemente creado (start time).
//
// Race condition: cuando Bigotes Anticheat arranca, el JVM AÚN no existe (el launcher
// arranca Bigotes Anticheat PRIMERO para el handshake). El loop reintenta en cada
// round hasta encontrarlo. Es OK: durante esos primeros segundos no hay nada
// que escanear.

#include "eth/security/anticheat.hpp"
#include "eth/log.hpp"

#include <algorithm>
#include <cctype>
#include <vector>
#include <string>

#if defined(_WIN32)
  #include <windows.h>
  #include <tlhelp32.h>
  #include <psapi.h>
  #include <winternl.h>

  // PROCESS_BASIC_INFORMATION + NtQueryInformationProcess están declarados en
  // winternl.h pero el linkage no es trivial sin ntdll.lib. Resolvemos
  // dinámicamente para no depender de ntdll.lib en el link.
  using NtQueryInformationProcess_fn = NTSTATUS (NTAPI*)(
      HANDLE, PROCESSINFOCLASS, PVOID, ULONG, PULONG);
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

std::string lower_copy(std::string_view s) {
    std::string out(s);
    std::transform(out.begin(), out.end(), out.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return out;
}

NtQueryInformationProcess_fn resolve_nt_query() {
    static NtQueryInformationProcess_fn fn = []() -> NtQueryInformationProcess_fn {
        HMODULE h = GetModuleHandleW(L"ntdll.dll");
        if (!h) return nullptr;
        return reinterpret_cast<NtQueryInformationProcess_fn>(
            GetProcAddress(h, "NtQueryInformationProcess"));
    }();
    return fn;
}

std::uint32_t get_parent_pid() {
    auto fn = resolve_nt_query();
    if (!fn) return 0;

    PROCESS_BASIC_INFORMATION pbi{};
    ULONG ret_len = 0;
    NTSTATUS st = fn(GetCurrentProcess(), ProcessBasicInformation, &pbi, sizeof(pbi), &ret_len);
    if (st < 0) return 0;
    return static_cast<std::uint32_t>(reinterpret_cast<std::uintptr_t>(pbi.Reserved3));
    // Nota: PROCESS_BASIC_INFORMATION.Reserved3 corresponde a InheritedFromUniqueProcessId
    // en el layout real de NT; winternl.h lo oculta tras nombres reserved-N.
}

std::string get_process_path(DWORD pid) {
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!h) return {};
    wchar_t buf[MAX_PATH * 2];
    DWORD len = sizeof(buf) / sizeof(buf[0]);
    BOOL ok = QueryFullProcessImageNameW(h, 0, buf, &len);
    CloseHandle(h);
    if (!ok) return {};
    return wide_to_utf8(buf);
}

#endif // _WIN32

} // anonymous namespace

#if defined(_WIN32)

JvmTarget find_jvm_target() {
    JvmTarget t{};
    t.launcher_pid = get_parent_pid();
    if (t.launcher_pid == 0) {
        return t;
    }

    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return t;

    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    if (!Process32FirstW(snap, &pe)) { CloseHandle(snap); return t; }

    struct Candidate { DWORD pid; ULONGLONG ctime; std::string path; };
    std::vector<Candidate> candidates;

    do {
        if (pe.th32ParentProcessID != t.launcher_pid) continue;

        const std::string exe = lower_copy(wide_to_utf8(pe.szExeFile));
        if (exe != "java.exe" && exe != "javaw.exe") continue;

        // creation time para desambiguar si hay >1 candidato.
        HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pe.th32ProcessID);
        ULONGLONG ctime = 0;
        if (h) {
            FILETIME ft_create{}, ft_dummy{};
            if (GetProcessTimes(h, &ft_create, &ft_dummy, &ft_dummy, &ft_dummy)) {
                ULARGE_INTEGER u{};
                u.LowPart  = ft_create.dwLowDateTime;
                u.HighPart = ft_create.dwHighDateTime;
                ctime = u.QuadPart;
            }
            CloseHandle(h);
        }
        candidates.push_back({ pe.th32ProcessID, ctime, get_process_path(pe.th32ProcessID) });
    } while (Process32NextW(snap, &pe));

    CloseHandle(snap);

    if (candidates.empty()) return t;
    // El más reciente
    std::sort(candidates.begin(), candidates.end(),
              [](const Candidate& a, const Candidate& b) { return a.ctime > b.ctime; });

    t.pid      = candidates.front().pid;
    t.exe_path = candidates.front().path;
    return t;
}

#else  // Linux/macOS stub — phase 2

JvmTarget find_jvm_target() {
    return {};
}

#endif

} // namespace eth::security
