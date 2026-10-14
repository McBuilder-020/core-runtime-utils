// AES-256-GCM wrapper.
//
// mbedTLS expone mbedtls_gcm_context con setkey/starts/update/finish. Nuestro
// API es "one-shot" — toma todo el plaintext y devuelve todo el ciphertext.
// Suficiente para nuestros casos (clases Java < 100KB, bundles < 200MB que
// procesamos blob-a-blob, no en una sola llamada).

#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <mbedtls/gcm.h>

#include <cstring>

namespace eth::crypto {

namespace {

// RAII wrapper para asegurar mbedtls_gcm_free incluso si retornamos por error.
class GcmCtx {
public:
    GcmCtx() { mbedtls_gcm_init(&ctx_); }
    ~GcmCtx() { mbedtls_gcm_free(&ctx_); }
    GcmCtx(const GcmCtx&) = delete;
    GcmCtx& operator=(const GcmCtx&) = delete;
    mbedtls_gcm_context* raw() noexcept { return &ctx_; }
private:
    mbedtls_gcm_context ctx_;
};

bool setkey_256(GcmCtx& ctx, const Aes256Key& key) {
    const int rc = mbedtls_gcm_setkey(ctx.raw(), MBEDTLS_CIPHER_ID_AES,
                                       key.bytes.data(),
                                       static_cast<unsigned int>(AES_KEY_LEN * 8));
    if (rc != 0) {
        ETH_ERR("mbedtls_gcm_setkey falló: -0x" << std::hex << -rc << std::dec);
        return false;
    }
    return true;
}

} // anonymous namespace

bool aes_gcm_encrypt(
    const Aes256Key& key,
    std::span<const std::uint8_t, AES_NONCE_LEN> nonce,
    std::span<const std::uint8_t> aad,
    std::span<const std::uint8_t> plaintext,
    std::span<std::uint8_t> ciphertext,
    std::span<std::uint8_t, AES_TAG_LEN> tag_out)
{
    if (ciphertext.size() != plaintext.size()) {
        ETH_ERR("aes_gcm_encrypt: ciphertext size (" << ciphertext.size()
                << ") != plaintext size (" << plaintext.size() << ")");
        return false;
    }

    GcmCtx ctx;
    if (!setkey_256(ctx, key)) return false;

    const int rc = mbedtls_gcm_crypt_and_tag(
        ctx.raw(),
        MBEDTLS_GCM_ENCRYPT,
        plaintext.size(),
        nonce.data(),  static_cast<std::size_t>(nonce.size()),
        aad.data(),    aad.size(),
        plaintext.data(),
        ciphertext.data(),
        AES_TAG_LEN,   tag_out.data());
    if (rc != 0) {
        ETH_ERR("mbedtls_gcm_crypt_and_tag (encrypt) falló: -0x"
                << std::hex << -rc << std::dec);
        return false;
    }
    return true;
}

bool aes_gcm_decrypt(
    const Aes256Key& key,
    std::span<const std::uint8_t, AES_NONCE_LEN> nonce,
    std::span<const std::uint8_t> aad,
    std::span<const std::uint8_t> ciphertext,
    std::span<const std::uint8_t, AES_TAG_LEN> tag,
    std::span<std::uint8_t> plaintext_out)
{
    if (plaintext_out.size() != ciphertext.size()) {
        ETH_ERR("aes_gcm_decrypt: plaintext_out size (" << plaintext_out.size()
                << ") != ciphertext size (" << ciphertext.size() << ")");
        return false;
    }

    GcmCtx ctx;
    if (!setkey_256(ctx, key)) return false;

    const int rc = mbedtls_gcm_auth_decrypt(
        ctx.raw(),
        ciphertext.size(),
        nonce.data(),  static_cast<std::size_t>(nonce.size()),
        aad.data(),    aad.size(),
        tag.data(),    AES_TAG_LEN,
        ciphertext.data(),
        plaintext_out.data());
    if (rc != 0) {
        // mbedtls_gcm_auth_decrypt devuelve MBEDTLS_ERR_GCM_AUTH_FAILED (-0x12)
        // si el tag no matchea. Es lo más común — caller debe diferenciarlo de
        // un error sistémico (puerto roto, key inválida).
        ETH_WARN("aes_gcm_decrypt falló: -0x" << std::hex << -rc << std::dec
                 << " (probablemente tag mismatch — bundle tampered o key wrong)");
        // Defensa: si decrypt falla, mbedTLS YA debería haber dejado output en
        // un estado indefinido; cero-out para que el caller no use basura.
        secure_zero(plaintext_out);
        return false;
    }
    return true;
}

} // namespace eth::crypto
