// Serialización del Manifest a/de JSON.
//
// Usamos nlohmann/json — single header, ya en vcpkg, sin tricks.
// El JSON resultante es el "plaintext" del index blob; el cifrado se hace en
// writer.cpp.

#include "eth/bundle/format.hpp"
#include "eth/log.hpp"

#include <nlohmann/json.hpp>

namespace eth::bundle {

std::string serialize_manifest_to_json(const Manifest& m) {
    nlohmann::json j;
    j["format"] = 1;
    auto& mods = j["mods"];
    mods = nlohmann::json::array();
    for (const auto& mod : m.mods) {
        nlohmann::json mj;
        mj["id"]      = mod.id;
        mj["name"]    = mod.name;
        mj["version"] = mod.version;
        if (!mod.pack_sha256.empty()) mj["pack_sha256"] = mod.pack_sha256;
        auto& entries = mj["entries"];
        entries = nlohmann::json::array();
        for (const auto& e : mod.entries) {
            entries.push_back({
                {"path",     e.path},
                {"is_class", e.is_class},
                {"offset",   e.offset},
                {"size",     e.size},
            });
        }
        mods.push_back(std::move(mj));
    }
    // No pretty-print por defecto — más compacto en disco. Para debug, usar
    // info del CLI que re-formatea.
    return j.dump();
}

bool parse_manifest_from_json(std::string_view json, Manifest& out) {
    try {
        const auto j = nlohmann::json::parse(json);
        if (!j.is_object() || !j.contains("mods") || !j.at("mods").is_array()) {
            ETH_ERR("manifest: shape inválida (no es { mods: [...] })");
            return false;
        }
        out.mods.clear();
        for (const auto& mj : j.at("mods")) {
            Mod m;
            m.id      = mj.value("id", "");
            m.name    = mj.value("name", m.id);
            m.version = mj.value("version", "");
            m.pack_sha256 = mj.value("pack_sha256", "");
            if (mj.contains("entries") && mj.at("entries").is_array()) {
                for (const auto& ej : mj.at("entries")) {
                    Entry e;
                    e.path     = ej.value("path", "");
                    e.is_class = ej.value("is_class", false);
                    e.offset   = ej.value("offset", std::uint64_t{0});
                    e.size     = ej.value("size",   std::uint32_t{0});
                    if (e.path.empty() || e.size == 0) {
                        ETH_WARN("manifest: entry inválido en mod " << m.id
                                 << " (path=" << e.path << " size=" << e.size << ")");
                        continue;
                    }
                    m.entries.push_back(std::move(e));
                }
            }
            out.mods.push_back(std::move(m));
        }
        return true;
    } catch (const std::exception& e) {
        ETH_ERR("manifest JSON parse falló: " << e.what());
        return false;
    }
}

} // namespace eth::bundle
