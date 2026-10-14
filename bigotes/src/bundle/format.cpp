// Serialize/parse del header binario + key derivation.
// (manifest.cpp tiene la parte JSON, separada para que el guardian core no
//  tenga que arrastrar nlohmann/json si en algún momento queremos slim builds.)

#include "eth/bundle/format.hpp"
#include "eth/log.hpp"

#include <cstring>

namespace eth::bundle {

namespace {

// Helpers little-endian.
inline void w_u16(std::uint8_t* p, std::uint16_t v) noexcept {
    p[0] = std::uint8_t(v & 0xFF);
    p[1] = std::uint8_t((v >> 8) & 0xFF);
}
inline void w_u32(std::uint8_t* p, std::uint32_t v) noexcept {
    p[0] = std::uint8_t( v        & 0xFF);
    p[1] = std::uint8_t((v >>  8) & 0xFF);
    p[2] = std::uint8_t((v >> 16) & 0xFF);
    p[3] = std::uint8_t((v >> 24) & 0xFF);
}
inline void w_u64(std::uint8_t* p, std::uint64_t v) noexcept {
    for (int i = 0; i < 8; ++i) p[i] = std::uint8_t((v >> (8 * i)) & 0xFF);
}
inline std::uint16_t r_u16(const std::uint8_t* p) noexcept {
    return std::uint16_t(p[0]) | (std::uint16_t(p[1]) << 8);
}
inline std::uint32_t r_u32(const std::uint8_t* p) noexcept {
    return  std::uint32_t(p[0])
         | (std::uint32_t(p[1]) <<  8)
         | (std::uint32_t(p[2]) << 16)
         | (std::uint32_t(p[3]) << 24);
}
inline std::uint64_t r_u64(const std::uint8_t* p) noexcept {
    std::uint64_t r = 0;
    for (int i = 0; i < 8; ++i) r |= std::uint64_t(p[i]) << (8 * i);
    return r;
}

} // anonymous namespace

std::array<std::uint8_t, HEADER_LEN> Header::to_bytes() const noexcept {
    std::array<std::uint8_t, HEADER_LEN> out{};
    // Layout:
    //  [0..12)   magic
    //  [12..14)  format_version
    //  [14..16)  flags
    //  [16..24)  index_offset
    //  [24..28)  index_size
    //  [28..60)  hmac_tail (32B)
    //  [60..64)  reserved (0x00)
    std::memcpy(out.data(),     MAGIC.data(), MAGIC.size());
    w_u16(out.data() + 12,      format_version);
    w_u16(out.data() + 14,      flags);
    w_u64(out.data() + 16,      index_offset);
    w_u32(out.data() + 24,      index_size);
    std::memcpy(out.data() + HMAC_OFFSET_IN_HEADER, hmac_tail.data(), hmac_tail.size());
    // bytes 60..64 quedan en 0 (reserved).
    return out;
}

bool Header::from_bytes(std::span<const std::uint8_t> buffer, Header& out) noexcept {
    if (buffer.size() < HEADER_LEN) {
        ETH_ERR("bundle header: buffer demasiado corto (" << buffer.size() << "B)");
        return false;
    }
    if (std::memcmp(buffer.data(), MAGIC.data(), MAGIC.size()) != 0) {
        ETH_ERR("bundle header: magic no matchea");
        return false;
    }
    out.format_version = r_u16(buffer.data() + 12);
    out.flags          = r_u16(buffer.data() + 14);
    out.index_offset   = r_u64(buffer.data() + 16);
    out.index_size     = r_u32(buffer.data() + 24);
    std::memcpy(out.hmac_tail.data(),
                buffer.data() + HMAC_OFFSET_IN_HEADER, 32);
    if (out.format_version != CURRENT_FORMAT_VERSION) {
        ETH_ERR("bundle header: version desconocida " << out.format_version);
        return false;
    }
    return true;
}

bool derive_keys(std::span<const std::uint8_t, 32> session_key, DerivedKeys& out) {
    static constexpr std::array<std::uint8_t, 16> info_aes  = {
        'e','t','h','m','o','d','p','k','g','-','a','e','s','-','v','1'
    };
    static constexpr std::array<std::uint8_t, 17> info_hmac = {
        'e','t','h','m','o','d','p','k','g','-','h','m','a','c','-','v','1'
    };
    // Salt vacío: la entropía viene del session_key, no necesitamos salt extra.
    std::span<const std::uint8_t> empty_salt{};

    if (!eth::crypto::hkdf_sha256(
            empty_salt,
            std::span<const std::uint8_t>(session_key.data(), 32),
            std::span<const std::uint8_t>(info_aes.data(), info_aes.size()),
            std::span<std::uint8_t>(out.aes.bytes.data(), out.aes.bytes.size())))
    {
        ETH_ERR("derive_keys: HKDF aes falló");
        return false;
    }
    if (!eth::crypto::hkdf_sha256(
            empty_salt,
            std::span<const std::uint8_t>(session_key.data(), 32),
            std::span<const std::uint8_t>(info_hmac.data(), info_hmac.size()),
            std::span<std::uint8_t>(out.hmac.bytes.data(), out.hmac.bytes.size())))
    {
        ETH_ERR("derive_keys: HKDF hmac falló");
        return false;
    }
    return true;
}

} // namespace eth::bundle
