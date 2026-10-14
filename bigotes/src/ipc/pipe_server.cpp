// Pipe server: implementación por plataforma con #ifdef.
//
// F1 entrega solo un loop básico de accept → leer frames → invocar handler →
// enviar respuesta del handler. SIN HMAC todavía (F2 lo añade) — por ahora
// cualquier proceso que sepa el pipe_name puede hablar. Para test E2E del
// echo PING→PONG es suficiente.
//
// HMAC y validación del peer se añaden en F2/F4. Ver TODO marks abajo.

#include "eth/ipc/pipe_server.hpp"
#include "eth/log.hpp"

#include <atomic>
#include <thread>
#include <vector>

#if defined(_WIN32)
    #include <windows.h>
    #include <sddl.h>      // DACL strings
#else
    #include <sys/types.h>
    #include <sys/socket.h>
    #include <sys/stat.h>   // chmod(), lstat(), umask() del socket Unix
    #include <sys/un.h>
    #include <unistd.h>
    #include <fcntl.h>
    #include <errno.h>
    #include <cstring>
    #include <iomanip>
    #include <sstream>
#endif

namespace eth::ipc {

// ═════════════════════════════════════════════════════════════════════════════
// Implementación común — accept loop y reading
// ═════════════════════════════════════════════════════════════════════════════
//
// Decisión arquitectónica: 1 thread acepta conexiones, y por cada conexión
// hace handling síncrono. Para F1 nos basta — el loader fork hace pocos
// requests por segundo. Si en F3 vemos que la latencia importa, migramos a
// 1 thread por conexión con una thread pool.

namespace {

#if defined(_WIN32)
    using NativeHandle = HANDLE;
    // INVALID_HANDLE_VALUE es `(HANDLE)(LONG_PTR)-1` — un cast C-style que MSVC
    // no admite en contexto constexpr. `const` es suficiente: no cambia, solo
    // no se evalúa en compile time.
    const NativeHandle INVALID = INVALID_HANDLE_VALUE;
#else
    using NativeHandle = int;
    constexpr NativeHandle INVALID = -1;
#endif

#if !defined(_WIN32)
// Prepara el directorio padre de un socket con ruta absoluta (la elige el launcher). Lo crea 0700 si falta y exige que
// sea un directorio REAL (no un symlink), de nuestro usuario y sin acceso para grupo ni otros. Es el equivalente Unix
// del DACL «solo el dueño» del pipe de Windows: sin esto, quien pueda escribir en el directorio podría sustituir el
// socket por uno suyo (squatting) o borrarlo.
bool prepare_private_dir(const std::string& socket_path) {
    const auto slash = socket_path.rfind('/');
    if (slash == std::string::npos || slash == 0) {
        ETH_ERR("ruta de socket sin directorio propio: " << socket_path);
        return false;
    }
    const std::string dir = socket_path.substr(0, slash);
    if (::mkdir(dir.c_str(), 0700) != 0 && errno != EEXIST) {
        ETH_ERR("no se pudo crear el directorio del socket " << dir << ": " << std::strerror(errno));
        return false;
    }
    struct stat st{};
    if (::lstat(dir.c_str(), &st) != 0) {
        ETH_ERR("lstat(" << dir << ") falló: " << std::strerror(errno));
        return false;
    }
    if (!S_ISDIR(st.st_mode)) {
        ETH_ERR("el directorio del socket no es un directorio real (¿symlink?): " << dir);
        return false;
    }
    if (st.st_uid != ::geteuid()) {
        ETH_ERR("el directorio del socket no es de este usuario: " << dir);
        return false;
    }
    if ((st.st_mode & 077) != 0) {
        std::ostringstream m;
        m << std::oct << (st.st_mode & 07777);
        ETH_ERR("el directorio del socket es accesible para otros (modo " << m.str() << "): " << dir);
        return false;
    }
    return true;
}

// ¿El proceso que está al otro lado del socket es del mismo usuario que nosotros? Defensa adicional a los permisos del
// fichero: aunque algún día el socket quedara accesible, un proceso de otro usuario no recibe los mods.
bool peer_is_same_user(int fd) {
#if defined(__linux__)
    struct ucred cred{};
    socklen_t len = sizeof(cred);
    if (::getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &cred, &len) != 0) return false;
    return cred.uid == ::geteuid();
#elif defined(__APPLE__) || defined(__FreeBSD__)
    uid_t euid = 0;
    gid_t egid = 0;
    if (::getpeereid(fd, &euid, &egid) != 0) return false;
    return euid == ::geteuid();
#else
    (void)fd;
    return true;
#endif
}
#endif // !_WIN32

class ConnectionImpl : public IConnection {
public:
    explicit ConnectionImpl(NativeHandle h) : handle_(h) {}
    ~ConnectionImpl() override { close(); }

    bool send(const Frame& f) override {
        auto bytes = serialize(f);
        if (bytes.empty()) return false;
        return write_all(bytes.data(), bytes.size());
    }

    void close() override {
        if (handle_ != INVALID) {
#if defined(_WIN32)
            FlushFileBuffers(handle_);
            DisconnectNamedPipe(handle_);
            CloseHandle(handle_);
#else
            ::shutdown(handle_, SHUT_RDWR);
            ::close(handle_);
#endif
            handle_ = INVALID;
        }
    }

    // Lectura bloqueante hasta tener N bytes; false si el peer cerró.
    bool read_all(std::uint8_t* dst, std::size_t n) {
        std::size_t got = 0;
        while (got < n) {
#if defined(_WIN32)
            DWORD chunk = 0;
            if (!ReadFile(handle_, dst + got,
                          static_cast<DWORD>(n - got), &chunk, nullptr)
                || chunk == 0) {
                return false;
            }
#else
            const ssize_t chunk = ::read(handle_, dst + got, n - got);
            if (chunk <= 0) {
                if (chunk < 0 && (errno == EINTR)) continue;
                return false;
            }
#endif
            got += static_cast<std::size_t>(chunk);
        }
        return true;
    }

    bool write_all(const std::uint8_t* src, std::size_t n) {
        std::size_t sent = 0;
        while (sent < n) {
#if defined(_WIN32)
            DWORD chunk = 0;
            if (!WriteFile(handle_, src + sent,
                           static_cast<DWORD>(n - sent), &chunk, nullptr)
                || chunk == 0) {
                return false;
            }
#else
            const ssize_t chunk = ::write(handle_, src + sent, n - sent);
            if (chunk <= 0) {
                if (chunk < 0 && (errno == EINTR)) continue;
                return false;
            }
#endif
            sent += static_cast<std::size_t>(chunk);
        }
        return true;
    }

private:
    NativeHandle handle_;
};

} // anonymous namespace

// ═════════════════════════════════════════════════════════════════════════════
// PipeServer::Impl
// ═════════════════════════════════════════════════════════════════════════════
struct PipeServer::Impl {
    Options opts;
    std::atomic<bool> running{false};
    std::thread accept_thread;

    // En Windows el accept loop crea un nuevo HANDLE por conexión; en Unix
    // tenemos un listening socket persistente.
    NativeHandle listen_handle = INVALID;

    explicit Impl(Options o) : opts(std::move(o)) {}

    ~Impl() { stop(); }

    bool start();
    void stop();

private:
    void accept_loop();
    void handle_connection(NativeHandle h);
    [[nodiscard]] std::string native_pipe_path() const;
};

// ── path helpers ─────────────────────────────────────────────────────────────
std::string PipeServer::Impl::native_pipe_path() const {
#if defined(_WIN32)
    return std::string(R"(\\.\pipe\)") + opts.pipe_name;
#else
    // Con '/' es la ruta absoluta del socket (la elige el launcher, en un directorio privado 0700). Sin '/', el esquema
    // anterior /tmp/<nombre>.sock, que se mantiene solo para uso manual y pruebas.
    if (opts.pipe_name.find('/') != std::string::npos) return opts.pipe_name;
    return std::string("/tmp/") + opts.pipe_name + ".sock";
#endif
}

// ── start / stop ─────────────────────────────────────────────────────────────
bool PipeServer::Impl::start() {
    if (running.load()) {
        ETH_WARN("PipeServer ya estaba corriendo");
        return false;
    }

#if !defined(_WIN32)
    // Unix: crear el socket listening UNA VEZ; el accept se hace en el loop.
    const std::string path = native_pipe_path();
    if (opts.pipe_name.find('/') != std::string::npos && !prepare_private_dir(path)) {
        return false;
    }
    ::unlink(path.c_str());  // borrar socket viejo si existe (best-effort)

    listen_handle = ::socket(AF_UNIX, SOCK_STREAM, 0);
    if (listen_handle < 0) {
        ETH_ERR("socket() falló: " << std::strerror(errno));
        return false;
    }

    sockaddr_un addr{};
    addr.sun_family = AF_UNIX;
    if (path.size() >= sizeof(addr.sun_path)) {
        ETH_ERR("pipe_name muy largo: " << path);
        ::close(listen_handle);
        listen_handle = INVALID;
        return false;
    }
    std::strcpy(addr.sun_path, path.c_str());

    // umask 077 alrededor de bind(): el socket nace ya 0600. Antes se creaba con los permisos del umask y se cerraba con
    // chmod() después, dejando una ventana en la que otro proceso podía conectarse.
    const mode_t old_umask = ::umask(077);
    const int bind_rc = ::bind(listen_handle, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    ::umask(old_umask);
    if (bind_rc < 0) {
        ETH_ERR("bind() falló en " << path << ": " << std::strerror(errno));
        ::close(listen_handle);
        listen_handle = INVALID;
        return false;
    }
    ::chmod(path.c_str(), 0600);  // solo el dueño puede conectarse

    // Comprobación final: lo que hay en esa ruta es un socket nuestro y cerrado a los demás.
    struct stat sst{};
    if (::lstat(path.c_str(), &sst) != 0 || !S_ISSOCK(sst.st_mode) || sst.st_uid != ::geteuid() || (sst.st_mode & 077) != 0) {
        ETH_ERR("el socket creado en " << path << " no tiene los permisos esperados — abortando");
        ::close(listen_handle);
        ::unlink(path.c_str());
        listen_handle = INVALID;
        return false;
    }

    if (::listen(listen_handle, 4) < 0) {
        ETH_ERR("listen() falló: " << std::strerror(errno));
        ::close(listen_handle);
        listen_handle = INVALID;
        return false;
    }
    ETH_INFO("PipeServer escuchando en " << path);
#endif

    running.store(true);
    accept_thread = std::thread([this] { accept_loop(); });
    return true;
}

void PipeServer::Impl::stop() {
    if (!running.exchange(false)) return;

#if defined(_WIN32)
    // Forzar cancelación del CreateNamedPipe/ConnectNamedPipe pendiente
    // creando un dummy connect a nosotros mismos. Hack conocido.
    HANDLE dummy = CreateFileA(
        native_pipe_path().c_str(), GENERIC_READ | GENERIC_WRITE,
        0, nullptr, OPEN_EXISTING, 0, nullptr);
    if (dummy != INVALID_HANDLE_VALUE) CloseHandle(dummy);
#else
    if (listen_handle != INVALID) {
        ::shutdown(listen_handle, SHUT_RDWR);
        ::close(listen_handle);
        ::unlink(native_pipe_path().c_str());
        listen_handle = INVALID;
    }
#endif

    if (accept_thread.joinable()) accept_thread.join();
    ETH_INFO("PipeServer detenido");
}

// ── accept loop ──────────────────────────────────────────────────────────────
void PipeServer::Impl::accept_loop() {
    while (running.load()) {
#if defined(_WIN32)
        // En Windows un Named Pipe se crea Y acepta en una operación.
        // Para múltiples conexiones simultáneas habría que usar overlapped I/O,
        // pero por ahora 1 conexión a la vez basta.
        SECURITY_ATTRIBUTES sa{};
        sa.nLength = sizeof(sa);
        // DACL: D=DACL, P=protected, A=allow, GA=GenericAll, OW=owner of object.
        // Permite TODO al user dueño del proceso, niega resto.
        PSECURITY_DESCRIPTOR sd = nullptr;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorA(
                "D:P(A;;GA;;;OW)", SDDL_REVISION_1, &sd, nullptr)) {
            ETH_ERR("ConvertStringSecurityDescriptor falló: " << GetLastError());
            return;
        }
        sa.lpSecurityDescriptor = sd;

        HANDLE pipe = CreateNamedPipeA(
            native_pipe_path().c_str(),
            // FILE_FLAG_FIRST_PIPE_INSTANCE: si un atacante ya "squateó" este pipe-name
            // (lo creó antes que nosotros), el CreateNamedPipe FALLA con ERROR_ACCESS_DENIED
            // en vez de correr una carrera/crear instancia — así detectamos el squatting y
            // caemos al fallback (mods horneados) en vez de que el loader se conecte al pipe
            // del atacante. Junto al DACL owner-only de arriba, el nombre random (128 bits)
            // y el payload cifrado+HMAC, cierra el vector de pipe-squatting / TOCTOU (#3).
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
            1,                       // max instances (1 conexión a la vez)
            65536, 65536,            // out buf, in buf
            0,                       // default timeout
            &sa
        );
        LocalFree(sd);
        if (pipe == INVALID_HANDLE_VALUE) {
            ETH_ERR("CreateNamedPipe falló: " << GetLastError());
            // Pequeño back-off para no loopear infinito en error sistémico.
            std::this_thread::sleep_for(std::chrono::milliseconds(200));
            continue;
        }

        BOOL connected = ConnectNamedPipe(pipe, nullptr)
                          ? TRUE
                          : (GetLastError() == ERROR_PIPE_CONNECTED);
        if (!running.load()) { CloseHandle(pipe); break; }
        if (!connected) { CloseHandle(pipe); continue; }

        handle_connection(pipe);
#else
        sockaddr_un peer{};
        socklen_t peer_len = sizeof(peer);
        const int fd = ::accept(listen_handle,
                                reinterpret_cast<sockaddr*>(&peer), &peer_len);
        if (!running.load()) { if (fd >= 0) ::close(fd); break; }
        if (fd < 0) {
            if (errno == EINTR) continue;
            ETH_ERR("accept() falló: " << std::strerror(errno));
            continue;
        }
        if (!peer_is_same_user(fd)) {
            ETH_WARN("conexión rechazada: el proceso del otro lado no es del mismo usuario");
            ::close(fd);
            continue;
        }
        handle_connection(fd);
#endif
    }
}

// ── per-connection ───────────────────────────────────────────────────────────
void PipeServer::Impl::handle_connection(NativeHandle h) {
    ConnectionImpl conn(h);
    std::vector<std::uint8_t> buf;
    buf.reserve(8192);

    while (running.load()) {
        // Necesitamos al menos FRAME_HEADER_LEN bytes para saber el tamaño total.
        if (buf.size() < FRAME_HEADER_LEN) {
            std::uint8_t header[FRAME_HEADER_LEN]{};
            if (!conn.read_all(header,
                               FRAME_HEADER_LEN - buf.size())) {
                ETH_DBG("conexión cerrada por peer (read header)");
                return;
            }
            buf.insert(buf.end(), header, header + (FRAME_HEADER_LEN - buf.size()));
            // Nota: lo anterior es ligeramente cómodo pero correcto.
            // Reescribir con un acumulador simple si esto se complica.
        }

        // Intentar parsear. Si INCOMPLETE, leemos solamente los bytes que faltan.
        // Antes leíamos un chunk fijo de 8192B → si el frame era más chico el
        // read_all bloqueaba esperando bytes que nunca llegan (deadlock para
        // payloads pequeños como GET_MOD_JAR con un mod_id corto).
        ParseResult pr = parse(buf);
        while (pr.status == ParseStatus::INCOMPLETE && running.load()) {
            // Si ya tenemos la cabecera completa, sabemos cuánto payload falta.
            // Si no, pedimos lo mínimo para completarla.
            std::size_t to_read;
            if (buf.size() >= FRAME_HEADER_LEN) {
                // length live en bytes [6..10) little-endian.
                const std::uint32_t length =
                      static_cast<std::uint32_t>(buf[6])
                    | (static_cast<std::uint32_t>(buf[7]) <<  8)
                    | (static_cast<std::uint32_t>(buf[8]) << 16)
                    | (static_cast<std::uint32_t>(buf[9]) << 24);
                const std::size_t total = FRAME_HEADER_LEN + static_cast<std::size_t>(length);
                if (total <= buf.size()) {
                    // No debería pasar (parse no debió devolver INCOMPLETE), pero
                    // por defensividad: no hay nada que leer; salimos del loop.
                    break;
                }
                to_read = total - buf.size();
            } else {
                to_read = FRAME_HEADER_LEN - buf.size();
            }

            std::uint8_t chunk[8192];
            const std::size_t want = std::min<std::size_t>(to_read, sizeof(chunk));
            if (!conn.read_all(chunk, want)) {
                ETH_DBG("conexión cerrada por peer (read payload)");
                return;
            }
            buf.insert(buf.end(), chunk, chunk + want);
            if (buf.size() > opts.max_buffer) {
                ETH_WARN("buffer overflow defensivo (> " << opts.max_buffer << "), cerrando");
                return;
            }
            pr = parse(buf);
        }

        if (pr.status != ParseStatus::OK) {
            ETH_WARN("frame inválido (status=" << static_cast<int>(pr.status)
                     << "), cerrando conexión");
            return;
        }

        // TODO(F2): validar HMAC del frame ANTES de invocar handler.
        ETH_DBG("frame recibido: type=" << type_name(pr.frame.type)
                << " payload=" << pr.frame.payload.size() << "B");

        if (opts.on_frame) opts.on_frame(conn, pr.frame);

        // Consumir los bytes parseados y dejar el resto en el buffer.
        buf.erase(buf.begin(), buf.begin() + static_cast<std::ptrdiff_t>(pr.bytes_consumed));
    }
}

// ═════════════════════════════════════════════════════════════════════════════
// PipeServer public surface — pasa todo al Impl
// ═════════════════════════════════════════════════════════════════════════════
PipeServer::PipeServer(Options opts) : impl_(std::make_unique<Impl>(std::move(opts))) {}
PipeServer::~PipeServer() = default;
bool PipeServer::start() { return impl_->start(); }
void PipeServer::stop() { impl_->stop(); }
bool PipeServer::is_running() const noexcept { return impl_->running.load(); }

} // namespace eth::ipc
