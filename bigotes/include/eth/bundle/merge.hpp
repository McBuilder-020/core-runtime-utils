// Fusión del modpack v2 en UN solo .ethmodpkg local.
// ════════════════════════════════════════════════════════════════════════════
//
// El servidor reparte un paquete .ethmodpkg por mod (para que cambiar un mod no obligue a bajar todo). En disco del jugador, en
// cambio, solo queda UN archivo: este módulo lo construye juntando los paquetes.
//
//   - Los mods que ya estaban en el archivo local se copian de ahí SIN descifrarlos ni volver a bajarlos.
//   - Los mods que acaban de bajarse se copian de su paquete.
//   - Los mods que el servidor ya no lista desaparecen.
//
// Se puede copiar un blob cifrado de un archivo a otro tal cual porque su AAD es el path de la entry, no su offset. Lo único que se
// rehace es el índice (con los offsets nuevos) y el HMAC global; ambos con la session_key, que el cliente ya tiene.
//
// La identidad de cada mod dentro del archivo es `Mod::pack_sha256`: el SHA-256 del paquete por-mod que anuncia el servidor. Está
// dentro del índice cifrado y bajo el HMAC global, así que no se puede alterar sin invalidar el archivo.

#pragma once

#include "eth/bundle/reader.hpp"

#include <cstdint>
#include <span>
#include <string>
#include <vector>

namespace eth::bundle {

// Un mod del manifest que manda el servidor, en su orden.
struct ModpackPart {
    std::string pack_sha256;     // identidad del paquete: la que anuncia el servidor
    Reader*     fresh = nullptr; // el paquete recién bajado y verificado; nullptr = ya está dentro del archivo local
};

struct MergeOutcome {
    bool unchanged = false;              // el archivo local ya es exactamente este modpack: no hay nada que reescribir
    std::vector<std::uint8_t> bytes;     // el .ethmodpkg único nuevo (vacío si `unchanged`)
    std::size_t mods = 0;                // mods del resultado
    std::size_t entries = 0;
    std::size_t mods_from_local = 0;     // reutilizados del archivo local (sin bajar)
    std::size_t mods_from_fresh = 0;     // tomados de paquetes recién bajados
};

// Calcula el .ethmodpkg único a partir del archivo local (puede ser nullptr) y la lista de mods del servidor. `local` y los `fresh`
// deben estar abiertos (o sea, ya verificados con esa misma session_key). Devuelve false si una parte «residente» no está en `local`
// o si algún blob no se puede leer.
[[nodiscard]] bool merge_modpack(
    Reader* local,
    const std::vector<ModpackPart>& parts,
    std::span<const std::uint8_t, 32> session_key,
    MergeOutcome& out);

// Prueba de punta a punta con jars y paquetes reales en un directorio temporal: fusión desde cero, reemplazo de un mod con el resto
// intacto, borrado, archivo sin cambios, manipulación del archivo y key equivocada. `detalle` explica el primer fallo (ASCII).
[[nodiscard]] bool merge_self_test(std::string& detalle);

} // namespace eth::bundle
