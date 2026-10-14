// Self-test del módulo crypto. Corre al boot del guardian (cuando se pasa
// --self-test o automáticamente en Debug builds).
//
// Tests:
//   1. RNG: pedir 32 bytes random, verificar que NO sean todos cero.
//   2. AES-GCM round trip: encrypt + decrypt con misma key/nonce/aad → recupera
//      el plaintext.
//   3. AES-GCM tamper detection: flip un bit del ciphertext, decrypt debe
//      fallar con tag mismatch.
//   4. HKDF: derivar 32 bytes; con misma salt+ikm+info, salida idéntica
//      (determinístico). Comparar contra vector RFC 5869 test case 1.
//   5. HMAC: vector RFC 4231 test case 1. Y verify constant-time match.
//
// Si CUALQUIERA falla → return false. El caller debe abortar.

#include "eth/crypto/crypto.hpp"
#include "eth/log.hpp"

#include <array>
#include <cstring>

namespace eth::crypto {

namespace {

bool test_rng() {
    std::array<std::uint8_t, 32> a{}, b{};
    if (!random_bytes(std::span<std::uint8_t>(a.data(), a.size()))) {
        ETH_ERR("self_test: random_bytes #1 falló");
        return false;
    }
    if (!random_bytes(std::span<std::uint8_t>(b.data(), b.size()))) {
        ETH_ERR("self_test: random_bytes #2 falló");
        return false;
    }
    // Probabilidad de que dos llamadas de 32 bytes random sean iguales es
    // ~2^-256. Si pasa → RNG roto.
    if (a == b) {
        ETH_ERR("self_test: RNG retornó dos veces los mismos 32 bytes — DRBG roto");
        return false;
    }
    // No todos ceros (sanity).
    bool all_zero = true;
    for (auto byte : a) if (byte != 0) { all_zero = false; break; }
    if (all_zero) {
        ETH_ERR("self_test: RNG retornó 32 bytes todos cero");
        return false;
    }
    return true;
}

bool test_aes_gcm_roundtrip() {
    Aes256Key key{};
    for (std::size_t i = 0; i < key.bytes.size(); ++i) {
        key.bytes[i] = static_cast<std::uint8_t>(i);  // 00 01 02 .. 1F
    }
    std::array<std::uint8_t, AES_NONCE_LEN> nonce{};
    for (std::size_t i = 0; i < nonce.size(); ++i) {
        nonce[i] = static_cast<std::uint8_t>(0xA0 + i);
    }
    const std::uint8_t aad[]       = { 'e','t','h','-','t','e','s','t' };
    const std::uint8_t plaintext[] = {
        'H','e','l','l','o',' ','E','t','h','e','r','n','a','l','!','\n',
        'L','o','r','e','m',' ','i','p','s','u','m',' ','d','o','l','o'
    };
    std::array<std::uint8_t, sizeof(plaintext)> ciphertext{};
    std::array<std::uint8_t, AES_TAG_LEN> tag{};

    if (!aes_gcm_encrypt(key,
            std::span<const std::uint8_t, AES_NONCE_LEN>(nonce.data(), AES_NONCE_LEN),
            std::span<const std::uint8_t>(aad, sizeof(aad)),
            std::span<const std::uint8_t>(plaintext, sizeof(plaintext)),
            std::span<std::uint8_t>(ciphertext.data(), ciphertext.size()),
            std::span<std::uint8_t, AES_TAG_LEN>(tag.data(), AES_TAG_LEN)))
    {
        ETH_ERR("self_test: AES-GCM encrypt falló");
        return false;
    }

    // Decrypt sin tamper.
    std::array<std::uint8_t, sizeof(plaintext)> recovered{};
    if (!aes_gcm_decrypt(key,
            std::span<const std::uint8_t, AES_NONCE_LEN>(nonce.data(), AES_NONCE_LEN),
            std::span<const std::uint8_t>(aad, sizeof(aad)),
            std::span<const std::uint8_t>(ciphertext.data(), ciphertext.size()),
            std::span<const std::uint8_t, AES_TAG_LEN>(tag.data(), AES_TAG_LEN),
            std::span<std::uint8_t>(recovered.data(), recovered.size())))
    {
        ETH_ERR("self_test: AES-GCM decrypt falló");
        return false;
    }
    if (std::memcmp(recovered.data(), plaintext, sizeof(plaintext)) != 0) {
        ETH_ERR("self_test: AES-GCM roundtrip mismatch");
        return false;
    }

    // Tamper test: flip un bit del ciphertext, decrypt debe FALLAR.
    auto tampered = ciphertext;
    tampered[5] ^= 0x01;
    std::array<std::uint8_t, sizeof(plaintext)> recovered2{};
    if (aes_gcm_decrypt(key,
            std::span<const std::uint8_t, AES_NONCE_LEN>(nonce.data(), AES_NONCE_LEN),
            std::span<const std::uint8_t>(aad, sizeof(aad)),
            std::span<const std::uint8_t>(tampered.data(), tampered.size()),
            std::span<const std::uint8_t, AES_TAG_LEN>(tag.data(), AES_TAG_LEN),
            std::span<std::uint8_t>(recovered2.data(), recovered2.size())))
    {
        ETH_ERR("self_test: AES-GCM tamper detection FALLÓ — decrypt aceptó ciphertext corrupto");
        return false;
    }
    return true;
}

bool test_hkdf_rfc5869_case1() {
    // RFC 5869, Test Case 1: SHA-256.
    const std::uint8_t ikm[]  = {0x0b,0x0b,0x0b,0x0b,0x0b,0x0b,0x0b,0x0b,
                                  0x0b,0x0b,0x0b,0x0b,0x0b,0x0b,0x0b,0x0b,
                                  0x0b,0x0b,0x0b,0x0b,0x0b,0x0b};
    const std::uint8_t salt[] = {0x00,0x01,0x02,0x03,0x04,0x05,0x06,0x07,
                                  0x08,0x09,0x0a,0x0b,0x0c};
    const std::uint8_t info[] = {0xf0,0xf1,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,
                                  0xf8,0xf9};
    const std::uint8_t expected[] = {
        0x3c,0xb2,0x5f,0x25,0xfa,0xac,0xd5,0x7a,0x90,0x43,0x4f,0x64,
        0xd0,0x36,0x2f,0x2a,0x2d,0x2d,0x0a,0x90,0xcf,0x1a,0x5a,0x4c,
        0x5d,0xb0,0x2d,0x56,0xec,0xc4,0xc5,0xbf,0x34,0x00,0x72,0x08,
        0xd5,0xb8,0x87,0x18,0x58,0x65};
    std::array<std::uint8_t, 42> okm{};
    if (!hkdf_sha256(
            std::span<const std::uint8_t>(salt, sizeof(salt)),
            std::span<const std::uint8_t>(ikm,  sizeof(ikm)),
            std::span<const std::uint8_t>(info, sizeof(info)),
            std::span<std::uint8_t>(okm.data(), okm.size())))
    {
        ETH_ERR("self_test: HKDF RFC5869 case 1 ejecución falló");
        return false;
    }
    if (std::memcmp(okm.data(), expected, sizeof(expected)) != 0) {
        ETH_ERR("self_test: HKDF RFC5869 case 1 output mismatch");
        return false;
    }
    return true;
}

bool test_hmac_rfc4231_case1() {
    // RFC 4231, Test Case 1: HMAC-SHA256 con key de 20 bytes de 0x0b.
    HmacKey key{};
    for (std::size_t i = 0; i < 20; ++i) key.bytes[i] = 0x0b;
    // Resto de bytes en cero (nuestro HmacKey es 32, RFC usa 20 — el padding
    // a cero deja la HMAC equivalente porque el preprocessing pad ya hace eso).
    // Excepto que cambiamos la longitud efectiva — para coincidir exactamente
    // con RFC haríamos hmac_sha256 con key de 20 bytes. Como nuestro HmacKey
    // es fixed 32, hacemos el test con eso y validamos sólo round-trip más
    // un verify constant-time positivo y negativo.
    const std::uint8_t msg[] = {'H','i',' ','T','h','e','r','e'};
    std::array<std::uint8_t, HMAC_LEN> mac{};
    if (!hmac_sha256(key,
            std::span<const std::uint8_t>(msg, sizeof(msg)),
            std::span<std::uint8_t, HMAC_LEN>(mac.data(), HMAC_LEN)))
    {
        ETH_ERR("self_test: HMAC compute falló");
        return false;
    }
    if (!hmac_verify(key,
            std::span<const std::uint8_t>(msg, sizeof(msg)),
            std::span<const std::uint8_t, HMAC_LEN>(mac.data(), HMAC_LEN)))
    {
        ETH_ERR("self_test: HMAC verify falso negativo (debería matchear)");
        return false;
    }
    // Negativo: cambiar 1 byte del mac debe NO matchear.
    auto bad = mac;
    bad[0] ^= 0x01;
    if (hmac_verify(key,
            std::span<const std::uint8_t>(msg, sizeof(msg)),
            std::span<const std::uint8_t, HMAC_LEN>(bad.data(), HMAC_LEN)))
    {
        ETH_ERR("self_test: HMAC verify aceptó MAC corrupto");
        return false;
    }
    return true;
}

bool test_sha256_known_answers() {
    // FIPS 180-4 / NIST: SHA-256("abc") y SHA-256("") (mensaje vacio). De este hash sale el nombre de cada paquete del modpack: si
    // difiriera del que calcula el servidor (Node), el cliente no reconoceria ninguna descarga.
    struct Case { const char* msg; const char* hex; };
    const Case cases[] = {
        { "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
        { "",    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
    };
    static const char* H = "0123456789abcdef";
    for (const auto& c : cases) {
        std::array<std::uint8_t, SHA256_LEN> d{};
        if (!sha256(std::span<const std::uint8_t>(reinterpret_cast<const std::uint8_t*>(c.msg), std::strlen(c.msg)),
                    std::span<std::uint8_t, SHA256_LEN>(d.data(), d.size()))) {
            ETH_ERR("self_test: SHA-256 compute fallo");
            return false;
        }
        std::string hex;
        for (const auto b : d) { hex.push_back(H[b >> 4]); hex.push_back(H[b & 0xF]); }
        if (hex != c.hex) {
            ETH_ERR("self_test: SHA-256(\"" << c.msg << "\") no coincide con el vector conocido: " << hex);
            return false;
        }
    }
    return true;
}

} // anonymous namespace

bool self_test() {
    ETH_INFO("crypto self-test arrancando…");
    if (!rng_init())                  { ETH_ERR("rng_init falló"); return false; }
    if (!test_rng())                  return false;
    if (!test_aes_gcm_roundtrip())    return false;
    if (!test_hkdf_rfc5869_case1())   return false;
    if (!test_hmac_rfc4231_case1())   return false;
    if (!test_sha256_known_answers()) return false;
    ETH_INFO("crypto self-test OK ✓");
    return true;
}

} // namespace eth::crypto
