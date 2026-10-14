#include "eth/ipc/frame.hpp"
#include "eth/log.hpp"

#include <cstring>

namespace eth::ipc {

// Helpers little-endian. Defensa contra plataformas big-endian (no relevante
// hoy — Win/Linux/macOS son LE en x86/ARM — pero es trivial mantenerlo correcto).
static void write_u32_le(std::uint8_t* dst, std::uint32_t v) noexcept {
    dst[0] = static_cast<std::uint8_t>(v & 0xFFu);
    dst[1] = static_cast<std::uint8_t>((v >> 8) & 0xFFu);
    dst[2] = static_cast<std::uint8_t>((v >> 16) & 0xFFu);
    dst[3] = static_cast<std::uint8_t>((v >> 24) & 0xFFu);
}

static std::uint32_t read_u32_le(const std::uint8_t* src) noexcept {
    return  static_cast<std::uint32_t>(src[0])
         | (static_cast<std::uint32_t>(src[1]) << 8)
         | (static_cast<std::uint32_t>(src[2]) << 16)
         | (static_cast<std::uint32_t>(src[3]) << 24);
}

std::vector<std::uint8_t> serialize(const Frame& f) {
    if (f.payload.size() > MAX_PAYLOAD_BYTES) {
        // Defensa programmer-error: si alguien intenta serializar un payload
        // gigante, mejor crash early que enviar basura. El caller debe
        // fragmentar (FLAG_FRAGMENTED) si necesita > 16 MiB — futuro.
        ETH_ERR("serialize: payload " << f.payload.size() << "B excede MAX " << MAX_PAYLOAD_BYTES);
        return {};
    }

    const auto payload_len = static_cast<std::uint32_t>(f.payload.size());
    std::vector<std::uint8_t> out(FRAME_HEADER_LEN + payload_len);

    write_u32_le(out.data(), FRAME_MAGIC);
    out[4] = static_cast<std::uint8_t>(f.type);
    out[5] = f.flags;
    write_u32_le(out.data() + 6, payload_len);

    if (payload_len > 0) {
        std::memcpy(out.data() + FRAME_HEADER_LEN, f.payload.data(), payload_len);
    }
    return out;
}

ParseResult parse(std::span<const std::uint8_t> buffer) {
    ParseResult r{};

    // Aún no llegó la cabecera completa — esperar.
    if (buffer.size() < FRAME_HEADER_LEN) {
        r.status = ParseStatus::INCOMPLETE;
        return r;
    }

    const std::uint32_t magic = read_u32_le(buffer.data());
    if (magic != FRAME_MAGIC) {
        r.status = ParseStatus::BAD_MAGIC;
        r.bytes_consumed = 0;
        return r;
    }

    const auto type  = static_cast<MsgType>(buffer[4]);
    const auto flags = buffer[5];
    const std::uint32_t length = read_u32_le(buffer.data() + 6);

    if (length > MAX_PAYLOAD_BYTES) {
        r.status = ParseStatus::PAYLOAD_TOO_BIG;
        r.bytes_consumed = 0;
        return r;
    }

    // Validar flags: solo los bits conocidos. Si llegan bits desconocidos es
    // que el peer está mintiendo o hay un version skew → rechazar.
    constexpr std::uint8_t known_flags = FLAG_COMPRESSED | FLAG_ENCRYPTED | FLAG_FRAGMENTED;
    if ((flags & ~known_flags) != 0) {
        r.status = ParseStatus::BAD_FLAGS;
        r.bytes_consumed = 0;
        return r;
    }

    const std::size_t total_needed = FRAME_HEADER_LEN + length;
    if (buffer.size() < total_needed) {
        r.status = ParseStatus::INCOMPLETE;
        return r;
    }

    // Tenemos el frame completo. Construir el resultado.
    r.frame.type  = type;
    r.frame.flags = flags;
    if (length > 0) {
        r.frame.payload.assign(
            buffer.data() + FRAME_HEADER_LEN,
            buffer.data() + FRAME_HEADER_LEN + length
        );
    }
    r.status = ParseStatus::OK;
    r.bytes_consumed = total_needed;
    return r;
}

std::string_view type_name(MsgType t) noexcept {
    switch (t) {
        case MsgType::HANDSHAKE:     return "HANDSHAKE";
        case MsgType::LIST_MODS:     return "LIST_MODS";
        case MsgType::GET_CLASS:     return "GET_CLASS";
        case MsgType::GET_RESOURCE:  return "GET_RESOURCE";
        case MsgType::PING:          return "PING";
        case MsgType::GET_MOD_JAR:   return "GET_MOD_JAR";
        case MsgType::HANDSHAKE_ACK: return "HANDSHAKE_ACK";
        case MsgType::MOD_LIST:      return "MOD_LIST";
        case MsgType::CLASS_BYTES:   return "CLASS_BYTES";
        case MsgType::RES_BYTES:     return "RES_BYTES";
        case MsgType::PONG:          return "PONG";
        case MsgType::MOD_JAR_BYTES: return "MOD_JAR_BYTES";
        case MsgType::SHUTDOWN:      return "SHUTDOWN";
        case MsgType::NOT_FOUND:     return "NOT_FOUND";
        case MsgType::REJECT:        return "REJECT";
    }
    return "UNKNOWN";
}

} // namespace eth::ipc
