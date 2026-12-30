#pragma once

#include "../Numerical Methods/quadrature.hpp"
#include "../Numerical Methods/approximation.hpp"
#include "../Numerical Methods/differential.hpp"
#include "gamma.hpp"

namespace conum {

// Wire format of Numerical Methods/expression.mjs. Never reinterpret a JS
// float as an enum until the opcode and stack effects have been checked.
struct EncodedInstruction {
    double opcode;
    double argument;
};
static_assert(sizeof(EncodedInstruction) == 2 * sizeof(double));

class Program {
    enum class Op : unsigned char {
        constant = 0, axis_x = 1, add = 2, subtract = 3, multiply = 4,
        divide = 5, power = 6, negate = 7, sin = 8, cos = 9, tan = 10,
        sqrt = 11, abs = 12, ln = 13, log10 = 14, exp = 15, asin = 16,
        acos = 17, atan = 18, floor = 19, ceil = 20, round = 21,
        sign = 22, sinh = 23, cosh = 24, tanh = 25, cot = 26, log2 = 27, axis_y = 28,
        derivative = 29, midpoint = 30, trapezoid = 31, simpson = 32, kronrod = 33,
        sum = 34, index = 35, axis_z = 36, bound = 37,
        imaginary = 38, real_part = 39, imag_part = 40, phase = 41, conjugate = 42,
        gamma = 43, log_gamma = 44, acot = 45, asinh = 46, acosh = 47, atanh = 48,
        hermite = 49, laguerre = 50, higher = 51, minimum = 52, maximum = 53,
        average = 54, geometric_mean = 55, polynomial = 56, expansion, fourier, spline, pade, state, count,
    };

    static constexpr bool block(Op op) noexcept {
        return (op >= Op::derivative && op <= Op::sum) || op == Op::hermite || op == Op::laguerre || op == Op::higher;
    }
    static constexpr Rule integration_rule(Op op) noexcept {
        if (op == Op::hermite) return Rule::hermite;
        if (op == Op::laguerre) return Rule::laguerre;
        return static_cast<Rule>(static_cast<unsigned>(op) - static_cast<unsigned>(Op::midpoint));
    }

    struct Instruction {
        Op op;
        double argument;
    };

    struct Scope {
        double current, outer;
        unsigned tangent;
    };

    struct Captures {
        bool x, y, z, outer, infinite_lower, infinite_upper;
        unsigned euler_start, euler_end;
    };

    // Recognize t^(s-1) exp(-t) after inlining. Only hoist a complete
    // exponent independent of t. Keep all other products on the normal path.
    void detect_euler(unsigned begin, unsigned end, Captures& inputs) noexcept {
        using enum Op;
        const auto local = [&](unsigned i) {
            return instructions_[i].op == bound && instructions_[i].argument == 0;
        };
        const auto decay = [&](unsigned a, unsigned b, bool reciprocal) {
            if (instructions_[b-1].op == power && instructions_[a].op == constant &&
                instructions_[a].argument == 2.718281828459045) ++a;
            else if (instructions_[b-1].op != exp) return false;
            return local(a) && (reciprocal ? b-a == 2 : b-a == 3 && instructions_[a+1].op == negate);
        };
        const auto product = instructions_[end-1].op;
        if (end-begin < 6 || (product != multiply && product != divide)) return;
        for (unsigned n = 2; n <= 4; ++n) {
            const bool reversed = instructions_[end-2].op == power && product == multiply &&
                                  decay(begin, begin+n, false);
            const unsigned a = reversed ? begin+n : begin, b = reversed ? end-1 : end-1-n;
            if (b-a < 3 || !local(a) || instructions_[b-1].op != power ||
                (!reversed && !decay(b, end-1, product == divide))) continue;
            // The exponent may contain a scalar, z or an outer derivative
            // variable, but no nested scopes or references to the local t.
            unsigned depth = 0;
            for (unsigned j = a+1; j < b-1; ++j) {
                const auto op = instructions_[j].op;
                if (local(j) || block(op)) return;
                if (op == constant || op == axis_x || op == axis_y || op == axis_z ||
                    op == imaginary || op == index || op == bound) ++depth;
                else if (op >= add && op <= power) {
                    if (depth < 2) return;
                    --depth;
                } else if (!depth) return;
            }
            if (depth == 1) {
                inputs.euler_start = a+1;
                inputs.euler_end = b-1;
            }
            return;
        }
    }

public:
    static constexpr unsigned capacity = 256;
    using Input = EncodedInstruction[capacity];

    // Decode once per selection. Evaluation can then run without per-point
    // stack checks or converting double opcodes in its inner loop.
    [[nodiscard]] bool load(const Input& input, unsigned length, bool complex, unsigned order = 0) noexcept {
        size_ = 0;
        solution_ = nullptr;
        complex_ = complex;
        complex_ray_ = false;
        if (length > capacity) return false;

        for (unsigned i = 0; i < length; ++i) {
            const auto [raw, argument] = input[i];
            if (!(raw >= 0 && raw < static_cast<unsigned>(Op::count)) ||
                __builtin_floor(raw) != raw) return false;
            const auto op = static_cast<Op>(static_cast<unsigned>(raw));
            if (op == Op::state && !(argument >= 0 && argument < order && __builtin_floor(argument) == argument))
                return false;
            if (order && (complex || block(op))) return false;
            if (!complex && op >= Op::imaginary && op <= Op::conjugate) return false;
            instructions_[i] = {op, argument};
        }
        if (!valid(0, length, false, false, 0)) return false;
        program_id_ = ++epoch_;
        size_ = length;
        return true;
    }

    void use_solution(const differential::Solution& solution) noexcept {
        solution_ = &solution;
        complex_ = complex_ray_ = false;
        size_ = 0;
    }
    [[nodiscard]] const differential::Solution* solution() const noexcept { return solution_; }

    [[nodiscard]] double rhs(double x, double time, const double* values) noexcept {
        state_ = values;
        remaining_ -= static_cast<int>(size_);
        const double result = (*this)(x,time);
        state_ = nullptr;
        return result;
    }

    // A variable integration limit may require thousands of integrals per
    // frame. Stop a pathological curve instead of blocking the editor.
    void begin_batch(quadrature::Trace* trace = nullptr) noexcept {
        trace_ = trace;
        // Ordinary integrals live for one plot. Separate scalar evaluations
        // (including the integration timer) must still do the actual work.
        ++epoch_;
        remaining_ = 32'000'000;
        integrals_ = 0;
    }
    [[nodiscard]] unsigned integrals() const noexcept { return integrals_; }
    [[nodiscard]] bool complex_ray() const noexcept { return complex_ray_; }
    [[nodiscard]] bool exhausted() const noexcept { return remaining_ < 0; }

    [[nodiscard]] bool expand(double center, unsigned degree, bool use_y, double* output) const noexcept {
        if (complex_ || !size_ || exhausted()) return false;
        if (degree == 0) {
            output[0] = use_y ? (*this)(0,center) : (*this)(center);
            return __builtin_isfinite(output[0]);
        }
        return nth(0,size_,{},0,center,0,degree,output,use_y ? Op::axis_y : Op::axis_x).finite();
    }

    [[nodiscard]] double operator()(double x, double y = 0, double z = 0) const noexcept {
        if (solution_) return (*solution_)(x,y);
        if (complex_ || size_ == 0 || exhausted()) return __builtin_nan("");
        return run<false>(0, size_, x, y, z, 0, {});
    }

    [[nodiscard]] cx::Complex complex(double x, double y) const noexcept {
        if (!complex_ || size_ == 0 || exhausted()) return cx::invalid;
        return run_complex(0, size_, {x,y}, 0, {}, {}).value;
    }

private:
    // Each calculus instruction owns a length-prefixed subprogram with its
    // own variable and stack. Validate it independently, including nesting limits.
    static constexpr unsigned max_sums = 5;
    [[nodiscard]] bool valid(unsigned start, unsigned end, bool diff, bool integral,
                             unsigned sums) noexcept {
        unsigned depth = 0;
        // Only a literal infinity may open a ray. Preserve errors such as
        // division by zero or exp overflow in a computed bound.
        bool infinity[capacity];
        for (unsigned i = start; i < end; ++i) {
            const auto [op, argument] = instructions_[i];
            if (op == Op::constant || op == Op::axis_x || op == Op::axis_y || op == Op::axis_z ||
                op == Op::imaginary || op == Op::state) {
                ++depth;
            } else if (op == Op::index || op == Op::bound) {
                const unsigned count = op == Op::index ? sums : unsigned(diff) + unsigned(integral);
                if (!(argument >= 0 && argument < count && __builtin_floor(argument) == argument))
                    return false;
                ++depth;
            } else if (block(op)) {
                const bool derivative = op == Op::derivative || op == Op::higher;
                const bool sum = op == Op::sum;
                const bool integrate = !sum && !derivative;
                if ((derivative && diff) || (integrate && integral) || (sum && sums >= max_sums))
                    return false;
                const unsigned arity = op == Op::derivative ? 1u : sum || derivative ? 2u : 3u;
                if (depth < arity) return false;
                if (!(argument >= 1 && argument < end - i && __builtin_floor(argument) == argument))
                    return false;
                const auto length = static_cast<unsigned>(argument);
                if (!valid(i + 1, i + 1 + length, diff || derivative, integral || integrate, sums + sum))
                    return false;
                if (integrate) {
                    // Track only free inputs for coefficient reuse and the
                    // integral term in the Leibniz rule.
                    auto& inputs = captures_[i];
                    inputs = {};
                    inputs.infinite_lower = infinity[depth - 3];
                    inputs.infinite_upper = infinity[depth - 2];
                    if (complex_ && (inputs.infinite_lower || inputs.infinite_upper)) {
                        complex_ray_ = true;
                        detect_euler(i+1, i+1+length, inputs);
                    }
                    for (unsigned j = i + 1; j <= i + length; ++j) {
                        const auto [key, level] = instructions_[j];
                        inputs.x |= key == Op::axis_x;
                        inputs.y |= key == Op::axis_y;
                        inputs.z |= key == Op::axis_z;
                        inputs.outer |= diff && key == Op::bound && level == 1;
                    }
                }
                depth -= arity - 1;
                i += length;
            } else if (op >= Op::polynomial && op <= Op::pade) {
                if (complex_ || !(argument >= 0 && argument < 256 && __builtin_floor(argument) == argument))
                    return false;
                const unsigned terms = approximation::terms(static_cast<approximation::Method>(op),
                                                            static_cast<unsigned>(argument));
                const unsigned literals = terms+2;
                if (!terms || depth <= literals) return false;
                for (unsigned j = i-literals; j < i; ++j)
                    if (instructions_[j].op != Op::constant || !__builtin_isfinite(instructions_[j].argument))
                        return false;
                depth -= literals;
            } else if (op >= Op::minimum && op <= Op::geometric_mean) {
                if (complex_ || !(argument >= 2 && argument <= depth && __builtin_floor(argument) == argument))
                    return false;
                depth -= static_cast<unsigned>(argument) - 1;
            } else if (op >= Op::add && op <= Op::power) {
                if (depth < 2) return false;
                --depth;
            } else if (depth == 0) {
                return false;
            }
            infinity[depth - 1] = op == Op::constant && __builtin_isinf(argument);
        }
        return depth == 1;
    }

    // Forward-mode automatic differentiation. Only derivative bodies carry
    // a tangent. Ordinary plots use the scalar specialization below.
    [[nodiscard]] static double tangent(Op op, double a, double b, double da,
                                        double db, double value) noexcept {
        using enum Op;
        constexpr double invalid = __builtin_nan("");
        switch (op) {
            case add:      return da + db;
            case subtract: return da - db;
            case multiply: return da * b + a * db;
            case divide:   return (da - value * db) / b;
            case power:
                if (db != 0) return value * (db * math::log(a) + b * da / a);
                if (b == 0 || da == 0) return 0;
                return b == 2 ? 2 * a * da : b * math::pow(a, b - 1) * da;
            case negate:   return -db;
            case sin:      return math::cos(b) * db;
            case cos:      return -math::sin(b) * db;
            case tan:      return (1 + value * value) * db;
            case sqrt:     return db / (2 * value);
            case abs:      return b == 0 ? invalid : b > 0 ? db : -db;
            case ln:       return db / b;
            case log10:    return db / b * .43429448190325182765;
            case log2:     return db / b * 1.4426950408889634074;
            case exp:      return value * db;
            case gamma:    return value * special::psi(b) * db;
            case log_gamma: return special::psi(b) * db;
            case asin:     return db / __builtin_sqrt(1 - b*b);
            case acos:     return -db / __builtin_sqrt(1 - b*b);
            case atan:     return db / (1 + b*b);
            case acot:     return -db / (1 + b*b);
            case asinh:    return db / cx::Complex{1,b}.magnitude();
            case acosh:    return db / __builtin_sqrt(b - 1) / __builtin_sqrt(b + 1);
            case atanh:    return db / ((1 - b) * (1 + b));
            case floor: case ceil: return b == value ? invalid : 0;
            case round:    return b == value - .5 ? invalid : 0;
            case sign:     return b == 0 ? invalid : 0;
            case sinh:     return math::cosh(b) * db;
            case cosh:     return math::sinh(b) * db;
            case tanh:     return (1 - value * value) * db;
            case cot:      return -(1 + value * value) * db;
            default:       return invalid;
        }
    }

    // Compensate cancellation, e.g. avg(1e20, 1, -1e20). A power-of-two
    // scale leaves room for up to capacity terms near the double limit.
    static double mean(unsigned n, const auto& term) noexcept {
        double sum = 0, correction = 0, scale = 1;
        for (unsigned j = 0; j < n; ++j) {
            const double x = term(j);
            if (!__builtin_isfinite(x)) return cx::nan;
            if (scale == 1 && __builtin_fabs(x) >= 0x1p1015) {
                scale = 1. / capacity;
                sum *= scale;
                correction *= scale;
            }
            const double y = x * scale, next = sum + y;
            correction += __builtin_fabs(sum) >= __builtin_fabs(y) ? (sum-next)+y : (y-next)+sum;
            sum = next;
        }
        return ((sum + correction) / n) / scale;
    }

    // Average logarithms instead of forming a potentially unrepresentable
    // product. Check every argument even when another argument is zero.
    static double geometric(unsigned n, const auto& term) noexcept {
        double low = term(0), high = low;
        for (unsigned j = 0; j < n; ++j) {
            const double x = term(j);
            if (x < 0 || !__builtin_isfinite(x)) return cx::nan;
            if (x < low) low = x;
            if (x > high) high = x;
        }
        if (low == 0 || low == high) return low;
        if (n == 2) {
            const double product = low * high;
            if (__builtin_isnormal(product)) return __builtin_sqrt(product);
            return __builtin_sqrt(low) * __builtin_sqrt(high);
        }
        const double value = math::exp(mean(n, [&](unsigned j) { return math::log(term(j)); }));
        return value < low ? low : value > high ? high : value;
    }

    struct Primal { double value; bool depends; };

    template<bool diff>
    [[nodiscard]] double run(unsigned start, unsigned end, double x, double y, double z,
                             unsigned sums, Scope scope, Primal* primal = nullptr) const noexcept {
        // Keep the top in a Wasm local. Only pushes and binary operations
        // touch linear memory. The initial zero is a never-read sentinel.
        double stack[capacity];
        double slopes[diff ? capacity : 1];
        bool dependencies[diff ? capacity : 1];
        bool depends = false;
        double top = 0, slope = 0;
        unsigned depth = 0;
        for (unsigned i = start; i < end; ++i) {
            const auto [op, argument] = instructions_[i];
            using enum Op;
            if (op == constant || op == axis_x || op == axis_y || op == axis_z || op == index || op == bound || op == state) {
                if constexpr (diff) {
                    slopes[depth] = slope;
                    dependencies[depth] = depends;
                    depends = op == bound && argument == scope.tangent;
                    slope = depends ? 1 : 0;
                }
                stack[depth++] = top;
                top = op == constant ? argument : op == axis_x ? x : op == axis_y ? y : op == axis_z ? z :
                    op == state ? (state_ ? state_[static_cast<unsigned>(argument)] : cx::nan) :
                    op == bound ? (argument == 0 ? scope.current : scope.outer) :
                    indices_[sums - 1 - static_cast<unsigned>(argument)];
                continue;
            }
            if (block(op)) {
                const auto length = static_cast<unsigned>(argument);
                const auto begin = i + 1, finish = begin + length;
                if (op == derivative) {
                    top = __builtin_isfinite(top) ?
                        run<true>(begin, finish, x, y, z, sums, {top, scope.current, 0}) : __builtin_nan("");
                } else if (op == higher) {
                    const double point = stack[--depth];
                    const auto value = nth(begin,finish,{x,y,z},sums,point,scope.current,top);
                    if (!value.finite() || value.im != 0) return cx::nan;
                    top = value.re;
                } else if (op == sum) {
                    constexpr double safe = 9007199254740991.;
                    const double lo = __builtin_ceil(stack[--depth]), hi = __builtin_floor(top);
                    if (!(__builtin_fabs(lo) <= safe && __builtin_fabs(hi) <= safe && hi - lo < 100'000))
                        return __builtin_nan("");
                    quadrature::Sum total, tangent_sum;
                    if constexpr (diff) {
                        if (depends || dependencies[depth]) return __builtin_nan("");
                        depends = false;
                    }
                    for (double n = lo; n <= hi; ++n) {
                        remaining_ -= static_cast<int>(length);
                        if (exhausted()) return __builtin_nan("");
                        indices_[sums] = n;
                        if constexpr (diff) {
                            Primal term{};
                            tangent_sum.add(run<true>(begin, finish, x, y, z, sums + 1, scope, &term));
                            total.add(term.value);
                            depends |= term.depends;
                        } else {
                            total.add(run<false>(begin, finish, x, y, z, sums + 1, scope));
                        }
                        if (!__builtin_isfinite(total.value) || !__builtin_isfinite(tangent_sum.value))
                            return __builtin_nan("");
                    }
                    top = total.value;
                    slope = tangent_sum.value;
                } else {
                    const auto rule = integration_rule(op);
                    const double upper = stack[--depth], lower = stack[--depth];
                    const double parameter = top;
                    const auto inputs = captures_[i];
                    if ((!inputs.infinite_lower && !__builtin_isfinite(lower)) ||
                        (!inputs.infinite_upper && !__builtin_isfinite(upper))) return __builtin_nan("");
                    const auto f = [&](double t) {
                        remaining_ -= static_cast<int>(length);
                        return exhausted() ? __builtin_nan("") :
                            run<false>(begin, finish, x, y, z, sums, {t, scope.current, 1});
                    };
                    const auto integrate = [&] {
                        ++integrals_;
                        return quadrature::integrate(f, lower, upper, rule, parameter, trace_);
                    };
                    if (sums <= 1 && !inputs.outer) {
                        // The integration variable is local. Only free axes and
                        // evaluated limits can vary between points on the grid.
                        const IntegralKey key{
                            sums ? program_id_ : epoch_, i, sums ? static_cast<long long>(indices_[0]) : 0,
                            lower, upper, parameter, inputs.x ? x : 0, inputs.y ? y : 0, inputs.z ? z : 0
                        };
                        auto& entry = lookup(key);
                        if (!(entry.key == key)) {
                            const double value = integrate();
                            if (exhausted()) return __builtin_nan("");
                            entry = {key, value};
                        }
                        top = entry.value;
                    } else top = integrate();
                    if constexpr (diff) {
                        depends = inputs.outer || dependencies[depth] || dependencies[depth + 1];
                        const double da = slopes[depth], db = slopes[depth + 1];
                        slope = (db == 0 ? 0 : f(upper) * db) - (da == 0 ? 0 : f(lower) * da);
                        if (inputs.outer) {
                            const auto partial = [&](double t) {
                                remaining_ -= static_cast<int>(length);
                                return exhausted() ? __builtin_nan("") :
                                    run<true>(begin, finish, x, y, z, sums, {t, scope.current, 1});
                            };
                            ++integrals_;
                            slope += quadrature::integrate(partial, lower, upper, rule, parameter);
                        }
                    }
                }
                if (!__builtin_isfinite(top) || !__builtin_isfinite(slope)) return __builtin_nan("");
                i += length;
                continue;
            }

            if (op >= polynomial && op <= pade) {
                const auto method = static_cast<approximation::Method>(op);
                const unsigned n = static_cast<unsigned>(argument);
                stack[depth] = top;
                depth -= approximation::terms(method,n)+2;
                const double x0 = stack[depth], a = stack[depth+1], b = stack[depth+2];
                const double* c = stack+depth+3;
                if constexpr (diff) {
                    depends = dependencies[depth];
                    const auto v = approximation::evaluate(method,n,approximation::Dual{x0,slopes[depth]},a,b,c);
                    top = v.value;
                    slope = v.slope;
                } else top = approximation::evaluate(method,n,x0,a,b,c);
                if (!__builtin_isfinite(top)) return cx::nan;
                continue;
            }
            if (op == average || op == geometric_mean) {
                const unsigned n = static_cast<unsigned>(argument), base = depth + 1 - n;
                stack[depth] = top;
                const auto term = [&](unsigned j) { return stack[base+j]; };
                top = op == average ? mean(n,term) : geometric(n,term);
                if (!__builtin_isfinite(top)) return cx::nan;
                if constexpr (diff) {
                    slopes[depth] = slope;
                    dependencies[depth] = depends;
                    bool constant_zero = false;
                    for (unsigned j = base; j <= depth; ++j) {
                        depends |= dependencies[j];
                        constant_zero |= stack[j] == 0 && !dependencies[j];
                    }
                    if (op == average) {
                        slope = mean(n, [&](unsigned j) { return slopes[base+j]; });
                    } else if (constant_zero) {
                        slope = 0;
                        depends = false;
                    } else {
                        // G' = G * avg(f_i' / f_i) for positive arguments.
                        slope = top * mean(n, [&](unsigned j) { return slopes[base+j] / term(j); });
                    }
                }
                depth = base;
                continue;
            }
            if (op == minimum || op == maximum) {
                const unsigned base = depth - static_cast<unsigned>(argument) + 1;
                if (!__builtin_isfinite(top)) return cx::nan;
                while (depth > base) {
                    const double candidate = stack[--depth];
                    if (!__builtin_isfinite(candidate)) return cx::nan;
                    if (op == minimum ? candidate < top : candidate > top) {
                        top = candidate;
                        if constexpr (diff) {
                            slope = slopes[depth];
                            depends = dependencies[depth];
                        }
                    } else if constexpr (diff) {
                        // Only a tie at the final extremum can make a corner.
                        if (candidate == top) {
                            if (slope != slopes[depth]) slope = cx::nan;
                            depends |= dependencies[depth];
                        }
                    }
                }
                continue;
            }

            const double operand = top, db = slope;
            if (op >= add && op <= power) {
                top = stack[--depth];
                if constexpr (diff) {
                    slope = slopes[depth];
                    depends = depends || dependencies[depth];
                }
            }
            const double a = top;
            switch (op) {
                default: break; // Already handled above.
                case add:      top += operand; break;
                case subtract: top -= operand; break;
                case multiply: top *= operand; break;
                case divide:   top /= operand; break;
                case power:    top = operand == 2 ? top * top : math::pow(top, operand); break;
                case negate:   top = -operand; break;
                case sin:      top = math::sin(operand); break;
                case cos:      top = math::cos(operand); break;
                case tan:      top = math::tan(operand); break;
                case sqrt:     top = __builtin_sqrt(operand); break;
                case abs:      top = __builtin_fabs(operand); break;
                case ln:       top = math::log(operand); break;
                case log10:    top = math::log10(operand); break;
                case exp:      top = math::exp(operand); break;
                case gamma:    top = special::gamma(operand); break;
                case log_gamma: top = special::log_gamma(operand); break;
                case asin:     top = math::asin(operand); break;
                case acos:     top = math::acos(operand); break;
                case atan:     top = math::atan(operand); break;
                case acot:     top = math::atan2(1, operand); break;
                case asinh:    top = math::asinh(operand); break;
                case acosh:    top = math::acosh(operand); break;
                case atanh:    top = math::atanh(operand); break;
                case floor:    top = __builtin_floor(operand); break;
                case ceil:     top = __builtin_ceil(operand); break;
                case round:    top = __builtin_floor(operand + 0.5); break;
                case sign:     top = __builtin_isnan(operand) ? operand : (operand > 0) - (operand < 0); break;
                case sinh:     top = math::sinh(operand); break;
                case cosh:     top = math::cosh(operand); break;
                case tanh:     top = math::tanh(operand); break;
                case cot:      top = 1 / math::tan(operand); break;
                case log2:     top = math::log2(operand); break;
            }
            if constexpr (diff) {
                // A constant such as sqrt(0) has zero tangent even though
                // sqrt(x) has no finite two-sided derivative at x = 0.
                if (!__builtin_isfinite(top)) return __builtin_nan("");
                if (!depends || (op == power && !dependencies[depth] && a == 0 && operand > 0))
                    slope = 0;
                else slope = tangent(op, a, operand, slope, db, top);
                if (!__builtin_isfinite(slope)) return __builtin_nan("");
            }
        }
        if constexpr (diff) {
            if (primal) *primal = {top, depends};
            return slope;
        }
        return top;
    }

    using Complex = cx::Complex;
    struct Axes { Complex x,y,z; };
    [[nodiscard]] Complex nth(unsigned begin, unsigned end, Axes axes, unsigned sums,
                              Complex point, Complex outer, Complex order, double* coefficients = nullptr,
                              Op expansion_axis = Op::bound) const noexcept;
    [[nodiscard]] static Complex scalar(Op op, Complex a, Complex b) noexcept;
    struct Dual {
        Complex value, slope;
    };
    // Blocks occupy disjoint instruction ranges while running. Their stacks
    // can share one bounded workspace even for deeply nested sums.
    mutable Dual workspace_[capacity]{};
    bool complex_ = false;
    bool complex_ray_ = false;
    [[nodiscard]] Dual run_complex(unsigned start, unsigned end, Complex z, unsigned sums,
                                   Dual current, Dual outer) const noexcept;

    struct IntegralKey {
        unsigned long long id;
        unsigned instruction;
        long long n;
        double lower, upper, parameter, x, y, z;
        bool operator==(const IntegralKey&) const = default;
    };
    struct IntegralEntry { IntegralKey key; double value; };
    static constexpr unsigned cache_size = 4096;
    mutable IntegralEntry cache_[cache_size]{};
    unsigned long long epoch_ = 0, program_id_ = 0;

    [[nodiscard]] IntegralEntry& lookup(const IntegralKey& key) const noexcept {
        // Grid coordinates often share all their low bits. Mix the exponent
        // and mantissa before indexing, and always compare the full key.
        unsigned long long hash = 0;
        const auto mix = [&](double value) {
            hash ^= __builtin_bit_cast(unsigned long long, value);
            hash = (hash ^ (hash >> 32)) * 0x9e3779b97f4a7c15ULL;
        };
        mix(key.lower); mix(key.upper); mix(key.x); mix(key.y); mix(key.z);
        const unsigned start = static_cast<unsigned>(hash >> 32) +
            static_cast<unsigned>(key.n) * 257u + key.instruction;
        // Bound lookup time even for a surface with no repeated samples.
        for (unsigned offset = 0; offset < 8; ++offset) {
            auto& entry = cache_[(start + offset) % cache_size];
            if ((entry.key.id != epoch_ && entry.key.id != program_id_) || entry.key == key)
                return entry;
        }
        return cache_[start % cache_size];
    }

    mutable double indices_[max_sums]{};
    const differential::Solution* solution_ = nullptr;
    const double* state_ = nullptr;
    Instruction instructions_[capacity]{};
    Captures captures_[capacity]{};
    unsigned size_ = 0;
    mutable int remaining_ = 0;
    mutable unsigned integrals_ = 0;
    quadrature::Trace* trace_ = nullptr;
};

} // namespace conum

#include "complex_program.hpp"

#include "series_program.hpp"
