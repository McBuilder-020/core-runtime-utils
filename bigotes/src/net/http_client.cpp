// HTTP client — WinHTTP en Windows, stub en Linux/macOS (F-future libcurl).
//
// Decisión: WinHTTP en Windows nos ahorra una dep externa (libcurl) y la
// integración Microsoft cert store funciona out of the box (no necesitamos
// bundler ca-certificates). Costo: API arcaica (Unicode wide strings, handles
// manuales) → encapsulamos todo en este TU.

#include "eth/net/http_client.hpp"
#include "eth/log.hpp"

#include <cstring>
#include <stdexcept>

#if defined(_WIN32)
    #include <windows.h>
    #include <winhttp.h>
    #pragma comment(lib, "winhttp.lib")
#else
    #include <curl/curl.h>
    #include <unistd.h>
    #include <cstdlib>
    #include <string>
#endif

namespace eth::net {

namespace {

// ─────────────────────────────────────────────────────────────────────────────
// URL parsing minimalista
// ─────────────────────────────────────────────────────────────────────────────
struct ParsedUrl {
    bool ok = false;
    bool https = false;
    std::string host;
    int port = 0;        // 0 = default por scheme
    std::string path_and_query;  // empieza con '/' (o "/" si vacío)
};

ParsedUrl parse_https_url(std::string_view url) {
    ParsedUrl r{};
    constexpr std::string_view HTTPS = "https://";
    if (url.size() < HTTPS.size()) return r;
    if (url.substr(0, HTTPS.size()) != HTTPS) return r;
    r.https = true;
    std::string_view rest = url.substr(HTTPS.size());
    // Buscar el primer '/' que marca el path.
    const auto slash = rest.find('/');
    std::string_view host_port = (slash == std::string_view::npos) ? rest : rest.substr(0, slash);
    r.path_and_query = (slash == std::string_view::npos) ? "/" : std::string(rest.substr(slash));
    // Host puede tener :port.
    const auto colon = host_port.find(':');
    if (colon == std::string_view::npos) {
        r.host = std::string(host_port);
        r.port = 443;
    } else {
        r.host = std::string(host_port.substr(0, colon));
        try {
            r.port = std::stoi(std::string(host_port.substr(colon + 1)));
        } catch (...) { return r; }
    }
    if (r.host.empty()) return r;
    r.ok = true;
    return r;
}

#if defined(_WIN32)

std::wstring narrow_to_wide(std::string_view s) {
    if (s.empty()) return {};
    const int needed = MultiByteToWideChar(CP_UTF8, 0, s.data(),
                                              static_cast<int>(s.size()),
                                              nullptr, 0);
    if (needed <= 0) return {};
    std::wstring w(static_cast<std::size_t>(needed), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(),
                         static_cast<int>(s.size()),
                         w.data(), needed);
    return w;
}

std::string wide_to_narrow(std::wstring_view w) {
    if (w.empty()) return {};
    const int needed = WideCharToMultiByte(CP_UTF8, 0, w.data(),
                                              static_cast<int>(w.size()),
                                              nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return {};
    std::string s(static_cast<std::size_t>(needed), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(),
                         static_cast<int>(w.size()),
                         s.data(), needed, nullptr, nullptr);
    return s;
}

#endif // _WIN32

#if !defined(_WIN32)
// Paquete de certificados raíz del sistema. La libcurl de vcpkg lleva compilada la ruta del runner del CI (Ubuntu):
// /etc/ssl/certs/ca-certificates.crt. En Fedora y derivadas (Bazzite, Nobara), RHEL u openSUSE el paquete vive en otro
// sitio y curl fallaba con «Problem with the SSL CA cert (path? access rights?)»: sin handshake no hay mods cifrados,
// y el respaldo en claro está cerrado para los jugadores (403). Se usa el primero que exista, igual que hace Go en
// crypto/x509. SSL_CERT_FILE / CURL_CA_BUNDLE mandan si el usuario los define. nullptr = el valor compilado de curl.
const char* system_ca_bundle() {
    static const std::string chosen = [] {
        for (const char* var : {"SSL_CERT_FILE", "CURL_CA_BUNDLE"}) {
            const char* value = std::getenv(var);
            if (value && *value && access(value, R_OK) == 0) return std::string(value);
        }
        static const char* const candidates[] = {
            "/etc/ssl/certs/ca-certificates.crt",                // Debian/Ubuntu, Arch, Gentoo, NixOS, Alpine
            "/etc/pki/tls/certs/ca-bundle.crt",                  // Fedora, RHEL, CentOS
            "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem", // Fedora/RHEL 7+
            "/etc/ssl/ca-bundle.pem",                            // openSUSE
            "/etc/ssl/certs/ca-bundle.crt",                      // Fedora (vía el enlace /etc/ssl/certs)
            "/etc/pki/tls/cacert.pem",                           // OpenELEC
            "/etc/ssl/cert.pem",                                 // macOS, Alpine, Void
        };
        for (const char* candidate : candidates) {
            if (access(candidate, R_OK) == 0) return std::string(candidate);
        }
        return std::string();
    }();
    return chosen.empty() ? nullptr : chosen.c_str();
}
#endif

} // anonymous namespace

// ═════════════════════════════════════════════════════════════════════════════
// Impl
// ═════════════════════════════════════════════════════════════════════════════
struct HttpClient::Impl {
    std::string base_url;
    ParsedUrl   base;
    std::string user_agent;
    unsigned    timeout_ms = 30000;
    ProgressFn  progress;

#if defined(_WIN32)
    HINTERNET hSession = nullptr;
    HINTERNET hConnect = nullptr;
#else
    // libcurl: una sesión persistente (CURL* easy handle) que reusamos entre
    // requests. Reuso → connection pooling + TLS session resume gratis.
    CURL* curl = nullptr;
#endif

    Impl(std::string url, std::string ua)
        : base_url(std::move(url)), user_agent(std::move(ua))
    {
        base = parse_https_url(base_url);
        if (!base.ok || !base.https) {
            throw std::runtime_error(
                "HttpClient: base_url debe ser https:// válido (recibido: " + base_url + ")");
        }
#if defined(_WIN32)
        hSession = WinHttpOpen(
            narrow_to_wide(user_agent).c_str(),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
        if (!hSession) {
            throw std::runtime_error(
                "WinHttpOpen falló: " + std::to_string(GetLastError()));
        }
        WinHttpSetTimeouts(hSession,
            static_cast<int>(timeout_ms),
            static_cast<int>(timeout_ms),
            static_cast<int>(timeout_ms),
            static_cast<int>(timeout_ms));
        hConnect = WinHttpConnect(hSession,
            narrow_to_wide(base.host).c_str(),
            static_cast<INTERNET_PORT>(base.port), 0);
        if (!hConnect) {
            const auto err = GetLastError();
            WinHttpCloseHandle(hSession);
            hSession = nullptr;
            throw std::runtime_error(
                "WinHttpConnect falló: " + std::to_string(err));
        }
#else
        // libcurl: init global lazy (idempotente — curl_global_init lleva
        // refcount). En multi-thread sería inseguro, pero el guardian arranca
        // este client desde el thread principal antes de spawnear nada.
        static bool curl_global_inited = false;
        if (!curl_global_inited) {
            curl_global_init(CURL_GLOBAL_DEFAULT);
            curl_global_inited = true;
        }
        curl = curl_easy_init();
        if (!curl) {
            throw std::runtime_error("curl_easy_init falló");
        }
#endif
    }

    ~Impl() {
#if defined(_WIN32)
        if (hConnect) WinHttpCloseHandle(hConnect);
        if (hSession) WinHttpCloseHandle(hSession);
#else
        if (curl) curl_easy_cleanup(curl);
#endif
    }

#if defined(_WIN32)
    // Construye la cadena Unicode "Name: Value\r\nName: Value\r\n" requerida
    // por WinHttpAddRequestHeaders.
    [[nodiscard]] std::wstring build_headers_string(
        std::span<const HttpHeader> headers) const
    {
        std::string raw;
        for (const auto& h : headers) {
            if (h.name.empty()) continue;
            raw.append(h.name);
            raw.append(": ");
            raw.append(h.value);
            raw.append("\r\n");
        }
        return narrow_to_wide(raw);
    }

    [[nodiscard]] bool do_request(
        std::wstring_view method,
        std::string_view path,
        std::span<const HttpHeader> headers,
        std::span<const std::uint8_t> body,
        HttpResponse& out)
    {
        out = HttpResponse{};

        // Path completo = base.path_and_query (usualmente "/") + path. Si el
        // caller ya pasa "/api/x", lo concatenamos sin doble slash.
        std::string full_path;
        if (base.path_and_query == "/") full_path = std::string(path);
        else {
            full_path = base.path_and_query;
            if (!full_path.empty() && full_path.back() == '/' && !path.empty() && path.front() == '/') {
                full_path.pop_back();
            }
            full_path.append(path);
        }
        if (full_path.empty() || full_path.front() != '/') full_path.insert(0, "/");

        HINTERNET hReq = WinHttpOpenRequest(
            hConnect, method.data(),
            narrow_to_wide(full_path).c_str(),
            nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
            WINHTTP_FLAG_SECURE);
        if (!hReq) {
            ETH_ERR("WinHttpOpenRequest falló: " << GetLastError());
            return false;
        }

        if (!headers.empty()) {
            const auto wh = build_headers_string(headers);
            if (!wh.empty() && !WinHttpAddRequestHeaders(
                    hReq, wh.c_str(), static_cast<DWORD>(wh.size()),
                    WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE))
            {
                ETH_WARN("WinHttpAddRequestHeaders falló: " << GetLastError());
            }
        }

        const DWORD body_len = static_cast<DWORD>(body.size());
        const BOOL sent = WinHttpSendRequest(
            hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0,
            body_len > 0 ? const_cast<std::uint8_t*>(body.data()) : WINHTTP_NO_REQUEST_DATA,
            body_len, body_len, 0);
        if (!sent) {
            ETH_ERR("WinHttpSendRequest falló: " << GetLastError());
            WinHttpCloseHandle(hReq);
            return false;
        }

        if (!WinHttpReceiveResponse(hReq, nullptr)) {
            ETH_ERR("WinHttpReceiveResponse falló: " << GetLastError());
            WinHttpCloseHandle(hReq);
            return false;
        }

        // Status code.
        DWORD status_code = 0;
        DWORD size = sizeof(status_code);
        if (!WinHttpQueryHeaders(hReq,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                WINHTTP_HEADER_NAME_BY_INDEX, &status_code, &size,
                WINHTTP_NO_HEADER_INDEX))
        {
            ETH_ERR("WinHttpQueryHeaders status falló: " << GetLastError());
            WinHttpCloseHandle(hReq);
            return false;
        }
        out.status = static_cast<int>(status_code);

        // Content-Type (opcional).
        WCHAR ct_buf[256]{};
        DWORD ct_size = sizeof(ct_buf);
        if (WinHttpQueryHeaders(hReq,
                WINHTTP_QUERY_CONTENT_TYPE,
                WINHTTP_HEADER_NAME_BY_INDEX, ct_buf, &ct_size,
                WINHTTP_NO_HEADER_INDEX))
        {
            out.content_type = wide_to_narrow(
                std::wstring_view(ct_buf, ct_size / sizeof(WCHAR)));
        }

        // Content-Length (para el progreso y para reservar de una vez: un bundle de ~540 MB crecía por duplicación).
        std::uint64_t total_len = 0;
        {
            DWORD clen = 0;
            DWORD clen_sz = sizeof(clen);
            if (WinHttpQueryHeaders(hReq,
                    WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
                    WINHTTP_HEADER_NAME_BY_INDEX, &clen, &clen_sz,
                    WINHTTP_NO_HEADER_INDEX))
            {
                total_len = clen;
            }
        }

        // Body — read en chunks.
        out.body.reserve(total_len > 0 && total_len <= (1ull << 31) ? static_cast<std::size_t>(total_len) : 64 * 1024);
        for (;;) {
            DWORD avail = 0;
            if (!WinHttpQueryDataAvailable(hReq, &avail)) {
                ETH_ERR("WinHttpQueryDataAvailable falló: " << GetLastError());
                WinHttpCloseHandle(hReq);
                return false;
            }
            if (avail == 0) break;

            const std::size_t prev = out.body.size();
            out.body.resize(prev + avail);
            DWORD read = 0;
            if (!WinHttpReadData(hReq, out.body.data() + prev, avail, &read)) {
                ETH_ERR("WinHttpReadData falló: " << GetLastError());
                WinHttpCloseHandle(hReq);
                return false;
            }
            if (read != avail) out.body.resize(prev + read);
            if (read == 0) break;
            if (progress) progress(out.body.size(), total_len);
        }
        WinHttpCloseHandle(hReq);
        // WinHTTP termina «con éxito» si el servidor (o un proxy/antivirus con inspección HTTPS) cierra la conexión de forma limpia a
        // mitad del cuerpo. libcurl en cambio falla con CURLE_PARTIAL_FILE; aquí se compara a mano para que ambas plataformas
        // rechacen una descarga cortada en lugar de cachearla y fallar luego al verificarla.
        if (total_len != 0 && out.body.size() != total_len) {
            ETH_ERR("respuesta truncada: " << out.body.size() << " de " << total_len << " bytes");
            return false;
        }
        return true;
    }
#else
    // ──── libcurl: writer callbacks ──────────────────────────────────────
    static std::size_t write_body_cb(char* ptr, std::size_t size, std::size_t nmemb, void* userdata) {
        auto* out = static_cast<std::vector<std::uint8_t>*>(userdata);
        const std::size_t n = size * nmemb;
        out->insert(out->end(), ptr, ptr + n);
        return n;
    }
    static std::size_t write_header_cb(char* ptr, std::size_t size, std::size_t nmemb, void* userdata) {
        auto* out = static_cast<HttpResponse*>(userdata);
        const std::size_t n = size * nmemb;
        // Parsear "Content-Type: application/json\r\n".
        std::string line(ptr, n);
        constexpr std::string_view ct = "content-type:";
        // Lowercase prefix check.
        bool matches = line.size() > ct.size();
        for (std::size_t i = 0; matches && i < ct.size(); ++i) {
            char a = line[i];
            if (a >= 'A' && a <= 'Z') a = static_cast<char>(a - 'A' + 'a');
            matches = (a == ct[i]);
        }
        if (matches) {
            std::size_t start = ct.size();
            while (start < line.size() && (line[start] == ' ' || line[start] == '\t')) ++start;
            std::size_t end = line.size();
            while (end > start && (line[end-1] == '\r' || line[end-1] == '\n' || line[end-1] == ' ')) --end;
            out->content_type = line.substr(start, end - start);
        }
        return n;
    }

    // libcurl llama a esto al menos una vez por segundo durante la transferencia.
    static int xferinfo_cb(void* userdata, curl_off_t dltotal, curl_off_t dlnow, curl_off_t, curl_off_t) {
        auto* self = static_cast<Impl*>(userdata);
        if (self && self->progress && dlnow > 0) {
            self->progress(static_cast<std::uint64_t>(dlnow), dltotal > 0 ? static_cast<std::uint64_t>(dltotal) : 0u);
        }
        return 0;  // distinto de 0 abortaría la transferencia
    }

    [[nodiscard]] bool do_request(
        std::string_view method,
        std::string_view path,
        std::span<const HttpHeader> headers,
        std::span<const std::uint8_t> body,
        HttpResponse& out)
    {
        if (!curl) {
            ETH_ERR("HttpClient: curl handle null");
            return false;
        }
        // Reset state del easy handle (NO destruye conn pool ni session).
        curl_easy_reset(curl);

        // URL completa.
        const std::string url = base_url + std::string(path);
        curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
        curl_easy_setopt(curl, CURLOPT_USERAGENT, user_agent.c_str());
        // Tiempos de espera: conexión + INACTIVIDAD, no un tope de la transferencia entera. WinHTTP aplica `timeout_ms`
        // por operación (resolver, conectar, enviar, recibir), así que en Windows mide huecos sin datos. CURLOPT_TIMEOUT_MS
        // es distinto: limita la petición COMPLETA, y el bundle de mods pesa cientos de MB, de modo que cortaba a los 45 s
        // en cualquier conexión de menos de ~100 Mbit/s («curl perform falló: Timeout was reached», visto en un Linux real
        // con un bundle de ~540 MB) y el launcher caía al respaldo en claro. Aquí: si pasan `timeout_ms` sin conectar, o
        // si durante ese tiempo no llega ni 1 KiB/s, se aborta; una descarga lenta pero viva sigue hasta el final.
        curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT_MS, static_cast<long>(timeout_ms));
        curl_easy_setopt(curl, CURLOPT_LOW_SPEED_LIMIT, 1024L);
        curl_easy_setopt(curl, CURLOPT_LOW_SPEED_TIME, static_cast<long>(timeout_ms < 1000u ? 1u : timeout_ms / 1000u));
        curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 1L);
        curl_easy_setopt(curl, CURLOPT_MAXREDIRS, 5L);
        curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);   // multi-thread safe
        // TLS estricto.
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 1L);
        curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 2L);
        curl_easy_setopt(curl, CURLOPT_SSLVERSION, CURL_SSLVERSION_TLSv1_2);
        if (const char* ca = system_ca_bundle()) curl_easy_setopt(curl, CURLOPT_CAINFO, ca);

        // Método.
        if (method == "POST") {
            curl_easy_setopt(curl, CURLOPT_POST, 1L);
            curl_easy_setopt(curl, CURLOPT_POSTFIELDS, body.data());
            curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(body.size()));
        } else if (method == "GET") {
            curl_easy_setopt(curl, CURLOPT_HTTPGET, 1L);
        } else {
            curl_easy_setopt(curl, CURLOPT_CUSTOMREQUEST, std::string(method).c_str());
        }

        // Headers.
        struct curl_slist* hdrs = nullptr;
        for (const auto& h : headers) {
            const std::string line = h.name + ": " + h.value;
            hdrs = curl_slist_append(hdrs, line.c_str());
        }
        if (hdrs) curl_easy_setopt(curl, CURLOPT_HTTPHEADER, hdrs);

        // Body + header callbacks.
        out.body.clear();
        out.body.reserve(8192);
        curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, &Impl::write_body_cb);
        curl_easy_setopt(curl, CURLOPT_WRITEDATA, &out.body);
        curl_easy_setopt(curl, CURLOPT_HEADERFUNCTION, &Impl::write_header_cb);
        curl_easy_setopt(curl, CURLOPT_HEADERDATA, &out);

        if (progress) {
            curl_easy_setopt(curl, CURLOPT_NOPROGRESS, 0L);
            curl_easy_setopt(curl, CURLOPT_XFERINFOFUNCTION, &Impl::xferinfo_cb);
            curl_easy_setopt(curl, CURLOPT_XFERINFODATA, this);
        }

        const CURLcode rc = curl_easy_perform(curl);
        if (hdrs) curl_slist_free_all(hdrs);
        if (rc != CURLE_OK) {
            ETH_ERR("curl perform falló: " << curl_easy_strerror(rc));
            return false;
        }

        long status = 0;
        curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
        out.status = static_cast<int>(status);
        return true;
    }
#endif
};

// ─────────────────────────────────────────────────────────────────────────────
// Public surface
// ─────────────────────────────────────────────────────────────────────────────
HttpClient::HttpClient(std::string base_url, std::string user_agent)
    : impl_(std::make_unique<Impl>(std::move(base_url), std::move(user_agent)))
{
}
HttpClient::~HttpClient() = default;

void HttpClient::set_timeout_ms(unsigned ms) noexcept {
    impl_->timeout_ms = ms;
#if defined(_WIN32)
    if (impl_->hSession) {
        WinHttpSetTimeouts(impl_->hSession,
            static_cast<int>(ms), static_cast<int>(ms),
            static_cast<int>(ms), static_cast<int>(ms));
    }
#endif
}

void HttpClient::set_progress_callback(ProgressFn fn) {
    impl_->progress = std::move(fn);
}

bool HttpClient::post(std::string_view path,
                       std::span<const HttpHeader> headers,
                       std::span<const std::uint8_t> body,
                       HttpResponse& out)
{
#if defined(_WIN32)
    return impl_->do_request(L"POST", path, headers, body, out);
#else
    return impl_->do_request("POST", path, headers, body, out);
#endif
}

bool HttpClient::get(std::string_view path,
                      std::span<const HttpHeader> headers,
                      HttpResponse& out)
{
#if defined(_WIN32)
    return impl_->do_request(L"GET", path, headers, {}, out);
#else
    return impl_->do_request("GET", path, headers, {}, out);
#endif
}

} // namespace eth::net
