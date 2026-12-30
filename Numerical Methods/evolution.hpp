#pragma once

#include "differential.hpp"

namespace conum::differential {

// u_t = D u_xx - c u_x + s(x,t,u), or u_tt = D u_xx + s(x,t,u,u_t).
// Take internal steps independently of the 129 snapshots used for plotting.
enum class Scheme { characteristics, upwind, crank_nicolson, backward_euler, verlet, rk4 };
using Line = double[nx+1];

struct Conditions {
    Line initial, velocity;
    double left[nt+1], right[nt+1];
};

// Cubic interpolation through four neighbouring grid values.
template<unsigned n>
double interpolate(const double (&u)[n], double position) noexcept {
    const unsigned k = static_cast<unsigned>(max(0,min(n-4,__builtin_floor(position)-1)));
    const double s = position-k;
    return (1-s)*(2-s)*(3-s)*u[k]/6 + s*(2-s)*(3-s)*u[k+1]/2
        - s*(1-s)*(3-s)*u[k+2]/2 + s*(1-s)*(2-s)*u[k+3]/6;
}

// For u_t + c u_x = s(x), each characteristic accumulates the same
// spatial primitive. Integrate each cell once, then just the fractional
// cell at its foot. No repeated resampling across the inflow front.
template<class Function>
int transport(Function source, double* table, const Conditions& given, double a, double b,
              double end, double c) noexcept {
    const double dx = (b-a)/nx;
    const auto integral = [&](double lo, double hi) {
        if (hi == lo) return 0.;
        const double half = (hi-lo)*.5, mid = lo+half, offset = half*.7745966692414834;
        const double state[]{0};
        return half/9*(5*(source(mid-offset,0,state)+source(mid+offset,0,state))+8*source(mid,0,state));
    };
    Line primitive{};
    for (unsigned i = 1; i <= nx; ++i)
        primitive[i] = primitive[i-1]+integral(a+dx*(i-1),a+dx*i);
    for (unsigned j = 0; j <= nt; ++j) {
        const double time = end*(double(j)/nt);
        for (unsigned i = 0; i <= nx; ++i) {
            const double foot = i-c*time/dx;
            double value;
            if (c > 0 ? foot <= 0 : foot >= nx) {
                const unsigned k = c > 0 ? 0 : nx;
                const double when = max(0,j-((double(i)-k)*dx/c)/end*nt);
                value = interpolate(c > 0 ? given.left : given.right,when)+(primitive[i]-primitive[k])/c;
            } else {
                const unsigned k = static_cast<unsigned>(foot+.5);
                const double partial = integral(a+dx*k,a+dx*foot);
                value = interpolate(given.initial,foot)+(primitive[i]-primitive[k]-partial)/c;
            }
            if (!__builtin_isfinite(value)) return -1;
            table[3+j*(nx+1)+i] = value;
        }
    }
    return static_cast<int>(Solution::capacity);
}

template<class Function>
int evolve(Function source, double* table, const Conditions& given, Scheme method,
           double a, double b, double end, double c, double d, bool stationary_source) noexcept {
    using enum Scheme;
    const bool wave = method == verlet || method == rk4;
    const bool diffusion = method == crank_nicolson || method == backward_euler;
    const bool left = d > 0 || c > 0;
    const bool right = d > 0 || c < 0;
    const unsigned begin = unsigned(left), last = nx-unsigned(right);
    const double dx = (b-a)/nx, frame = end/nt;
    table[0] = a; table[1] = b; table[2] = end;
    if (method == characteristics && stationary_source && abs(c)*end > 1e-6*(b-a))
        return transport(source,table,given,a,b,end,c);
    const double rate = wave ? __builtin_sqrt(d) : abs(c);
    // CFL bound for transport and waves. Diffusion is implicit.
    const double steps = max(1,__builtin_ceil(frame*rate/dx/(wave ? .8 : 1.)));
    if (!(steps <= 64 && dx > 0 && frame > 0)) return -2;
    const unsigned substeps = static_cast<unsigned>(steps);
    const double h = frame/steps;
    Line u{}, v{}, next{}, work{}, upper{}, old{};
    for (unsigned i = 0; i <= nx; ++i) {
        u[i] = given.initial[i];
        v[i] = given.velocity[i];
    }
    const auto x = [&](unsigned i) { return i == nx ? b : a+dx*i; };
    const auto forcing = [&](double position, double time, double value, double speed = 0) {
        const double state[]{value,speed};
        return source(position,time,state);
    };
    // Centred spatial differences, switching to upwind for large cell
    // Peclet numbers to keep the implicit tridiagonal matrix monotone.
    const double theta = method == backward_euler ? 1 : .5;
    const double r = h*d/(dx*dx), p = h*c/(2*dx);
    const double low = max(r,abs(p))+p, high = max(r,abs(p))-p;
    const double diagonal = 1+theta*(low+high);
    if (diffusion) {
        for (unsigned i = 1; i < nx; ++i) {
            work[i] = 1/(diagonal-theta*low*upper[i-1]);
            upper[i] = theta*high*work[i];
        }
    }
    for (unsigned j = 0; j <= nt; ++j) {
        if (left) u[0] = given.left[j];
        if (right) u[nx] = given.right[j];
        for (unsigned i = 0; i <= nx; ++i) table[3+j*(nx+1)+i] = u[i];
        if (j == nt) break;
        for (unsigned step = 0; step < substeps; ++step) {
            const double t = frame*j + step*h;
            const auto boundary = [&](const double* edge, double fraction) {
                const double w = (step+fraction)/steps;
                return (1-w)*edge[j]+w*edge[j+1];
            };
            if (left) next[0] = boundary(given.left,1);
            if (right) next[nx] = boundary(given.right,1);
            if (diffusion) {
                // Factor once, then use forward elimination and back substitution.
                // A predictor supplies the end-of-step source for nonlinear s.
                for (unsigned i = 1; i < nx; ++i)
                    old[i] = u[i]+(1-theta)*(low*(u[i-1]-u[i])+high*(u[i+1]-u[i])) +
                             h*forcing(x(i),t,u[i]);
                for (unsigned pass = 0; pass < (method == crank_nicolson ? 2u : 1u); ++pass) {
                    for (unsigned i = 1; i < nx; ++i) {
                        const double correction = pass ? .5*h*(forcing(x(i),t+h,next[i])-forcing(x(i),t,u[i])) : 0;
                        next[i] = (old[i]+correction+theta*low*next[i-1])*work[i];
                    }
                    for (unsigned i = nx-1; i > 0; --i) next[i] += upper[i]*next[i+1];
                }
            } else if (wave) {
                const auto acceleration = [&](const Line& w, unsigned i, double time, double velocity) {
                    const double laplacian = d > 0 ? ((w[i-1]-w[i])+(w[i+1]-w[i]))/(dx*dx) : 0;
                    return d*laplacian+forcing(x(i),time,w[i],velocity);
                };
                if (method == verlet) {
                    for (unsigned i = begin; i <= last; ++i) {
                        v[i] += .5*h*acceleration(u,i,t,v[i]);
                        next[i] = u[i]+h*v[i];
                    }
                    for (unsigned i = begin; i <= last; ++i) v[i] += .5*h*acceleration(next,i,t+h,v[i]);
                } else {
                    Line velocity{}, stage{}, change{};
                    for (unsigned i = begin; i <= last; ++i) {
                        stage[i] = next[i] = u[i];
                        velocity[i] = change[i] = v[i];
                    }
                    for (unsigned k = 0; k < 4; ++k) {
                        const double offset = k == 0 ? 0 : k == 3 ? 1 : .5;
                        const double weight = (k == 0 || k == 3 ? h/6 : h/3);
                        if (left) stage[0] = boundary(given.left,offset);
                        if (right) stage[nx] = boundary(given.right,offset);
                        for (unsigned i = begin; i <= last; ++i)
                            work[i] = acceleration(stage,i,t+offset*h,velocity[i]);
                        for (unsigned i = begin; i <= last; ++i) {
                            next[i] += weight*velocity[i];
                            change[i] += weight*work[i];
                            stage[i] = u[i]+(k == 2 ? h : .5*h)*velocity[i];
                            velocity[i] = v[i]+(k == 2 ? h : .5*h)*work[i];
                        }
                    }
                    for (unsigned i = begin; i <= last; ++i) v[i] = change[i];
                }
            } else {
                for (unsigned i = begin; i <= last; ++i) {
                    if (method == upwind) {
                        const double up = c > 0 ? u[i-1] : c < 0 ? u[i+1] : u[i];
                        next[i] = u[i]+abs(c)*h/dx*(up-u[i])+h*forcing(x(i),t,u[i]);
                        continue;
                    }
                    // Trace a characteristic back one step and interpolate the
                    // previous profile through four neighbouring grid values.
                    const double foot = i-c*h/dx;
                    const double z = interpolate(u,foot);
                    const double mid = x(i)-c*h/2;
                    const double k1 = forcing(x(i)-c*h,t,z);
                    const double k2 = forcing(mid,t+h/2,z+h*k1/2);
                    const double k3 = forcing(mid,t+h/2,z+h*k2/2);
                    const double k4 = forcing(x(i),t+h,z+h*k3);
                    next[i] = z+h*(k1+2*k2+2*k3+k4)/6;
                }
            }
            for (unsigned i = 0; i <= nx; ++i) {
                if (!__builtin_isfinite(next[i]) || !__builtin_isfinite(v[i])) return -1;
                u[i] = next[i];
            }
        }
    }
    return static_cast<int>(Solution::capacity);
}

} // namespace conum::differential
