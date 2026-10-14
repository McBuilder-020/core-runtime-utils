// HWID multi-OS. Implementación común + helpers; los pedazos específicos
// del OS están en este mismo archivo con #ifdef para no perder linker
// guarantees (un solo TU = un solo símbolo, sin LNK errors por archivos
// vacíos en otra plataforma).

#include "eth/platform/hwid.hpp"
#include "eth/log.hpp"

#include <mbedtls/sha256.h>

#include <array>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

#if defined(__linux__) || defined(__APPLE__)
    #include <fcntl.h>
    #include <sys/stat.h>
    #include <unistd.h>
#endif

#if defined(_WIN32)
    #include <windows.h>
    #include <wbemidl.h>
    #include <comdef.h>
    #pragma comment(lib, "wbemuuid.lib")
    #pragma comment(lib, "ole32.lib")
    #pragma comment(lib, "oleaut32.lib")
#elif defined(__APPLE__)
    #include <CoreFoundation/CoreFoundation.h>
    #include <IOKit/IOKitLib.h>
#endif

namespace eth::platform {

namespace {

constexpr const char* HWID_DOMAIN_TAG = "ethernal-hwid-v1";

// Hash SHA256(raw + tag) → 32 bytes.
Hwid hash_raw(std::string_view raw) {
    Hwid h{};
    mbedtls_sha256_context ctx;
    mbedtls_sha256_init(&ctx);
    mbedtls_sha256_starts(&ctx, 0 /* not SHA-224 */);
    mbedtls_sha256_update(&ctx,
        reinterpret_cast<const unsigned char*>(raw.data()),
        raw.size());
    mbedtls_sha256_update(&ctx,
        reinterpret_cast<const unsigned char*>(HWID_DOMAIN_TAG),
        std::strlen(HWID_DOMAIN_TAG));
    mbedtls_sha256_finish(&ctx, h.bytes.data());
    mbedtls_sha256_free(&ctx);
    return h;
}

// ─────────────────────────────────────────────────────────────────────────────
// Windows: WMI Win32_ComputerSystemProduct.UUID
// ─────────────────────────────────────────────────────────────────────────────
#if defined(_WIN32)

// COM init helper. Hacemos COINIT_MULTITHREADED para no interferir con otro
// código del guardian que use COM/WMI en el futuro.
class ComInit {
public:
    ComInit() : ok_(false) {
        HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        ok_ = (hr == S_OK) || (hr == S_FALSE);
        if (!ok_) ETH_WARN("CoInitializeEx falló: 0x" << std::hex << hr << std::dec);
    }
    ~ComInit() { if (ok_) CoUninitialize(); }
    [[nodiscard]] bool ok() const { return ok_; }
private:
    bool ok_;
};

std::string read_smbios_uuid_win() {
    ComInit com;
    if (!com.ok()) return {};

    HRESULT hr = CoInitializeSecurity(
        nullptr, -1, nullptr, nullptr,
        RPC_C_AUTHN_LEVEL_DEFAULT, RPC_C_IMP_LEVEL_IMPERSONATE,
        nullptr, EOAC_NONE, nullptr);
    // S_OK o RPC_E_TOO_LATE (ya inicializado por otra parte del proceso) son OK.
    if (hr != S_OK && hr != RPC_E_TOO_LATE) {
        ETH_WARN("CoInitializeSecurity falló: 0x" << std::hex << hr << std::dec);
        return {};
    }

    IWbemLocator* loc = nullptr;
    hr = CoCreateInstance(CLSID_WbemLocator, nullptr, CLSCTX_INPROC_SERVER,
                          IID_IWbemLocator, reinterpret_cast<void**>(&loc));
    if (FAILED(hr) || !loc) {
        ETH_WARN("CoCreateInstance(WbemLocator) falló: 0x" << std::hex << hr << std::dec);
        return {};
    }

    IWbemServices* svc = nullptr;
    BSTR ns = SysAllocString(L"ROOT\\CIMV2");
    hr = loc->ConnectServer(ns, nullptr, nullptr, nullptr, 0, nullptr, nullptr, &svc);
    SysFreeString(ns);
    loc->Release();
    if (FAILED(hr) || !svc) {
        ETH_WARN("WbemLocator::ConnectServer falló: 0x" << std::hex << hr << std::dec);
        return {};
    }

    hr = CoSetProxyBlanket(svc, RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE, nullptr,
                            RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE,
                            nullptr, EOAC_NONE);
    if (FAILED(hr)) {
        ETH_WARN("CoSetProxyBlanket falló: 0x" << std::hex << hr << std::dec);
        svc->Release();
        return {};
    }

    IEnumWbemClassObject* en = nullptr;
    BSTR lang = SysAllocString(L"WQL");
    BSTR query = SysAllocString(L"SELECT UUID FROM Win32_ComputerSystemProduct");
    hr = svc->ExecQuery(lang, query,
                        WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                        nullptr, &en);
    SysFreeString(lang);
    SysFreeString(query);
    svc->Release();
    if (FAILED(hr) || !en) {
        ETH_WARN("ExecQuery WMI falló: 0x" << std::hex << hr << std::dec);
        return {};
    }

    std::string result;
    IWbemClassObject* obj = nullptr;
    ULONG ret = 0;
    if (en->Next(WBEM_INFINITE, 1, &obj, &ret) == S_OK && obj) {
        VARIANT v;
        VariantInit(&v);
        if (obj->Get(L"UUID", 0, &v, nullptr, nullptr) == S_OK
            && v.vt == VT_BSTR && v.bstrVal) {
            // BSTR es UTF-16; convertimos a UTF-8 simple (ASCII rango es OK
            // para un UUID hex).
            std::wstring w(v.bstrVal);
            for (wchar_t c : w) {
                if (c < 0x80) result.push_back(static_cast<char>(c));
            }
        }
        VariantClear(&v);
        obj->Release();
    }
    en->Release();
    return result;
}

#endif // _WIN32

// ─────────────────────────────────────────────────────────────────────────────
// Linux: /etc/machine-id (systemd) o /var/lib/dbus/machine-id
// ─────────────────────────────────────────────────────────────────────────────
#if defined(__linux__)

std::string read_file_trim(const char* path) {
    std::ifstream f(path);
    if (!f) return {};
    std::string s;
    std::getline(f, s);
    // Trim whitespace.
    while (!s.empty() && (s.back() == '\n' || s.back() == '\r' || s.back() == ' ' || s.back() == '\t')) {
        s.pop_back();
    }
    return s;
}

std::string read_machine_id_linux() {
    auto s = read_file_trim("/etc/machine-id");
    if (!s.empty()) return s;
    s = read_file_trim("/var/lib/dbus/machine-id");
    return s;
}

#endif // __linux__

// ─────────────────────────────────────────────────────────────────────────────
// macOS: IOPlatformUUID
// ─────────────────────────────────────────────────────────────────────────────
#if defined(__APPLE__)

std::string read_ioplatform_uuid_mac() {
    // 0 = MACH_PORT_NULL = puerto por defecto. kIOMainPortDefault solo existe desde macOS 12 y kIOMasterPortDefault está
    // deprecado; el valor es el mismo en todas, y así el binario arranca en macOS más antiguos.
    io_registry_entry_t entry = IORegistryEntryFromPath(
        static_cast<mach_port_t>(0), "IOService:/");
    if (!entry) return {};
    CFStringRef cf = static_cast<CFStringRef>(
        IORegistryEntryCreateCFProperty(entry, CFSTR(kIOPlatformUUIDKey),
                                          kCFAllocatorDefault, 0));
    IOObjectRelease(entry);
    if (!cf) return {};

    char buf[64]{};
    bool ok = CFStringGetCString(cf, buf, sizeof(buf), kCFStringEncodingASCII);
    CFRelease(cf);
    return ok ? std::string(buf) : std::string();
}

#endif // __APPLE__

// ─────────────────────────────────────────────────────────────────────────────
// Respaldo Linux/macOS: id aleatorio persistido. Hay sistemas sin /etc/machine-id (contenedores, distros sin systemd);
// sin esto dos equipos distintos compartirían el mismo HWID vacío. Se guarda en ~/.ethernalclient/hwid (0600) y se
// reutiliza en cada arranque.
// ─────────────────────────────────────────────────────────────────────────────
#if defined(__linux__) || defined(__APPLE__)

std::string read_first_line(const std::string& path) {
    std::ifstream f(path);
    std::string s;
    if (f) std::getline(f, s);
    while (!s.empty() && (s.back() == '\r' || s.back() == ' ' || s.back() == '\t')) s.pop_back();
    return s;
}

std::string persisted_random_id() {
    const char* home = std::getenv("HOME");
    if (!home || !*home) return {};
    const std::string dir  = std::string(home) + "/.ethernalclient";
    const std::string file = dir + "/hwid";

    if (auto s = read_first_line(file); s.size() >= 32) return s;

    if (!eth::crypto::rng_init()) return {};
    std::array<std::uint8_t, 16> rnd{};
    if (!eth::crypto::random_bytes(rnd)) return {};
    char hex[2 * 16 + 1]{};
    for (std::size_t i = 0; i < rnd.size(); ++i) std::snprintf(hex + i * 2, 3, "%02x", rnd[i]);

    ::mkdir(dir.c_str(), 0700);  // si ya existe, bien
    // O_EXCL: si otro proceso lo crea a la vez, gana el primero y aquí se relee.
    const int fd = ::open(file.c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (fd < 0) {
        auto s = read_first_line(file);
        return s.size() >= 32 ? s : std::string{};
    }
    const std::string out(hex);
    const ssize_t w = ::write(fd, out.data(), out.size());
    ::close(fd);
    if (w != static_cast<ssize_t>(out.size())) return {};
    return out;
}

// Último recurso: un id aleatorio SOLO de este proceso. Es peor que el persistido (cambia en cada arranque), pero mejor que
// un HWID vacío, que sería idéntico en todos los equipos que lleguen hasta aquí (HOME sin definir o sin permiso de
// escritura). El servidor solo usa el HWID para derivar la clave de la sesión en curso, así que no necesita que dure.
std::string ephemeral_random_id() {
    if (!eth::crypto::rng_init()) return {};
    std::array<std::uint8_t, 16> rnd{};
    if (!eth::crypto::random_bytes(rnd)) return {};
    char hex[2 * 16 + 1]{};
    for (std::size_t i = 0; i < rnd.size(); ++i) std::snprintf(hex + i * 2, 3, "%02x", rnd[i]);
    return std::string("efimero-") + hex;
}

#endif // __linux__ || __APPLE__

} // anonymous namespace

// ─────────────────────────────────────────────────────────────────────────────
// API público
// ─────────────────────────────────────────────────────────────────────────────
Hwid compute_hwid() {
    std::string raw;

#if defined(_WIN32)
    raw = read_smbios_uuid_win();
#elif defined(__linux__)
    raw = read_machine_id_linux();
#elif defined(__APPLE__)
    raw = read_ioplatform_uuid_mac();
#else
    ETH_WARN("HWID: OS no soportado");
#endif

#if defined(__linux__) || defined(__APPLE__)
    if (raw.empty()) {
        ETH_WARN("HWID: el sistema no expone un id estable; se usa un id aleatorio persistido en ~/.ethernalclient/hwid");
        raw = persisted_random_id();
        if (raw.empty()) {
            ETH_WARN("HWID: no se pudo persistir (¿HOME sin escritura?); se usa un id aleatorio solo de este proceso");
            raw = ephemeral_random_id();
        }
    }
#endif

    if (raw.empty()) {
        ETH_ERR("HWID raw vacío — no podremos derivar keys estables");
        return {};
    }
    // Defensa: normalizar (uppercase) para que pequeñas diferencias entre
    // fuentes (mayúsculas vs minúsculas) no produzcan HWID distintos.
    for (auto& c : raw) {
        if (c >= 'a' && c <= 'z') c = static_cast<char>(c - 'a' + 'A');
    }
    return hash_raw(raw);
}

std::string Hwid::short_hex() const {
    char buf[2 * 8 + 1]{};  // primeros 8 bytes → 16 chars hex
    for (std::size_t i = 0; i < 8; ++i) {
        std::snprintf(buf + i * 2, 3, "%02x", bytes[i]);
    }
    return std::string(buf) + "…";
}

} // namespace eth::platform
