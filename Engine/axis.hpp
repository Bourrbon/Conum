#pragma once

#include "math.hpp"

namespace axiom {

// Coordinate transforms belong to the viewport. Expressions, derivatives
// and integrals always receive the original mathematical coordinates.
struct Axis {
    double scale;
    bool logarithmic;

    [[nodiscard]] bool valid() const noexcept {
        return scale > 0 && __builtin_isfinite(scale);
    }

    [[nodiscard]] double value(double position) const noexcept {
        if (!logarithmic) return position / scale;
        const auto x = math::pow(10, position / scale);
        return x > 0 && __builtin_isfinite(x) ? x : __builtin_nan("");
    }

    [[nodiscard]] double position(double x) const noexcept {
        return scale * (logarithmic ? math::log10(x) : x);
    }
};

struct Box {
    Axis x, y, z;
};

} // namespace axiom
