#pragma once

#include "quadrature.hpp"
#include "taylor.hpp"

namespace conum::approximation {
constexpr unsigned limit = 16, samples = 257;
enum class Method : unsigned { least_squares = 56, expansion, fourier, spline, pade };
constexpr unsigned max_terms = 66;

// Each real fit instruction consumes x, a, b and this many literals.
constexpr unsigned terms(Method method, unsigned n) noexcept {
    using enum Method;
    switch (method) {
        case least_squares: return n <= limit ? n+1 : 0;
        case expansion: return n <= 32 ? n+2 : 0;
        case fourier: return n <= 32 ? 2*n+1 : 0;
        case spline: return n >= 1 && n <= 32 ? 2*(n+1) : 0;
        case pade: return n/16 <= 8 && n%16 >= 1 && n%16 <= 8 ? n/16+n%16+2 : 0;
    }
    return 0;
}

// Monic discrete orthogonal polynomials on the equally spaced grid [-1,1].
// The same three-term recurrence is used for projection and evaluation.
constexpr double beta(unsigned k) noexcept {
    const double square = k*k;
    return square * (samples*samples-square) / ((4*square-1)*(samples-1)*(samples-1));
}

template<class T>
T polynomial(const T& t, const double* c, unsigned degree) noexcept {
    T previous(0.), current(1.), value(c[0]);
    for (unsigned k = 0; k < degree; ++k) {
        const T next = t*current - beta(k)*previous;
        value = value + c[k+1]*next;
        previous = current;
        current = next;
    }
    return value;
}

// Use the same evaluator for graph samples, first derivatives and Taylor jets.
struct Dual {
    double value, slope;
    Dual(double v, double d = 0) noexcept : value(v), slope(d) {}
};
inline Dual operator+(Dual a, Dual b) noexcept { return {a.value+b.value,a.slope+b.slope}; }
inline Dual operator-(Dual a, Dual b) noexcept { return {a.value-b.value,a.slope-b.slope}; }
inline Dual operator*(Dual a, Dual b) noexcept { return {a.value*b.value,a.slope*b.value+a.value*b.slope}; }
inline Dual operator/(Dual a, Dual b) noexcept {
    const double v = a.value/b.value;
    return {v,(a.slope-v*b.slope)/b.value};
}
inline double scalar(double x) noexcept { return x; }
inline double scalar(Dual x) noexcept { return x.value; }
inline double scalar(const taylor::Series& x) noexcept { return x.c[0].re; }
template<class T> struct Pair { T s,c; };
inline Pair<double> trig(double x) noexcept { return {math::sin(x),math::cos(x)}; }
inline Pair<Dual> trig(Dual x) noexcept {
    const auto [s,c] = trig(x.value);
    return {{s,c*x.slope},{c,-s*x.slope}};
}
inline auto trig(const taylor::Series& x) noexcept { return taylor::sincos(x,false); }

template<class T>
T evaluate(Method method, unsigned n, const T& x, double a, double b, const double* c) noexcept {
    using enum Method;
    if (!(a < b && __builtin_isfinite(b-a) && scalar(x) >= a && scalar(x) <= b)) return cx::nan;
    if (method == expansion || method == pade) {
        const unsigned m = method == pade ? n/16 : n;
        const T u = x-c[0];
        T p(c[m+1]);
        for (unsigned j = m; j; --j) p = p*u+c[j];
        if (method == expansion) return p;
        T q(0.);
        for (unsigned j = n%16; j; --j) q = q*u+c[m+1+j];
        q = q*u+1.;
        if (scalar(q) == 0) return cx::nan;
        return p/q;
    }
    const T t = (x-a)/(b-a);
    if (method == least_squares) return polynomial(2.*t-1.,c,n);
    if (method == spline) {
        const T pos = t*double(n);
        const unsigned j = scalar(pos) >= n ? n-1 : static_cast<unsigned>(scalar(pos));
        const T v = pos-double(j), u = 1.-v;
        // Stored curvatures are scaled by h²/6.
        return u*c[j]+v*c[j+1]+(u*u*u-u)*c[n+1+j]+(v*v*v-v)*c[n+2+j];
    }
    const auto [s,c1] = trig((2*cx::pi)*t);
    T sine(0.), cosine(1.), value(c[0]);
    for (unsigned k = 1; k <= n; ++k) {
        const T next = sine*c1 + cosine*s;
        cosine = cosine*c1 - sine*s;
        sine = next;
        value = value + c[2*k-1]*cosine + c[2*k]*sine;
    }
    return value;
}

struct Fit {
    double coefficients[max_terms];
    double rms;

    void least_squares(const double* values, double scale, unsigned degree) noexcept {
        // Orthogonality makes the normal matrix diagonal. Accumulate the
        // inner products directly without solving a Vandermonde system.
        quadrature::Sum dot[limit+1], norm[limit+1];
        for (unsigned j = 0; j < samples; ++j) {
            const double t = 2.*j/(samples-1)-1;
            double previous = 0, current = 1;
            for (unsigned k = 0; k <= degree; ++k) {
                dot[k].add(current*(values[j]/scale));
                norm[k].add(current*current);
                const double next = t*current - beta(k)*previous;
                previous = current;
                current = next;
            }
        }
        for (unsigned k = 0; k <= degree; ++k) coefficients[k] = (dot[k].value / norm[k].value)*scale;
    }

    void fourier(const double* values, double scale, unsigned n) noexcept {
        // Trapezoidal projection over one period, with half weight at each end.
        quadrature::Sum sums[max_terms];
        for (unsigned j = 0; j < samples-1; ++j) {
            const double y = j ? values[j]/scale : .5*(values[0]/scale + values[samples-1]/scale);
            sums[0].add(y);
            const auto [s,c] = trig(2*cx::pi*j/(samples-1));
            double sn = 0, cs = 1;
            for (unsigned k = 1; k <= n; ++k) {
                const double next = sn*c+cs*s;
                cs = cs*c-sn*s;
                sn = next;
                sums[2*k-1].add(y*cs);
                sums[2*k].add(y*sn);
            }
        }
        for (unsigned k = 0; k <= 2*n; ++k)
            coefficients[k] = sums[k].value*((k ? 2. : 1.)/(samples-1))*scale;
    }

    bool spline(const auto& function, double a, double b, unsigned n, double scale) noexcept {
        double* y = coefficients;
        double* curvature = y+n+1;
        double upper[33]{};
        for (unsigned j = 0; j <= n; ++j) {
            y[j] = function(j == n ? b : a+(b-a)*(double(j)/n));
            if (!__builtin_isfinite(y[j])) return false;
        }
        // Natural end conditions. Solve the tridiagonal system in O(n).
        curvature[0] = curvature[n] = 0;
        for (unsigned j = 1; j < n; ++j) {
            upper[j] = 1./(4-upper[j-1]);
            const double rhs = y[j-1]/scale - 2*(y[j]/scale) + y[j+1]/scale;
            curvature[j] = (rhs-curvature[j-1])*upper[j];
        }
        for (unsigned j = n-1; j; --j) curvature[j] -= upper[j]*curvature[j+1];
        for (unsigned j = 1; j < n; ++j) curvature[j] *= scale;
        return true;
    }

    bool pade(const double* series, unsigned m, unsigned n) noexcept {
        // Q(0)=1. Match the coefficients of Q*f beyond the numerator degree.
        // Rank-deficient, consistent systems admit a lower-degree denominator.
        double matrix[8][9]{}, q[9]{1};
        unsigned pivots[8]{}, rank = 0;
        for (unsigned i = 0; i < n; ++i) {
            const unsigned k = m+1+i;
            double scale = __builtin_fabs(series[k]);
            for (unsigned j = 1; j <= n && j <= k; ++j) {
                const double v = series[k-j];
                matrix[i][j-1] = v;
                if (__builtin_fabs(v) > scale) scale = __builtin_fabs(v);
            }
            matrix[i][n] = -series[k];
            if (scale > 0) for (unsigned j = 0; j <= n; ++j) matrix[i][j] /= scale;
        }
        for (unsigned j = 0; j < n; ++j) {
            unsigned pivot = rank;
            for (unsigned i = rank+1; i < n; ++i)
                if (__builtin_fabs(matrix[i][j]) > __builtin_fabs(matrix[pivot][j])) pivot = i;
            if (__builtin_fabs(matrix[pivot][j]) < 1e-14) continue;
            pivots[rank] = j;
            const double d = matrix[pivot][j];
            for (unsigned k = j; k <= n; ++k) {
                const double v = matrix[pivot][k];
                matrix[pivot][k] = matrix[rank][k];
                matrix[rank][k] = v/d;
            }
            for (unsigned i = rank+1; i < n; ++i) {
                const double f = matrix[i][j];
                for (unsigned k = j; k <= n; ++k) matrix[i][k] -= f*matrix[rank][k];
            }
            ++rank;
        }
        for (unsigned i = rank; i < n; ++i) if (__builtin_fabs(matrix[i][n]) > 1e-11) return false;
        while (rank) {
            const unsigned i = --rank, j = pivots[i];
            double v = matrix[i][n];
            for (unsigned k = j+1; k < n; ++k) v -= matrix[i][k]*q[k+1];
            q[j+1] = v;
        }
        for (unsigned k = 0; k <= m; ++k) {
            double v = series[k];
            for (unsigned j = 1; j <= n && j <= k; ++j) v += q[j]*series[k-j];
            coefficients[1+k] = v;
        }
        for (unsigned j = 1; j <= n; ++j) coefficients[1+m+j] = q[j];
        return true;
    }

    enum Status { ok, bad_samples, bad_series, bad_pade, overflow };
    Status compute(const auto& function, const auto& expand, double a, double b,
                   Method method, unsigned n, double center) noexcept {
        const unsigned count = terms(method,n);
        if (!count || !(b > a) || !__builtin_isfinite(b-a)) return bad_samples;
        double values[samples], scale = 0;
        const auto node = [&](unsigned j) { return j == samples-1 ? b : a+(b-a)*(double(j)/(samples-1)); };
        for (unsigned j = 0; j < samples; ++j) {
            const double y = function(node(j));
            if (!__builtin_isfinite(y)) return bad_samples;
            values[j] = y;
            if (__builtin_fabs(y) > scale) scale = __builtin_fabs(y);
        }
        if (scale == 0) scale = 1;
        switch (method) {
            case Method::least_squares: least_squares(values,scale,n); break;
            case Method::fourier: fourier(values,scale,n); break;
            case Method::spline: if (!spline(function,a,b,n,scale)) return bad_samples; break;
            case Method::expansion: case Method::pade: {
                if (!(a <= center && center <= b)) return bad_series;
                coefficients[0] = center;
                if (method == Method::expansion) {
                    if (!expand(center,n,coefficients+1)) return bad_series;
                } else {
                    double series[17];
                    if (!expand(center,n/16+n%16,series)) return bad_series;
                    if (!pade(series,n/16,n%16)) return bad_pade;
                }
                break;
            }
        }
        for (unsigned k = 0; k < count; ++k) if (!__builtin_isfinite(coefficients[k])) return overflow;
        quadrature::Sum squares;
        for (unsigned j = 0; j < samples; ++j) {
            const double fit = evaluate(method,n,node(j),a,b,coefficients);
            const double diff = fit/scale - values[j]/scale;
            squares.add(diff*diff);
        }
        rms = scale*__builtin_sqrt(squares.value/samples);
        return ok;
    }
};
} // namespace conum::approximation
