// Handshake con el server del guardian.
//
// Flow (paralelo al probe en server/_probe_bigotes.mjs):
//   1. POST /api/guardian/auth con Bearer Mojang + JSON body { hwid_hex,
//      instance_id, bigotes_version }
//   2. Parsear JSON → session_id, session_key (hex), bundle_url
//   3. GET <bundle_url> (sin auth — el session_id ES el token)
//   4. Llenar HandshakeResult con session_key (binary) + bundle bytes

#pragma once

#include "eth/bundle/reader.hpp"
#include "eth/crypto/crypto.hpp"

#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace eth::net {

// Un mod del modpack v2: su paquete .ethmodpkg cifrado (uno por mod), identificado por el SHA-256 del propio paquete.
struct ModpackPack {
    std::string id;            // id del mod dentro del paquete
    std::string name;
    std::string version;
    std::string file;          // nombre del jar en el servidor
    std::string sha256;        // SHA-256 del jar original (identidad del mod; informativo para el cliente)
    std::string pack_sha256;   // SHA-256 (hex) del paquete cifrado: su identidad (el cliente la anota en su .ethmodpkg unico)
    std::uint64_t size = 0;    // bytes del jar original
    std::uint64_t pack_size = 0;
    std::string url;           // relativa al servidor; la session ya va dentro
    // true = este mod YA esta dentro del .ethmodpkg unico local (con ese mismo pack_sha256) y no se bajo: `bytes` queda vacio.
    // false = se acaba de bajar (y verificar su tamano, magic y SHA-256) y `bytes` trae el paquete en RAM.
    bool resident = false;
    std::vector<std::uint8_t> bytes;
};

struct HandshakeResult {
    std::string                 session_id;   // 32 hex chars
    eth::crypto::Aes256Key      session_key;  // 32 bytes (binarios)
    std::vector<std::uint8_t>   bundle;       // .ethmodpkg completo en RAM
    bool                        from_cache = false;   // el bundle salió de la caché local, no de una descarga
    std::filesystem::path       cache_file;   // dónde vive (o viviría) en la caché; vacío si el server no mandó etag

    // Modpack v2: si el servidor lo entiende y lo ofrece, `is_modpack` es true, `bundle` queda vacío y los mods vienen en `packs`
    // (cada uno ya en RAM). Un servidor antiguo no lo manda: todo sigue por `bundle`, como siempre.
    bool                        is_modpack = false;
    std::string                 modpack_id;
    std::vector<ModpackPack>    packs;

    // Modpack v2: el cliente guarda UN solo .ethmodpkg por instancia (los paquetes por-mod solo viajan por la red). `modpack_file` es
    // donde vive; `local_modpack` es ese archivo ya leido y VERIFICADO con la session_key de esta sesion (nullptr si no existia, no
    // verifico o se pidio no usar la cache). Los mods con `resident == true` salen de ahi.
    std::filesystem::path       modpack_file;
    std::unique_ptr<eth::bundle::Reader> local_modpack;
};

struct HandshakeOptions {
    std::string  api_base_url;     // ej. "https://api.ethernalstudios.com"
    std::string  mojang_bearer;    // access_token del launcher
    std::array<std::uint8_t, 32> hwid;
    std::string  instance_id;
    std::string  bigotes_version = "0.1.0";

    // false = no leer la caché local de este bundle y bajarlo de nuevo (se usa tras descartar una caché que no verificó).
    bool         use_cache = true;

    // Avisa al servidor de que sabemos usar el modpack v2 (un paquete por mod). Un servidor sin v2 lo ignora.
    bool         accepts_modpack_v2 = true;
    // Descargas simultáneas de paquetes.
    unsigned     modpack_parallel = 4;

    // Tiempo máximo esperando a que el servidor termine de reconstruir el bundle de la instancia (responde 202 mientras tanto; se
    // reconstruye cuando cambian sus mods y puede tardar minutos). Pasado este tiempo el handshake falla. Por defecto 15 min.
    std::uint32_t pending_max_wait_ms = 15u * 60u * 1000u;

    // Avisos para quien lanza el Bigotes (main los escribe por stdout y el launcher los usa para saber que sigue vivo y para
    // enseñar el progreso). Opcionales. `on_phase`: "auth", "server-prepare", "download", "cache-read", "cache" o "cache-invalid". `on_download_progress` se espacia a como
    // mucho un aviso por segundo y siempre emite uno al terminar.
    std::function<void(std::string_view phase)>                              on_phase;
    std::function<void(std::uint64_t received, std::uint64_t total)>         on_download_progress;
};

// Guarda el .ethmodpkg unico de una instancia en la cache local (atomico: .tmp + flush + rename). Devuelve false si no se pudo; la
// cache es best-effort, asi que quien llama puede seguir adelante sin ella (se volvera a bajar en el proximo arranque).
[[nodiscard]] bool save_modpack_file(const std::filesystem::path& file, const std::vector<std::uint8_t>& bytes);

// Borra un bundle de la caché local (best-effort). Se llama cuando ese bundle no pasó la verificación, para que no se
// reutilice roto en cada arranque. Ruta vacía = no hace nada.
void discard_cached_bundle(const std::filesystem::path& file);

// Prueba de ida y vuelta de la cache local con el MISMO codigo que usa el handshake: resuelve la raiz, crea directorios, guarda
// (.tmp + flush + rename), lee, comprueba los bytes, descarta y limpia lo que creo. Usa la raiz real de la cache (%LOCALAPPDATA% en
// Windows, $HOME en Unix) pero solo toca una carpeta propia "_selftest_<pid>". Sirve para comprobar que una ruta de usuario con
// caracteres fuera de la pagina de codigos ANSI no deja la cache sin funcionar. `detalle` explica el primer fallo (solo ASCII).
[[nodiscard]] bool bundle_cache_self_test(std::string& detalle);

// Bloqueante. Retorna false con ETH_ERR si cualquier paso falla.
[[nodiscard]] bool do_handshake(
    const HandshakeOptions& opts,
    HandshakeResult& out);

} // namespace eth::net
