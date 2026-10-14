// RNG: ctr_drbg sobre mbedtls_entropy.
//
// Decisión: instancia GLOBAL inicializada una vez. mbedTLS no es thread-safe
// para el mismo ctr_drbg, así que la protegemos con un mutex. El throughput
// del RNG no es crítico (lo usamos en arranque + cada blob de bundle); el
// overhead del mutex es despreciable.

#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <mbedtls/ctr_drbg.h>
#include <mbedtls/entropy.h>

#include <atomic>
#include <cstring>
#include <mutex>

namespace eth::crypto {

namespace {

std::mutex g_rng_mutex;
mbedtls_entropy_context  g_entropy{};
mbedtls_ctr_drbg_context g_drbg{};
std::atomic<bool> g_initialized{false};

// Etiqueta que va en el seed del DRBG. Aporta domain separation entre nuestro
// uso y cualquier otro consumidor que use el mismo binario en el futuro.
constexpr const char* PERSONALIZATION = "ethernal-guardian/rng-v1";

} // anonymous namespace

bool rng_init() {
    if (g_initialized.load(std::memory_order_acquire)) return true;
    std::lock_guard lock(g_rng_mutex);
    if (g_initialized.load(std::memory_order_relaxed)) return true;

    mbedtls_entropy_init(&g_entropy);
    mbedtls_ctr_drbg_init(&g_drbg);

    const int rc = mbedtls_ctr_drbg_seed(
        &g_drbg, mbedtls_entropy_func, &g_entropy,
        reinterpret_cast<const unsigned char*>(PERSONALIZATION),
        std::strlen(PERSONALIZATION));
    if (rc != 0) {
        ETH_ERR("mbedtls_ctr_drbg_seed falló: -0x" << std::hex << -rc << std::dec);
        mbedtls_ctr_drbg_free(&g_drbg);
        mbedtls_entropy_free(&g_entropy);
        return false;
    }
    g_initialized.store(true, std::memory_order_release);
    return true;
}

bool random_bytes(std::span<std::uint8_t> out) {
    if (!g_initialized.load(std::memory_order_acquire)) {
        ETH_ERR("random_bytes llamado sin rng_init");
        return false;
    }
    std::lock_guard lock(g_rng_mutex);
    const int rc = mbedtls_ctr_drbg_random(&g_drbg, out.data(), out.size());
    if (rc != 0) {
        ETH_ERR("mbedtls_ctr_drbg_random falló: -0x" << std::hex << -rc << std::dec);
        return false;
    }
    return true;
}

Aes256Key random_aes_key() {
    Aes256Key k{};
    if (!random_bytes(std::span<std::uint8_t>(k.bytes.data(), k.bytes.size()))) {
        // El caller no puede hacer mucho — si falla el RNG el guardian está
        // roto. Devolvemos zeros y dejamos que falle más arriba en la cadena.
        secure_zero(std::span<std::uint8_t>(k.bytes.data(), k.bytes.size()));
    }
    return k;
}

HmacKey random_hmac_key() {
    HmacKey k{};
    if (!random_bytes(std::span<std::uint8_t>(k.bytes.data(), k.bytes.size()))) {
        secure_zero(std::span<std::uint8_t>(k.bytes.data(), k.bytes.size()));
    }
    return k;
}

void secure_zero(std::span<std::uint8_t> region) noexcept {
    // memset_explicit (C23) no está universal todavía. Usamos volatile pointer
    // que es la receta clásica para evitar que el optimizer elimine el zero
    // post-último-uso.
    volatile std::uint8_t* p = region.data();
    for (std::size_t i = 0; i < region.size(); ++i) p[i] = 0;
}

} // namespace eth::crypto
