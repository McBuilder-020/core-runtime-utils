#include "eth/capture/metadata.hpp"
int main(int argc, char** argv) {
    const int status = eth::capture::run_cli(argc, argv);
    return status < 0 ? 2 : status;
}
