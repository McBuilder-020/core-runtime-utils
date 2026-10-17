// Standalone test driver for the exact native writer; no guardian/network dependencies.
#include "eth/capture/metadata.hpp"
#include <iostream>
int main(int argc, char** argv) {
    if (argc != 5) return 2;
    std::string error;
    if (!eth::capture::tag_file(argv[1], argv[2], argv[3], argv[4], error)) {
        std::cerr << error << '\n'; return 1;
    }
    return 0;
}
