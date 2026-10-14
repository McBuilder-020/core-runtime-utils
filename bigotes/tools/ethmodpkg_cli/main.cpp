// ethmodpkg — CLI tool para pack/unpack/info de bundles .ethmodpkg.
//
// Subcomandos:
//   ethmodpkg pack   --key <hex64> -o <out.ethmodpkg> <mod1.jar> [mod2.jar ...]
//   ethmodpkg unpack --key <hex64>  -o <out_dir>      <bundle.ethmodpkg>
//   ethmodpkg info   --key <hex64>                    <bundle.ethmodpkg>
//
// La key se pasa como hex de 64 chars (= 32 bytes session_key). Para generar
// una aleatoria: ethmodpkg genkey

#include "eth/version.hpp"
#include "eth/log.hpp"
#include "eth/crypto/crypto.hpp"
#include "eth/bundle/format.hpp"
#include "eth/bundle/writer.hpp"
#include "eth/bundle/reader.hpp"

#include <array>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

namespace fs = std::filesystem;

namespace {

void print_help() {
    std::cout <<
        "ethmodpkg " << eth::VERSION_STRING << " — Ethernal mod bundle CLI\n"
        "\n"
        "Uso:\n"
        "  ethmodpkg pack   --key <hex64> -o <out.ethmodpkg> <mod.jar>...\n"
        "  ethmodpkg unpack --key <hex64> -o <out_dir>       <bundle.ethmodpkg>\n"
        "  ethmodpkg info   --key <hex64>                    <bundle.ethmodpkg>\n"
        "  ethmodpkg genkey                  (imprime un session_key hex random)\n"
        "  ethmodpkg --version\n"
        << std::endl;
}

// Parse hex64 → 32 bytes. Returns false si formato inválido.
// Tolera whitespace (espacios, CR, LF, tab) — PowerShell a veces inyecta CR
// al copiar de la consola al argumento.
bool parse_hex_key(std::string_view hex, std::array<std::uint8_t, 32>& out) {
    // Trim whitespace de ambos extremos.
    auto is_ws = [](char c) {
        return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\v' || c == '\f';
    };
    while (!hex.empty() && is_ws(hex.front())) hex.remove_prefix(1);
    while (!hex.empty() && is_ws(hex.back()))  hex.remove_suffix(1);
    if (hex.size() != 64) {
        std::cerr << "key debe ser 64 caracteres hex (32 bytes); recibido "
                  << hex.size() << " chars\n";
        return false;
    }
    auto from_hex_digit = [](char c, int& v) {
        if (c >= '0' && c <= '9') { v = c - '0'; return true; }
        if (c >= 'a' && c <= 'f') { v = c - 'a' + 10; return true; }
        if (c >= 'A' && c <= 'F') { v = c - 'A' + 10; return true; }
        return false;
    };
    for (std::size_t i = 0; i < 32; ++i) {
        int hi, lo;
        if (!from_hex_digit(hex[i * 2], hi) || !from_hex_digit(hex[i * 2 + 1], lo)) {
            std::cerr << "key contiene caracter no-hex en pos " << (i * 2) << "\n";
            return false;
        }
        out[i] = static_cast<std::uint8_t>((hi << 4) | lo);
    }
    return true;
}

std::string hex_of(std::span<const std::uint8_t> bytes) {
    static const char* H = "0123456789abcdef";
    std::string out;
    out.resize(bytes.size() * 2);
    for (std::size_t i = 0; i < bytes.size(); ++i) {
        out[i * 2]     = H[(bytes[i] >> 4) & 0xF];
        out[i * 2 + 1] = H[bytes[i] & 0xF];
    }
    return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// genkey
// ─────────────────────────────────────────────────────────────────────────────
int cmd_genkey() {
    if (!eth::crypto::rng_init()) return 1;
    std::array<std::uint8_t, 32> k{};
    if (!eth::crypto::random_bytes(std::span<std::uint8_t>(k.data(), k.size())))
        return 1;
    std::cout << hex_of(std::span<const std::uint8_t>(k.data(), k.size())) << "\n";
    return 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// pack
// ─────────────────────────────────────────────────────────────────────────────
int cmd_pack(int argc, char** argv) {
    // argv[0] ya consumido (era "pack")
    std::array<std::uint8_t, 32> key{};
    bool key_set = false;
    fs::path output;
    std::vector<fs::path> jars;
    bool verbose = false;

    for (int i = 1; i < argc; ++i) {
        std::string_view a = argv[i];
        if (a == "--key" && i + 1 < argc) {
            if (!parse_hex_key(argv[++i], key)) return 2;
            key_set = true;
        } else if (a == "-o" && i + 1 < argc) {
            output = argv[++i];
        } else if (a == "-v" || a == "--verbose") {
            verbose = true;
        } else if (a.size() > 0 && a[0] != '-') {
            jars.emplace_back(std::string(a));
        } else {
            std::cerr << "arg desconocido para pack: " << a << "\n";
            return 2;
        }
    }
    if (!key_set || output.empty() || jars.empty()) {
        std::cerr << "uso: ethmodpkg pack --key <hex64> -o <out.ethmodpkg> <mod.jar>...\n";
        return 2;
    }

    eth::bundle::WriteOptions opts;
    opts.session_key = key;
    opts.output      = output;
    opts.mod_jars    = std::move(jars);
    opts.verbose     = verbose;

    eth::bundle::WriteStats stats;
    if (!eth::bundle::write_bundle(opts, &stats)) {
        std::cerr << "pack falló\n";
        return 1;
    }
    std::cout << "OK: " << output.string() << " · " << stats.mods_packed << " mods · "
              << stats.entries_packed << " entries · "
              << (stats.output_file_size / 1024) << " KiB en disco\n";
    return 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// info
// ─────────────────────────────────────────────────────────────────────────────
int cmd_info(int argc, char** argv) {
    std::array<std::uint8_t, 32> key{};
    bool key_set = false;
    fs::path bundle;
    for (int i = 1; i < argc; ++i) {
        std::string_view a = argv[i];
        if (a == "--key" && i + 1 < argc) {
            if (!parse_hex_key(argv[++i], key)) return 2;
            key_set = true;
        } else if (!a.empty() && a[0] != '-') {
            bundle = std::string(a);
        } else {
            std::cerr << "arg desconocido para info: " << a << "\n";
            return 2;
        }
    }
    if (!key_set || bundle.empty()) {
        std::cerr << "uso: ethmodpkg info --key <hex64> <bundle.ethmodpkg>\n";
        return 2;
    }
    eth::bundle::Reader r;
    if (!r.open(bundle,
                 std::span<const std::uint8_t, 32>(key.data(), 32))) {
        std::cerr << "info: open falló\n";
        return 1;
    }
    const auto& m = r.manifest();
    std::cout << "Bundle:        " << bundle.string() << "\n";
    std::cout << "Format ver:    " << r.header().format_version << "\n";
    std::cout << "Index offset:  " << r.header().index_offset << "\n";
    std::cout << "Index size:    " << r.header().index_size << "\n";
    std::cout << "Mods:          " << m.mods.size() << "\n";
    std::size_t total_entries = 0;
    for (const auto& mod : m.mods) total_entries += mod.entries.size();
    std::cout << "Total entries: " << total_entries << "\n\n";
    for (const auto& mod : m.mods) {
        std::cout << "  " << mod.id;
        if (!mod.version.empty()) std::cout << " (" << mod.version << ")";
        std::cout << " — " << mod.entries.size() << " entries\n";
    }
    return 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// unpack
// ─────────────────────────────────────────────────────────────────────────────
int cmd_unpack(int argc, char** argv) {
    std::array<std::uint8_t, 32> key{};
    bool key_set = false;
    fs::path bundle, out_dir;
    for (int i = 1; i < argc; ++i) {
        std::string_view a = argv[i];
        if (a == "--key" && i + 1 < argc) {
            if (!parse_hex_key(argv[++i], key)) return 2;
            key_set = true;
        } else if (a == "-o" && i + 1 < argc) {
            out_dir = argv[++i];
        } else if (!a.empty() && a[0] != '-') {
            bundle = std::string(a);
        } else {
            std::cerr << "arg desconocido para unpack: " << a << "\n";
            return 2;
        }
    }
    if (!key_set || bundle.empty() || out_dir.empty()) {
        std::cerr << "uso: ethmodpkg unpack --key <hex64> -o <out_dir> <bundle.ethmodpkg>\n";
        return 2;
    }
    eth::bundle::Reader r;
    if (!r.open(bundle,
                 std::span<const std::uint8_t, 32>(key.data(), 32))) {
        std::cerr << "unpack: open falló\n";
        return 1;
    }
    std::error_code ec;
    fs::create_directories(out_dir, ec);
    if (ec) {
        std::cerr << "no se pudo crear " << out_dir.string() << ": " << ec.message() << "\n";
        return 1;
    }
    std::size_t written = 0;
    for (const auto& mod : r.manifest().mods) {
        const fs::path mod_dir = out_dir / mod.id;
        fs::create_directories(mod_dir, ec);
        for (const auto& e : mod.entries) {
            std::vector<std::uint8_t> plain;
            if (!r.read_entry(e, plain)) {
                std::cerr << "skip " << mod.id << " / " << e.path << " (decrypt fail)\n";
                continue;
            }
            const fs::path target = mod_dir / e.path;
            fs::create_directories(target.parent_path(), ec);
            std::ofstream f(target, std::ios::binary | std::ios::trunc);
            if (!f) {
                std::cerr << "no se pudo escribir " << target.string() << "\n";
                continue;
            }
            f.write(reinterpret_cast<const char*>(plain.data()),
                    static_cast<std::streamsize>(plain.size()));
            written++;
        }
    }
    std::cout << "Unpacked " << written << " entries en " << out_dir.string() << "\n";
    return 0;
}

} // anonymous namespace

int main(int argc, char** argv) {
    if (argc < 2) { print_help(); return 0; }
    std::string_view cmd = argv[1];

    if (cmd == "-h" || cmd == "--help") { print_help(); return 0; }
    if (cmd == "--version") {
        std::cout << "ethmodpkg " << eth::VERSION_STRING << "\n";
        return 0;
    }
    if (cmd == "genkey")  return cmd_genkey();
    if (cmd == "pack")    return cmd_pack(argc - 1, argv + 1);
    if (cmd == "unpack")  return cmd_unpack(argc - 1, argv + 1);
    if (cmd == "info")    return cmd_info(argc - 1, argv + 1);

    std::cerr << "subcomando desconocido: " << cmd << "\n";
    print_help();
    return 2;
}
