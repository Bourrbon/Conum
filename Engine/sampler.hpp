#pragma once

#include "program.hpp"
#include "axis.hpp"

namespace conum {

struct Viewport {
    double width, height, origin_x, origin_y;
    Axis x, y;

    [[nodiscard]] bool valid() const noexcept {
        return width > 0 && height > 0 && x.valid() && y.valid() &&
               __builtin_isfinite(width) && __builtin_isfinite(height) &&
               __builtin_isfinite(origin_x) &&
               __builtin_isfinite(origin_y);
    }
};

struct Point {
    double x, y;
};

// Evaluate in the section plane before sampling. The same transform is
// used for explicit curves, implicit contours and the coordinate probe.
struct PlaneFunction {
    const Program& program;
    unsigned axis = 3; // 0,1,2 fix X,Y,Z respectively. 3 is ordinary 2D.
    double fixed = 0;
    unsigned component = 0; // 0 real surface, 1 Re, 2 Im, 3 modulus, 4 phase
    bool implicit = false;

    [[nodiscard]] double operator()(double u, double v = 0) const noexcept {
        if (axis == 3) return program(u,v);
        const double x = axis == 0 ? fixed : u;
        const double y = axis == 0 ? u : axis == 1 ? fixed : v;
        if (implicit) return program(x,y,axis == 2 ? fixed : v);
        double height;
        if (component) {
            const auto value = program.complex(x,y);
            if (!value.finite()) return cx::nan;
            height = component == 1 ? value.re : component == 2 ? value.im :
                     component == 3 ? value.magnitude() : value.angle();
        } else height = program(x,y);
        return axis == 2 ? height-fixed : height;
    }
};

// One WebGPU instance. Keep the viewport calculations in double until clipping.
struct Segment {
    float x1, y1, x2, y2;

    constexpr Segment() = default;
    constexpr Segment(Point a, Point b) noexcept
        : x1{static_cast<float>(a.x)}, y1{static_cast<float>(a.y)},
          x2{static_cast<float>(b.x)}, y2{static_cast<float>(b.y)} {}
};
static_assert(sizeof(Segment) == 4 * sizeof(float));

struct Range {
    double low, high;

    [[nodiscard]] constexpr explicit operator bool() const noexcept { return low <= high; }
    [[nodiscard]] constexpr bool contains(double y) const noexcept {
        return y >= low && y <= high;
    }
    constexpr void include(double y) noexcept {
        if (y < low) low = y;
        if (y > high) high = y;
    }
};

class Sampler {
public:
    static constexpr unsigned capacity = 65'536;
    using Output = Segment[capacity];

    constexpr Sampler(PlaneFunction function, Viewport view, Output& output) noexcept
        : function_{function}, view_{view}, output_{output}, visible_{-8, view.height + 8} {}

    [[nodiscard]] unsigned run() noexcept {
        if (!view_.valid() || view_.width > capacity * step) return 0;
        count_ = 0;
        const auto columns = static_cast<unsigned>(view_.width / step) + 6;
        const auto quota = min(capacity / columns, 48);

        // Align the lattice to the y-axis for narrow domains around zero.
        const auto ox = view_.origin_x;
        auto left = point(ox - step * __builtin_ceil((ox + 2) / step));
        for (unsigned i = 0; i < columns && left.x < view_.width + 2 && count_ < capacity; ++i) {
            const auto right = point(left.x + step);
            const auto start = count_;
            limit_ = min(start + quota, capacity);
            budget_ = 4 * quota + 32;
            trace(left.x, left.y, right.x, right.y, 0);
            if (budget_ == 0 || count_ == limit_) {
                // Replace a dense column with the range of visible samples.
                // This reserves space for the rest of the plot.
                count_ = start;
                if (const auto [low, high] = sample_range(left.x)) {
                    const auto mid = left.x + step / 2;
                    output_[count_++] = Segment{{mid, low}, {mid, high + 0.01}};
                }
            }
            left = right;
        }
        return count_;
    }

private:
    static constexpr double step = 1.5;
    static constexpr unsigned max_depth = 12;
    PlaneFunction function_;
    Viewport view_;
    Output& output_;
    Range visible_;
    unsigned count_ = 0, limit_ = 0, budget_ = 0;

    static constexpr unsigned min(unsigned a, unsigned b) noexcept { return a < b ? a : b; }

    [[nodiscard]] Point point(double x) const noexcept {
        const double u = view_.x.value(x - view_.origin_x);
        const double y = __builtin_isfinite(u) ? function_(u) : u;
        return {x, view_.origin_y - view_.y.position(y)};
    }

    [[nodiscard]] Range sample_range(double x) const noexcept {
        constexpr unsigned subdivisions = 32;
        Range range{visible_.high, visible_.low};
        for (unsigned i = 0; i <= subdivisions; ++i) {
            const auto y = point(x + step * i / subdivisions).y;
            if (visible_.contains(y)) range.include(y);
        }
        return range;
    }

    [[nodiscard]] Point clip(Point p, double dx, double dy) const noexcept {
        if (visible_.contains(p.y)) return p;
        const double edge = p.y < visible_.low ? visible_.low : visible_.high;
        return {p.x + dx * ((edge - p.y) / dy), edge};
    }

    // The wasm32 ABI passes aggregates indirectly. Scalar arguments keep
    // both endpoints in Wasm locals through recursive subdivision.
    void trace(double x1, double y1, double x2, double y2, unsigned depth) noexcept {
        const Point a{x1, y1}, b{x2, y2};
        if (budget_ == 0 || count_ >= limit_) return;
        if (!__builtin_isfinite(a.y) && !__builtin_isfinite(b.y)) return;
        --budget_;
        const auto mid = point((a.x + b.x) * 0.5);
        const bool above = a.y < visible_.low && b.y < visible_.low;
        const bool below = a.y > visible_.high && b.y > visible_.high;
        if ((above && mid.y < visible_.low) || (below && mid.y > visible_.high)) return;

        const double dx = b.x - a.x, dy = b.y - a.y;
        const double error = __builtin_fabs(mid.y - 0.5 * (a.y + b.y));
        // A steep chord may have large vertical error but small perpendicular
        // error. Progress on both halves distinguishes a slope from a jump.
        const bool smooth = error < 0.42 * __builtin_fabs(dy) &&
                            error * dx < 0.15 * __builtin_fabs(dy);
        if (!__builtin_isfinite(error) || (error > 0.22 && !smooth)) {
            if (depth < max_depth) {
                trace(a.x, a.y, mid.x, mid.y, depth + 1);
                trace(mid.x, mid.y, b.x, b.y, depth + 1);
            }
            return;
        }
        if (!above && !below)
            output_[count_++] = Segment{clip(a, dx, dy), clip(b, dx, dy)};
    }
};

} // namespace conum
