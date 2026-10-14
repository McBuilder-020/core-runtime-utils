// Version del guardian. Mantenido en sync manual con CMakeLists.txt
// (project(... VERSION X.Y.Z ...)) y, eventualmente, con la versión del
// launcher. Inyectarlo desde CMake con configure_file() es overkill por ahora.
#pragma once

namespace eth {

inline constexpr unsigned VERSION_MAJOR = 0;
inline constexpr unsigned VERSION_MINOR = 1;
inline constexpr unsigned VERSION_PATCH = 0;
inline constexpr const char* VERSION_STRING = "0.1.0";

// Wire protocol version negotiated en el HANDSHAKE. Bump cuando rompamos
// compat con el loader fork.
inline constexpr unsigned PROTOCOL_VERSION = 1;

} // namespace eth
