// jvm_handle_scanner: detecta procesos externos con handles peligrosos al JVM.
//
// Filosofía: cualquier proceso que tenga un handle al JVM con permisos
// `PROCESS_VM_WRITE | PROCESS_VM_OPERATION | PROCESS_CREATE_THREAD` es
// candidato a inyectar shellcode/DLL. Filtramos:
//   - allowlist de procesos legítimos (el launcher, el guardian, csrss, los
//     servicios de Windows que necesariamente tienen handles a todos los
//     procesos del session)
//   - handles del JVM a sí mismo (CurrentProcess)
//
// Algoritmo:
//   1. NtQuerySystemInformation(SystemExtendedHandleInformation = 64) →
//      lista TODOS los handles del sistema con (UniqueProcessId, HandleValue,
//      GrantedAccess, ObjectTypeIndex).
//   2. Por cada handle:
//      a. Si el owner es el JVM mismo → skip
//      b. Si el owner está en la allowlist → skip
//      c. Si GrantedAccess no tiene bits peligrosos → skip
//      d. Abrir el owner con PROCESS_DUP_HANDLE
//      e. DuplicateHandle a este proceso
//      f. GetProcessId(local_handle) → si == jvm.pid → ¡HIT!
//
// El paso (e) es lo que mete latencia: ~10-100 µs por handle. Filtrando por
// permisos peligrosos antes, evitamos duplicar la mayoría. En la práctica el
// scan completo toma <50 ms.

#include "eth/security/anticheat.hpp"
#include "eth/log.hpp"

#include <algorithm>
#include <cctype>
#include <set>
#include <string>
#include <vector>

#if defined(_WIN32)
  #include <windows.h>
  #include <psapi.h>
  #include <tlhelp32.h>
  #include <winternl.h>

  // SystemExtendedHandleInformation no está expuesto en winternl.h público.
  // Constante documentada en MSDN/leaked headers.
  #ifndef SystemExtendedHandleInformation
    #define SystemExtendedHandleInformation static_cast<SYSTEM_INFORMATION_CLASS>(64)
  #endif

  // Permisos peligrosos que NECESITA un inyector. Si el handle no tiene
  // NINGUNO de estos, no puede inyectar — skip.
  constexpr DWORD DANGEROUS_ACCESS =
      PROCESS_VM_WRITE        // WriteProcessMemory
    | PROCESS_VM_OPERATION    // VirtualAllocEx, VirtualProtectEx
    | PROCESS_CREATE_THREAD;  // CreateRemoteThread

  struct SYSTEM_HANDLE_TABLE_ENTRY_INFO_EX {
      PVOID     Object;
      ULONG_PTR UniqueProcessId;
      ULONG_PTR HandleValue;
      ULONG     GrantedAccess;
      USHORT    CreatorBackTraceIndex;
      USHORT    ObjectTypeIndex;
      ULONG     HandleAttributes;
      ULONG     Reserved;
  };

  struct SYSTEM_HANDLE_INFORMATION_EX {
      ULONG_PTR NumberOfHandles;
      ULONG_PTR Reserved;
      SYSTEM_HANDLE_TABLE_ENTRY_INFO_EX Handles[1];
  };

  using NtQuerySystemInformation_fn = NTSTATUS (NTAPI*)(
      SYSTEM_INFORMATION_CLASS, PVOID, ULONG, PULONG);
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

NtQuerySystemInformation_fn resolve_nt_query_sys() {
    static NtQuerySystemInformation_fn fn = []() -> NtQuerySystemInformation_fn {
        HMODULE h = GetModuleHandleW(L"ntdll.dll");
        if (!h) return nullptr;
        return reinterpret_cast<NtQuerySystemInformation_fn>(
            GetProcAddress(h, "NtQuerySystemInformation"));
    }();
    return fn;
}

std::string process_name_for(DWORD pid) {
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!h) return {};
    wchar_t buf[MAX_PATH * 2];
    DWORD len = sizeof(buf) / sizeof(buf[0]);
    BOOL ok = QueryFullProcessImageNameW(h, 0, buf, &len);
    CloseHandle(h);
    if (!ok) return {};
    const std::string path = wide_to_utf8(buf);
    const auto slash = path.find_last_of("\\/");
    return (slash == std::string::npos) ? path : path.substr(slash + 1);
}

// Procesos que LEGITIMAMENTE tienen handles a otros con permisos altos.
// Si entra acá un nombre del sistema, lo asumimos benigno.
bool is_owner_allowlisted(std::string_view exe_name_lc, DWORD owner_pid,
                          DWORD self_pid, DWORD launcher_pid, DWORD jvm_pid) {
    if (owner_pid == self_pid || owner_pid == launcher_pid || owner_pid == jvm_pid) return true;
    if (owner_pid == 0 || owner_pid == 4 /* System */) return true;

    static const std::set<std::string> ALLOW = {
        "csrss.exe",
        "smss.exe",
        "wininit.exe",
        "winlogon.exe",
        "services.exe",
        "lsass.exe",
        "svchost.exe",
        "system",
        "dwm.exe",
        "conhost.exe",
        "explorer.exe",       // El shell del user — abre handles a procesos hijo
        "taskmgr.exe",        // Task Manager — handles legítimos
        "perfmon.exe",
        "msmpeng.exe",        // Windows Defender
        "wmiprvse.exe",       // WMI
        "searchindexer.exe",
        "audiodg.exe",
        "fontdrvhost.exe",
    };
    return ALLOW.count(std::string(exe_name_lc)) > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Detección del PROCESO atacante de un attach (vector "Doomsday").
//
// El handle peligroso del attach vive milisegundos → casi nunca lo pillamos en
// el muestreo. Pero el proceso inyector es un java(w).exe que carga `attach.dll`
// (el proveedor nativo de la HotSpot Attach API) y persiste mientras la app del
// inyector siga abierta. Una JVM normal (la nuestra, la del juego) NO carga
// attach.dll: ese módulo aparece en el lado ATACANTE, no en el attachee. Así que
// "un java ajeno a nuestro árbol con attach.dll cargado" = inyector de attach.
//
// REPORT-ONLY (id=0): este scan es GLOBAL a todo el sistema y un IDE Java
// legítimo abierto mientras se juega (IntelliJ/Eclipse/Antigravity, que usan la
// Attach API + JNA) tiene attach.dll cargado → dispararía la señal. Banear por
// eso castigaría a devs/modders. Queda como telemetría; el enforce del vector
// attach lo da scan_jvm_threads vía el hilo "Attach Listener" sobre NUESTRA JVM,
// que es FP-safe gracias a -XX:+DisableAttachMechanism.
// ─────────────────────────────────────────────────────────────────────────────
bool process_has_attach_dll(DWORD pid) {
    HANDLE h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, FALSE, pid);
    if (!h) return false;

    HMODULE mods[1024];
    DWORD needed = 0;
    bool found = false;
    if (EnumProcessModulesEx(h, mods, sizeof(mods), &needed, LIST_MODULES_ALL)) {
        const std::size_t n = std::min<std::size_t>(
            needed / sizeof(HMODULE), sizeof(mods) / sizeof(mods[0]));
        for (std::size_t i = 0; i < n && !found; ++i) {
            wchar_t name[MAX_PATH];
            if (GetModuleBaseNameW(h, mods[i], name, MAX_PATH)) {
                if (lower_copy(wide_to_utf8(name)) == "attach.dll") found = true;
            }
        }
    }
    CloseHandle(h);
    return found;
}

void append_attach_injectors(const JvmTarget& target, std::vector<Detection>& hits) {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return;

    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    if (!Process32FirstW(snap, &pe)) { CloseHandle(snap); return; }

    const DWORD self_pid = GetCurrentProcessId();
    std::set<DWORD> reported;

    do {
        const DWORD pid = pe.th32ProcessID;
        if (pid == target.pid || pid == self_pid || pid == target.launcher_pid) continue;

        const std::string exe = lower_copy(wide_to_utf8(pe.szExeFile));
        if (exe != "java.exe" && exe != "javaw.exe") continue;

        // Excluir java hijos de NUESTRO launcher (no deberían existir aparte del
        // target, pero por robustez ante relanzamientos).
        if (pe.th32ParentProcessID == target.launcher_pid) continue;
        if (reported.count(pid)) continue;

        if (!process_has_attach_dll(pid)) continue;

        Signature s{};
        s.id         = 0;  // report-only (FP con IDEs Java legítimos — ver arriba)
        s.type       = SignatureType::JvmAttachInjector;
        s.pattern    = exe;
        s.cheat_name = "JVM Attach injector";
        s.severity   = 5;

        Detection d;
        d.signature   = std::move(s);
        d.evidence    = "injector_pid=" + std::to_string(pid) + " name=" + exe
                      + " has=attach.dll jvm_pid=" + std::to_string(target.pid);
        d.detected_at = std::chrono::system_clock::now();
        hits.push_back(std::move(d));
        reported.insert(pid);
    } while (Process32NextW(snap, &pe));

    CloseHandle(snap);
}

#endif // _WIN32

} // anonymous namespace

#if defined(_WIN32)

std::vector<Detection> scan_jvm_handles(const JvmTarget& target) {
    std::vector<Detection> hits;
    if (target.pid == 0) return hits;

    // Detección del proceso inyector de attach (timing-independiente). Corre
    // siempre, aunque la enumeración de handles de abajo falle por permisos.
    append_attach_injectors(target, hits);

    auto fn = resolve_nt_query_sys();
    if (!fn) return hits;

    // Buffer dinámico — el tamaño total depende de cuántos handles existan.
    // Empezamos con 1 MiB y crecemos si NtQuery devuelve STATUS_INFO_LENGTH_MISMATCH.
    std::vector<std::uint8_t> buffer(1u << 20);
    ULONG required = 0;
    NTSTATUS st = 0;
    for (int i = 0; i < 6; ++i) {
        st = fn(SystemExtendedHandleInformation,
                buffer.data(), static_cast<ULONG>(buffer.size()), &required);
        if (st >= 0) break;
        // STATUS_INFO_LENGTH_MISMATCH = 0xC0000004 → necesitamos más buffer
        if (static_cast<ULONG>(st) == 0xC0000004u) {
            buffer.resize(std::max<std::size_t>(buffer.size() * 2, required + 64*1024));
            continue;
        }
        ETH_WARN("anticheat: NtQuerySystemInformation falló: 0x" << std::hex << st);
        return hits;
    }
    if (st < 0) return hits;

    const auto* info = reinterpret_cast<const SYSTEM_HANDLE_INFORMATION_EX*>(buffer.data());
    const auto count = static_cast<std::size_t>(info->NumberOfHandles);

    const DWORD self_pid = GetCurrentProcessId();
    HANDLE self = GetCurrentProcess();

    // Cache de process names para no re-llamar QueryFullProcessImageNameW por cada handle.
    // Map<owner_pid, lowercased_exe_name>.
    std::vector<std::pair<DWORD, std::string>> name_cache;
    name_cache.reserve(256);

    auto get_name = [&](DWORD owner_pid) -> std::string {
        for (const auto& [pid, nm] : name_cache) if (pid == owner_pid) return nm;
        std::string nm = lower_copy(process_name_for(owner_pid));
        name_cache.emplace_back(owner_pid, nm);
        return nm;
    };

    // Set de owners ya reportados en esta pasada — evita duplicar si el inyector
    // tiene >1 handle al JVM (es común: uno con QUERY, otro con VM_WRITE, otro
    // con CREATE_THREAD).
    std::set<DWORD> already_reported;

    for (std::size_t i = 0; i < count; ++i) {
        const auto& h = info->Handles[i];
        const DWORD owner_pid = static_cast<DWORD>(h.UniqueProcessId);
        if (already_reported.count(owner_pid)) continue;

        // Filtro 1: el handle tiene que tener permisos peligrosos.
        if ((h.GrantedAccess & DANGEROUS_ACCESS) == 0) continue;

        // Filtro 2: owner allowlist.
        const std::string owner_name = get_name(owner_pid);
        if (is_owner_allowlisted(owner_name, owner_pid, self_pid, target.launcher_pid, target.pid)) continue;

        // Filtro 3: solo nos interesan handles a Procesos (ObjectTypeIndex
        // depende de la build de Windows; 7 en Win10, 5/8 en otras). En vez
        // de matchear el índice (frágil), duplicamos y chequeamos GetProcessId.
        HANDLE owner = OpenProcess(PROCESS_DUP_HANDLE, FALSE, owner_pid);
        if (!owner) continue;

        HANDLE dup = nullptr;
        const BOOL dup_ok = DuplicateHandle(
            owner, reinterpret_cast<HANDLE>(h.HandleValue),
            self, &dup,
            0, FALSE, DUPLICATE_SAME_ACCESS);
        CloseHandle(owner);
        if (!dup_ok || !dup) continue;

        const DWORD pid_pointed_to = GetProcessId(dup);
        CloseHandle(dup);
        if (pid_pointed_to != target.pid) continue;

        // BINGO — owner_pid tiene handle peligroso al JVM
        Signature s{};
        s.id          = 0;  // sintético — no viene de DB
        s.type        = SignatureType::JvmHandleInject;
        s.pattern     = owner_name.empty() ? "<unknown>" : owner_name;
        s.cheat_name  = "JVM inject attempt: " + s.pattern;
        s.severity    = 5;

        Detection d;
        d.signature   = std::move(s);
        d.evidence    = "owner_pid=" + std::to_string(owner_pid)
                      + " access=0x" + [&]{ char buf[16]; std::snprintf(buf, sizeof(buf), "%08lX", static_cast<unsigned long>(h.GrantedAccess)); return std::string(buf); }()
                      + " jvm_pid=" + std::to_string(target.pid);
        d.detected_at = std::chrono::system_clock::now();
        hits.push_back(std::move(d));
        already_reported.insert(owner_pid);
    }

    return hits;
}

#else  // Linux/macOS stub

std::vector<Detection> scan_jvm_handles(const JvmTarget& /*target*/) {
    return {};
}

#endif

} // namespace eth::security
