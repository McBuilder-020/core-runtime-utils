// HTTP client minimalista para el handshake del guardian.
//
// Diseño:
//   - HTTPS only (TLS 1.2+). HTTP plano lo rechazamos al parsear la URL — el
//     guardian NUNCA debe hablar HTTP a un endpoint de mods.
//   - Síncrono (bloqueante). El handshake corre en su propio thread, no nos
//     importa esperar.
//   - Sin redirects auto. Si el server responde 3xx el caller debe decidir.
//   - Body en RAM. Para el bundle de 50-200 MB es OK; si crece mucho, refactor
//     a callback streaming.
//
// Plataformas:
//   Windows: WinHTTP (sin dependencias externas)
//   Linux/macOS: stub que retorna error (F-future: libcurl)

#pragma once

#include <cstdint>
#include <memory>
#include <functional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace eth::net {

struct HttpHeader {
    std::string name;
    std::string value;
};

struct HttpResponse {
    int status = 0;                       // 200, 404, 503, ...
    std::string content_type;             // "application/json", etc.
    std::vector<std::uint8_t> body;       // raw bytes
};

// Progreso de la RECEPCIÓN del cuerpo: bytes recibidos hasta ahora y total esperado (0 si el servidor no lo dice). Se llama
// con frecuencia (varias veces por segundo): quien la use debe espaciar sus avisos.
using ProgressFn = std::function<void(std::uint64_t received, std::uint64_t total)>;

class HttpClient {
public:
    // base_url: scheme + host[+port], ej. "https://api.ethernalstudios.com"
    // Lanza si no es https o si parsing falla — el guardian debe abortar.
    explicit HttpClient(std::string base_url,
                          std::string user_agent = "BigotesAnticheat/0.1.0");
    ~HttpClient();
    HttpClient(const HttpClient&) = delete;
    HttpClient& operator=(const HttpClient&) = delete;

    // POST con body (puede ser vacío). Retorna false en error de red; el caller
    // debe chequear `out.status` para errors HTTP (4xx/5xx).
    [[nodiscard]] bool post(
        std::string_view path,
        std::span<const HttpHeader> headers,
        std::span<const std::uint8_t> body,
        HttpResponse& out);

    [[nodiscard]] bool get(
        std::string_view path,
        std::span<const HttpHeader> headers,
        HttpResponse& out);

    // Tiempo de espera en ms (default 30000). Es de CONEXIÓN y de INACTIVIDAD (sin datos durante ese tiempo), NO un tope de la
    // petición entera: una descarga de cientos de MB lenta pero viva no se corta. Igual en Windows (WinHTTP) y Unix (libcurl).
    void set_timeout_ms(unsigned ms) noexcept;

    // Avisa del progreso de las siguientes respuestas (la descarga del bundle). Vacío = sin avisos.
    void set_progress_callback(ProgressFn fn);

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace eth::net
