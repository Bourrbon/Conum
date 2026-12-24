#pragma once

#include "../Engine/gamma.hpp"

namespace conum::taylor {
using cx::Complex;

// The Wasm interpreter evaluates one program at a time. Nested derivatives
// of the same variable are combined by the compiler before entering here.
constexpr unsigned limit = 64;
inline unsigned degree;

struct Series {
    Complex c[limit+1];
    Series(Complex value = 0) noexcept { c[0] = value; }
    Series(double value) noexcept : Series(Complex{value}) {}
    [[nodiscard]] bool constant() const noexcept {
        for (unsigned k=1; k<=degree; ++k) if (c[k] != 0) return false;
        return true;
    }
    bool operator==(double value) const noexcept { return c[0] == value && constant(); }
};

inline Series operator+(Series a, const Series& b) noexcept {
    for (unsigned k=0; k<=degree; ++k) a.c[k] = a.c[k]+b.c[k];
    return a;
}
inline Series operator-(Series a, const Series& b) noexcept {
    for (unsigned k=0; k<=degree; ++k) a.c[k] = a.c[k]-b.c[k];
    return a;
}
inline Series operator-(Series a) noexcept {
    for (unsigned k=0; k<=degree; ++k) a.c[k] = -a.c[k];
    return a;
}

// c[k] = f^(k)(x)/k!, so multiplication is an ordinary convolution.
inline Series operator*(const Series& a, const Series& b) noexcept {
    Series r;
    for (unsigned j=0; j<=degree; ++j) if (a.c[j] != 0)
        for (unsigned k=j; k<=degree; ++k) r.c[k] = r.c[k]+a.c[j]*b.c[k-j];
    return r;
}
inline Series operator/(const Series& a, const Series& b) noexcept {
    Series r;
    for (unsigned k=0; k<=degree; ++k) {
        Complex value = a.c[k];
        for (unsigned j=1; j<=k; ++j) value = value-b.c[j]*r.c[k-j];
        r.c[k] = value/b.c[0];
    }
    return r;
}

// Integrate f'(a(t))*a'(t), with the constant term supplied by the
// scalar interpreter so inverse functions keep their original branches.
inline Series compose(const Series& a, Complex value, const Series& slope) noexcept {
    Series r(value);
    for (unsigned k=1; k<=degree; ++k) {
        for (unsigned j=1; j<=k; ++j) r.c[k] = r.c[k]+j*a.c[j]*slope.c[k-j];
        r.c[k] = r.c[k]*(1./k);
    }
    return r;
}
inline Series log_value(const Series& a) noexcept {
    return compose(a,cx::logarithm(a.c[0]),1/a);
}
inline Series exponential(const Series& a, Complex value) noexcept {
    Series r(value);
    for (unsigned k=1; k<=degree; ++k) {
        for (unsigned j=1; j<=k; ++j) r.c[k] = r.c[k]+j*a.c[j]*r.c[k-j];
        r.c[k] = r.c[k]*(1./k);
    }
    return r;
}
inline Series root(const Series& a) noexcept {
    Series r(cx::root(a.c[0]));
    for (unsigned k=1; k<=degree; ++k) {
        Complex value = a.c[k];
        for (unsigned j=1; j<k; ++j) value = value-r.c[j]*r.c[k-j];
        r.c[k] = value/(2*r.c[0]);
    }
    return r;
}
inline Series raise(Series a, const Series& b, Complex value) noexcept {
    const auto exponent = b.c[0];
    if (b.constant() && exponent.im == 0 && __builtin_fabs(exponent.re) <= 2147483647 &&
        exponent.re == __builtin_floor(exponent.re)) {
        // Integer powers work at zero and on the negative real axis.
        Series r(1.);
        if (exponent.re < 0) a = 1/a;
        for (unsigned n=static_cast<unsigned>(__builtin_fabs(exponent.re)); n; n >>= 1) {
            if (n&1) r = r*a;
            if (n>1) a = a*a;
        }
        return r;
    }
    if (a == 0 && exponent.re > 0) return 0.;
    return exponential(b*log_value(a),value);
}

struct Pair { Series s,c; };
inline Pair sincos(const Series& a, bool hyperbolic = false) noexcept {
    const auto x = a.c[0];
    Pair r{hyperbolic ? -cx::unit*cx::sine(cx::unit*x) : cx::sine(x),
           hyperbolic ? cx::cosine(cx::unit*x) : cx::cosine(x)};
    for (unsigned k=1; k<=degree; ++k) {
        for (unsigned j=1; j<=k; ++j) {
            const Complex term = j*a.c[j];
            r.s.c[k] = r.s.c[k]+term*r.c.c[k-j];
            r.c.c[k] = r.c.c[k]+term*r.s.c[k-j];
        }
        r.s.c[k] = r.s.c[k]*(1./k);
        r.c.c[k] = r.c.c[k]*((hyperbolic ? 1. : -1.)/k);
    }
    return r;
}

// Reuse the scalar Stirling expansion and reflection identity on series.
inline bool needs_shift(const Series& a) noexcept { return special::needs_shift(a.c[0]); }
inline Series log_gamma(const Series& a) noexcept {
    if (a.c[0].re >= .5) return special::right_log_gamma(a);
    Series argument = cx::pi*a;
    argument.c[0].re = special::Reduced{a.c[0].re}.angle;
    return special::log_pi-log_value(sincos(argument).s)-special::right_log_gamma(1-a);
}
} // namespace conum::taylor
