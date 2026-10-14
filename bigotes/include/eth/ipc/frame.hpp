// Frame protocol. Cada mensaje sobre el pipe sigue esta estructura:
//
//   ┌───────────┬────────┬─────────┬───────────────┬─────────────┐
//   │ magic 4B  │ type1B │ flags1B │ length 4B LE  │ payload (N) │
//   │ "ETHC"    │        │         │ (max 16 MiB)  │             │
//   └───────────┴────────┴─────────┴───────────────┴─────────────┘
//
// HMAC-SHA256 sobre [magic..payload] viaja en el siguiente frame de protocolo
// — se valida en pipe_server.cpp antes de aceptar el frame. La idea es que
// si alguien que NO es el loader legítimo intenta hablar al pipe, su frame
// se descarta sin procesar.
//
// El cap de 16 MiB existe para evitar que un peer hostile haga al guardian
// reservar gigabytes con un length envenenado.

#pragma once

#include <cstdint>
#include <span>
#include <string>
#include <vector>

namespace eth::ipc {

// Magic bytes ("ETHC" little-endian, leídos como uint32 = 0x43485445).
inline constexpr std::uint32_t FRAME_MAGIC = 0x43485445u;

// Tope defensivo. Una clase Java típica son <50 KB; resources de mod a veces
// más grandes. Para GET_MOD_JAR el payload puede ser un jar entero
// reconstruido — algunos mods grandes (TACZ, watermedia con FFmpeg, etc.)
// llegan a 80–100 MiB.
//
// 256 MiB SE QUEDÓ CORTO Y ROMPIÓ UN ARRANQUE EN PRODUCCIÓN. ethernal-soccer
// pesa 331 MB (empaqueta ocho estadios), y el fallo NO se ve como un error: el
// jar se pide entero en un solo frame, el emisor no puede serializarlo, el
// receptor sigue esperando y el arranque se queda colgado con los dos procesos
// al 0% de CPU. El log del juego muere justo tras "N mods en manifest" sin una
// línea de aviso. Un tope que se supera en silencio es peor que no tenerlo.
//
// 1 GiB TAMPOCO BASTÓ, y el motivo no es obvio: build_mod_jar reconstruye el
// jar entrada por entrada y SIN COMPRIMIR. ethernal-soccer son 331 MB en disco
// pero 1.150,9 MB reconstruido — se pasaba del tope por 127 MB. El tamaño que
// importa aquí es el DESCOMPRIMIDO, no el del fichero.
//
// 1800 MiB deja margen y sigue cabiendo en el int con signo de Java (máx 2047
// MiB), que es el límite duro del espejo. Sigue siendo un tope defensivo:
// frena un length corrupto antes de reservar memoria absurda.
//
// OJO: este valor tiene un ESPEJO en el lado Java —
// EthernalIpcFrame.MAX_PAYLOAD, en los cuatro forks del Fabric Loader. Si se
// cambia aquí y allí no, el frame se serializa y se rechaza al leerlo.
inline constexpr std::uint32_t MAX_PAYLOAD_BYTES = 1800u * 1024u * 1024u;

// HMAC-SHA256 = 32 bytes.
inline constexpr std::size_t HMAC_LEN = 32;

// ─────────────────────────────────────────────────────────────────────────────
// Message types
// ─────────────────────────────────────────────────────────────────────────────
//
// Convención: 0x0X = requests del loader → guardian
//             0x8X = responses del guardian → loader
//             0xFX = control / errores
//
enum class MsgType : std::uint8_t {
    // Requests
    HANDSHAKE     = 0x01,
    LIST_MODS     = 0x02,
    GET_CLASS     = 0x03,
    GET_RESOURCE  = 0x04,
    PING          = 0x05,
    GET_MOD_JAR   = 0x06,   // payload: u16 mod_id_len + mod_id (UTF-8)

    // Responses
    HANDSHAKE_ACK = 0x81,
    MOD_LIST      = 0x82,
    CLASS_BYTES   = 0x83,
    RES_BYTES     = 0x84,
    PONG          = 0x85,
    MOD_JAR_BYTES = 0x86,   // payload: jar binary completo

    // Control / errors
    SHUTDOWN      = 0xF0,
    NOT_FOUND     = 0xFE,
    REJECT        = 0xFF,
};

// Flags bit-field del frame.
enum FrameFlags : std::uint8_t {
    FLAG_NONE         = 0x00,
    FLAG_COMPRESSED   = 0x01,  // payload con zstd (futuro F5)
    FLAG_ENCRYPTED    = 0x02,  // payload con AES-GCM (no usado en intra-IPC; el bundle ya viene cifrado)
    FLAG_FRAGMENTED   = 0x04,  // hay más frames de continuación (futuro si necesitamos > 16 MiB)
};

// Tamaño fijo de la cabecera (sin payload).
inline constexpr std::size_t FRAME_HEADER_LEN = 4 + 1 + 1 + 4;  // = 10 bytes

// Representación in-memory de un frame. El payload se mueve con std::vector
// para no copiar megabytes innecesariamente.
struct Frame {
    MsgType  type   = MsgType::PING;
    std::uint8_t flags  = FLAG_NONE;
    std::vector<std::uint8_t> payload;
};

// ─────────────────────────────────────────────────────────────────────────────
// Serialize / parse
// ─────────────────────────────────────────────────────────────────────────────
//
// Devuelve los bytes a enviar por el pipe. NO incluye HMAC — el caller
// (pipe_server) lo añade en el frame siguiente.
[[nodiscard]] std::vector<std::uint8_t> serialize(const Frame& f);

// Resultado de parseo. status indica qué pasó.
enum class ParseStatus {
    OK,
    INCOMPLETE,        // necesito más bytes para tener la cabecera + payload completos
    BAD_MAGIC,         // header empieza con algo que no es "ETHC"
    PAYLOAD_TOO_BIG,   // length excede MAX_PAYLOAD_BYTES
    BAD_FLAGS,         // flags con bits no reconocidos seteados
};

struct ParseResult {
    ParseStatus status = ParseStatus::INCOMPLETE;
    std::size_t bytes_consumed = 0;  // cuántos bytes del buffer se usaron
    Frame frame;                      // válido solo si status == OK
};

// Intenta parsear UN frame del buffer dado. No avanza el buffer — el caller
// debe descartar bytes_consumed bytes después. Si retorna INCOMPLETE, el
// caller debe esperar más bytes y reintentar con el buffer extendido.
[[nodiscard]] ParseResult parse(std::span<const std::uint8_t> buffer);

// Helper humano-legible para logging.
[[nodiscard]] std::string_view type_name(MsgType t) noexcept;

} // namespace eth::ipc
