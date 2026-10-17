#include "eth/capture/metadata.hpp"
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <vector>
#ifdef _WIN32
#include <windows.h>
#include <shellapi.h>
#endif

namespace eth::capture {
int run_cli(int argc, char** argv) {
    std::vector<std::filesystem::path> args;
#ifdef _WIN32
    int count = 0;
    auto wide = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!wide) return -1;
    for (int i = 1; i < count; ++i) args.emplace_back(wide[i]);
    LocalFree(wide);
    (void)argc; (void)argv;
#else
    for (int i = 1; i < argc; ++i) args.emplace_back(argv[i]);
#endif
    if (args.empty()) return -1;
    if (args.front() == "--capture-capabilities") {
        std::cout << "ETH_CAPTURE_METADATA_V1 mp4 mov mkv webm\n";
        return 0;
    }
    if (args.front() != "--tag-capture") return -1;
    // This offline mode does not start crypto, HTTP, IPC, scanners or the guardian loop.
    if (args.size() != 5) { std::cerr << "Expected --tag-capture INPUT OUTPUT PLAYER METADATA_JSON_FILE\n"; return 2; }
    try {
        if (std::filesystem::file_size(args[4]) > 16384) throw std::runtime_error("Metadata too large");
        std::ifstream file(args[4], std::ios::binary);
        if (!file) throw std::runtime_error("Metadata file unavailable");
        const std::string raw((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
        // JSON is produced by the launcher. Treat it as opaque UTF-8 metadata here;
        // the separately supplied player remains UTF-8 even with Windows wide argv.
        const auto utf8 = args[3].u8string();
        const std::string player(reinterpret_cast<const char*>(utf8.data()), utf8.size());
        std::string error;
        if (!tag_file(args[1], args[2], player, raw, error))
            throw std::runtime_error(error);
        return 0;
    } catch (const std::exception& e) { std::cerr << e.what() << '\n'; return 2; }
}
}
