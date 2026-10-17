cmake_minimum_required(VERSION 3.20)

# vcpkg toolchain — debe setearse ANTES de project(). Si no está definido por
# fuera (via -DCMAKE_TOOLCHAIN_FILE), intentamos auto-detectarlo desde la env
# VCPKG_ROOT, que es la que VS instala automáticamente cuando habilitas
# "Vcpkg package manager" en el instalador.
if(NOT DEFINED CMAKE_TOOLCHAIN_FILE AND DEFINED ENV{VCPKG_ROOT})
    set(CMAKE_TOOLCHAIN_FILE "$ENV{VCPKG_ROOT}/scripts/buildsystems/vcpkg.cmake"
        CACHE STRING "vcpkg toolchain (auto-detected from VCPKG_ROOT)")
endif()

# macOS: versión mínima. Sin esto el binario hereda la del SDK del runner (minos 14 o 15) y no arranca en Macs más
# viejos. Es 11.0 en Apple Silicon (la mínima que existe ahí) y 10.15 en Intel (la mínima de Tauri 2). Las dependencias
# de vcpkg se compilan con la misma versión mediante los triplets de cmake/triplets (ver abajo).
if(APPLE AND NOT DEFINED CMAKE_OSX_DEPLOYMENT_TARGET)
    if("${CMAKE_OSX_ARCHITECTURES}" MATCHES "arm64")
        set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "macOS minimo")
    else()
        set(CMAKE_OSX_DEPLOYMENT_TARGET "10.15" CACHE STRING "macOS minimo")
    endif()
endif()

project(bigotes_anticheat
    VERSION 0.1.0
    DESCRIPTION "Ethernal Studios — Bigotes Anticheat: cifra/descifra mods en RAM, IPC al loader fork"
    LANGUAGES CXX
)

# ─────────────────────────────────────────────────────────────────────────────
# Compiler config
# ─────────────────────────────────────────────────────────────────────────────
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Position-independent code en Linux/macOS (requerido para algunos builds)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Warnings agresivos — el guardian maneja crypto y bytes; un buffer overflow
# acá es explotable. Tratar warnings como errores en CI evita merges accidentes.
if(MSVC)
    add_compile_options(/W4 /permissive- /Zc:__cplusplus /Zc:preprocessor /utf-8)
    add_compile_options(/sdl)            # Security Development Lifecycle checks
    add_compile_options(/guard:cf)       # Control Flow Guard
    add_compile_options(/GS)             # Stack security cookies
    add_compile_definitions(_CRT_SECURE_NO_WARNINGS WIN32_LEAN_AND_MEAN NOMINMAX)
    # Debug: log INFO+ visible. Release: solo WARN/ERR (no exponer info útil
    # a un attacker que mire la consola).
    add_compile_definitions(
        $<$<CONFIG:Debug>:ETH_LOG_LEVEL=4>
        $<$<CONFIG:Release>:ETH_LOG_LEVEL=1>
        $<$<CONFIG:RelWithDebInfo>:ETH_LOG_LEVEL=3>
    )
else()
    add_compile_options(-Wall -Wextra -Wpedantic -Wconversion -Wshadow
                        -Wnon-virtual-dtor -Wold-style-cast -Wcast-align
                        -Wunused -Woverloaded-virtual -Wnull-dereference
                        -fstack-protector-strong -D_FORTIFY_SOURCE=2)
    add_compile_definitions(
        $<$<CONFIG:Debug>:ETH_LOG_LEVEL=4>
        $<$<CONFIG:Release>:ETH_LOG_LEVEL=1>
        $<$<CONFIG:RelWithDebInfo>:ETH_LOG_LEVEL=3>
    )
endif()

# En Release, link-time optimization para encoger binario y mejorar perf.
include(CheckIPOSupported)
check_ipo_supported(RESULT IPO_OK OUTPUT IPO_ERR)
if(IPO_OK)
    set(CMAKE_INTERPROCEDURAL_OPTIMIZATION_RELEASE ON)
endif()

# ─────────────────────────────────────────────────────────────────────────────
# Dependencies — managed by vcpkg.json
# ─────────────────────────────────────────────────────────────────────────────
find_package(MbedTLS CONFIG REQUIRED)            # AES-GCM, HKDF, HMAC, RNG
find_package(miniz CONFIG REQUIRED)              # ZIP/JAR reader
find_package(nlohmann_json CONFIG REQUIRED)      # Manifest JSON

# HTTP client. En Windows usamos WinHTTP (sin dep externa). En Linux/macOS
# usamos libcurl (vcpkg).
if(NOT WIN32)
    find_package(CURL CONFIG REQUIRED)
endif()

# ─────────────────────────────────────────────────────────────────────────────
# Target: bigotes_anticheat executable
# ─────────────────────────────────────────────────────────────────────────────
# ─────────────────────────────────────────────────────────────────────────────
# Lib estática compartida entre el guardian y el CLI
# ─────────────────────────────────────────────────────────────────────────────
# Evita compilar dos veces los mismos .cpp y mantiene la lógica de bundle/
# crypto en un solo lugar testeable.
add_library(eth_core STATIC
    src/capture/metadata.cpp
    src/capture/ffi.cpp
    # IPC layer
    src/ipc/frame.cpp
    src/ipc/pipe_server.cpp

    # Crypto module — wrappers de mbedTLS
    src/crypto/random.cpp
    src/crypto/hkdf.cpp
    src/crypto/aes_gcm.cpp
    src/crypto/hmac.cpp
    src/crypto/self_test.cpp

    # Bundle .ethmodpkg
    src/bundle/format.cpp
    src/bundle/manifest.cpp
    src/bundle/writer.cpp
    src/bundle/reader.cpp
    src/bundle/merge.cpp
    src/bundle/store.cpp

    # Net
    src/net/http_client.cpp
    src/net/handshake.cpp

    # Platform-specific
    src/platform/hwid.cpp

    # Security — anti-debug + RtlSecureZeroMemory + anti-cheat
    src/security/anti_debug.cpp
    src/security/secure_mem.cpp
    src/security/signature_db.cpp
    src/security/process_scanner.cpp
    src/security/window_scanner.cpp
    src/security/jvm_locator.cpp
    src/security/jvm_handle_scanner.cpp
    src/security/jvm_module_scanner.cpp
    src/security/jvm_threads_scanner.cpp
    src/security/anticheat_loop.cpp
)
target_include_directories(eth_core
    PUBLIC
        ${CMAKE_CURRENT_SOURCE_DIR}/include
)
target_link_libraries(eth_core
    PUBLIC
        MbedTLS::mbedtls
        MbedTLS::mbedcrypto
        MbedTLS::mbedx509
        miniz::miniz
        nlohmann_json::nlohmann_json
)
if(WIN32)
    target_link_libraries(eth_core PUBLIC
        ws2_32 bcrypt advapi32
        wbemuuid ole32 oleaut32
        winhttp                 # HTTP client (F.J)
        psapi                   # EnumProcessModulesEx, GetModuleFileNameExW (anticheat)
        shell32                 # SHGetKnownFolderPath, FOLDERID_LocalAppData (anticheat)
    )
elseif(APPLE)
    target_link_libraries(eth_core PUBLIC
        "-framework CoreFoundation"
        "-framework IOKit"
        CURL::libcurl                # HTTP client en Unix
    )
elseif(UNIX)
    target_link_libraries(eth_core PUBLIC
        CURL::libcurl                # HTTP client en Linux
    )
endif()

# ─────────────────────────────────────────────────────────────────────────────
# Target: bigotes_anticheat (servidor principal)
# ─────────────────────────────────────────────────────────────────────────────
add_executable(bigotes_anticheat
    src/main.cpp
    src/capture/cli.cpp
)
target_link_libraries(bigotes_anticheat PRIVATE eth_core)

# Metadatos de versión (Windows): un .exe sin CompanyName/FileDescription/versión/copyright es, por sí solo, una señal
# heurística que varios antivirus usan para puntuar un ejecutable como sospechoso (reducción de falsos positivos, 2026-10).
if(WIN32)
    set(ETH_BIGOTES_FILEVERSION "${PROJECT_VERSION_MAJOR},${PROJECT_VERSION_MINOR},${PROJECT_VERSION_PATCH},0")
    target_sources(bigotes_anticheat PRIVATE resources/version.rc)
    target_compile_definitions(bigotes_anticheat PRIVATE
        ETH_BIGOTES_FILEVERSION=${ETH_BIGOTES_FILEVERSION}
        ETH_BIGOTES_FILEVERSION_STR="${PROJECT_VERSION}"
    )
    set_source_files_properties(resources/version.rc PROPERTIES
        INCLUDE_DIRECTORIES "${CMAKE_CURRENT_SOURCE_DIR}/resources"
    )
endif()

# ─────────────────────────────────────────────────────────────────────────────
# Target: ethmodpkg (CLI tool)
# ─────────────────────────────────────────────────────────────────────────────
add_executable(ethmodpkg
    tools/ethmodpkg_cli/main.cpp
)
target_link_libraries(ethmodpkg PRIVATE eth_core)

# ─────────────────────────────────────────────────────────────────────────────
# Output naming + install
# ─────────────────────────────────────────────────────────────────────────────
# El binario final se llama "bigotes_anticheat.exe" en Windows, "bigotes_anticheat"
# en Linux/macOS. El launcher Tauri lo bundlea como resource — ver
# ../ethernal-client/src-tauri/tauri.conf.json (futuro).
set_target_properties(bigotes_anticheat PROPERTIES
    OUTPUT_NAME "bigotes_anticheat"
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
)
set_target_properties(ethmodpkg PROPERTIES
    OUTPUT_NAME "ethmodpkg"
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
)

# ─────────────────────────────────────────────────────────────────────────────
# Resumen al final del configure
# ─────────────────────────────────────────────────────────────────────────────
message(STATUS "")
message(STATUS "═══════════════════════════════════════════════════════════")
message(STATUS "  Bigote's Anticheat ${PROJECT_VERSION}")
message(STATUS "  Build type:   ${CMAKE_BUILD_TYPE}")
message(STATUS "  Compiler:     ${CMAKE_CXX_COMPILER_ID} ${CMAKE_CXX_COMPILER_VERSION}")
message(STATUS "  C++ standard: C++${CMAKE_CXX_STANDARD}")
message(STATUS "  IPO/LTO:      ${IPO_OK}")
message(STATUS "  Toolchain:    ${CMAKE_TOOLCHAIN_FILE}")
message(STATUS "  Output:       ${CMAKE_BINARY_DIR}/bin/bigotes_anticheat")
message(STATUS "═══════════════════════════════════════════════════════════")
message(STATUS "")
