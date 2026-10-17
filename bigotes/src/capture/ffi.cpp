// C ABI for statically linking the exact Bigotes writer into the launcher.
#include "eth/capture/metadata.hpp"
#include <cstdio>
#include <cstddef>
#include <exception>
#include <filesystem>
#include <stdexcept>
#include <string>
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace {
// The launcher passes UTF-8. std::filesystem::u8path is deprecated in C++20 (and an
// error under /sdl), so convert explicitly: UTF-16 on Windows, native UTF-8 elsewhere.
std::filesystem::path from_utf8(const char* text) {
#ifdef _WIN32
    const int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, -1, nullptr, 0);
    if (size <= 0) throw std::runtime_error("Invalid UTF-8 path");
    std::wstring wide(static_cast<std::size_t>(size), L'\0');
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, -1, wide.data(), size) <= 0)
        throw std::runtime_error("Invalid UTF-8 path");
    wide.resize(static_cast<std::size_t>(size) - 1);
    return std::filesystem::path(wide);
#else
    return std::filesystem::path(std::string(text));
#endif
}
}  // namespace

extern "C" int eth_capture_tag(const char* input, const char* output, const char* player,
    const char* metadata, char* error, std::size_t capacity,
    int (*cancelled)(void*), void* context) noexcept {
    auto fail = [&](const char* message) { if (error && capacity) std::snprintf(error, capacity, "%s", message); return 1; };
    if (!input || !output || !player || !metadata) return fail("Invalid capture arguments");
    try {
        std::string detail;
        if (!eth::capture::tag_file(from_utf8(input), from_utf8(output),
                player, metadata, detail, cancelled, context)) return fail(detail.c_str());
        return 0;
    } catch (const std::exception& e) { return fail(e.what()); }
    catch (...) { return fail("Native metadata failure"); }
}
