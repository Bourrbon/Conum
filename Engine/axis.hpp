#pragma once

#include "math.hpp"

namespace conum {

// Coordinate transforms belong to the viewport. Expressions, derivatives
// and integrals always receive the original mathematical coordinates.
struct Axis {
    double scale;
    bool logarithmic;
    double center = 0; // In axis units (decades on a logarithmic scale).

    [[nodiscard]] bool valid() const noexcept {
        return scale > 0 && __builtin_isfinite(scale);
    }

    [[nodiscard]] double value(double position) const noexcept {
        const double coordinate = center + position / scale;
        if (!logarithmic) return coordinate;
        const auto x = math::pow(10, coordinate);
        return x > 0 && __builtin_isfinite(x) ? x : __builtin_nan("");
    }

    [[nodiscard]] double position(double x) const noexcept {
        return scale * ((logarithmic ? math::log10(x) : x) - center);
    }
};

struct Box {
    Axis x, y, z;
};

} // namespace conum
