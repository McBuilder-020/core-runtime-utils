// Bundle reader — lee un .ethmodpkg, verifica HMAC global, descifra el index,
// y permite descifrado lazy de entries individuales.
//
// Uso típico:
//   Reader r;
//   if (!r.open(path, session_key)) { error; }
//   for (const auto& mod : r.manifest().mods) {
//       for (const auto& entry : mod.entries) {
//           std::vector<uint8_t> bytes;
//           if (r.read_entry(entry, bytes)) {
//               // bytes contiene el contenido plaintext de la clase/recurso.
//           }
//       }
//   }
//
// El reader mantiene el archivo abierto. Cuando se destruye, cierra.

#pragma once

#include "eth/bundle/format.hpp"

#include <cstdint>
#include <filesystem>
#include <fstream>
#include <vector>

namespace eth::bundle {

class Reader {
public:
    Reader();
    ~Reader();
    Reader(const Reader&) = delete;
    Reader& operator=(const Reader&) = delete;
    Reader(Reader&&) noexcept;
    Reader& operator=(Reader&&) noexcept;

    // Abre y verifica el bundle desde un archivo. Pasos:
    //   1. read header
    //   2. derive_keys(session_key)
    //   3. verificar HMAC tail (lee archivo completo con hmac slot = 0)
    //   4. descifrar el index blob (en index_offset, index_size bytes)
    //   5. parsear el JSON
    // Retorna false en cualquier fallo (loggea con ETH_ERR).
    [[nodiscard]] bool open(
        const std::filesystem::path& path,
        std::span<const std::uint8_t, 32> session_key);

    // Igual que open() pero el bundle ya está en RAM (típicamente el resultado
    // del handshake con el server). El Reader toma OWNERSHIP de los bytes con
    // un move — el caller no debe seguir usando el vector después.
    //
    // Es el camino "strict mode" que el guardian usa en producción: bundle
    // viene del server, NUNCA toca disco.
    [[nodiscard]] bool open_memory(
        std::vector<std::uint8_t>&& bundle_bytes,
        std::span<const std::uint8_t, 32> session_key);

    // Lee y descifra una entry. Plaintext_out resize'd al tamaño real.
    [[nodiscard]] bool read_entry(const Entry& e, std::vector<std::uint8_t>& plaintext_out);

    // Lookup por (mod_id, path) — si existe, llena plaintext_out y retorna
    // true. Si no, false sin loggear (caller decide si reportar NOT_FOUND).
    [[nodiscard]] bool read_entry_by_path(
        std::string_view mod_id,
        std::string_view path,
        std::vector<std::uint8_t>& plaintext_out);

    // Copia los bytes CIFRADOS de una entry (nonce || ct || tag) sin descifrarlos. `dst` debe tener e.size bytes. Lo usa la fusión de
    // paquetes: el AAD de cada blob es su path, no su offset, así que un blob se puede mover a otro archivo tal cual.
    [[nodiscard]] bool read_blob(const Entry& e, std::uint8_t* dst) {
        return opened_ && e.size >= BLOB_OVERHEAD && read_at(e.offset, e.size, dst);
    }

    // Acceso al catálogo después de open().
    [[nodiscard]] const Manifest& manifest() const noexcept { return manifest_; }
    [[nodiscard]] const Header&   header()   const noexcept { return header_; }

private:
    // Modo de almacenamiento del bundle. Solo uno está activo a la vez.
    enum class Backend { None, File, Memory };

    Backend          backend_ = Backend::None;
    std::ifstream    file_;                  // Backend::File
    std::vector<std::uint8_t> mem_;          // Backend::Memory
    std::filesystem::path path_;
    Header           header_{};
    DerivedKeys      keys_{};
    Manifest         manifest_;
    bool             opened_ = false;

    // Helper común tras leer el archivo entero a `whole`. Verifica HMAC,
    // descifra index, parsea manifest. Llena header_, keys_, manifest_,
    // y deja opened_ = true en éxito.
    [[nodiscard]] bool finish_open(
        std::vector<std::uint8_t>&& whole,
        std::span<const std::uint8_t, 32> session_key);

    // Variante in-place de `finish_open` para el path Memory. Evita la copia
    // del bundle entero modificando `mem_` directamente (zero out del HMAC slot
    // antes del verify, luego restore). Ahorra N MiB de RAM y elimina varios
    // segundos de copia para bundles grandes (>100 MiB).
    [[nodiscard]] bool finish_open_inplace(
        std::span<const std::uint8_t, 32> session_key);

    // Lectura cruda de N bytes desde offset absoluto, según el backend.
    [[nodiscard]] bool read_at(std::uint64_t offset, std::size_t n,
                                std::uint8_t* dst);
};

} // namespace eth::bundle
