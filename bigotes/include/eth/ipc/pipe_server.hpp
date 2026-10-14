// Pipe server multiplataforma.
//
// Windows: Named Pipe — `\\.\pipe\eth_<random_hex>`
// Linux/macOS: Unix Domain Socket — `/tmp/eth_<random_hex>.sock` (o abstract en Linux)
//
// El pipe se crea con permisos restrictivos:
//   - Win: SECURITY_ATTRIBUTES con DACL que solo permite acceso al user
//     dueño del proceso del launcher.
//   - Unix: socket file con mode 0600 (solo dueño).
//
// La validación del peer es DEFENSIVA: aunque otro proceso del mismo user se
// conecte, el HMAC del HANDSHAKE va a fallar (no tiene la key) y se descartará.

#pragma once

#include "eth/ipc/frame.hpp"

#include <functional>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

namespace eth::ipc {

// Callback invocado por el server cuando recibe un frame parseado y validado
// (HMAC OK). El handler puede devolver una respuesta opcional; si devuelve
// std::nullopt, el server no envía nada (fire-and-forget tipo PING que no
// requiere respuesta, o tras un SHUTDOWN).
class IConnection {
public:
    virtual ~IConnection() = default;

    // Envía un frame al peer. Bloqueante; thread-safe respecto a otros
    // hilos del server pero NO respecto a otros writes en la misma conexión
    // (el caller serializa sus writes).
    virtual bool send(const Frame& f) = 0;

    // Cierra la conexión limpiamente.
    virtual void close() = 0;
};

using FrameHandler = std::function<void(IConnection& conn, const Frame& f)>;

// Server con vida del propio objeto. Empieza a aceptar conexiones en start()
// y para en stop()/destructor.
class PipeServer {
public:
    struct Options {
        // Nombre del pipe ya pre-resuelto al esquema del OS:
        //   Win:  "eth_a3f1…" (se le prefija "\\.\pipe\" internamente)
        //   Unix: ruta ABSOLUTA del socket (contiene '/'), p. ej. "/run/user/1000/ethernal/eth_a3f1.sock". Es lo que usa
        //         el launcher: el directorio padre se crea 0700 y se exige que sea nuestro y sin acceso para otros.
        //         Sin '/', esquema anterior: "eth_a3f1…" → "/tmp/eth_a3f1….sock" (solo pruebas manuales).
        std::string pipe_name;

        // Handler de frames. Llamado por el thread de I/O del server.
        FrameHandler on_frame;

        // Tamaño máximo del buffer interno por conexión.
        //
        // ⚠ ESTE ES EL SEGUNDO TOPE, y es el que de verdad colgaba el arranque.
        // Subir MAX_PAYLOAD_BYTES de 256 MiB a 1 GiB no bastó: este seguía en
        // 384 MiB y, al superarse, pipe_server.cpp:356 CIERRA LA CONEXIÓN sin
        // responder nada. El resultado es un interbloqueo silencioso — el
        // anticheat cierra y el juego se queda esperando para siempre una
        // respuesta que ya no va a llegar, los dos al 0% de CPU.
        //
        // Va emparejado con MAX_PAYLOAD_BYTES (1 GiB) más holgura para la
        // cabecera y para el frame siguiente. Si se cambia aquel, hay que
        // cambiar éste: son dos límites distintos sobre el mismo camino y
        // desparejarlos reproduce exactamente este cuelgue.
        std::size_t max_buffer = 2048u * 1024u * 1024u;
    };

    explicit PipeServer(Options opts);
    ~PipeServer();

    // No copia / no mueve.
    PipeServer(const PipeServer&) = delete;
    PipeServer& operator=(const PipeServer&) = delete;
    PipeServer(PipeServer&&) = delete;
    PipeServer& operator=(PipeServer&&) = delete;

    // Crea el pipe (o socket) y arranca el accept-loop en un thread interno.
    // Retorna false si falla la creación (port ocupado / permisos / etc.);
    // logea el error con ETH_ERR.
    [[nodiscard]] bool start();

    // Cierra el accept-loop y todas las conexiones abiertas. Bloqueante hasta
    // que el thread de I/O termine. Idempotente.
    void stop();

    // ¿Está corriendo?
    [[nodiscard]] bool is_running() const noexcept;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace eth::ipc
