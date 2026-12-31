#pragma once

#include "../Engine/math.hpp"

namespace conum::differential {

constexpr unsigned max_order = 8, nx = 256, nt = 128;
constexpr double invalid = __builtin_nan("");
constexpr double abs(double x) noexcept { return __builtin_fabs(x); }
constexpr double max(double a, double b) noexcept { return a > b ? a : b; }
constexpr double min(double a, double b) noexcept { return a < b ? a : b; }

// One transferable table per equation. ODEs store (x, y, y') in increasing
// x. PDEs store the domain followed by grid rows. Diffusion also stores
// each row's time so a short transient can be sampled between frames.
struct Solution {
    static constexpr unsigned capacity = 3 + (nt+1)*(nx+1);
    static constexpr unsigned heat_rows = 1025, heat_stride = nx+2;
    static constexpr unsigned buffer_size = 3 + heat_rows*heat_stride;
    double data[buffer_size];
    unsigned length;
    bool surface, spectral, corner_mismatch;
    double time; // negative selects the second plot coordinate

    [[nodiscard]] double operator()(double x, double y) const noexcept {
        if (surface) {
            const double a = data[0], b = data[1], end = data[2], t = time < 0 ? y : time;
            if (!(a <= x && x <= b && 0 <= t && t <= end)) return invalid;
            const double u = (x-a)/(b-a)*nx;
            const unsigned i = static_cast<unsigned>(min(nx-1,u));
            const auto row = [&](const double* z) {
                return z[0] + (u-i)*(z[1]-z[0]);
            };
            if (length > capacity) {
                const double* times = data+3;
                const unsigned last = (length-3)/heat_stride-1;
                unsigned lo = 0, hi = last;
                while (hi-lo > 1) {
                    const unsigned mid = (lo+hi)/2;
                    if (times[mid*heat_stride] <= t) lo = mid; else hi = mid;
                }
                const double* p = times+lo*heat_stride;
                if (spectral) {
                    // Cubic interpolation on the display table keeps the
                    // off-grid error small for smooth spectral solutions.
                    const auto value = [&](const double* line) {
                        // Keep incompatible corner values out of the
                        // interior interpolation stencil at the initial time.
                        const unsigned skip = unsigned(corner_mismatch && line == times && x > a && x < b);
                        const unsigned col = i <= 1+skip ? skip : i >= nx-2-skip ? nx-3-skip : i-1;
                        const double s = u-col;
                        const double* z = line+1+col;
                        return (1-s)*(2-s)*(3-s)*z[0]/6 + s*(2-s)*(3-s)*z[1]/2
                             - s*(1-s)*(3-s)*z[2]/2 + s*(1-s)*(2-s)*z[3]/6;
                    };
                    if (t == p[0]) return value(p);
                    if (t == p[heat_stride]) return value(p+heat_stride);
                    const unsigned start = lo == 0 ? 0 : hi == last ? last-3 : lo-1;
                    const auto at = [&](unsigned j) { return times+(start+j)*heat_stride; };
                    double sum = 0;
                    for (unsigned j = 0; j < 4; ++j) {
                        double weight = 1;
                        for (unsigned k = 0; k < 4; ++k)
                            if (k != j) weight *= (t-*at(k))/(*at(j)-*at(k));
                        sum += weight*value(at(j));
                    }
                    return sum;
                }
                const double w = (t-p[0])/(p[heat_stride]-p[0]);
                return (1-w)*row(p+1+i) + w*row(p+heat_stride+1+i);
            }
            const double v = t/end*nt;
            const unsigned j = static_cast<unsigned>(min(nt-1,v));
            const double* p = data + 3 + j*(nx+1) + i;
            return (1-(v-j))*row(p) + (v-j)*row(p+nx+1);
        }
        unsigned lo = 0, hi = length/3 - 1;
        if (!(data[0] <= x && x <= data[3*hi])) return invalid;
        while (hi-lo > 1) {
            const unsigned mid = (hi+lo)/2;
            if (data[mid*3] <= x) lo = mid;
            else hi = mid;
        }
        const double* p = data + 3*lo;
        const double h = p[3]-p[0], u = (x-p[0])/h, v = 1-u;
        // Cubic Hermite interpolation retains both the value and the slope.
        return v*v*((1+2*u)*p[1]+u*h*p[2]) + u*u*((1+2*v)*p[4]-v*h*p[5]);
    }
};

enum class OdeMethod { dormand_prince, rk4, midpoint };

// The nth-order scalar equation is a first-order system of n components.
// Integrate from the initial point in each direction. Reuse the last
// stage as the first stage of the next accepted Dormand–Prince step.
template<class Function>
int ode(Function rhs, double* table, unsigned n, double a, double b, double x0,
        double* initial, OdeMethod method) noexcept {
    using State = double[max_order];
    unsigned size = 0, attempts = 0;
    const auto derivative = [&](double x, const State& y, State& out) {
        for (unsigned i = 1; i < n; ++i) out[i-1] = y[i];
        out[n-1] = rhs(x,0,y);
        for (unsigned i = 0; i < n; ++i) if (!__builtin_isfinite(out[i])) return false;
        return true;
    };
    const auto append = [&](double x, const State& y, const State& dy) {
        table[size++] = x;
        table[size++] = y[0];
        table[size++] = dy[0];
    };
    const auto march = [&](double end, double direction) -> int {
        State y{}, k[7]{}, next{};
        for (unsigned i = 0; i < n; ++i) y[i] = initial[i];
        if (!derivative(x0,y,k[0])) return -1;
        if (direction < 0) append(x0,y,k[0]);
        const bool adaptive = method == OdeMethod::dormand_prince;
        const double limit = (b-a)/(adaptive ? 512 : 2048);
        double x = x0, h = direction*limit;
        while (direction*(end-x) > 0) {
            if (++attempts > 16000 || size+3 > Solution::capacity) return -2;
            const double target = abs(end-x) <= abs(h)*(1+1e-12) ? end : x+h;
            h = target-x;
            if (h == 0) return -2;
            // Each row is a stage of the explicit Runge–Kutta tableau.
            const auto stage = [&](unsigned j, double c, double a1, double a2 = 0,
                                   double a3 = 0, double a4 = 0, double a5 = 0, double a6 = 0) {
                for (unsigned i = 0; i < n; ++i) {
                    const double sum = a1*k[0][i] + a2*k[1][i] + a3*k[2][i] +
                                       a4*k[3][i] + a5*k[4][i] + a6*k[5][i];
                    next[i] = y[i]+h*sum;
                    if (!__builtin_isfinite(next[i])) return false;
                }
                return derivative(c == 1 ? target : x+c*h,next,k[j]);
            };
            unsigned last;
            if (adaptive) {
                last = 6;
                if (!stage(1,1./5,1./5) ||
                    !stage(2,3./10,3./40,9./40) ||
                    !stage(3,4./5,44./45,-56./15,32./9) ||
                    !stage(4,8./9,19372./6561,-25360./2187,64448./6561,-212./729) ||
                    !stage(5,1,9017./3168,-355./33,46732./5247,49./176,-5103./18656) ||
                    !stage(6,1,35./384,0,500./1113,125./192,-2187./6784,11./84)) return -1;
                double error = 0;
                for (unsigned i = 0; i < n; ++i) {
                    const double delta = h*(71./57600*k[0][i] - 71./16695*k[2][i] +
                        71./1920*k[3][i] - 17253./339200*k[4][i] + 22./525*k[5][i] - k[6][i]/40);
                    const double scale = 1e-11 + 1e-9*max(abs(y[i]),abs(next[i]));
                    error = max(error,abs(delta)/scale);
                }
                if (!__builtin_isfinite(error)) return -1;
                const double factor = error < 1e-5 ? 5 : max(.2,.9*math::pow(error,-.2));
                h = direction*min(limit,abs(h)*factor);
                if (error > 1) continue;
            } else if (method == OdeMethod::rk4) {
                last = 4;
                if (!stage(1,.5,.5) || !stage(2,.5,0,.5) || !stage(3,1,0,0,1) ||
                    !stage(4,1,1./6,1./3,1./3,1./6)) return -1;
            } else {
                last = 2;
                if (!stage(1,.5,.5) || !stage(2,1,0,1)) return -1;
            }
            x = target;
            for (unsigned i = 0; i < n; ++i) {
                y[i] = next[i];
                k[0][i] = k[last][i];
            }
            append(x,y,k[0]);
        }
        if (direction > 0) for (unsigned i = 0; i < n; ++i) initial[i] = y[i];
        return 0;
    };
    if (const int error = march(a,-1)) return error;
    for (unsigned i = 0; i < (size/6)*3; ++i) {
        const unsigned j = size-3-3*(i/3)+i%3;
        const double tmp = table[i];
        table[i] = table[j];
        table[j] = tmp;
    }
    if (const int error = march(b,1)) return error;
    return static_cast<int>(size);
}

} // namespace conum::differential
