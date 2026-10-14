// HWID stable: identificador de máquina para derivar keys que NO pueden
// reproducirse en otra PC.
//
// Por OS:
//   Windows:  Win32_ComputerSystemProduct.UUID (via SetupAPI o WMI). Es el
//             SMBIOS UUID, estable hasta cambio de motherboard.
//   Linux:    /etc/machine-id (systemd, estable hasta re-install). Fallback:
//             /var/lib/dbus/machine-id.
//   macOS:    IOPlatformUUID (IOKit IOPlatformExpertDevice). Estable hasta
//             cambio de hardware.
//
// Para evitar collisions y para no exponer el UUID raw, devolvemos
// SHA-256(raw + "ethernal-hwid-v1"). El hash es lo que va al server.

#pragma once

#include "eth/crypto/crypto.hpp"  // SHA256_LEN

#include <array>
#include <cstdint>
#include <string>

namespace eth::platform {

// 32 bytes que representan el HWID derivado. Determinístico en la misma
// máquina; distinto en cualquier otra.
struct Hwid {
    std::array<std::uint8_t, eth::crypto::SHA256_LEN> bytes{};

    // Hex string para logging — TRUNCATED a 8 bytes para no leak el HWID
    // completo a un attacker que mire la consola.
    [[nodiscard]] std::string short_hex() const;
};

// Calcula el HWID. Devuelve {} (todos cero) si el OS no expone uno usable.
// Loggea con ETH_WARN en caso degradado. El caller debe decidir qué hacer
// (probablemente: abortar, no podemos derivar keys sin HWID).
[[nodiscard]] Hwid compute_hwid();

} // namespace eth::platform
