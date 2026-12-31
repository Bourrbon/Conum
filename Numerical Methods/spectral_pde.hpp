#pragma once

#include "chebyshev.hpp"
#include "evolution.hpp"

namespace conum::differential::chebyshev {

constexpr unsigned max_degree = 64;
using Values = double[max_degree+1];

struct Space : Grid<max_degree> {
    Values first[max_degree+1], second[max_degree+1], output[nx+1];

    Space(unsigned degree, double length) noexcept : Grid(degree) {
        const double scale = 2/length;
        for (unsigned i = 0; i <= n; ++i) {
            first[i][i] = second[i][i] = 0;
            for (unsigned j = 0; j <= n; ++j) if (i != j) {
                first[i][j] = scale*weight[j]/(weight[i]*(x[i]-x[j]));
                first[i][i] -= first[i][j];
            }
            for (unsigned j = 0; j <= n; ++j) if (i != j) {
                second[i][j] = 2*first[i][j]*(first[i][i]-scale/(x[i]-x[j]));
                second[i][i] -= second[i][j];
            }
        }
        // Display on the existing uniform grid without feeding that grid
        // back into the collocation method.
        for (unsigned i = 0; i <= nx; ++i) basis(2.*i/nx-1,output[i]);
    }
};

// u_t or u_tt = d u_xx - c u_x - k u_xxxx + source(x,t,u,u_t).
// For fourth order keep w = u_xx as a second unknown with prescribed
// endpoint values. This avoids explicitly forming a fourth derivative matrix.
template<class Function>
int solve_pde(Function source, double* table, const Conditions& given, unsigned n,
              bool wave, double a, double b, double end, double c, double d,
              double k, bool stationary) noexcept {
    if (n < 16 || n > max_degree || n%16 || !(k >= 0) || !(end/512 > 0)) return -3;
    Space space(n,b-a);
    const bool fourth = k > 0, two = fourth || d > 0;
    const unsigned begin = unsigned(two || c > 0), stop = n+1-unsigned(two || c < 0);
    const unsigned m = stop-begin, size = fourth ? 2*m : m;
    Matrix<2*max_degree> lu;
    Values u{}, v{}, fixed{}, position{};
    for (unsigned i = 0; i <= n; ++i) {
        u[i] = given.initial[i];
        v[i] = given.velocity[i];
        position[i] = i == n ? b : a+.5*(b-a)*(space.x[i]+1);
        if (stationary && i >= begin && i < stop) {
            const double state[]{0,0};
            fixed[i] = source(position[i],0,state);
        }
    }
    table[0] = a; table[1] = b; table[2] = end;
    unsigned rows = 0;
    const auto edges = [&](Values& y, double t) {
        const double index = (t/end)*nt;
        if (begin) y[0] = interpolate(given.left,index);
        if (stop == n) y[n] = interpolate(given.right,index);
    };
    const auto save = [&](double t) {
        // Interpolate the original profile before imposing corner data.
        // A jump at one endpoint must not perturb the entire t=0 slice.
        if (t > 0) edges(u,t);
        double* row = table+3+rows++*Solution::heat_stride;
        row[0] = t;
        for (unsigned i = 0; i <= nx; ++i) {
            double value = 0;
            for (unsigned j = 0; j <= n; ++j) value += space.output[i][j]*u[j];
            if (!__builtin_isfinite(value)) return false;
            row[i+1] = value;
        }
        if (t == 0) {
            if (begin) row[1] = given.left[0];
            if (stop == n) row[nx+1] = given.right[0];
        }
        return true;
    };
    if (!save(0)) return -1;

    // Alexander's stiffly accurate, L-stable SDIRK3. The same factorization
    // applies to all stages. For waves eliminate velocity from the stage
    // equation so the implicit coefficient is (gamma*h)^2.
    constexpr double g = .43586652150845899942;
    constexpr double A[3][3]{{g,0,0},{(1-g)/2,g,0},
        {1.2084966491760100703,-.6443631706844690697,g}};
    constexpr double C[]{g,(1+g)/2,1};
    double previous = 0;
    const auto step = [&](double start, double h, double finish) -> int {
        const double z = h*g, q = wave ? z*z : z;
        if (!(q > 0)) return -2;
        if (q != previous) {
            for (unsigned i = begin; i < stop; ++i) for (unsigned j = begin; j < stop; ++j) {
                const unsigned r = i-begin, s = j-begin;
                const double eye = i == j ? 1 : 0;
                const double D2 = space.second[i][j];
                lu.a[r][s] = eye-q*(d*D2-c*space.first[i][j]);
                if (fourth) {
                    lu.a[r][m+s] = k*D2;
                    lu.a[m+r][s] = -q*D2;
                    lu.a[m+r][m+s] = eye;
                }
            }
            if (!lu.factor(size)) return -4;
            previous = q;
        }
        Values du[3]{}, dv[3]{}, base{}, speed{};
        double right[2*max_degree], work[2*max_degree];
        for (unsigned stage = 0; stage < 3; ++stage) {
            const double time = stage == 2 ? finish : start+C[stage]*h;
            edges(base,time);
            for (unsigned i = begin; i < stop; ++i) {
                base[i] = u[i];
                speed[i] = v[i];
                for (unsigned j = 0; j < stage; ++j) {
                    base[i] += h*A[stage][j]*du[j][i];
                    speed[i] += h*A[stage][j]*dv[j][i];
                }
                if (wave) base[i] += z*speed[i];
            }
            const double l2 = fourth ? interpolate(given.left2,time/end*nt) : 0;
            const double r2 = fourth ? interpolate(given.right2,time/end*nt) : 0;
            for (unsigned i = begin; i < stop; ++i) {
                double dx = 0, dxx = 0;
                for (unsigned j = 0; j <= n; ++j) {
                    const double diff = base[j]-base[i];
                    dx += space.first[i][j]*diff;
                    dxx += space.second[i][j]*diff;
                }
                right[i-begin] = d*dxx-c*dx-k*(space.second[i][0]*l2+space.second[i][n]*r2);
                if (fourth) right[m+i-begin] = dxx;
            }
            // Fixed-point iteration for the local reaction only. Spatial
            // derivatives, including the stiffest modes, are always implicit.
            for (unsigned pass = 0; ; ++pass) {
                if (pass == 12) return -4;
                for (unsigned i = begin; i < stop; ++i) {
                    const double old = wave ? dv[stage][i] : du[stage][i];
                    const double state[]{base[i]+q*old,wave ? speed[i]+z*old : 0};
                    work[i-begin] = right[i-begin]+(stationary ? fixed[i] : source(position[i],time,state));
                    if (fourth) work[m+i-begin] = right[m+i-begin];
                }
                if (!lu.solve(size,work)) return -1;
                double change = 0;
                for (unsigned i = begin; i < stop; ++i) {
                    const double rate = work[i-begin];
                    const double old = wave ? dv[stage][i] : du[stage][i];
                    change = max(change,abs(rate-old)/(1+abs(rate)));
                    du[stage][i] = wave ? speed[i]+z*rate : rate;
                    if (wave) dv[stage][i] = rate;
                }
                if (stationary || change < 1e-10) break;
            }
        }
        for (unsigned i = begin; i < stop; ++i) {
            u[i] = base[i]+q*(wave ? dv[2][i] : du[2][i]);
            if (wave) v[i] = du[2][i];
        }
        return save(finish) ? 0 : -1;
    };

    // Refine the first output intervals for diffusion with incompatible
    // corners. Each doubling reuses its LU factors for eight steps.
    constexpr unsigned frames = 4*nt;
    const double h = end/frames;
    const unsigned startup = !wave && two ? 8 : 1;
    if (startup > 1) {
        double t = 0;
        for (unsigned level = 19; ; --level) {
            const double target = startup*h/(1u<<level), dt = (target-t)/8;
            for (unsigned j = 0; j < 8; ++j) {
                const double next = j == 7 ? target : t+dt;
                if (int status = step(t,dt,next)) return status;
                t = next;
            }
            if (level == 0) break;
        }
    } else if (int status = step(0,h,h)) return status;
    for (unsigned j = startup; j < frames; ++j)
        if (int status = step(j*h,h,(j+1)*h)) return status;
    return static_cast<int>(3+rows*Solution::heat_stride);
}

} // namespace conum::differential::chebyshev
