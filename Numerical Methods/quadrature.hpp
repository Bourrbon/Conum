#pragma once

namespace conum {

enum class Rule : unsigned char { midpoint, trapezoid, simpson, kronrod };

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

// Embedded Gauss 7 / Kronrod 15 on [-1,1]. Odd-indexed pairs and the
// centre belong to both rules. Each new panel needs only 15 evaluations.
[[nodiscard]] Panel estimate(const auto& f, double a, double b) noexcept {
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
    double k = kw[7] * center, g = gw[3] * center;
    double left[7], right[7];
    for (unsigned i = 0; i < 7; ++i) {
        const double dx = half * nodes[i];
        left[i] = f(mid - dx);
        right[i] = f(mid + dx);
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
[[nodiscard, clang::noinline]] double adaptive(const auto& f, double a, double b, double tolerance) noexcept {
    constexpr unsigned max_panels = 512;
    Panel panels[max_panels];
    panels[0] = estimate(f, a, b);
    Sum total{panels[0].value}, error{panels[0].error};
    for (unsigned count = 1; ; ++count) {
        if (!__builtin_isfinite(total.value) || !__builtin_isfinite(error.value)) return invalid;
        const double magnitude = __builtin_fabs(total.value);
        if (error.value <= tolerance * (magnitude > 1 ? magnitude : 1))
            return total.value;
        if (count == max_panels) return invalid;
        unsigned worst = 0;
        for (unsigned i = 1; i < count; ++i)
            if (panels[i].error > panels[worst].error) worst = i;
        const auto old = panels[worst];
        const double mid = old.a + (old.b - old.a) * .5;
        if (mid == old.a || mid == old.b) return invalid;
        const auto l = estimate(f, old.a, mid), r = estimate(f, mid, old.b);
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

[[nodiscard]] double integrate(const auto& f, double lower, double upper,
                               Rule rule, double parameter) noexcept {
    if (!__builtin_isfinite(lower) || !__builtin_isfinite(upper) ||
        !__builtin_isfinite(upper - lower)) return invalid;
    const double a = lower < upper ? lower : upper, b = lower < upper ? upper : lower;
    const double sign = lower < upper ? 1 : -1;
    if (rule == Rule::kronrod) {
        if (!(parameter >= 1e-12 && parameter <= .1)) return invalid;
        return a == b ? 0 : sign * adaptive(f, a, b, parameter);
    }
    if (!(parameter >= 1 && parameter <= 100'000 && parameter == __builtin_floor(parameter)))
        return invalid;
    const auto n = static_cast<unsigned>(parameter);
    if (rule == Rule::simpson && n % 2) return invalid;
    if (a == b) return 0;
    const double h = (b - a) / n;
    Sum sum;
    if (rule == Rule::midpoint) {
        for (unsigned i = 0; i < n; ++i) {
            sum.add(f(a + (i + .5) * h));
            if (!__builtin_isfinite(sum.value)) return invalid;
        }
        return sign * h * sum.value;
    }
    const bool simpson = rule == Rule::simpson;
    sum.add((f(a) + f(b)) * (simpson ? 1. : .5));
    for (unsigned i = 1; i < n; ++i) {
        const double weight = simpson ? (i % 2 ? 4 : 2) : 1;
        sum.add(weight * f(a + i * h));
        if (!__builtin_isfinite(sum.value)) return invalid;
    }
    return sign * (simpson ? h / 3 : h) * sum.value;
}
} // namespace quadrature
} // namespace conum
