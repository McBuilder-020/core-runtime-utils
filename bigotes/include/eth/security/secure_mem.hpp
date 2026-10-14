// secure_zero: wipea N bytes y garantiza que el compilador NO elimine la
// escritura (a diferencia de memset/std::memset que el optimizer puede borrar
// si "demuestra" que los bytes no se leen después).
//
// En Windows usa RtlSecureZeroMemory (intrinsic-backed, no se elimina).
// En POSIX usa explicit_bzero o un volatile loop manual.

#pragma once

#include <cstddef>

namespace eth::security {

void secure_zero(void* ptr, std::size_t n) noexcept;

// Helper RAII: secure_zero al final del scope. Útil para buffers locales con
// material sensible (e.g. session_key intermedio).
template <typename T>
class scoped_zero {
public:
    explicit scoped_zero(T* p, std::size_t n) noexcept : p_(p), n_(n) {}
    ~scoped_zero() noexcept { if (p_) secure_zero(p_, n_); }
    scoped_zero(const scoped_zero&) = delete;
    scoped_zero& operator=(const scoped_zero&) = delete;
private:
    T* p_;
    std::size_t n_;
};

} // namespace eth::security
