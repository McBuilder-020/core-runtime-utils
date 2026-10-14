// process_scanner: enumera todos los procesos del sistema y matchea contra
// la SignatureDb (tipos ProcessName y ProcessPath).
//
// Implementación Windows: CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS). Para
// el path completo del binario usamos OpenProcess + QueryFullProcessImageNameW.
//
// Costo: ~200-400 procesos en Windows típico. Cada lookup de path requiere
// OpenProcess (puede fallar por permisos en system processes — los ignoramos).
// Toda la pasada toma ~5-30 ms en práctica. Lo corremos cada 5 s en el loop.
//
// Linux/macOS: stub que retorna vacío. Phase 2: /proc/*/comm + /proc/*/exe.

#include "eth/security/anticheat.hpp"
#include "eth/log.hpp"

#include <algorithm>
#include <cctype>

#if defined(_WIN32)
  #include <windows.h>
  #include <tlhelp32.h>
  #include <psapi.h>
  #include <string>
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

std::string wide_to_utf8(const wchar_t* w) {
    if (!w || !*w) return {};
    const int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
    if (n <= 1) return {};
    std::string s(static_cast<std::size_t>(n - 1), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w, -1, s.data(), n, nullptr, nullptr);
    return s;
}

// Obtiene el path completo del .exe del proceso. Retorna "" si no se pudo
// (proceso del sistema, permisos, etc.). Eso es OK — un cheat externo necesita
// ser readable por el user que lanzó Minecraft, así que está al alcance.
std::string get_process_path(DWORD pid) {
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!h) return {};

    wchar_t buf[MAX_PATH * 2];
    DWORD len = sizeof(buf) / sizeof(buf[0]);
    BOOL ok = QueryFullProcessImageNameW(h, 0, buf, &len);
    CloseHandle(h);

    if (!ok || len == 0) return {};
    return wide_to_utf8(buf);
}

#endif // _WIN32

bool pattern_matches(SignatureType type, std::string_view pattern_lc,
                     std::string_view exe_name_lc, std::string_view exe_path_lc) {
    switch (type) {
        case SignatureType::ProcessName:
            // Match exacto del filename. No substring — eso da falsos positivos
            // (ej. "vape.exe" matchearía "myvape.exe"). El operador puede meter
            // substring patterns como ProcessPath si necesita laxitud.
            return exe_name_lc == pattern_lc;
        case SignatureType::ProcessPath:
            // Substring del path completo.
            return !exe_path_lc.empty() && exe_path_lc.find(pattern_lc) != std::string_view::npos;
        default:
            return false;
    }
}

} // anonymous namespace

#if defined(_WIN32)

std::vector<Detection> scan_processes(const SignatureDb& db) {
    std::vector<Detection> hits;

    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) {
        ETH_WARN("anticheat: CreateToolhelp32Snapshot failed: " << GetLastError());
        return hits;
    }

    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);

    if (!Process32FirstW(snap, &pe)) {
        CloseHandle(snap);
        return hits;
    }

    // Cache de signatures por tipo para no re-iterar la DB completa por proceso.
    std::vector<const Signature*> name_sigs, path_sigs;
    for (const auto& s : db.entries()) {
        if (s.type == SignatureType::ProcessName) name_sigs.push_back(&s);
        else if (s.type == SignatureType::ProcessPath) path_sigs.push_back(&s);
    }

    do {
        const std::string exe_name = lower_copy(wide_to_utf8(pe.szExeFile));
        if (exe_name.empty()) continue;

        std::string exe_path_lc;  // lazy fetch — solo si hay path_sigs

        for (const auto* sp : name_sigs) {
            if (pattern_matches(SignatureType::ProcessName, sp->pattern, exe_name, {})) {
                Detection d;
                d.signature   = *sp;
                d.evidence    = "pid=" + std::to_string(pe.th32ProcessID) + " name=" + exe_name;
                d.detected_at = std::chrono::system_clock::now();
                hits.push_back(std::move(d));
            }
        }

        if (!path_sigs.empty()) {
            if (exe_path_lc.empty()) {
                exe_path_lc = lower_copy(get_process_path(pe.th32ProcessID));
            }
            if (!exe_path_lc.empty()) {
                for (const auto* sp : path_sigs) {
                    if (pattern_matches(SignatureType::ProcessPath, sp->pattern, exe_name, exe_path_lc)) {
                        Detection d;
                        d.signature   = *sp;
                        d.evidence    = "pid=" + std::to_string(pe.th32ProcessID) + " path=" + exe_path_lc;
                        d.detected_at = std::chrono::system_clock::now();
                        hits.push_back(std::move(d));
                    }
                }
            }
        }
    } while (Process32NextW(snap, &pe));

    CloseHandle(snap);
    return hits;
}

#else  // Linux/macOS — stub

std::vector<Detection> scan_processes(const SignatureDb& /*db*/) {
    return {};
}

#endif

} // namespace eth::security
