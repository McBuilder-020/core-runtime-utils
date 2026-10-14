// jvm_module_scanner: detecta DLLs cargadas en el JVM cuya ubicación no
// matchee ningún prefix de la allowlist.
//
// Allowlist (lowercased, comparado con prefix-match):
//   - C:\Windows\
//   - %WINDIR%\System32\ y %WINDIR%\SysWOW64\
//   - El directorio del JVM target (donde está java(w).exe)
//     y todos sus subdirs (bin, lib, lib\server, conf, jmods, etc.)
//   - %LOCALAPPDATA%\.runtime\ (donde el launcher cachea JDKs)
//   - Directorios temporales del proceso si están en %TEMP% — peligroso, pero
//     muchos mods Java legítimos extraen native libs ahí. Logueamos pero no
//     reportamos sev=5 hasta confirmar patrón.
//
// Cualquier .dll fuera de esa lista → reporte sev=5 (DLL inyectada).
//
// Casos típicos que esto pilla:
//   - Weave Loader: copia `weave-loader.dll` en %APPDATA%\Weave\ y la inyecta
//   - DLL hijacking de OpenGL: opengl32.dll falso en el dir del Minecraft (no
//     en System32) → pillado porque el dir del MC no está en allowlist (solo
//     el dir del JVM)
//   - Cualquier injector custom

#include "eth/security/anticheat.hpp"
#include "eth/log.hpp"

#include <algorithm>
#include <cctype>
#include <string>
#include <vector>

#if defined(_WIN32)
  #include <windows.h>
  #include <psapi.h>
  #include <shlobj.h>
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

std::string dir_of(std::string_view path) {
    const auto slash = path.find_last_of("\\/");
    if (slash == std::string_view::npos) return {};
    return std::string(path.substr(0, slash + 1));  // incluye el separador
}

// Lista de prefijos confiables (todos lowercased + trailing slash).
// Computados una vez al primer call.
const std::vector<std::string>& trusted_prefixes() {
    static const std::vector<std::string> cached = [] {
        std::vector<std::string> v;
        wchar_t buf[MAX_PATH];

        // %WINDIR%
        if (GetWindowsDirectoryW(buf, MAX_PATH)) {
            v.push_back(lower_copy(wide_to_utf8(buf)) + "\\");
        }
        // %WINDIR%\System32, %WINDIR%\SysWOW64 — implícitamente cubiertos por %WINDIR%\,
        // pero los agregamos también por claridad.
        if (GetSystemDirectoryW(buf, MAX_PATH)) {
            v.push_back(lower_copy(wide_to_utf8(buf)) + "\\");
        }
        if (GetSystemWow64DirectoryW(buf, MAX_PATH)) {
            v.push_back(lower_copy(wide_to_utf8(buf)) + "\\");
        }
        // %LOCALAPPDATA%\.runtime\ — cache del JDK del launcher
        wchar_t* localappdata = nullptr;
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &localappdata))) {
            v.push_back(lower_copy(wide_to_utf8(localappdata)) + "\\.runtime\\");
            CoTaskMemFree(localappdata);
        }
        // Program Files — JDKs instalados system-wide
        if (GetEnvironmentVariableW(L"ProgramFiles", buf, MAX_PATH)) {
            v.push_back(lower_copy(wide_to_utf8(buf)) + "\\");
        }
        if (GetEnvironmentVariableW(L"ProgramFiles(x86)", buf, MAX_PATH)) {
            v.push_back(lower_copy(wide_to_utf8(buf)) + "\\");
        }
        return v;
    }();
    return cached;
}

// Prefix-match case-insensitive ya lowercased.
bool starts_with_any(std::string_view path_lc, const std::vector<std::string>& prefixes) {
    for (const auto& p : prefixes) {
        if (path_lc.size() >= p.size()
            && std::equal(p.begin(), p.end(), path_lc.begin())) {
            return true;
        }
    }
    return false;
}

#endif // _WIN32

} // anonymous namespace

#if defined(_WIN32)

std::vector<Detection> scan_jvm_modules(const JvmTarget& target) {
    std::vector<Detection> hits;
    if (target.pid == 0) return hits;

    HANDLE proc = OpenProcess(
        PROCESS_QUERY_INFORMATION | PROCESS_VM_READ,
        FALSE, target.pid);
    if (!proc) {
        // Sin perms suficientes — típico si el guardian corre sin elevation y
        // el JVM se lanzó en otro user. Pero como guardian es child del launcher,
        // que también es user-mode, debería poder. Si falla, skip silente.
        return hits;
    }

    // Enumerar TODOS los módulos (LIST_MODULES_ALL) — incluye 32 y 64 bits.
    HMODULE mods[1024];
    DWORD bytes_needed = 0;
    if (!EnumProcessModulesEx(proc, mods, sizeof(mods), &bytes_needed, LIST_MODULES_ALL)) {
        CloseHandle(proc);
        return hits;
    }
    const std::size_t mod_count = std::min<std::size_t>(
        bytes_needed / sizeof(HMODULE), sizeof(mods) / sizeof(mods[0]));

    // Trusted dirs = lista cacheada del sistema + dir del JVM target.
    std::vector<std::string> trusted = trusted_prefixes();
    if (!target.exe_path.empty()) {
        std::string jvm_root = lower_copy(dir_of(target.exe_path));
        if (!jvm_root.empty()) {
            // El dir de java.exe es .../bin/. El JDK root es un nivel arriba.
            // Agregamos ambos para que /bin, /lib, /lib/server estén cubiertos.
            trusted.push_back(jvm_root);
            // Subir un nivel.
            if (jvm_root.size() > 1) {
                const auto slash = jvm_root.find_last_of("\\/", jvm_root.size() - 2);
                if (slash != std::string::npos) {
                    trusted.push_back(jvm_root.substr(0, slash + 1));
                }
            }
        }
    }

    for (std::size_t i = 0; i < mod_count; ++i) {
        wchar_t path_buf[MAX_PATH * 2];
        if (!GetModuleFileNameExW(proc, mods[i], path_buf, sizeof(path_buf) / sizeof(path_buf[0]))) {
            continue;
        }
        const std::string path = wide_to_utf8(path_buf);
        const std::string path_lc = lower_copy(path);

        if (starts_with_any(path_lc, trusted)) continue;

        // Módulo fuera de allowlist — sospechoso.
        const auto slash = path.find_last_of("\\/");
        const std::string filename = (slash == std::string::npos) ? path : path.substr(slash + 1);

        Signature s{};
        s.id          = 0;
        s.type        = SignatureType::JvmUnknownModule;
        s.pattern     = lower_copy(filename);
        s.cheat_name  = "JVM unknown module: " + filename;
        s.severity    = 5;

        Detection d;
        d.signature   = std::move(s);
        d.evidence    = "jvm_pid=" + std::to_string(target.pid) + " path=" + path;
        d.detected_at = std::chrono::system_clock::now();
        hits.push_back(std::move(d));
    }

    CloseHandle(proc);
    return hits;
}

#else  // Linux/macOS stub

std::vector<Detection> scan_jvm_modules(const JvmTarget& /*target*/) {
    return {};
}

#endif

} // namespace eth::security
