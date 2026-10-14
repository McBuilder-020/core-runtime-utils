// Bundle writer — empaqueta N mods (cada uno como path a un .jar) en un
// .ethmodpkg cifrado.
//
// Decisiones:
//   - El writer lee cada .jar, lo recorre con miniz, y por cada entry (clase
//     o resource) crea un blob AES-GCM individual. Esto permite descifrado
//     lazy luego.
//   - Skipea entradas de signature (META-INF/*.SF, *.RSA, *.DSA, *.EC) y el
//     MANIFEST.MF si está. Esas no aportan al runtime y solo agregan ruido.
//   - Skipea directorios (entries con tamaño 0 que terminan en /).
//   - Genera un session_key random si no se le da uno (modo dev). En F2 real,
//     viene del handshake con el server.

#pragma once

#include "eth/bundle/format.hpp"

#include <filesystem>
#include <span>
#include <string>
#include <vector>

namespace eth::bundle {

struct WriteOptions {
    // 32 bytes random/derivados; se usa como ikm en derive_keys().
    std::array<std::uint8_t, 32> session_key{};

    // Path de salida del .ethmodpkg.
    std::filesystem::path output;

    // Lista de paths a archivos .jar de mods.
    std::vector<std::filesystem::path> mod_jars;

    // Si true, escribe progreso a stderr (un mod por línea).
    bool verbose = false;
};

struct WriteStats {
    std::size_t mods_packed       = 0;
    std::size_t entries_packed    = 0;
    std::uint64_t plaintext_bytes = 0;
    std::uint64_t ciphertext_bytes = 0;
    std::uint64_t output_file_size = 0;
};

// Empaqueta. Retorna false en cualquier error (loggea con ETH_ERR).
[[nodiscard]] bool write_bundle(const WriteOptions& opts, WriteStats* stats = nullptr);

} // namespace eth::bundle
