// Logging mínimo. El guardian no quiere libs grandes (spdlog, fmt) por ahora —
// arrancamos con std::cerr + macros. Si crece la complejidad migramos a spdlog.
#pragma once

#include <iostream>
#include <string_view>

// En release build CI futura, considerar redirigir LOG a un archivo o silenciar
// totalmente para no exponer info útil a un attacker que mire la consola.
#ifndef ETH_LOG_LEVEL
    #define ETH_LOG_LEVEL 2  // 0=off, 1=err, 2=warn+err, 3=info+, 4=debug+
#endif

#define ETH_LOG_RAW(stream, prefix, ...) \
    do { (stream) << "[bigote/" << prefix << "] " << __VA_ARGS__ << std::endl; } while(0)

#if ETH_LOG_LEVEL >= 1
    #define ETH_ERR(...)  ETH_LOG_RAW(std::cerr, "err", __VA_ARGS__)
#else
    #define ETH_ERR(...)  ((void)0)
#endif

#if ETH_LOG_LEVEL >= 2
    #define ETH_WARN(...) ETH_LOG_RAW(std::cerr, "warn", __VA_ARGS__)
#else
    #define ETH_WARN(...) ((void)0)
#endif

#if ETH_LOG_LEVEL >= 3
    #define ETH_INFO(...) ETH_LOG_RAW(std::cerr, "info", __VA_ARGS__)
#else
    #define ETH_INFO(...) ((void)0)
#endif

#if ETH_LOG_LEVEL >= 4
    #define ETH_DBG(...)  ETH_LOG_RAW(std::cerr, "dbg",  __VA_ARGS__)
#else
    #define ETH_DBG(...)  ((void)0)
#endif
