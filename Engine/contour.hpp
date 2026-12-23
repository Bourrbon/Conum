#pragma once

#include "sampler.hpp"

namespace conum {

// Marching squares on F(x,y) = 0. Keep one row of field samples and emit
// the same screen-space segments as the explicit function sampler.
class Contour {
public:
    constexpr Contour(const Program& field, Viewport view, Sampler::Output& output) noexcept
        : field_{field}, view_{view}, output_{output} {}

    [[nodiscard]] unsigned run() noexcept {
        if (!view_.valid() || view_.width > 65'536 || view_.height > 65'536) return 0;
        double step = 4;
        while (view_.width / step > max_columns || view_.height / step > max_columns ||
               view_.width * view_.height > 150'000 * step * step) step *= 1.25;
        // A very dense level set can fill the segment buffer. Retry at a
        // coarser resolution so the bottom of the viewport is still drawn.
        while (!scan(step)) step *= 2;
        return count_;
    }

private:
    static constexpr unsigned max_columns = 2048;
    const Program& field_;
    Viewport view_;
    Sampler::Output& output_;
    unsigned count_ = 0;

    [[nodiscard]] double value(Point p) const noexcept {
        const auto x = view_.x.value(p.x - view_.origin_x);
        const auto y = view_.y.value(view_.origin_y - p.y);
        if (!__builtin_isfinite(x) || !__builtin_isfinite(y)) return __builtin_nan("");
        return field_(x, y);
    }

    [[nodiscard]] bool scan(double step) noexcept {
        count_ = 0;
        double row[max_columns + 4];
        const auto columns = static_cast<unsigned>(view_.width / step) + 2;
        const auto rows = static_cast<unsigned>(view_.height / step) + 2;
        for (unsigned i = 0; i <= columns; ++i) row[i] = value({(i - 0.5) * step, -step * 0.5});
        for (unsigned j = 0; j < rows; ++j) {
            const double y = (j - 0.5) * step;
            double tl = row[0];
            row[0] = value({-step * 0.5, y + step});
            for (unsigned i = 0; i < columns; ++i) {
                const double x = (i - 0.5) * step;
                const double tr = row[i + 1], bl = row[i], br = value({x + step, y + step});
                row[i + 1] = br;
                if ((tl < 0) != (tr < 0) || (tl < 0) != (bl < 0) || (tl < 0) != (br < 0)) {
                    if (count_ + 4 > Sampler::capacity) return false;
                    cell(x, y, step, tl, tr, br, bl);
                }
                tl = tr;
            }
        }
        return true;
    }

    // Refine a sign change until the residual actually decreases. A pole
    // or a jump can change sign too, but has no root on the edge.
    [[nodiscard]] bool crossing(Point a, Point b, double fa, double fb, Point& root) const noexcept {
        if (fa == 0) { root = a; return true; }
        if (fb == 0) { root = b; return true; }
        const double left = __builtin_fabs(fa), right = __builtin_fabs(fb);
        const double tolerance = 0.02 * (left < right ? left : right);
        for (unsigned i = 0; i < 24; ++i) {
            // Secant steps converge quickly on smooth edges but may stall
            // near flat roots. Bisection then guarantees a shrinking bracket.
            const double t = i == 2 || i >= 5 ? 0.5 : fa / (fa - fb);
            root = {a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)};
            const double f = value(root);
            if (!__builtin_isfinite(f)) return false;
            if (__builtin_fabs(f) <= tolerance) return true;
            if ((f < 0) == (fa < 0)) { a = root; fa = f; }
            else { b = root; fb = f; }
        }
        return false;
    }

    void line(Point a, Point b) noexcept {
        if (a.x != b.x || a.y != b.y) output_[count_++] = Segment{a, b};
    }

    void cell(double x, double y, double s, double tl, double tr, double br, double bl) noexcept {
        if (!__builtin_isfinite(tl) || !__builtin_isfinite(tr) ||
            !__builtin_isfinite(br) || !__builtin_isfinite(bl)) return;
        const Point a{x, y}, b{x + s, y}, c{x + s, y + s}, d{x, y + s};
        Point hits[4];
        unsigned n = 0;
        auto edge = [&](Point p, Point q, double f, double g) {
            if ((f < 0) == (g < 0)) return true;
            return crossing(p, q, f, g, hits[n++]);
        };
        // Visit shared edges in the same direction in both adjoining cells.
        if (!edge(a, b, tl, tr) || !edge(b, c, tr, br) ||
            !edge(d, c, bl, br) || !edge(a, d, tl, bl)) return;
        if (n == 2) {
            line(hits[0], hits[1]);
        } else if (n == 4) {
            const Point center{x + s/2, y + s/2};
            const double mid = value(center);
            if (!__builtin_isfinite(mid)) return;
            if (mid == 0) {
                for (auto hit : hits) line(hit, center);
            } else if ((mid < 0) == (tl < 0)) {
                line(hits[0], hits[1]);
                line(hits[2], hits[3]);
            } else {
                line(hits[0], hits[3]);
                line(hits[1], hits[2]);
            }
        }
    }
};

} // namespace conum
