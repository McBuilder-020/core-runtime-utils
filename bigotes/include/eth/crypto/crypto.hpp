// Módulo crypto del guardian.
//
// Wrappers minimalistas alrededor de mbedTLS. Solo expone lo que el guardian
// necesita; NO es una librería crypto general purpose.
//
// Decisiones:
//   - AES-256-GCM autenticado (12B nonce + 16B tag). El único modo simétrico
//     que usamos. Sin AES-CBC, sin AES-CTR raw, sin nada sin tag.
//   - HKDF-SHA256 para derivación de keys (HWID + master_secret → KEK; etc).
//   - HMAC-SHA256 para firmar frames IPC y para HMAC tail del bundle.
//   - RNG: mbedtls_ctr_drbg seeded por mbedtls_entropy_context (que usa
//     CryptGenRandom en Win, /dev/urandom en Unix).
//
// Convenciones de error: las funciones devuelven bool, y en error logean con
// ETH_ERR. Las que producen output toman span<byte> de salida con tamaño exacto.
// Cero excepciones — mbedTLS retorna int negativos para error.

#pragma once

#include <array>
#include <cstdint>
#include <span>
#include <vector>

namespace eth::crypto {

// ─────────────────────────────────────────────────────────────────────────────
// Constantes de tamaño
// ─────────────────────────────────────────────────────────────────────────────
inline constexpr std::size_t AES_KEY_LEN   = 32;  // AES-256
inline constexpr std::size_t AES_NONCE_LEN = 12;  // GCM standard nonce
inline constexpr std::size_t AES_TAG_LEN   = 16;  // GCM standard tag
inline constexpr std::size_t SHA256_LEN    = 32;
inline constexpr std::size_t HMAC_LEN      = SHA256_LEN;

// Tipos type-safe para evitar confundir keys de diferentes propósitos en
// llamadas (un Aes256Key NO debería poderse pasar accidentalmente como input
// de un HMAC). C++ no permite distinct typedefs reales, así que envolvemos en
// structs trivialmente copiables.
struct Aes256Key {
    std::array<std::uint8_t, AES_KEY_LEN> bytes{};
};

struct HmacKey {
    std::array<std::uint8_t, AES_KEY_LEN> bytes{};
};

// ─────────────────────────────────────────────────────────────────────────────
// Random bytes — pieza fundamental
// ─────────────────────────────────────────────────────────────────────────────
//
// rng_init() inicializa el CTR-DRBG. Idempotente (cachea). Llamar al boot del
// guardian. Retorna false si la entropía del SO no está disponible (caso
// extremadamente raro — system broken).
[[nodiscard]] bool rng_init();

// Llena `out` con bytes random. Devuelve false si rng_init no se llamó o
// si DRBG retornó error.
[[nodiscard]] bool random_bytes(std::span<std::uint8_t> out);

// Helpers comunes.
[[nodiscard]] Aes256Key random_aes_key();
[[nodiscard]] HmacKey   random_hmac_key();

// Wipe seguro (no se elimina por optimizer). Usar para borrar keys de RAM.
void secure_zero(std::span<std::uint8_t> region) noexcept;

// ─────────────────────────────────────────────────────────────────────────────
// HKDF-SHA256 — derivación de keys
// ─────────────────────────────────────────────────────────────────────────────
//
// HKDF(salt, ikm, info, L) → output de L bytes. RFC 5869.
// Se usa para:
//   - KEK = HKDF(salt=secret_master, ikm=hwid, info="ethernal-kek-v1", L=32)
//   - cache_key = HKDF(salt=hwid, ikm="", info="ethernal-cache-v1", L=32)
//   - ipc_hmac_key = HKDF(salt=token_random, ikm=launcher_secret, info="ipc-v1", L=32)
//
// Devuelve false si los tamaños son inconsistentes o mbedTLS falla.
[[nodiscard]] bool hkdf_sha256(
    std::span<const std::uint8_t> salt,
    std::span<const std::uint8_t> ikm,
    std::span<const std::uint8_t> info,
    std::span<std::uint8_t> out);

// ─────────────────────────────────────────────────────────────────────────────
// AES-256-GCM — cifrado autenticado
// ─────────────────────────────────────────────────────────────────────────────
//
// Encrypt: plaintext → ciphertext (mismo tamaño) + tag (16B). El nonce viene
//   de afuera (debe ser único por llamada con la misma key — usar random_bytes).
// Decrypt: verifica el tag antes de devolver el plaintext. Si falla, el output
//   NO se toca (no se entrega plaintext potencialmente corrupto).
//
// AAD (additional authenticated data) opcional — bytes que NO se cifran pero
// SÍ se autentican. Útil para incluir headers en el HMAC sin gastar payload
// cifrado (ej. version del formato del bundle).
//
// ciphertext.size() debe igualar plaintext.size().
[[nodiscard]] bool aes_gcm_encrypt(
    const Aes256Key& key,
    std::span<const std::uint8_t, AES_NONCE_LEN> nonce,
    std::span<const std::uint8_t> aad,
    std::span<const std::uint8_t> plaintext,
    std::span<std::uint8_t> ciphertext,
    std::span<std::uint8_t, AES_TAG_LEN> tag_out);

[[nodiscard]] bool aes_gcm_decrypt(
    const Aes256Key& key,
    std::span<const std::uint8_t, AES_NONCE_LEN> nonce,
    std::span<const std::uint8_t> aad,
    std::span<const std::uint8_t> ciphertext,
    std::span<const std::uint8_t, AES_TAG_LEN> tag,
    std::span<std::uint8_t> plaintext_out);

// ─────────────────────────────────────────────────────────────────────────────
// SHA-256 (hash simple, una pasada)
// ─────────────────────────────────────────────────────────────────────────────
//
// Identifica el contenido de un paquete del modpack: su nombre en la caché y en R2 es este hash.
[[nodiscard]] bool sha256(
    std::span<const std::uint8_t> message,
    std::span<std::uint8_t, SHA256_LEN> out);

// ─────────────────────────────────────────────────────────────────────────────
// HMAC-SHA256
// ─────────────────────────────────────────────────────────────────────────────
//
// Firma un mensaje. Usado para:
//   - HMAC tail del .ethmodpkg
//   - HMAC de cada frame IPC (F2.8)
[[nodiscard]] bool hmac_sha256(
    const HmacKey& key,
    std::span<const std::uint8_t> message,
    std::span<std::uint8_t, HMAC_LEN> out);

// Verifica HMAC en tiempo constante (defensa contra timing attacks).
// Retorna true si match.
[[nodiscard]] bool hmac_verify(
    const HmacKey& key,
    std::span<const std::uint8_t> message,
    std::span<const std::uint8_t, HMAC_LEN> expected);

// ─────────────────────────────────────────────────────────────────────────────
// Self-test — sanity check al boot (G.3)
// ─────────────────────────────────────────────────────────────────────────────
//
// Corre un round-trip de cada primitiva y un puñado de KAT (known answer
// tests). Útil para verificar que la build está vinculada correctamente con
// mbedTLS y que el RNG está disponible. Si retorna false el guardian debe
// abortar — algo crítico está mal.
[[nodiscard]] bool self_test();

} // namespace eth::crypto
