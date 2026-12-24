#pragma once

#include "program.hpp"

namespace conum {

inline auto Program::scalar(Op op, Complex a, Complex b) noexcept -> Complex {
    using enum Op;
    Complex v;
    switch (op) {
        case add:       v = a+b; break;
        case subtract:  v = a-b; break;
        case multiply:  v = a*b; break;
        case divide:    v = a/b; break;
        case power:     v = cx::power(a,b); break;
        case negate:    v = -b; break;
        case sin:       v = cx::sine(b); break;
        case cos:       v = cx::cosine(b); break;
        case tan:       v = cx::tangent(b); break;
        case cot:       v = 1/cx::tangent(b); break;
        case sqrt:      v = cx::root(b); break;
        case abs:       v = b.magnitude(); break;
        case ln:        v = cx::logarithm(b); break;
        case log10:     v = cx::logarithm(b)*.43429448190325182765; break;
        case log2:      v = cx::logarithm(b)*1.4426950408889634074; break;
        case exp:       v = cx::exponential(b); break;
        case gamma:     v = special::gamma(b); break;
        case log_gamma: v = special::log_gamma(b); break;
        case asin:      v = cx::arcsine(b); break;
        case acos:      v = cx::pi*.5 - cx::arcsine(b); break;
        case atan:      v = cx::arctangent(b); break;
        case acot:      v = cx::arccotangent(b); break;
        case asinh:     v = cx::arsinh(b); break;
        case acosh:     v = cx::arcosh(b); break;
        case atanh:     v = cx::artanh(b); break;
        case sinh:      v = -cx::unit*cx::sine(cx::unit*b); break;
        case cosh:      v = cx::cosine(cx::unit*b); break;
        case tanh:      v = -cx::unit*cx::tangent(cx::unit*b); break;
        case floor:     v = {__builtin_floor(b.re), __builtin_floor(b.im)}; break;
        case ceil:      v = {__builtin_ceil(b.re), __builtin_ceil(b.im)}; break;
        case round:     v = {__builtin_floor(b.re+.5), __builtin_floor(b.im+.5)}; break;
        case sign:      v = b == 0 ? 0 : b/b.magnitude(); break;
        case real_part: v = b.re; break;
        case imag_part: v = b.im; break;
        case phase:     v = b.angle(); break;
        case conjugate: v = {b.re,-b.im}; break;
        default: return cx::invalid;
    }
    return v;
}

// Use the checked instruction stream, local scopes and work budget of the
// real interpreter. Only the complex mode pays for two-component arithmetic.
inline auto Program::run_complex(unsigned start, unsigned end, Complex z, unsigned sums,
                                 Dual current, Dual outer) const noexcept -> Dual {
    using enum Op;
    constexpr Dual invalid{cx::invalid, cx::invalid};
    unsigned depth = start;
    for (unsigned i = start; i < end; ++i) {
        const auto [op, arg] = instructions_[i];
        switch (op) {
            case constant:  workspace_[depth++] = {arg, 0}; continue;
            case imaginary: workspace_[depth++] = {{0,arg}, 0}; continue;
            case axis_x:    workspace_[depth++] = {z.re, 0}; continue;
            case axis_y:    workspace_[depth++] = {z.im, 0}; continue;
            case axis_z:    workspace_[depth++] = {z, 0}; continue;
            case index:     workspace_[depth++] = {indices_[sums-1-static_cast<unsigned>(arg)], 0}; continue;
            case bound:     workspace_[depth++] = arg == 0 ? current : outer; continue;
            default: break;
        }
        if (block(op)) {
            const auto length = static_cast<unsigned>(arg), begin = i+1, finish = begin+length;
            const auto body = [&](Dual local, unsigned level) {
                remaining_ -= static_cast<int>(length);
                if (exhausted()) return invalid;
                return run_complex(begin, finish, z, level, local, op == sum ? outer : current);
            };
            const Dual last = workspace_[--depth];
            Dual result{};
            if (op == derivative) {
                result.value = body({last.value, 1}, sums).slope;
            } else if (op == higher) {
                const Dual point = workspace_[--depth];
                result.value = nth(begin,finish,{z.re,z.im,z},sums,point.value,current.value,last.value);
            } else if (op == sum) {
                const Dual first = workspace_[--depth];
                const double lo = __builtin_ceil(first.value.re), hi = __builtin_floor(last.value.re);
                constexpr double safe = 9007199254740991.;
                if (first.value.im != 0 || last.value.im != 0 || first.slope != 0 || last.slope != 0 ||
                    !(__builtin_fabs(lo) <= safe && __builtin_fabs(hi) <= safe && hi-lo < 100'000))
                    return invalid;
                quadrature::Sum re, im, dr, di;
                for (double n = lo; n <= hi; ++n) {
                    indices_[sums] = n;
                    const auto term = body(current, sums+1);
                    if (!term.value.finite() || !term.slope.finite()) return invalid;
                    re.add(term.value.re); im.add(term.value.im);
                    dr.add(term.slope.re); di.add(term.slope.im);
                }
                result = {{re.value, im.value}, {dr.value, di.value}};
            } else {
                const Dual upper = workspace_[--depth], lower = workspace_[--depth];
                const auto inputs = captures_[i];
                const bool improper = inputs.infinite_lower || inputs.infinite_upper;
                if (improper && (lower.value.im != 0 || upper.value.im != 0)) return invalid;
                // Finite segments use z = origin + delta*u. Infinite bounds
                // refer to the real axis, already parameterized by u.
                const Complex origin = improper ? 0 : lower.value;
                const Complex delta = improper ? 1 : upper.value - lower.value;
                const Complex change = improper ? 0 : upper.slope - lower.slope;
                const double a = improper ? lower.value.re : 0, b = improper ? upper.value.re : 1;
                const auto rule = integration_rule(op);
                if (last.value.im != 0) return invalid;
                ++integrals_;
                const bool euler = inputs.euler_end && lower.slope == 0 && upper.slope == 0 &&
                    ((a == 0 && b > 0) || (b == 0 && a > 0));
                Dual exponent{};
                Complex factor = 1, correction = 0;
                if (euler) {
                    // Keep s intact for the recurrence when s-1 rounds to -1.
                    const unsigned end_power = inputs.euler_end;
                    const bool minus_one = instructions_[end_power-1].op == subtract &&
                        instructions_[end_power-2].op == constant && instructions_[end_power-2].argument == 1;
                    exponent = run_complex(inputs.euler_start, end_power-(minus_one ? 2 : 0), z, sums, {}, current);
                    const auto s = minus_one ? exponent.value : exponent.value+1;
                    if (!(s.re > 0) || !s.finite()) return invalid;
                    if (minus_one) exponent.value = s-1;
                    // Integrate by parts twice near the singular endpoint.
                    // The shifted density is smooth enough to resolve even
                    // for Re(s) close to zero. Keep the chosen quadrature.
                    if (rule == Rule::kronrod && s.re < 2) {
                        factor = 1/(s*(s+1));
                        correction = 1/s+1/(s+1);
                        exponent.value = s+1;
                        if (trace_) trace_->shifted = 1;
                    }
                }
                const auto integrate = [&](bool slope, bool imag) {
                    const auto f = [&](double u) {
                        if (euler) {
                            if (--remaining_ < 0) return cx::nan;
                            if (u == 0) return exponent.value.re > 0 ? 0. :
                                exponent.value == 0 && !slope ? 1. : cx::nan;
                            const double log_u = math::log(u);
                            // Combine the powers before exponentiation so
                            // neither factor overflows separately in the tail.
                            auto v = factor*cx::exponential(exponent.value*log_u-u);
                            if (slope) v = v*exponent.slope*(log_u-correction);
                            return imag ? v.im : v.re;
                        }
                        const auto t = body({origin+delta*u, improper ? 0 : lower.slope+change*u}, sums);
                        const auto v = slope ? t.slope*delta + t.value*change : t.value*delta;
                        return imag ? v.im : v.re;
                    };
                    return quadrature::integrate(f, a, b, rule, last.value.re,
                        trace_ && !slope && trace_->imaginary == imag ? trace_ : nullptr);
                };
                if (delta != 0) result.value = {integrate(false,false), integrate(false,true)};
                if (current.slope != 0 || lower.slope != 0 || upper.slope != 0) {
                    result.slope = {integrate(true,false), integrate(true,true)};
                    if (improper && upper.slope != 0)
                        result.slope = result.slope + body({upper.value, 0}, sums).value * upper.slope;
                    if (improper && lower.slope != 0)
                        result.slope = result.slope - body({lower.value, 0}, sums).value * lower.slope;
                }
            }
            if (!result.value.finite() || !result.slope.finite()) return invalid;
            workspace_[depth++] = result;
            i += length;
            continue;
        }

        const auto [b, db] = workspace_[--depth];
        const auto [a, da] = op >= add && op <= power ? workspace_[--depth] : Dual{};
        const Complex v = scalar(op,a,b);
        Complex d;
        if (!v.finite()) return invalid;
        // Complex derivatives only exist for holomorphic operations.
        if (da != 0 || db != 0) {
            switch (op) {
                case add:      d = da+db; break;
                case subtract: d = da-db; break;
                case multiply: d = da*b+a*db; break;
                case divide:   d = (da-v*db)/b; break;
                case power:
                    if (db != 0) d = v*(db*cx::logarithm(a)+b*da/a);
                    else if (b != 0) d = b*cx::power(a,b-1)*da;
                    break;
                case negate: d = -db; break;
                case sin:  d = cx::cosine(b)*db; break;
                case cos:  d = -cx::sine(b)*db; break;
                case tan:  d = (1+v*v)*db; break;
                case cot:  d = -(1+v*v)*db; break;
                case sqrt: d = db/(2*v); break;
                case ln:   d = db/b; break;
                case log10: d = db/b*.43429448190325182765; break;
                case log2: d = db/b*1.4426950408889634074; break;
                case exp:  d = v*db; break;
                case gamma: d = v*special::psi(b)*db; break;
                case log_gamma: d = special::psi(b)*db; break;
                case asin: case acos:
                    d = db/cx::root(1-b*b);
                    if ((op == acos) != (b.im == 0 && b.re > 1)) d = -d;
                    break;
                case atan: d = db/(1+b*b); break;
                case acot: d = -db/(1+b*b); break;
                case asinh:
                    d = db/cx::root(1+b*b);
                    if (b.re == 0 && b.im < -1) d = -d;
                    break;
                case acosh: d = db/(cx::root(b-1)*cx::root(b+1)); break;
                case atanh: d = db/((1-b)*(1+b)); break;
                case sinh: d = cx::cosine(cx::unit*b)*db; break;
                case cosh: d = -cx::unit*cx::sine(cx::unit*b)*db; break;
                case tanh: d = (1-v*v)*db; break;
                default: return invalid;
            }
            if (!d.finite()) return invalid;
        }
        workspace_[depth++] = {v,d};
    }
    return workspace_[start];
}

} // namespace conum
