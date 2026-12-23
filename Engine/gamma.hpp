#pragma once

#include "complex.hpp"

namespace axiom::special {
using cx::Complex;
using cx::pi;
constexpr double log_pi = 1.14472988584940017414;

inline double log_value(double x) noexcept { return math::log(x); }
inline Complex log_value(Complex z) noexcept { return cx::logarithm(z); }
inline bool needs_shift(double x) noexcept { return x < 10; }
inline bool needs_shift(Complex z) noexcept { return z.re < 10 && __builtin_fabs(z.im) < 10; }

// For Re z >= 1/2, shift into the accurate range of the Stirling series.
// The product is bounded to ten factors. Its log is needed only modulo 2πi.
template<class T>
inline T right_log_gamma(T z) noexcept {
    T product = 1;
    while (needs_shift(z)) {
        product = product*z;
        z = z+1;
    }
    const T r = 1/z, q = r*r;
    const T correction = r*(1./12 + q*(-1./360 + q*(1./1260 + q*(-1./1680 +
                         q*(1./1188 + q*(-691./360360 + q*(1./156)))))));
    constexpr double log_sqrt_tau = .91893853320467274178;
    const T result = (z-.5)*log_value(z) - z + log_sqrt_tau + correction;
    return product == 1 ? result : result - log_value(product);
}

template<class T>
inline T right_psi(T z) noexcept {
    T shift = 0;
    while (needs_shift(z)) {
        shift = shift + 1/z;
        z = z+1;
    }
    const T r = 1/z, q = r*r;
    // Derivative of the same log Γ series, with ψ(z+1) = ψ(z) + 1/z.
    return log_value(z) - shift - .5*r - q*(1./12 + q*(-1./120 + q*(1./252 +
        q*(-1./240 + q*(1./132 + q*(-691./32760 + q*(1./12)))))));
}

// Reduce before multiplying by π to retain the distance to a nearby pole.
struct Reduced {
    double angle, sign;
    explicit Reduced(double x) noexcept {
        const double n = __builtin_nearbyint(x);
        angle = pi*(x-n);
        sign = __builtin_floor(n*.5) == n*.5 ? 1 : -1;
    }
};

struct SignedLog { double magnitude, sign; };
inline SignedLog signed_log_gamma(double x) noexcept {
    if (!__builtin_isfinite(x)) return {cx::nan, 1};
    if (x == 1 || x == 2) return {0, 1};
    if (x >= .5) return {right_log_gamma(x), 1};
    const Reduced reduced{x};
    if (reduced.angle == 0) return {cx::nan, 1};
    const double sine = reduced.sign * math::sin(reduced.angle);
    return {log_pi - math::log(__builtin_fabs(sine)) - right_log_gamma(1-x), sine < 0 ? -1. : 1.};
}

inline double gamma(double x) noexcept {
    // Avoid round-off for small integers and repeated work in series with n!.
    static constexpr auto factorials = [] {
        struct Table { double values[171]; };
        Table table{{1}};
        for (unsigned i = 1; i <= 170; ++i) table.values[i] = i * table.values[i-1];
        return table;
    }();
    if (x >= 1 && x <= 171 && x == __builtin_floor(x))
        return factorials.values[static_cast<unsigned>(x)-1];
    const auto [magnitude, sign] = signed_log_gamma(x);
    return sign * math::exp(magnitude);
}

inline double log_gamma(double x) noexcept {
    const auto [magnitude, sign] = signed_log_gamma(x);
    return sign < 0 ? cx::nan : magnitude;
}

inline double psi(double x) noexcept {
    if (x >= .5) return right_psi(x);
    return right_psi(1-x) - pi/math::tan(Reduced{x}.angle);
}

inline Complex complex_log_gamma(Complex z) noexcept {
    if (!z.finite()) return cx::invalid;
    if (z.re >= .5) return right_log_gamma(z);
    const Reduced reduced{z.re};
    const double y = pi*z.im;
    // Γ(z)Γ(1-z) = π/sin(πz). Scale out exp(|y|) before sinh/cosh overflow.
    const double scale = __builtin_fabs(y);
    const Complex sine = reduced.sign * (scale > 20 ?
        Complex{.5*math::sin(reduced.angle), (y < 0 ? -.5 : .5)*math::cos(reduced.angle)} :
        cx::sine({reduced.angle, y}));
    const double offset = scale > 20 ? scale : 0;
    return log_pi - offset - cx::logarithm(sine) - right_log_gamma(1-z);
}

inline Complex gamma(Complex z) noexcept {
    if (z.im == 0) return gamma(z.re);
    return cx::exponential(complex_log_gamma(z));
}

inline Complex log_gamma(Complex z) noexcept {
    if (z.im == 0) {
        const auto [magnitude, sign] = signed_log_gamma(z.re);
        return {magnitude, sign < 0 ? pi : 0};
    }
    const auto [magnitude, angle] = complex_log_gamma(z);
    return {magnitude, math::atan2(math::sin(angle), math::cos(angle))};
}

inline Complex psi(Complex z) noexcept {
    if (z.im == 0) return psi(z.re);
    if (z.re >= .5) return right_psi(z);
    return right_psi(1-z) - pi/cx::tangent({Reduced{z.re}.angle, pi*z.im});
}
} // namespace axiom::special
