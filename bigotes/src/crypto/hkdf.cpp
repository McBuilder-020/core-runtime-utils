// HKDF-SHA256 (RFC 5869).
//
// mbedTLS expone mbedtls_hkdf directamente desde 3.0. Hacemos un wrapper que
// usa el API más idiomático de eth::crypto (spans en lugar de pointers + len).

#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <mbedtls/hkdf.h>
#include <mbedtls/md.h>

namespace eth::crypto {

bool hkdf_sha256(
    std::span<const std::uint8_t> salt,
    std::span<const std::uint8_t> ikm,
    std::span<const std::uint8_t> info,
    std::span<std::uint8_t> out)
{
    // Salt vacío es legal en HKDF (RFC 5869, sec 2.2). Mismo para info.
    // IKM vacío sería un misuse; loggeamos pero seguimos.
    if (ikm.empty()) {
        ETH_WARN("hkdf_sha256: IKM vacío — caller probablemente tiene un bug");
    }
    if (out.empty()) {
        ETH_ERR("hkdf_sha256: output buffer vacío");
        return false;
    }
    // HKDF-SHA256 puede generar hasta 255 * 32 = 8160 bytes; más sería un error
    // de uso (se podría chain, pero no lo necesitamos).
    if (out.size() > 255 * SHA256_LEN) {
        ETH_ERR("hkdf_sha256: output " << out.size() << "B excede 8160B max");
        return false;
    }

    const mbedtls_md_info_t* md = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    if (!md) {
        ETH_ERR("mbedtls_md_info_from_type SHA256 falló (build sin SHA256?)");
        return false;
    }

    const int rc = mbedtls_hkdf(
        md,
        salt.data(), salt.size(),
        ikm.data(),  ikm.size(),
        info.data(), info.size(),
        out.data(),  out.size());
    if (rc != 0) {
        ETH_ERR("mbedtls_hkdf falló: -0x" << std::hex << -rc << std::dec);
        return false;
    }
    return true;
}

} // namespace eth::crypto
