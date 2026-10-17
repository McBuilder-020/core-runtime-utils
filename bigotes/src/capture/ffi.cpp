// C ABI for statically linking the exact Bigotes writer into the launcher.
#include "eth/capture/metadata.hpp"
#include <cstdio>
#include <cstddef>
#include <exception>

extern "C" int eth_capture_tag(const char* input, const char* output, const char* player,
    const char* metadata, char* error, std::size_t capacity,
    int (*cancelled)(void*), void* context) noexcept {
    auto fail = [&](const char* message) { if (error && capacity) std::snprintf(error, capacity, "%s", message); return 1; };
    if (!input || !output || !player || !metadata) return fail("Invalid capture arguments");
    try {
        std::string detail;
        if (!eth::capture::tag_file(std::filesystem::u8path(input), std::filesystem::u8path(output),
                player, metadata, detail, cancelled, context)) return fail(detail.c_str());
        return 0;
    } catch (const std::exception& e) { return fail(e.what()); }
    catch (...) { return fail("Native metadata failure"); }
}
