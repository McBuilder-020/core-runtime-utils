#pragma once
#include <filesystem>
#include <string>

namespace eth::capture {
// Writes a NEW output file; never modifies the source. Completed, seekable files only.
bool tag_file(const std::filesystem::path& input, const std::filesystem::path& output,
              const std::string& player, const std::string& metadata, std::string& error,
              int (*cancelled)(void*) = nullptr, void* context = nullptr);
// Returns -1 for an ordinary guardian invocation, otherwise an exit status.
int run_cli(int argc, char** argv);
}
