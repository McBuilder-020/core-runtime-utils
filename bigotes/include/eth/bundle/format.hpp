// Formato .ethmodpkg
// ════════════════════════════════════════════════════════════════════════════
//
// Container binario que empaqueta N mods cifrados con AES-256-GCM.
// Diseñado para descifrado LAZY por entry (una clase o resource a la vez), no
// jar entero — eso permite que el guardian solo descifre las clases que la
// JVM realmente pida.
//
// Layout en disco:
// ┌────────────────────────────────────────────────────────────────────────┐
// │ HEADER (fixed 64 bytes)                                                │
// │  ├─ magic         "ETHMODPKG" + 3 bytes 0x00 padding   (12 B)          │
// │  ├─ format_ver    u16 LE                                (2 B)          │
// │  ├─ flags         u16 LE                                (2 B)          │
// │  ├─ index_offset  u64 LE  — donde empieza el index blob (8 B)          │
// │  ├─ index_size    u32 LE  — bytes del index blob completo (4 B)        │
// │  ├─ hmac_tail     HMAC-SHA256 del archivo sin este campo (32 B)        │
// │  └─ reserved      padding hasta completar 64 B          (4 B)          │
// ├────────────────────────────────────────────────────────────────────────┤
// │ BLOBS (concatenados, sin alineamiento)                                 │
// │  cada blob = { nonce(12B) || ciphertext(N) || tag(16B) }               │
// │  blob_0, blob_1, …                                                     │
// ├────────────────────────────────────────────────────────────────────────┤
// │ INDEX BLOB (mismo formato: nonce || ct(plaintext_json) || tag)         │
// │   plaintext = JSON con catálogo de mods y sus entries:                 │
// │     { "format": 1,                                                     │
// │       "mods": [                                                        │
// │         { "id": "fabric-api",                                          │
// │           "name": "Fabric API",                                        │
// │           "version": "0.116.7+1.21.1",                                 │
// │           "entries": [                                                 │
// │             { "path": "net/fabricmc/Foo.class",                        │
// │               "is_class": true,                                        │
// │               "offset": 64,                                            │
// │               "size": 12345 } ] } ] }                                  │
// │   offset es relativo al inicio del archivo (apunta al `nonce` del      │
// │   blob de esa entry). size cubre nonce + ct + tag (= 28 + ct_len).     │
// └────────────────────────────────────────────────────────────────────────┘
//
// Key derivation (HKDF-SHA256):
//   aes_key  = HKDF(salt={}, ikm=session_key, info="ethmodpkg-aes-v1",  L=32)
//   hmac_key = HKDF(salt={}, ikm=session_key, info="ethmodpkg-hmac-v1", L=32)
//
// session_key es 32 bytes que:
//   - en producción viene del server (handshake, ver F2.5).
//   - en CLI dev local se pasa con --key <hex64>.

#pragma once

#include "eth/crypto/crypto.hpp"

#include <array>
#include <cstdint>
#include <string>
#include <string_view>

namespace eth::bundle {

// ─────────────────────────────────────────────────────────────────────────────
// Constantes del formato
// ─────────────────────────────────────────────────────────────────────────────
inline constexpr std::array<std::uint8_t, 12> MAGIC = {
    'E','T','H','M','O','D','P','K','G', 0x00, 0x00, 0x00
};
inline constexpr std::uint16_t CURRENT_FORMAT_VERSION = 1;
inline constexpr std::size_t   HEADER_LEN = 64;

// HMAC tail position dentro del header (después de magic + ver + flags +
// offset + size = 12+2+2+8+4 = 28 bytes). El HMAC mismo ocupa 32 bytes.
inline constexpr std::size_t HMAC_OFFSET_IN_HEADER = 28;

// Flags del header.
enum BundleFlags : std::uint16_t {
    BF_NONE       = 0x0000,
    BF_COMPRESSED = 0x0001,  // futuro: zstd dentro del ciphertext
};

// Cada blob individual = 12 nonce + N ct + 16 tag = 28 + N bytes.
inline constexpr std::size_t BLOB_OVERHEAD =
    eth::crypto::AES_NONCE_LEN + eth::crypto::AES_TAG_LEN;

// ─────────────────────────────────────────────────────────────────────────────
// Header serializable
// ─────────────────────────────────────────────────────────────────────────────
struct Header {
    std::uint16_t format_version = CURRENT_FORMAT_VERSION;
    std::uint16_t flags          = BF_NONE;
    std::uint64_t index_offset   = 0;
    std::uint32_t index_size     = 0;  // tamaño TOTAL del index blob (nonce+ct+tag)
    std::array<std::uint8_t, 32> hmac_tail{};  // se rellena al final del write

    // Serializa el header a exactamente HEADER_LEN bytes.
    [[nodiscard]] std::array<std::uint8_t, HEADER_LEN> to_bytes() const noexcept;

    // Parsea un buffer (debe ser >= HEADER_LEN). Devuelve false si magic no
    // matchea o version desconocida.
    [[nodiscard]] static bool from_bytes(
        std::span<const std::uint8_t> buffer, Header& out) noexcept;
};

// ─────────────────────────────────────────────────────────────────────────────
// Entry — descriptor de una clase o recurso individual
// ─────────────────────────────────────────────────────────────────────────────
struct Entry {
    std::string  path;       // ej "net/fabricmc/api/Foo.class" o "assets/x/y.png"
    bool         is_class = false;   // true si termina en .class
    std::uint64_t offset = 0; // offset absoluto al inicio del blob (nonce)
    std::uint32_t size   = 0; // bytes totales del blob (nonce + ct + tag)
};

struct Mod {
    std::string id;          // identificador estable (slug del fabric.mod.json o filename)
    std::string name;        // nombre humano
    std::string version;     // versión del mod
    // Opcional. SHA-256 (hex) del paquete .ethmodpkg por-mod del que salió este mod. Solo lo escribe el cliente cuando fusiona los
    // paquetes del modpack v2 en su .ethmodpkg único: es la identidad con la que sabe qué mods ya tiene y cuáles faltan. Vacío en los
    // bundles que genera el servidor o el CLI (no se serializa).
    std::string pack_sha256;
    std::vector<Entry> entries;
};

struct Manifest {
    std::vector<Mod> mods;
};

// ─────────────────────────────────────────────────────────────────────────────
// Key derivation desde una session_key de 32 bytes
// ─────────────────────────────────────────────────────────────────────────────
struct DerivedKeys {
    eth::crypto::Aes256Key aes;
    eth::crypto::HmacKey   hmac;
};

[[nodiscard]] bool derive_keys(
    std::span<const std::uint8_t, 32> session_key,
    DerivedKeys& out);

// ─────────────────────────────────────────────────────────────────────────────
// Manifest <-> JSON
// ─────────────────────────────────────────────────────────────────────────────
//
// Implementadas en src/bundle/manifest.cpp usando nlohmann/json.
[[nodiscard]] std::string serialize_manifest_to_json(const Manifest& m);
[[nodiscard]] bool parse_manifest_from_json(std::string_view json, Manifest& out);

} // namespace eth::bundle
