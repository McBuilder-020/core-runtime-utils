# Native capture metadata

The already-bundled Bigotes executable supports two offline commands:

- --capture-capabilities prints ETH_CAPTURE_METADATA_V1 mp4 mov mkv webm.
- --tag-capture INPUT OUTPUT PLAYER METADATA_JSON_FILE creates a new output file with the player and opaque UTF-8 JSON produced by the launcher. The metadata file is limited to 16 KiB.

The commands return before guardian initialization: no RNG, HWID, IPC, anti-debug, scanners, API handshake or network access. They neither upload media nor replace the source. The launcher is responsible for obtaining captureMetadataEnabled from the authenticated instance API, watching local folders and committing the output only if the source is unchanged and the policy still enables attribution. This is attribution, not signed proof of authorship.

The C++20 writer and offline command use standard filesystem/IO only (plus Windows wide-argument parsing on Windows). No new libraries are required. Users do not install FFmpeg, lsof or other media tools.

Supported: ordinary finalized MP4/MOV and finite, seekable MKV/WebM with a single SeekHead and sufficient adjacent metadata padding. Fragmented/compressed MP4, unknown-size/live EBML, Segment CRC, multiple SeekHeads and unsupported layouts are rejected; the source stays intact. Large media is copied in bounded chunks. Compressed media bytes, tracks, timestamps, chapter offsets and media offsets are preserved; artist and comment attribution are updated. MP4 appends a replacement moov and marks the original free. Matroska appends Tags and updates the existing SeekHead and Segment size without moving Clusters. Metadata buffers are limited to 64 MiB. Windows refuses input held by a writer. The C ABI takes a synchronous cancellation callback, polled while copying media, and catches all exceptions before returning to Rust. C++ exception unwinding must be enabled when compiling (MSVC /EHsc) so failed/cancelled edits close handles and remove temporary outputs. Unix also relies on finalized container structure and the launcher's size/time stability checks; a third-party writer reopening a file cannot be ruled out atomically.

The launcher now statically links metadata.cpp and ffi.cpp using its existing C++ build toolchain. Native video tagging therefore works even when the guardian executable is absent or outdated. The offline CLI remains available for direct tooling. No runtime download is performed. The launcher's default capture policy is enabled; an explicit API false disables it for that instance. The most recent API decision is retained in memory during connection failures.

## Developer verification

Build the isolated C++ writer without the guardian dependencies:

    cmake -S bigotes/tools/capture_tests -B build/capture-tests
    cmake --build build/capture-tests --config Release

Set CAPTURE_DRIVER to the produced capture_driver executable, CAPTURE_CLI to capture_cli, and run node bigotes/tools/capture_tests/test.cjs. FFmpeg and ffprobe are used only by this developer test to create fixtures and verify packet SHA-256 hashes, timestamps, existing tags, attribution tags, repeated edits, exclusive output creation and rejection of malformed/fragmented input. The production offline CLI is also compiled independently and tested with Unicode paths and player names. Media tools are not called or distributed at runtime.

The native writer was compiled and tested on Windows. macOS/Linux builds and application-level recorder tests still need platform validation.
