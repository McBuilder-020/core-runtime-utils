#include "eth/security/secure_mem.hpp"

#if defined(_WIN32)
  #include <windows.h>
#else
  #include <string.h>
#endif

// Detección de explicit_bzero. OJO: NO usar
// `#if defined(__GLIBC__) && __GLIBC_PREREQ(...)` en una sola línea — clang
// (Apple) evalúa `__GLIBC_PREREQ(...)` aunque __GLIBC__ no esté definido
// (en preprocessor, `&&` no hace short-circuit con macros function-like
// undefined). Por eso anidamos los #if.
#if defined(__GLIBC__) && defined(__GLIBC_PREREQ)
  #if __GLIBC_PREREQ(2, 25)
    #define ETH_HAS_EXPLICIT_BZERO 1
  #endif
#endif

namespace eth::security {

void secure_zero(void* ptr, std::size_t n) noexcept {
    if (!ptr || n == 0) return;
#if defined(_WIN32)
    // RtlSecureZeroMemory: documented to never be optimized away.
    RtlSecureZeroMemory(ptr, n);
#elif defined(ETH_HAS_EXPLICIT_BZERO)
    explicit_bzero(ptr, n);
#else
    // Fallback portable (macOS, libc viejas): write con volatile pointer
    // para que el compilador no lo descarte. memset_s en macOS requiere
    // __STDC_WANT_LIB_EXT1__ y aun así no siempre se exporta — el volatile
    // loop es correcto, solo unos cycles más lento. Para n pequeños (claves,
    // tokens) la diferencia es imperceptible.
    volatile unsigned char* p = reinterpret_cast<volatile unsigned char*>(ptr);
    while (n--) *p++ = 0;
#endif
}

} // namespace eth::security
