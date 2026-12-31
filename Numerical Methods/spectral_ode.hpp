#pragma once

#include "chebyshev.hpp"

namespace conum::differential::chebyshev {

// Unknowns are the highest derivative at the nodes and the n integration
// constants. Integrating down to y avoids forming ill-conditioned D^n.
template<unsigned N>
struct Panel : Grid<N> {
    static constexpr unsigned m = N+1, width = m+max_order;
    double Q[m][m], map[max_order][m][width], state[m][max_order];
    using Grid<N>::x;

    Panel() noexcept : Grid<N>(N) {
        // Integrate the Chebyshev expansion of every cardinal polynomial
        // from -1 to x_i, using the DCT-I endpoint weights.
        double T[m][N+2];
        for (unsigned i = 0; i < m; ++i) {
            T[i][0] = 1;
            T[i][1] = x[i];
            for (unsigned k = 2; k <= N+1; ++k)
                T[i][k] = 2*x[i]*T[i][k-1]-T[i][k-2];
        }
        for (unsigned i = 0; i < m; ++i) for (unsigned j = 0; j < m; ++j) {
            double sum = .5*(x[i]+1)+T[j][1]*(T[i][2]-1)/4;
            for (unsigned k = 2; k <= N; ++k) {
                const double at_left = k%2 ? 1 : -1;
                sum += edge_weight(k,N)*T[j][k]*.5*((T[i][k+1]-at_left)/(k+1)
                                                      -(T[i][k-1]-at_left)/(k-1));
            }
            Q[i][j] = 2*edge_weight(j,N)*sum/N;
        }
    }

    template<class Function>
    int collocate(Function rhs, double from, double to, unsigned n, const double* values,
                  const double* targets, double* table, unsigned count) noexcept {
        const double scale = (to-from)*.5;
        const unsigned size = m+n;
        for (unsigned k = n; k-- > 0;) for (unsigned i = 0; i < m; ++i) {
            for (unsigned j = 0; j < size; ++j) {
                double sum = 0;
                if (k+1 == n) sum = j < m ? Q[i][j] : 0;
                else for (unsigned l = 0; l < m; ++l) sum += Q[i][l]*map[k+1][l][j];
                map[k][i][j] = (j == m+k ? 1 : 0)+scale*sum;
            }
        }
        double z[width]{}, delta[width];
        Matrix<width> jac;
        for (unsigned k = 0; k < n; ++k) {
            const unsigned id = targets ? static_cast<unsigned>(targets[k]) : k;
            z[m+id%n] = values[k];
        }
        for (unsigned pass = 0; ; ++pass) {
            if (pass == 14) return -4;
            double error = 0;
            for (unsigned i = 0; i < m; ++i) {
                const double at = i == N ? to : from+scale*(1+x[i]);
                auto& y = state[i];
                for (unsigned k = 0; k < n; ++k) {
                    y[k] = 0;
                    for (unsigned j = 0; j < size; ++j) y[k] += map[k][i][j]*z[j];
                    if (!__builtin_isfinite(y[k])) return -1;
                }
                const double f = rhs(at,0,y);
                if (!__builtin_isfinite(f)) return -1;
                delta[i] = f-z[i];
                error = max(error,abs(delta[i])/(1+abs(f)));
                for (unsigned j = 0; j < size; ++j) jac.a[i][j] = i == j ? 1 : 0;
                for (unsigned k = 0; k < n; ++k) {
                    const double saved = y[k], h = 1e-6*(1+abs(saved));
                    y[k] = saved+h;
                    double diff = (rhs(at,0,y)-f)/h;
                    if (!__builtin_isfinite(diff)) {
                        y[k] = saved-h;
                        diff = (f-rhs(at,0,y))/h;
                    }
                    y[k] = saved;
                    for (unsigned j = 0; j < size; ++j) jac.a[i][j] -= diff*map[k][i][j];
                }
            }
            for (unsigned k = 0; k < n; ++k) {
                const unsigned id = targets ? static_cast<unsigned>(targets[k]) : k;
                const unsigned i = id >= n ? N : 0;
                delta[m+k] = values[k]-state[i][id%n];
                error = max(error,abs(delta[m+k])/(1+abs(values[k])));
                for (unsigned j = 0; j < size; ++j) jac.a[m+k][j] = map[id%n][i][j];
            }
            if (!jac.factor(size)) return -4;
            if (error <= 2e-12) break;
            if (!jac.solve(size,delta)) return -4;
            for (unsigned j = 0; j < size; ++j) z[j] += delta[j];
        }
        // Large trailing coefficients mean this panel needs more resolution.
        double tail = 0, peak = 0, previous = 0;
        for (unsigned i = 0; i < m; ++i) {
            tail += this->weight[i]*z[i];
            previous += this->weight[i]*x[i]*z[i];
            peak = max(peak,abs(z[i]));
        }
        if (max(abs(tail),abs(previous)) > 1e-9*N*(1+peak)) return -5;
        for (unsigned p = 0; p <= count; ++p) {
            double weights[m], value = 0, slope = 0;
            this->basis(2.*p/count-1,weights);
            for (unsigned i = 0; i < m; ++i) {
                value += weights[i]*state[i][0];
                slope += weights[i]*(n == 1 ? z[i] : state[i][1]);
            }
            table[3*p] = p == count ? to : from+(to-from)*(double(p)/count);
            table[3*p+1] = value;
            table[3*p+2] = slope;
        }
        return 0;
    }
};

template<class Function>
int solve_ode(Function rhs, double* table, unsigned n, double a, double b, double x0,
              const double* values, const double* targets) noexcept {
    if (targets) {
        for (unsigned k = 0; k < n; ++k)
            if (!(targets[k] >= 0 && targets[k] < 2*n)) return -3;
        Panel<48> panel;
        constexpr unsigned count = 4096;
        if (int status = panel.collocate(rhs,a,b,n,values,targets,table,count)) return status;
        return 3*(count+1);
    }
    Panel<16> panel;
    unsigned offset = 0;
    constexpr unsigned count = 128;
    const double ends[]{a,b};
    for (double end : ends) {
        double initial[max_order];
        for (unsigned k = 0; k < n; ++k) initial[k] = values[k];
        double from = x0, h = (end-x0)/12;
        while (from != end) {
            if (offset+3*(count+1) > Solution::capacity) return -2;
            const double to = abs(end-from) <= abs(h)*(1+1e-12) ? end : from+h;
            if (from+(to-from)/count == from || to-(to-from)/count == to) return -4;
            const int status = panel.collocate(rhs,from,to,n,initial,nullptr,table+offset,count);
            if (status) {
                h *= .5;
                if (abs(h) < (b-a)*1e-10) return status;
                continue;
            }
            for (unsigned k = 0; k < n; ++k) initial[k] = panel.state[16][k];
            offset += 3*count;
            from = to;
        }
        if (end == a && offset) for (unsigned i = 0; i < offset/2; i += 3)
            for (unsigned k = 0; k < 3; ++k) {
                const double tmp = table[i+k];
                table[i+k] = table[offset-i+k];
                table[offset-i+k] = tmp;
            }
    }
    return static_cast<int>(offset+3);
}

} // namespace conum::differential::chebyshev
