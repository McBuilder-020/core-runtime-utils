// HMAC-SHA256 wrapper + constant-time verify.

#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <mbedtls/md.h>

namespace eth::crypto {

bool hmac_sha256(
    const HmacKey& key,
    std::span<const std::uint8_t> message,
    std::span<std::uint8_t, HMAC_LEN> out)
{
    const mbedtls_md_info_t* md = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    if (!md) {
        ETH_ERR("mbedtls_md_info_from_type SHA256 falló");
        return false;
    }
    const int rc = mbedtls_md_hmac(md,
                                    key.bytes.data(), key.bytes.size(),
                                    message.data(),   message.size(),
                                    out.data());
    if (rc != 0) {
        ETH_ERR("mbedtls_md_hmac falló: -0x" << std::hex << -rc << std::dec);
        return false;
    }
    return true;
}

bool sha256(
    std::span<const std::uint8_t> message,
    std::span<std::uint8_t, SHA256_LEN> out)
{
    const mbedtls_md_info_t* md = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    if (!md) {
        ETH_ERR("mbedtls_md_info_from_type SHA256 falló");
        return false;
    }
    const int rc = mbedtls_md(md, message.data(), message.size(), out.data());
    if (rc != 0) {
        ETH_ERR("mbedtls_md falló: -0x" << std::hex << -rc << std::dec);
        return false;
    }
    return true;
}

bool hmac_verify(
    const HmacKey& key,
    std::span<const std::uint8_t> message,
    std::span<const std::uint8_t, HMAC_LEN> expected)
{
    std::uint8_t computed[HMAC_LEN]{};
    if (!hmac_sha256(key, message, std::span<std::uint8_t, HMAC_LEN>(computed, HMAC_LEN))) {
        return false;
    }

    // Constant-time compare: defender contra timing side-channels que revelarían
    // cuántos bytes match (un attacker no debe poder iterar byte-a-byte).
    std::uint8_t diff = 0;
    for (std::size_t i = 0; i < HMAC_LEN; ++i) {
        diff = static_cast<std::uint8_t>(diff | (computed[i] ^ expected[i]));
    }
    // Cleanup defensivo.
    for (std::size_t i = 0; i < HMAC_LEN; ++i) computed[i] = 0;
    return diff == 0;
}

} // namespace eth::crypto
