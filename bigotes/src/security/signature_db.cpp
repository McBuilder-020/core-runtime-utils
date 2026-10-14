// SignatureDb: carga la lista de cheats conocidos.
//
// La lista vive server-side (puede actualizarse sin re-build de Bigotes Anticheat).
// Mientras tanto, embebemos una lista bootstrap con los inyectores Top 10
// Minecraft Java + variantes de Vape (el más extendido). Si el fetch al API
// falla (red caída, primer launch sin internet), Bigotes Anticheat al menos detecta
// los más comunes.
//
// Nota legal/ética: las strings de los cheat names son nombres públicos del
// software que se distribuye en clearnet. No estamos extrayendo logo/copyright
// material.

#include "eth/security/anticheat.hpp"

#include <nlohmann/json.hpp>
#include <algorithm>
#include <cctype>

#include "eth/log.hpp"

namespace eth::security {

namespace {

std::string lower_copy(std::string_view s) {
    std::string out(s);
    std::transform(out.begin(), out.end(), out.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return out;
}

// Bootstrap embedded — Top 10 Java external/injector cheats con variantes.
// IDs negativos (alto bit) para no chocar con IDs reales del API (auto-incremento
// positivo). Eso nos permite distinguir "boot" vs "API" si auditamos la fuente
// de la detección.
constexpr std::uint64_t BOOT_ID_FLAG = 0x8000'0000'0000'0000ULL;

constexpr std::uint64_t boot_id(std::uint64_t n) {
    return BOOT_ID_FLAG | n;
}

std::vector<Signature> make_bootstrap_entries() {
    return {
        // ─── Vape — Top 1, distintas variantes ──────────────────────────────
        { boot_id(1),  SignatureType::ProcessName, "vape.exe",                 "Vape",          5 },
        { boot_id(2),  SignatureType::ProcessName, "vape-v4.exe",              "Vape v4",       5 },
        { boot_id(3),  SignatureType::ProcessName, "vapev4.exe",               "Vape v4",       5 },
        { boot_id(4),  SignatureType::ProcessName, "vape-lite.exe",            "Vape Lite",     5 },
        { boot_id(5),  SignatureType::ProcessName, "vapelite.exe",             "Vape Lite",     5 },
        { boot_id(6),  SignatureType::ProcessName, "vape-lite-v2.exe",         "Vape Lite v2",  5 },
        { boot_id(7),  SignatureType::ProcessName, "vape-launcher.exe",        "Vape Launcher", 5 },
        { boot_id(8),  SignatureType::ProcessPath, "\\appdata\\roaming\\vape\\", "Vape",        5 },
        { boot_id(9),  SignatureType::WindowClass, "vape",                     "Vape",          5 },
        { boot_id(10), SignatureType::WindowTitle, "vape v4",                  "Vape v4",       5 },
        { boot_id(11), SignatureType::WindowTitle, "vape lite",                "Vape Lite",     5 },

        // ─── Wurst (external loader). El mod Fabric oficial es Wurst-Client.jar
        // y NO lo detectamos acá (ese va por el filtro de mods autorizados).
        // Detectamos solo el loader externo o variantes injector.
        { boot_id(20), SignatureType::ProcessName, "wurst-loader.exe",         "Wurst Loader",   5 },
        { boot_id(21), SignatureType::ProcessName, "wurst-external.exe",       "Wurst External", 5 },
        { boot_id(22), SignatureType::WindowTitle, "wurst client",             "Wurst",          4 },

        // ─── Inertia ────────────────────────────────────────────────────────
        { boot_id(30), SignatureType::ProcessName, "inertia.exe",              "Inertia",        5 },
        { boot_id(31), SignatureType::ProcessName, "inertia-client.exe",       "Inertia",        5 },
        { boot_id(32), SignatureType::WindowTitle, "inertia client",           "Inertia",        5 },

        // ─── Future Client ──────────────────────────────────────────────────
        { boot_id(40), SignatureType::ProcessName, "future-client.exe",        "Future Client",  5 },
        { boot_id(41), SignatureType::ProcessName, "futureclient.exe",         "Future Client",  5 },
        { boot_id(42), SignatureType::WindowTitle, "future client",            "Future Client",  5 },

        // ─── Sigma ──────────────────────────────────────────────────────────
        { boot_id(50), SignatureType::ProcessName, "sigma.exe",                "Sigma",          5 },
        { boot_id(51), SignatureType::ProcessName, "sigma-loader.exe",         "Sigma Loader",   5 },
        { boot_id(52), SignatureType::ProcessName, "sigmaclient.exe",          "Sigma",          5 },
        { boot_id(53), SignatureType::WindowTitle, "sigma client",             "Sigma",          5 },

        // ─── LiquidBounce (external launcher; el mod fabric va por filtro) ──
        { boot_id(60), SignatureType::ProcessName, "liquidbounce.exe",         "LiquidBounce",      5 },
        { boot_id(61), SignatureType::ProcessName, "liquidbounce-launcher.exe","LiquidBounce",      5 },
        { boot_id(62), SignatureType::ProcessName, "liquidlauncher.exe",       "LiquidLauncher",    5 },

        // ─── Doomsday Client ────────────────────────────────────────────────
        { boot_id(70), SignatureType::ProcessName, "doomsday.exe",             "Doomsday",       5 },
        { boot_id(71), SignatureType::WindowTitle, "doomsday client",          "Doomsday",       5 },

        // ─── Novoline ───────────────────────────────────────────────────────
        { boot_id(80), SignatureType::ProcessName, "novoline.exe",             "Novoline",       5 },
        { boot_id(81), SignatureType::ProcessName, "novoline-launcher.exe",    "Novoline",       5 },

        // ─── Slinky Hack ────────────────────────────────────────────────────
        { boot_id(90), SignatureType::ProcessName, "slinky.exe",               "Slinky",         5 },
        { boot_id(91), SignatureType::ProcessName, "slinkyhack.exe",           "Slinky",         5 },

        // ─── Rusherhack ─────────────────────────────────────────────────────
        { boot_id(100), SignatureType::ProcessName, "rusherhack.exe",          "Rusherhack",     5 },
        { boot_id(101), SignatureType::ProcessName, "rusherhack-loader.exe",   "Rusherhack",     5 },

        // ─── Weave Loader (genérico que carga otros cheats) ─────────────────
        { boot_id(110), SignatureType::ProcessName, "weave-loader.exe",        "Weave Loader",   5 },
        { boot_id(111), SignatureType::ProcessName, "weaveloader.exe",         "Weave Loader",   5 },
        { boot_id(112), SignatureType::ProcessPath, "\\weave\\loader\\",       "Weave Loader",   5 },

        // ─── Tools de injection genéricos (severity 4 — sospechoso, no banean
        // automáticamente porque hay usos legítimos: dev, reverse engineering).
        // Reportan al API y el admin decide.
        { boot_id(200), SignatureType::ProcessName, "cheatengine-x86_64.exe",  "Cheat Engine",   4 },
        { boot_id(201), SignatureType::ProcessName, "cheatengine.exe",         "Cheat Engine",   4 },
        { boot_id(202), SignatureType::ProcessName, "processhacker.exe",       "Process Hacker", 4 },
        { boot_id(203), SignatureType::ProcessName, "x64dbg.exe",              "x64dbg",         4 },
        { boot_id(204), SignatureType::ProcessName, "x32dbg.exe",              "x32dbg",         4 },
        { boot_id(205), SignatureType::ProcessName, "ollydbg.exe",             "OllyDbg",        4 },
        { boot_id(206), SignatureType::ProcessName, "ida64.exe",               "IDA Pro",        4 },
    };
}

} // anonymous namespace

// ─────────────────────────────────────────────────────────────────────────────
// SignatureDb implementation
// ─────────────────────────────────────────────────────────────────────────────

SignatureDb::SignatureDb() {
    load_bootstrap();
}

void SignatureDb::load_bootstrap() {
    entries_ = make_bootstrap_entries();
    // Normalizar a lowercase — el matching es case-insensitive.
    for (auto& e : entries_) {
        e.pattern = lower_copy(e.pattern);
    }
    ETH_INFO("anticheat: bootstrap DB loaded · " << entries_.size() << " signatures");
}

bool SignatureDb::load_from_json(std::string_view json_text) {
    nlohmann::json doc;
    try {
        doc = nlohmann::json::parse(json_text);
    } catch (const std::exception& ex) {
        ETH_WARN("anticheat: parse signatures JSON failed: " << ex.what());
        return false;
    }

    if (!doc.contains("signatures") || !doc["signatures"].is_array()) {
        ETH_WARN("anticheat: JSON missing `signatures` array");
        return false;
    }

    std::vector<Signature> parsed;
    parsed.reserve(doc["signatures"].size());

    for (const auto& item : doc["signatures"]) {
        try {
            Signature s{};
            s.id          = item.value("id", std::uint64_t{ 0 });
            s.pattern     = lower_copy(item.value("pattern", std::string{}));
            s.cheat_name  = item.value("cheat_name", std::string{ "unknown" });
            s.severity    = static_cast<std::uint8_t>(item.value("severity", 5));

            const auto type_str = item.value("type", std::string{ "process_name" });
            if      (type_str == "process_name")    s.type = SignatureType::ProcessName;
            else if (type_str == "process_path")    s.type = SignatureType::ProcessPath;
            else if (type_str == "window_class")    s.type = SignatureType::WindowClass;
            else if (type_str == "window_title")    s.type = SignatureType::WindowTitle;
            else if (type_str == "jvm_module_name") s.type = SignatureType::JvmModuleName;
            else {
                ETH_WARN("anticheat: signature " << s.id << " has unknown type '" << type_str << "', skipping");
                continue;
            }
            if (s.pattern.empty()) {
                ETH_WARN("anticheat: signature " << s.id << " has empty pattern, skipping");
                continue;
            }
            parsed.push_back(std::move(s));
        } catch (const std::exception& ex) {
            ETH_WARN("anticheat: signature entry malformed: " << ex.what());
            // continúa con el siguiente
        }
    }

    if (parsed.empty()) {
        ETH_WARN("anticheat: 0 valid signatures in remote payload, keeping current DB");
        return false;
    }

    entries_ = std::move(parsed);
    ETH_INFO("anticheat: remote DB loaded · " << entries_.size() << " signatures");
    return true;
}

} // namespace eth::security
