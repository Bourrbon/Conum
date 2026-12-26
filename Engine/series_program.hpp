#pragma once

#include "../Numerical Methods/taylor.hpp"

namespace conum {

inline auto Program::nth(unsigned begin, unsigned end, Axes axes, unsigned sums,
                          Complex point, Complex outer, Complex order, double* coefficients,
                          Op expansion_axis) const noexcept -> Complex {
    using enum Op;
    using taylor::Series;
    if (order.im != 0 || !(order.re >= 1 && order.re <= taylor::limit) ||
        order.re != __builtin_floor(order.re) || !point.finite()) return cx::invalid;
    const unsigned n = static_cast<unsigned>(order.re);
    taylor::degree = n;
    // Each block has its own instruction range, including recursive sums.
    static Series stack[capacity];
    const auto apply = [&](Op op, const Series& a, const Series& b) -> Series {
        const auto x = b.c[0], v = scalar(op,a.c[0],x);
        if (!v.finite() || (!complex_ && v.im != 0)) return cx::invalid;
        switch (op) {
            case add: return a+b;
            case subtract: return a-b;
            case multiply: return a*b;
            case divide: return a/b;
            case power: return taylor::raise(a,b,v);
            case negate: return -b;
            default: break;
        }
        if (b.constant()) return v;
        switch (op) {
            case exp: return taylor::exponential(b,v);
            case sqrt: return taylor::root(b);
            case ln: case log10: case log2: {
                const double factor = op == ln ? 1 : op == log10 ? .43429448190325182765 : 1.4426950408889634074;
                return taylor::compose(b,v,factor/b);
            }
            case sin: case cos: case tan: case cot: case sinh: case cosh: case tanh: {
                const auto pair = taylor::sincos(b,op == sinh || op == cosh || op == tanh);
                if (op == sin || op == sinh) return pair.s;
                if (op == cos || op == cosh) return pair.c;
                return op == cot ? pair.c/pair.s : pair.s/pair.c;
            }
            case asin: case acos: {
                const bool negative = (op == acos) != (x.im == 0 && x.re > 1);
                return taylor::compose(b,v,(negative ? -1. : 1.)/taylor::root(1-b*b));
            }
            case atan: case acot: return taylor::compose(b,v,(op == atan ? 1. : -1.)/(1+b*b));
            case asinh: return taylor::compose(b,v,(x.re == 0 && x.im < -1 ? -1. : 1.)/taylor::root(1+b*b));
            case acosh: return taylor::compose(b,v,1/(taylor::root(b-1)*taylor::root(b+1)));
            case atanh: return taylor::compose(b,v,1/((1-b)*(1+b)));
            case gamma: return taylor::exponential(taylor::log_gamma(b),v);
            case log_gamma: {
                auto result = taylor::log_gamma(b);
                result.c[0] = v;
                return result;
            }
            default: break;
        }
        if (complex_) return cx::invalid;
        switch (op) {
            case abs: if (x != 0) return x.re > 0 ? b : -b; break;
            case sign: if (x != 0) return v; break;
            case floor: case ceil: if (x != v) return v; break;
            case round: if (x.re != v.re-.5) return v; break;
            default: break;
        }
        return cx::invalid;
    };

    Series variable(point);
    variable.c[1] = 1;
    const auto evaluate = [&](auto& self, unsigned start, unsigned stop, unsigned level,
                              const Series& local, const Series& parent) -> Series {
        if (exhausted()) return cx::invalid;
        remaining_ -= static_cast<int>((stop-start)*(1+n*n/32));
        unsigned depth = start;
        for (unsigned i=start; i<stop; ++i) {
            const auto [op,arg] = instructions_[i];
            if (coefficients && op == expansion_axis) {
                stack[depth++] = variable;
                continue;
            }
            if (op == derivative || op == higher) return cx::invalid;
            switch (op) {
                case constant: stack[depth++] = arg; continue;
                case imaginary: stack[depth++] = Complex{0,arg}; continue;
                case axis_x: stack[depth++] = axes.x; continue;
                case axis_y: stack[depth++] = axes.y; continue;
                case axis_z: stack[depth++] = axes.z; continue;
                case index: stack[depth++] = indices_[level-1-static_cast<unsigned>(arg)]; continue;
                case bound: stack[depth++] = arg == 0 ? local : parent; continue;
                default: break;
            }
            if (op >= polynomial && op <= pade) {
                const auto method = static_cast<approximation::Method>(op);
                const unsigned parameter = static_cast<unsigned>(arg);
                const unsigned terms = approximation::terms(method,parameter);
                depth -= terms+3;
                const double a = stack[depth+1].c[0].re, b = stack[depth+2].c[0].re;
                double c[approximation::max_terms];
                for (unsigned k = 0; k < terms; ++k) c[k] = stack[depth+3+k].c[0].re;
                stack[depth] = approximation::evaluate(method,parameter,stack[depth],a,b,c);
                if (!stack[depth++].c[0].finite()) return cx::invalid;
                continue;
            }
            if (op == average || op == geometric_mean) {
                const unsigned size = static_cast<unsigned>(arg), base = depth-size;
                double value = 0;
                if (op == geometric_mean) {
                    value = geometric(size, [&](unsigned j) { return stack[base+j].c[0].re; });
                    if (!__builtin_isfinite(value)) return cx::invalid;
                    if (value == 0) {
                        bool constant_zero = false;
                        for (unsigned j = base; j < depth; ++j) constant_zero |= stack[j] == 0;
                        if (!constant_zero) return cx::invalid;
                        stack[base] = 0.;
                        depth = base+1;
                        continue;
                    }
                    for (unsigned j = base; j < depth; ++j) stack[j] = taylor::log_value(stack[j]);
                }
                Series result;
                for (unsigned k = 0; k <= n; ++k)
                    result.c[k] = mean(size, [&](unsigned j) { return stack[base+j].c[k].re; });
                stack[base] = op == average ? result : taylor::exponential(result,value);
                depth = base+1;
                continue;
            }
            if (op == minimum || op == maximum) {
                const unsigned base = depth - static_cast<unsigned>(arg);
                // Compare expansions on either side of the point. Odd powers
                // reverse sign on the left. A tangency can keep the same winner.
                const auto winner = [&](bool left) {
                    unsigned best = base;
                    for (unsigned j = base+1; j < depth; ++j) {
                        for (unsigned k = 0; k <= n; ++k) {
                            const auto a = stack[j].c[k].re, b = stack[best].c[k].re;
                            if (a == b) continue;
                            const bool smaller = (op == minimum) != (left && k % 2);
                            if (smaller ? a < b : a > b) best = j;
                            break;
                        }
                    }
                    return best;
                };
                const unsigned best = winner(false);
                if (best != winner(true)) return cx::invalid;
                stack[base] = stack[best];
                depth = base+1;
                continue;
            }
            const Series& b = stack[--depth];
            if (!block(op)) {
                const Series& a = op >= add && op <= power ? stack[--depth] : b;
                stack[depth] = apply(op,a,b);
                if (!stack[depth].c[0].finite()) return cx::invalid;
                ++depth;
                continue;
            }
            const auto finish = i+1+static_cast<unsigned>(arg);
            if (op == sum) {
                const Series& a = stack[--depth];
                const double lo = __builtin_ceil(a.c[0].re), hi = __builtin_floor(b.c[0].re);
                constexpr double safe = 9007199254740991.;
                if (!a.constant() || !b.constant() || a.c[0].im != 0 || b.c[0].im != 0 ||
                    !(__builtin_fabs(lo) <= safe && __builtin_fabs(hi) <= safe && hi-lo < 100000))
                    return cx::invalid;
                Series total, correction;
                for (double j=lo; j<=hi; ++j) {
                    indices_[level] = j;
                    const Series term = self(self,i+1,finish,level+1,local,parent)-correction;
                    if (!term.c[0].finite() || exhausted()) return cx::invalid;
                    const Series next = total+term;
                    correction = (next-total)-term;
                    total = next;
                }
                stack[depth++] = total;
            } else {
                // Transport moving limits to a fixed segment or ray, then
                // integrate each Taylor coefficient with the selected rule.
                const Series& upper = stack[--depth];
                const Series& lower = stack[--depth];
                const auto inputs = captures_[i];
                const bool ray = inputs.infinite_lower || inputs.infinite_upper;
                if (ray && (lower.c[0].im != 0 || upper.c[0].im != 0)) return cx::invalid;
                const Series origin = !inputs.infinite_lower ? lower : !inputs.infinite_upper ? upper : Series{};
                const Series delta = ray ? Series(1.) : upper-lower;
                const auto rule = integration_rule(op);
                Series result;
                ++integrals_;
                for (unsigned k=0; k<=n; ++k) {
                    const auto integrate = [&](bool imag) {
                        const auto f = [&](double t) {
                            const Series u = origin+delta*t;
                            const Series term = self(self,i+1,finish,level,u,local)*delta;
                            if (!term.c[0].finite()) return cx::nan;
                            return imag ? term.c[k].im : term.c[k].re;
                        };
                        return quadrature::integrate(f, inputs.infinite_lower ? lower.c[0].re : 0.,
                            inputs.infinite_upper ? upper.c[0].re : ray ? 0. : 1., rule,b.c[0].re);
                    };
                    result.c[k] = {integrate(false),complex_ ? integrate(true) : 0.};
                    if (!result.c[k].finite() || exhausted()) return cx::invalid;
                }
                stack[depth++] = result;
            }
            i = finish-1;
        }
        return stack[start];
    };
    const auto result = evaluate(evaluate,begin,end,sums,coefficients ? Series{} : variable,outer);
    double factorial = 1;
    for (unsigned k=0; k<=n; ++k) {
        if (!result.c[k].finite()) return cx::invalid;
        if (coefficients) {
            if (result.c[k].im != 0) return cx::invalid;
            coefficients[k] = result.c[k].re;
        }
        if (k) factorial *= k;
    }
    return coefficients ? result.c[0] : result.c[n]*factorial;
}
} // namespace conum
