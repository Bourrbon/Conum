#pragma once
#include "../Engine/math.hpp"

namespace conum {

enum class Rule : unsigned char { midpoint, trapezoid, simpson, kronrod, hermite, laguerre };

namespace quadrature {
constexpr double invalid = __builtin_nan("");

// Keep small contributions when summing many panels of different sizes.
struct Sum {
    double value = 0, correction = 0;
    void add(double term) noexcept {
        const double t = term - correction;
        const double next = value + t;
        correction = (next - value) - t;
        value = next;
    }
};

struct Panel {
    double a, b, value, error;
};

// Optional, separate preview pass. Never keep a trace while timing or
// sampling a graph. A uniform preview can page through large subdivisions.
struct Trace {
    static constexpr unsigned samples = 256, window = 128, capacity = 512;
    double a, b, origin, direction, count, first, last, shifted;
    double curve[samples+1], coordinates[samples+1];
    struct Piece { double left, right, xy[30]; } pieces[capacity];
    bool imaginary, second;
    unsigned offset;

    void reference(const auto& f, double lo, double hi, unsigned n, bool adaptive) noexcept {
        a = lo;
        b = hi;
        count = n;
        first = adaptive || n <= window ? 0 : offset > n-window ? n-window : offset;
        last = adaptive || first+window >= n ? n : first+window;
        const double step = (b-a)/n;
        for (unsigned j = 0; j <= samples; ++j) {
            const double i = first + (last-first)*j/samples;
            coordinates[j] = i == n ? b : a + i*step;
            curve[j] = f(coordinates[j]);
        }
    }
};

// Embedded Gauss 7 / Kronrod 15 on [-1,1]. Odd-indexed pairs and the
// centre belong to both rules. Each new panel needs only 15 evaluations.
[[nodiscard]] Panel estimate(const auto& f, double a, double b, Trace::Piece* piece = nullptr) noexcept {
    static constexpr double nodes[] = {
        .9914553711208126392, .9491079123427585245, .8648644233597690728,
        .7415311855993944399, .5860872354676911303, .4058451513773971669,
        .2077849550078984676,
    };
    static constexpr double kw[] = {
        .0229353220105292250, .0630920926299785533, .1047900103222501838,
        .1406532597155259187, .1690047266392679028, .1903505780647854099,
        .2044329400752988924, .2094821410847278280,
    };
    static constexpr double gw[] = {
        .1294849661688696933, .2797053914892766679, .3818300505051189450, .4179591836734693878,
    };
    const double half = (b - a) * .5, mid = a + half;
    const double center = f(mid);
    if (piece) {
        piece->left = a;
        piece->right = b;
        piece->xy[14] = mid;
        piece->xy[15] = center;
    }
    double k = kw[7] * center, g = gw[3] * center;
    double left[7], right[7];
    for (unsigned i = 0; i < 7; ++i) {
        const double dx = half * nodes[i];
        left[i] = f(mid - dx);
        right[i] = f(mid + dx);
        if (piece) {
            piece->xy[2*i] = mid-dx;
            piece->xy[2*i+1] = left[i];
            piece->xy[28-2*i] = mid+dx;
            piece->xy[29-2*i] = right[i];
        }
        const double pair = left[i] + right[i];
        k += kw[i] * pair;
        if (i % 2) g += gw[i / 2] * pair;
    }
    // Scale the embedded estimate by the variation around the local mean.
    const double mean = k * .5;
    double variation = kw[7] * __builtin_fabs(center - mean);
    for (unsigned i = 0; i < 7; ++i)
        variation += kw[i] * (__builtin_fabs(left[i] - mean) + __builtin_fabs(right[i] - mean));
    double error = __builtin_fabs(k - g);
    if (variation > 0 && error > 0) {
        const double ratio = 200 * error / variation;
        error = ratio >= 1 ? variation : variation * ratio * __builtin_sqrt(ratio);
    }
    return {a, b, half * k, half * error};
}

// Refine the panel contributing the largest estimated error. Bound memory
// and work even for a pole or an integrand that oscillates on every scale.
[[nodiscard, clang::noinline]] double adaptive(const auto& f, double a, double b, double tolerance,
                                              bool infinite_at_zero, Trace* trace) noexcept {
    constexpr unsigned max_panels = Trace::capacity;
    Panel panels[max_panels];
    panels[0] = estimate(f, a, b, trace ? trace->pieces : nullptr);
    Sum total{panels[0].value}, error{panels[0].error};
    unsigned stalled = 0;
    for (unsigned count = 1; ; ++count) {
        if (!__builtin_isfinite(total.value) || !__builtin_isfinite(error.value)) return invalid;
        const double magnitude = __builtin_fabs(total.value);
        if (error.value <= tolerance * (magnitude > 1 ? magnitude : 1)) {
            if (trace) trace->reference(f, a, b, count, true);
            return total.value;
        }
        if (count == max_panels) return invalid;
        unsigned worst = 0;
        for (unsigned i = 1; i < count; ++i)
            if (panels[i].error > panels[worst].error) worst = i;
        const auto old = panels[worst];
        const double mid = old.a + (old.b - old.a) * .5;
        if (mid == old.a || mid == old.b) return invalid;
        const auto l = estimate(f, old.a, mid, trace ? &trace->pieces[worst] : nullptr);
        const auto r = estimate(f, mid, old.b, trace ? &trace->pieces[count] : nullptr);
        // A 1/x tail contributes the same error at every scale. Stop before
        // overflow in e.g. x/(1+x²) can mimic convergence at enormous x.
        if (infinite_at_zero && old.a == 0) {
            stalled = l.error >= old.error * (1 - 1e-10) ? stalled + 1 : 0;
            if (stalled >= 16) return invalid;
        }
        panels[worst] = l;
        panels[count] = r;
        total.add(-old.value);
        total.add(l.value);
        total.add(r.value);
        error.add(-old.error);
        error.add(l.error);
        error.add(r.error);
    }
}

[[nodiscard]] double uniform(const auto& f, double a, double b, Rule rule, unsigned n, Trace* trace) noexcept {
    const double h = (b - a) / n;
    if (trace) {
        trace->reference(f, a, b, n, false);
        const auto first = static_cast<unsigned>(trace->first);
        const unsigned stride = rule == Rule::simpson ? 2 : 1;
        for (unsigned i = first; i < trace->last; i += stride) {
            auto& p = trace->pieces[(i-first)/stride];
            p.left = a+i*h;
            p.right = i+stride == n ? b : a+(i+stride)*h;
            const bool midpoint = rule == Rule::midpoint;
            for (unsigned j = 0; j <= (midpoint ? 0 : stride); ++j) {
                const double x = midpoint ? a+(i+.5)*h : i+j == n ? b : a+(i+j)*h;
                p.xy[2*j] = x;
                p.xy[2*j+1] = f(x);
            }
        }
    }
    Sum sum;
    if (rule == Rule::midpoint) {
        for (unsigned i = 0; i < n; ++i) {
            sum.add(f(a + (i + .5) * h));
            if (!__builtin_isfinite(sum.value)) return invalid;
        }
        return h * sum.value;
    }
    const bool simpson = rule == Rule::simpson;
    sum.add((f(a) + f(b)) * (simpson ? 1. : .5));
    for (unsigned i = 1; i < n; ++i) {
        const double weight = simpson ? (i % 2 ? 4 : 2) : 1;
        sum.add(weight * f(a + i * h));
        if (!__builtin_isfinite(sum.value)) return invalid;
    }
    return (simpson ? h / 3 : h) * sum.value;
}

// Golub–Welsch: diagonalize the Jacobi matrix by implicit QL. Only
// the first row of the eigenvector matrix is needed for the weights.
struct Gaussian {
    static constexpr unsigned limit = 128;
    struct Node { double x, weight; };
    bool ready;
    Node nodes[limit];

    [[nodiscard, clang::noinline]] bool generate(unsigned n, bool hermite) noexcept {
        double d[limit], e[limit], z[limit];
        for (unsigned i = 0; i < n; ++i) {
            d[i] = hermite ? 0 : 2.*i+1;
            e[i] = hermite ? __builtin_sqrt(.5*(i+1)) : i+1.;
            z[i] = i == 0 ? 1 : 0;
        }
        e[n-1] = 0;
        for (unsigned l = 0; l < n; ++l) {
            for (unsigned iter = 0; ; ++iter) {
                unsigned m = l;
                while (m+1 < n && __builtin_fabs(e[m]) > __DBL_EPSILON__ *
                       (__builtin_fabs(d[m]) + __builtin_fabs(d[m+1]))) ++m;
                if (m == l) break;
                if (iter == 64) return false;
                const double t = (d[l+1]-d[l])/(2*e[l]);
                double g = d[m]-d[l] + e[l]/(t+__builtin_copysign(__builtin_sqrt(1+t*t),t));
                double s = 1, c = 1, p = 0;
                for (unsigned j = m; j > l; --j) {
                    const unsigned i = j-1;
                    const double f = s*e[i], b = c*e[i];
                    e[j] = __builtin_sqrt(f*f+g*g);
                    if (e[j] == 0) return false;
                    s = f/e[j];
                    c = g/e[j];
                    g = d[j]-p;
                    const double r = (d[i]-g)*s+2*c*b;
                    p = s*r;
                    d[j] = g+p;
                    g = c*r-b;
                    const double v = z[j];
                    z[j] = s*z[i]+c*v;
                    z[i] = c*z[i]-s*v;
                }
                d[l] -= p;
                e[l] = g;
                e[m] = 0;
            }
            unsigned k = l;
            while (k && nodes[k-1].x > d[l]) {
                nodes[k] = nodes[k-1];
                --k;
            }
            nodes[k] = {d[l], z[l]*z[l]*(hermite ? 1.772453850905516 : 1.)};
        }
        if (hermite) {
            for (unsigned i = 0; i < n/2; ++i) {
                Node& a = nodes[i];
                Node& b = nodes[n-1-i];
                b.x = (b.x-a.x)*.5;
                a.x = -b.x;
                a.weight = b.weight = (a.weight+b.weight)*.5;
            }
            if (n%2) nodes[n/2].x = 0;
        }
        // int() supplies the whole integrand. Remove the built-in density
        // once, outside the sampling loop. At n <= 128 exp(x) stays finite.
        for (unsigned i = 0; i < n; ++i) {
            auto& [x,w] = nodes[i];
            w *= math::exp(hermite ? x*x : x);
            if (!(w > 0 && __builtin_isfinite(w))) return false;
        }
        ready = true;
        return true;
    }
};

inline Gaussian tables[2][Gaussian::limit]{};

[[nodiscard]] double gaussian(const auto& f, double a, double b, bool hermite, unsigned n, Trace* trace) noexcept {
    const bool left = __builtin_isinf(a), right = __builtin_isinf(b);
    if (hermite ? !(left && right) : left == right) return invalid;
    auto& table = tables[hermite][n-1];
    if (!table.ready && !table.generate(n, hermite)) return invalid;
    const double origin = hermite ? 0 : left ? b : a;
    const double direction = !hermite && left ? -1 : 1;
    // A finite weighted sum alone cannot detect divergent tails. As for
    // the mapped rules, screen simple non-integrable powers separately on
    // each ray. Several scales reduce false alarms from a local extremum.
    const auto divergent = [&] [[clang::noinline]] (double distance, bool tail = true) {
        double previous = 0;
        for (unsigned i = 0; i < 4; ++i) {
            const double x = origin + distance;
            if (x == origin) return false;
            const double value = __builtin_fabs(f(x));
            if (__builtin_isinf(value)) return true;
            if (__builtin_isnan(value)) return false; // e.g. overflow times underflow
            if (value == 0) return false;
            if (i && (tail ? value < previous*.5*(1-1e-10) :
                             value > previous*.5*(1+1e-10))) return false;
            previous = value;
            distance *= 2;
        }
        return true;
    };
    if ((left && divergent(-1024)) || (right && divergent(1024))) return invalid;
    if (!hermite && !__builtin_isfinite(f(origin)) && divergent(direction*1e-8, false)) return invalid;
    if (trace) {
        // Plot f in the original coordinate, including a neighbourhood of
        // the peak even when the last Laguerre node is far into the tail.
        const double extent = table.nodes[n-1].x + 1;
        trace->a = hermite ? -extent : left ? b-extent : a;
        trace->b = hermite ? extent : left ? b : a+extent;
        trace->count = trace->last = n;
        trace->first = 0;
        for (unsigned j = 0; j <= Trace::samples; ++j) {
            const double t = double(j)/Trace::samples;
            const double u = hermite ? 2*t-1 : left ? t-1 : t;
            const double x = origin + extent*u*__builtin_fabs(u);
            trace->coordinates[j] = x;
            trace->curve[j] = f(x);
        }
    }
    Sum total;
    for (unsigned i = 0; i < n; ++i) {
        const auto [u,w] = table.nodes[i];
        const double x = origin + direction*u, y = f(x);
        if (!__builtin_isfinite(y)) return invalid;
        total.add(w*y);
        if (trace) {
            auto& piece = trace->pieces[i];
            piece.xy[0] = x;
            piece.xy[1] = y;
            piece.xy[2] = w;
        }
    }
    return total.value;
}

[[nodiscard]] double integrate(const auto& f, double lower, double upper,
                               Rule rule, double parameter, Trace* trace = nullptr) noexcept {
    if (__builtin_isnan(lower) || __builtin_isnan(upper)) return invalid;
    unsigned n = 0;
    if (rule == Rule::kronrod) {
        if (!(parameter >= 1e-12 && parameter <= .1)) return invalid;
    } else {
        if (!(parameter >= 1 && parameter <= 100'000 && parameter == __builtin_floor(parameter)))
            return invalid;
        n = static_cast<unsigned>(parameter);
        if (rule == Rule::simpson && n % 2) return invalid;
    }
    const double a = lower < upper ? lower : upper, b = lower < upper ? upper : lower;
    const double sign = lower < upper ? 1 : -1;
    if (rule == Rule::hermite || rule == Rule::laguerre) {
        if (n > Gaussian::limit || lower == upper) return invalid;
        return sign * gaussian(f, a, b, rule == Rule::hermite, n, trace);
    }
    if (lower == upper) return __builtin_isfinite(lower) ? 0 : invalid;
    if (__builtin_isfinite(a) && __builtin_isfinite(b)) {
        if (!__builtin_isfinite(b - a)) return invalid;
        return sign * (n ? uniform(f, a, b, rule, n, trace) : adaptive(f, a, b, parameter, false, trace));
    }

    // x = origin ± ((1-t)/t)^2. The square smooths inverse-square-root
    // singularities at the origin and tails decaying as |x|^(-3/2).
    const auto ray = [&](double origin, double direction, Trace* plot) {
        if (plot) {
            plot->origin = origin;
            plot->direction = direction;
        }
        const auto mapped = [&] [[clang::noinline]] (double t) {
            const double r = (1 - t) / t;
            return f(origin + direction * r * r) * (2 * r) / (t * t);
        };
        if (!n) return adaptive(mapped, 0, 1, parameter, true, plot);

        // Check for non-decaying r²|f| near each singular endpoint.
        // This catches simple divergent powers, not all divergent integrals.
        const auto endpoint = [&](bool infinity) {
            const auto sample = [&](double distance) { return mapped(infinity ? distance : 1 - distance); };
            const double h = 1. / (1024 * n);
            const double first = sample(h), second = sample(2 * h);
            if (!__builtin_isfinite(first) || !__builtin_isfinite(second) ||
                (first != 0 && __builtin_fabs(first) * (1 - h) >=
                               2 * __builtin_fabs(second) * (1 - 2 * h))) return invalid;
            if (rule == Rule::midpoint) return 0.;
            // Quadratic extrapolation from within the end panel keeps
            // Simpson's fourth order for smooth transformed integrands.
            const double d = .25 / n;
            return 3 * (sample(d) - sample(2 * d)) + sample(3 * d);
        };
        // At a regular finite endpoint the Jacobian vanishes.
        const double tail = endpoint(true);
        const double start = __builtin_isfinite(f(origin)) ? 0 : endpoint(false);
        if (!__builtin_isfinite(tail) || !__builtin_isfinite(start)) return invalid;
        const auto closed = [&](double t) {
            if (t == 0) return tail;
            if (t == 1) return start;
            return mapped(t);
        };
        return uniform(closed, 0, 1, rule, n, plot);
    };
    if (__builtin_isfinite(a)) return sign * ray(a, 1, trace);
    if (__builtin_isfinite(b)) return sign * ray(b, -1, trace);
    // Never cancel divergent tails by integrating a symmetric pair.
    const double left = ray(0, -1, trace && !trace->second ? trace : nullptr);
    return __builtin_isfinite(left) ? sign * (left + ray(0, 1, trace && trace->second ? trace : nullptr)) : invalid;
}
} // namespace quadrature
} // namespace conum
