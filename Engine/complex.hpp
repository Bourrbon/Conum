#pragma once

#include "math.hpp"

// Freestanding equivalents of the complex operations used by the calculator.
namespace conum::cx {
constexpr double pi = 3.14159265358979323846;
constexpr double nan = __builtin_nan("");

struct Complex {
    double re, im;

    constexpr Complex(double x = 0, double y = 0) noexcept : re(x), im(y) {}
    bool operator==(const Complex&) const = default;
    [[nodiscard]] bool finite() const noexcept { return __builtin_isfinite(re) && __builtin_isfinite(im); }
    [[nodiscard]] double magnitude() const noexcept {
        const double a = __builtin_fabs(re), b = __builtin_fabs(im);
        const double large = a > b ? a : b, small = a > b ? b : a;
        if (small == 0) return large;
        const double ratio = small / large;
        return large * __builtin_sqrt(1 + ratio*ratio);
    }
    // Choose the upper lip of the negative real axis even for a signed zero.
    [[nodiscard]] double angle() const noexcept {
        return *this == 0 ? nan : math::atan2(im == 0 ? 0 : im, re);
    }
};
constexpr Complex invalid{nan, nan}, unit{0, 1};

inline Complex operator-(Complex a) noexcept { return {-a.re, -a.im}; }
inline Complex operator+(Complex a, Complex b) noexcept { return {a.re + b.re, a.im + b.im}; }
inline Complex operator-(Complex a, Complex b) noexcept { return {a.re - b.re, a.im - b.im}; }
inline Complex operator*(Complex a, Complex b) noexcept {
    return {a.re*b.re - a.im*b.im, a.re*b.im + a.im*b.re};
}
inline Complex operator/(Complex a, Complex b) noexcept {
    if (b == 0) return invalid;
    // Scale before squaring to avoid overflow for large denominators.
    const double r = __builtin_fabs(b.re), i = __builtin_fabs(b.im);
    const double scale = r > i ? r : i;
    const double x = b.re/scale, y = b.im/scale, d = x*x + y*y;
    const double u = a.re/scale, v = a.im/scale;
    return {(u*x + v*y)/d, (v*x - u*y)/d};
}
inline Complex root(Complex a) noexcept {
    if (a == 0) return 0;
    const double r = __builtin_fabs(a.re), i = __builtin_fabs(a.im);
    const double scale = r > i ? r : i;
    const Complex normal{r/scale, i/scale};
    const double t = __builtin_sqrt(scale)*__builtin_sqrt((normal.magnitude()+normal.re)*.5);
    if (a.re >= 0) return {t, a.im/(2*t)};
    return {__builtin_fabs(a.im)/(2*t), a.im < 0 ? -t : t};
}
inline Complex logarithm(Complex a) noexcept {
    const double r = a.magnitude();
    if (__builtin_isfinite(r)) return {math::log(r), a.angle()};
    return {math::log((a*.5).magnitude()) + .6931471805599453, a.angle()};
}
inline Complex exponential(Complex a) noexcept {
    const double scale = math::exp(a.re);
    return {scale*math::cos(a.im), scale*math::sin(a.im)};
}
inline Complex power(Complex a, Complex b) noexcept {
    if (b == 0) return 1;
    if (a == 0) return b.im == 0 && b.re > 0 ? Complex{} : invalid;
    if (b.im == 0) {
        if (b.re == 2) return a*a;
        if (b.re == .5) return root(a);
        if (a.im == 0 && a.re > 0) return math::pow(a.re, b.re);
        if (__builtin_fabs(b.re) <= 2147483647 && __builtin_floor(b.re) == b.re) {
            Complex result = 1;
            if (b.re < 0) a = 1/a;
            for (auto n = static_cast<unsigned>(__builtin_fabs(b.re)); n; n >>= 1) {
                if (n & 1) result = result*a;
                a = a*a;
            }
            return result;
        }
    }
    return exponential(b*logarithm(a));
}
inline Complex sine(Complex a) noexcept {
    return {math::sin(a.re)*math::cosh(a.im), math::cos(a.re)*math::sinh(a.im)};
}
inline Complex cosine(Complex a) noexcept {
    return {math::cos(a.re)*math::cosh(a.im), -math::sin(a.re)*math::sinh(a.im)};
}
inline Complex tangent(Complex a) noexcept {
    if (__builtin_fabs(a.im) > 20) return {0, a.im > 0 ? 1. : -1.};
    return sine(a)/cosine(a);
}
inline Complex arcsine(Complex a) noexcept {
    if (a.im == 0) {
        if (__builtin_fabs(a.re) <= 1) return math::asin(a.re);
        const double sign = a.re > 0 ? 1 : -1;
        // A zero imaginary part selects the upper side of both real cuts.
        return {sign*pi*.5, math::acosh(__builtin_fabs(a.re))};
    }
    if (__builtin_fabs(a.re) > 1e150 || __builtin_fabs(a.im) > 1e150)
        return {math::atan2(a.re,__builtin_fabs(a.im)),
                (a.im > 0 ? 1 : -1)*(logarithm(a).re+.6931471805599453)};
    // Use the odd symmetry in the lower half-plane to avoid cancellation.
    if (a.im > 0) return unit*logarithm(root(1-a*a) - unit*a);
    return -unit*logarithm(root(1-a*a) + unit*a);
}
inline Complex arctangent(Complex a) noexcept {
    // On the imaginary cuts approach from positive real values.
    if (a.re == 0 && __builtin_fabs(a.im) > 1) return {pi*.5, math::atanh(1/a.im)};
    return Complex{0,.5}*(logarithm(1-unit*a) - logarithm(1+unit*a));
}
inline Complex arccotangent(Complex a) noexcept {
    // Continue the real branch (0, π) through zero.
    if (a.im == 0) return math::atan2(1, a.re);
    return pi*.5 - arctangent(a);
}
inline Complex arsinh(Complex a) noexcept {
    if (a.im == 0) return math::asinh(a.re);
    if (a.re == 0 && __builtin_fabs(a.im) > 1)
        return {math::acosh(__builtin_fabs(a.im)), a.im > 0 ? pi*.5 : -pi*.5};
    return -unit*arcsine(unit*a);
}
inline Complex arcosh(Complex a) noexcept {
    if (a.im == 0) {
        if (a.re >= 1) return math::acosh(a.re);
        if (a.re <= -1) return {math::acosh(-a.re), pi};
        return {0, math::acos(a.re)};
    }
    // Separate roots preserve the principal branch to the left of −1.
    return logarithm(a + root(a-1)*root(a+1));
}
inline Complex artanh(Complex a) noexcept {
    if (a.im == 0) {
        if (__builtin_fabs(a.re) <= 1) return math::atanh(a.re);
        return {math::atanh(1/a.re), pi*.5};
    }
    return .5*(logarithm(1+a) - logarithm(1-a));
}
} // namespace conum::cx
