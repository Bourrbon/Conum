#pragma once

#include "differential.hpp"

namespace conum::differential {

// u_t = D u_xx - c u_x + s(x,t,u), or u_tt = D u_xx + s(x,t,u,u_t).
// Take internal steps independently of the 129 boundary samples.
enum class Scheme { characteristics, upwind, crank_nicolson, backward_euler, verlet, rk4, rannacher };
using Line = double[nx+1];

struct Conditions {
    Line initial, velocity;
    double left[nt+1], right[nt+1], left2[nt+1], right2[nt+1];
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

// Adaptive theta method for diffusion. Keep the 129 output times for the
// boundary data, but retain extra profiles where the solution changes rapidly.
template<class Function>
int heat(Function source, double* table, const Conditions& given, Scheme method,
         double a, double b, double end, double c, double d, bool stationary) noexcept {
    const double dx = (b-a)/nx, frame = end/nt;
    if (!(dx > 0 && frame > 0 && d > 0)) return -2;
    const double limit = c == 0 ? frame : min(frame,dx/abs(c));
    Line u{}, full{}, half{}, fine{}, fixed{}, inv{}, upper{}, base{}, start_source{};
    const auto forcing = [&](unsigned i, double t, double value) {
        const double state[]{value,0};
        return source(a+dx*i,t,state);
    };
    bool homogeneous = stationary;
    for (unsigned i = 1; i < nx; ++i) {
        u[i] = given.initial[i];
        if (stationary) {
            fixed[i] = forcing(i,0,0);
            if (fixed[i] != 0) homogeneous = false;
        }
    }
    u[0] = given.left[0];
    u[nx] = given.right[0];
    unsigned rows = 0, accepted = 0, attempts = 0;
    const auto save = [&](double t) {
        double* row = table+3+rows++*Solution::heat_stride;
        row[0] = t;
        for (unsigned i = 0; i <= nx; ++i) row[i+1] = u[i];
    };
    save(0);

    // First-order Euler typically needs more refinements. A cached source
    // makes these steps cheap (no expression evaluation in the time loop).
    const unsigned max_attempts = stationary && method == Scheme::backward_euler ? 16384 : 8192;
    // Resolve the initial cell diffusion time even for a very long run.
    double t = 0, h = min(limit,dx*dx/d);
    for (unsigned j = 0; j < nt; ++j) {
        const double from = frame*j, target = frame*(j+1);
        // Preserve the sign of very small decaying modes. A fixed absolute
        // tolerance would let roundoff oscillations create spurious roots.
        const bool decay = homogeneous && given.left[j] == 0 && given.left[j+1] == 0 &&
                           given.right[j] == 0 && given.right[j+1] == 0;
        const double absolute = decay && method != Scheme::backward_euler ? 1e-32 : 1e-12;
        while (t < target) {
            if (++attempts > max_attempts) return -2;
            const double to = target-t <= h*(1+1e-12) ? target : t+h;
            const double dt = to-t;
            if (!(dt > 0 && dt*.5 > 0)) return -2;
            // Each accepted interval uses two half steps. The first two
            // Rannacher intervals thus give exactly four Euler half steps.
            const bool euler = method == Scheme::backward_euler ||
                               (method == Scheme::rannacher && accepted < 2);
            const double theta = euler ? 1 : .5;
            const auto advance = [&](const Line& in, Line& out, double time, double step,
                                     double finish, bool factor) {
                const double w = (finish-from)/frame;
                const auto edge = [&](const double* values) {
                    return finish == target ? values[j+1] : (1-w)*values[j]+w*values[j+1];
                };
                out[0] = edge(given.left);
                out[nx] = edge(given.right);
                // Centred differences, upwind at large cell Peclet numbers.
                const double r = step*d/(dx*dx), p = step*c/(2*dx);
                const double low = max(r,abs(p))+p, high = max(r,abs(p))-p;
                const double diagonal = 1+theta*(low+high);
                for (unsigned i = 1; i < nx; ++i) {
                    if (factor) {
                        inv[i] = 1/(diagonal-theta*low*upper[i-1]);
                        upper[i] = theta*high*inv[i];
                    }
                    start_source[i] = stationary ? fixed[i] : forcing(i,time,in[i]);
                    base[i] = in[i]+(1-theta)*(low*(in[i-1]-in[i])+high*(in[i+1]-in[i])) +
                              step*start_source[i];
                }
                // Predict the end state for a time- or state-dependent source.
                for (unsigned pass = 0; pass < (stationary ? 1u : 2u); ++pass) {
                    for (unsigned i = 1; i < nx; ++i) {
                        const double correction = pass ?
                            theta*step*(forcing(i,finish,out[i])-start_source[i]) : 0;
                        out[i] = (base[i]+correction+theta*low*out[i-1])*inv[i];
                    }
                    for (unsigned i = nx-1; i > 0; --i) out[i] += upper[i]*out[i+1];
                }
            };
            const double mid = t+.5*dt;
            advance(u,full,t,dt,to,true);
            advance(u,half,t,.5*dt,mid,true);
            advance(half,fine,mid,.5*dt,to,false);

            // Step doubling estimates the error in the refined result by
            // dividing the discrepancy by 2^order-1. Rejected trials never
            // change u, the output grid, or the Rannacher startup counter.
            double delta = 0, scale = 0, change = 0;
            const double* last = table+4+(rows-1)*Solution::heat_stride;
            for (unsigned i = 0; i <= nx; ++i) {
                if (!__builtin_isfinite(full[i]) || !__builtin_isfinite(fine[i])) return -1;
                delta = max(delta,abs(fine[i]-full[i]));
                scale = max(scale,max(abs(u[i]),abs(fine[i])));
                change = max(change,abs(fine[i]-last[i]));
            }
            const double relative = method == Scheme::backward_euler ? 2e-5 : 2e-6;
            const double error = delta/((euler ? 1 : 3)*(absolute+relative*scale));
            const double factor = error < 1e-4 ? 4 :
                max(.1,min(4,.9*math::pow(error,euler ? -.5 : -1./3)));
            h = min(limit,dt*factor);
            if (error > 1) continue;
            ++accepted;
            t = to;
            for (unsigned i = 0; i <= nx; ++i) u[i] = fine[i];
            // Reserve room for every remaining output frame, including T.
            if (t == target || (rows+(nt-j) < Solution::heat_rows && change > .02*scale))
                save(t);
        }
    }
    return static_cast<int>(3+rows*Solution::heat_stride);
}

template<class Function>
int evolve(Function source, double* table, const Conditions& given, Scheme method,
           double a, double b, double end, double c, double d, bool stationary_source) noexcept {
    using enum Scheme;
    const bool wave = method == verlet || method == rk4;
    const bool left = d > 0 || c > 0;
    const bool right = d > 0 || c < 0;
    const unsigned begin = unsigned(left), last = nx-unsigned(right);
    const double dx = (b-a)/nx, frame = end/nt;
    table[0] = a; table[1] = b; table[2] = end;
    if (method == crank_nicolson || method == backward_euler || method == rannacher)
        return heat(source,table,given,method,a,b,end,c,d,stationary_source);
    if (method == characteristics && stationary_source && abs(c)*end > 1e-6*(b-a))
        return transport(source,table,given,a,b,end,c);
    const double rate = wave ? __builtin_sqrt(d) : abs(c);
    // CFL bound for transport and waves. Diffusion is implicit.
    const double steps = max(1,__builtin_ceil(frame*rate/dx/(wave ? .8 : 1.)));
    if (!(steps <= 64 && dx > 0 && frame > 0)) return -2;
    const unsigned substeps = static_cast<unsigned>(steps);
    const double h = frame/steps;
    Line u{}, v{}, next{};
    for (unsigned i = 0; i <= nx; ++i) {
        u[i] = given.initial[i];
        v[i] = given.velocity[i];
    }
    const auto x = [&](unsigned i) { return i == nx ? b : a+dx*i; };
    const auto forcing = [&](double position, double time, double value, double speed = 0) {
        const double state[]{value,speed};
        return source(position,time,state);
    };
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
            if (wave) {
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
                    Line velocity{}, stage{}, change{}, work{};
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
