#pragma once

#include "sampler.hpp"

namespace conum {

// Restrict the original expression to each visible axis. Work in screen
// units for bracketing so the search follows the zoom and logarithmic axes.
class Intercepts {
public:
    static constexpr unsigned capacity = 2048;
    struct Hit { double px, py, x, y; };
    using Output = Hit[capacity];

    Intercepts(const Program& program, Viewport view, Output& output) noexcept
        : f{program}, v{view}, hits{output} {}

    unsigned run(bool implicit) noexcept {
        if (!v.valid() || v.width > 65536 || v.height > 65536) return 0;
        const double x0 = v.x.value(0), y0 = v.y.value(0);
        if (v.origin_x >= 0 && v.origin_x <= v.width) {
            if (implicit) scan(false, v.height, [&](double y) { return f(x0,y); });
            else {
                const double y = f(x0);
                const double py = v.origin_y-v.y.position(y);
                if (py >= 0 && py <= v.height) hits[count++] = {v.origin_x,py,x0,y};
            }
        }
        if (v.origin_y >= 0 && v.origin_y <= v.height)
            scan(true, v.width, [&](double x) { return implicit ? f(x,y0) : f(x)-y0; });
        return count;
    }

private:
    const Program& f;
    const Viewport v;
    Output& hits;
    unsigned count = 0;

    void scan(bool horizontal, double length, const auto& residual) noexcept {
        const auto coordinate = [&](double p) {
            return horizontal ? v.x.value(p-v.origin_x) : v.y.value(v.origin_y-p);
        };
        const auto at = [&](double p) {
            const double t = coordinate(p);
            return __builtin_isfinite(t) ? residual(t) : __builtin_nan("");
        };
        const unsigned previousAxis = count;
        const auto mark = [&](double p) {
            if (!(p >= 0 && p <= length) || count == capacity) return;
            const double px = horizontal ? p : v.origin_x, py = horizontal ? v.origin_y : p;
            // Each scan is ordered. The only possible duplicate from the
            // other axis is at their common origin.
            if (count && __builtin_fabs(hits[count-1].px-px) < .5 &&
                         __builtin_fabs(hits[count-1].py-py) < .5) return;
            if (previousAxis && __builtin_fabs(px-v.origin_x) < .5)
                for (unsigned i = 0; i < previousAxis; ++i)
                    if (__builtin_fabs(hits[i].py-py) < .5) return;
            hits[count++] = {px,py,v.x.value(px-v.origin_x),v.y.value(v.origin_y-py)};
        };
        constexpr double step = 3;
        double a = at(-step), b = at(0);
        for (double p = 0; p <= length+step && count < capacity && !f.exhausted(); p += step) {
            const double c = at(p+step);
            if (__builtin_isfinite(b) != __builtin_isfinite(c) && b != 0 && c != 0) {
                // A zero can be the endpoint of the domain, e.g. sqrt(x-2).
                // Require convergence to zero from the defined side.
                double inside = __builtin_isfinite(b) ? p : p+step;
                double outside = __builtin_isfinite(b) ? p+step : p;
                const double initial = __builtin_fabs(__builtin_isfinite(b) ? b : c);
                for (unsigned j = 0; j < 52; ++j) {
                    const double mid = (inside+outside)*.5;
                    if (mid == inside || mid == outside) break;
                    if (__builtin_isfinite(at(mid))) inside = mid;
                    else outside = mid;
                }
                if (__builtin_fabs(at(inside)) < initial*1e-6) mark(inside);
            } else if (b == 0) {
                // Skip intervals that coincide with the axis.
                if (a != 0 && c != 0 && at(p-.01) != 0 && at(p+.01) != 0) mark(p);
            } else if (__builtin_isfinite(b) && __builtin_isfinite(c) && c != 0 && (b < 0) != (c < 0)) {
                double lo = p, hi = p+step, left = b, right = c;
                const double l = __builtin_fabs(b), r = __builtin_fabs(c);
                const double scale = l > r ? l : r;
                for (unsigned j = 0; j < 46; ++j) {
                    const double t = j < 4 ? left/(left-right) : .5;
                    const double mid = lo+(hi-lo)*t;
                    const double value = at(mid);
                    if (!__builtin_isfinite(value)) break;
                    // Sign changes across jumps or poles are insufficient.
                    if (value == 0 || (__builtin_fabs(value) < scale*1e-10 &&
                            __builtin_fabs(value) <= (l < r ? l : r))) { mark(mid); break; }
                    if ((value < 0) == (left < 0)) { lo = mid; left = value; }
                    else { hi = mid; right = value; }
                }
            } else if (__builtin_isfinite(a) && __builtin_isfinite(b) && __builtin_isfinite(c) &&
                       (a < 0) == (b < 0) && (b < 0) == (c < 0) &&
                       __builtin_fabs(b) < __builtin_fabs(a) && __builtin_fabs(b) <= __builtin_fabs(c)) {
                // An even-multiplicity root touches the axis without
                // changing sign. Minimize the absolute residual locally.
                double lo = p-step, hi = p+step;
                for (unsigned j = 0; j < 72; ++j) {
                    const double third = (hi-lo)/3;
                    const double l = __builtin_fabs(at(lo+third)), r = __builtin_fabs(at(hi-third));
                    if (l <= r) hi -= third;
                    if (r <= l) lo += third;
                }
                const double mid = (lo+hi)*.5;
                const double l = __builtin_fabs(a), r = __builtin_fabs(c);
                if (__builtin_fabs(at(mid)) <= (l > r ? l : r)*1e-11) mark(mid);
            }
            a = b;
            b = c;
        }
    }
};

} // namespace conum
