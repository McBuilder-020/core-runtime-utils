// BundleStore — singleton thread-safe que es dueño del Reader activo.
//
// El handler IPC del pipe (que corre en threads del PipeServer) lo consulta
// para LIST_MODS / GET_CLASS / GET_RESOURCE. main() lo inicializa después
// del handshake con el server.

#pragma once

#include "eth/bundle/reader.hpp"

#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace eth::bundle {

class BundleStore {
public:
    // Reemplaza el Reader actual (si lo hay) por uno nuevo. Toma ownership.
    void install(std::unique_ptr<Reader> reader);

    // Modpack v2: instala VARIOS readers (uno por mod). Reemplaza todo lo anterior. LIST_MODS, GET_CLASS y GET_MOD_JAR los ven como
    // un solo conjunto de mods.
    void install_many(std::vector<std::unique_ptr<Reader>> readers);

    // Manifest serializado a JSON (UTF-8) — para LIST_MODS. Devuelve cadena
    // vacía si no hay reader activo.
    [[nodiscard]] std::string list_mods_json() const;

    // Lee una entry. Retorna false si no hay reader o el lookup falla.
    [[nodiscard]] bool read_entry(std::string_view mod_id,
                                    std::string_view path,
                                    std::vector<std::uint8_t>& out) const;

    // Reconstruye EL JAR COMPLETO del mod en RAM (ZIP store, sin deflate
    // adicional) y lo escribe a `out`. Optimización para el loader: en lugar
    // de pedir N round-trips IPC (una por entry), el Java pide UN solo
    // GET_MOD_JAR y recibe el jar entero. Para 48 mods x ~1000 entries esto
    // pasa de ~48000 round-trips a 48.
    [[nodiscard]] bool build_mod_jar(std::string_view mod_id,
                                       std::vector<std::uint8_t>& out) const;

    [[nodiscard]] bool has_reader() const noexcept;

    static BundleStore& instance() noexcept;

private:
    BundleStore() = default;
    mutable std::mutex mu_;
    std::vector<std::unique_ptr<Reader>> readers_;
    std::unordered_map<std::string, Reader*> by_mod_;   // mod_id -> reader que lo contiene

    [[nodiscard]] Reader* find_reader(std::string_view mod_id) const;   // llamar con mu_ tomado
};

} // namespace eth::bundle
