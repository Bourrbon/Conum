#pragma once

#include "differential.hpp"

namespace conum::differential::chebyshev {

constexpr double pi = 3.14159265358979323846;

// Ascending Lobatto nodes on [-1,1]. The endpoints and centre are exact.
constexpr double edge_weight(unsigned i, unsigned n) noexcept {
    return i == 0 || i == n ? .5 : 1;
}
template<unsigned max_degree>
struct Grid {
    unsigned n;
    double x[max_degree+1], weight[max_degree+1];

    explicit Grid(unsigned degree) noexcept : n(degree) {
        for (unsigned i = 0; i <= n; ++i) {
            x[i] = i*2 == n ? 0 : -math::cos(pi*i/n);
            weight[i] = (i%2 ? -1 : 1)*edge_weight(i,n);
        }
    }
    void basis(double at, double* out) const noexcept {
        double sum = 0;
        for (unsigned j = 0; j <= n; ++j) {
            if (at == x[j]) {
                for (unsigned k = 0; k <= n; ++k) out[k] = k == j ? 1 : 0;
                return;
            }
            out[j] = weight[j]/(at-x[j]);
            sum += out[j];
        }
        for (unsigned j = 0; j <= n; ++j) out[j] /= sum;
    }
};

// Partial-pivot LU. Keep the factors between implicit stages of equal size.
template<unsigned capacity>
struct Matrix {
    double a[capacity][capacity];
    unsigned pivot[capacity];

    bool factor(unsigned n) noexcept {
        for (unsigned k = 0; k < n; ++k) {
            unsigned p = k;
            for (unsigned i = k+1; i < n; ++i)
                if (abs(a[i][k]) > abs(a[p][k])) p = i;
            if (!(abs(a[p][k]) > 1e-15)) return false;
            pivot[k] = p;
            if (p != k) for (unsigned j = 0; j < n; ++j) {
                const double tmp = a[p][j];
                a[p][j] = a[k][j];
                a[k][j] = tmp;
            }
            for (unsigned i = k+1; i < n; ++i) {
                const double m = a[i][k] /= a[k][k];
                for (unsigned j = k+1; j < n; ++j) a[i][j] -= m*a[k][j];
            }
        }
        return true;
    }
    bool solve(unsigned n, double* v) const noexcept {
        for (unsigned i = 0; i < n; ++i) {
            const double tmp = v[pivot[i]];
            v[pivot[i]] = v[i];
            v[i] = tmp;
        }
        for (unsigned i = 0; i < n; ++i)
            for (unsigned j = 0; j < i; ++j) v[i] -= a[i][j]*v[j];
        for (unsigned i = n; i-- > 0;) {
            for (unsigned j = i+1; j < n; ++j) v[i] -= a[i][j]*v[j];
            v[i] /= a[i][i];
            if (!__builtin_isfinite(v[i])) return false;
        }
        return true;
    }
};

} // namespace conum::differential::chebyshev
