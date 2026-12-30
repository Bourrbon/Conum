#pragma once

#include "program.hpp"
#include "axis.hpp"

namespace conum {

// Positions in the viewing cube [-1,1]^3, followed by unit normals.
// The same indexed mesh serves GPU drawing, picking and offline export.
struct Vertex {
    float x, y, z, nx, ny, nz;
};
static_assert(sizeof(Vertex) == 6 * sizeof(float));

class Surface {
    static constexpr unsigned side = 42, plane = side * side;
    static constexpr unsigned capacity = 32'768;
    static constexpr unsigned invalid = capacity;
    double values_[side * plane];
    unsigned cell_[side * plane];

    [[nodiscard]] unsigned add(double x, double y, double z, double nx, double ny, double nz) noexcept {
        const double length = __builtin_sqrt(nx*nx + ny*ny + nz*nz);
        if (!(length > 0) || !__builtin_isfinite(length) || vertex_count == capacity) return invalid;
        vertices[vertex_count] = {static_cast<float>(x), static_cast<float>(y), static_cast<float>(z),
            static_cast<float>(nx/length), static_cast<float>(ny/length), static_cast<float>(nz/length)};
        return vertex_count++;
    }

    void quad(unsigned a, unsigned b, unsigned c, unsigned d) noexcept {
        if (a == invalid || b == invalid || c == invalid || d == invalid) return;
        if (index_count == capacity * 6) { overflow = true; return; }
        indices[index_count++] = a; indices[index_count++] = b; indices[index_count++] = c;
        indices[index_count++] = a; indices[index_count++] = c; indices[index_count++] = d;
    }

    static constexpr unsigned max_side = 129;
    void height_field(const Program& f, Box box, bool complex, bool real_imag) noexcept {
        // Each improper complex integral can require thousands of samples.
        // Spend the frame budget on convergence, keeping an exact centre node.
        const unsigned n = f.complex_ray() ? 65 : max_side;
        double x0 = -1, x1 = 1, y0 = -1, y1 = 1;
        // Cover the actual space-time rectangle, even for an evolution
        // shorter than one ordinary mesh cell. Keep plot coordinates intact.
        const auto* solution = f.solution();
        if (solution && solution->surface) {
            const auto* domain = solution->data;
            if (box.x.logarithmic && domain[1] <= 0) return;
            if (!box.x.logarithmic || domain[0] > 0) x0 = differential::max(-1,box.x.position(domain[0]));
            x1 = differential::min(1,box.x.position(domain[1]));
            if (!box.y.logarithmic) y0 = differential::max(-1,box.y.position(0));
            y1 = differential::min(1,box.y.position(domain[2]));
            if (!(x0 < x1 && y0 < y1)) return;
        }
        const double hx = (x1-x0)/(n-1), hy = (y1-y0)/(n-1);
        const auto height = [&](double x, double y, unsigned k) {
            x = box.x.value(x);
            y = box.y.value(y);
            if (solution && solution->surface) {
                const auto* domain = solution->data;
                x = differential::max(domain[0],differential::min(domain[1],x));
                y = differential::max(0,differential::min(domain[2],y));
            }
            if (!complex) return box.z.position(f(x, y));
            const auto value = f.complex(x, y);
            if (!value.finite()) return cx::nan;
            if (k < n*n) colors[k] = real_imag ? value.im : value.angle();
            return box.z.position(real_imag ? value.re : value.magnitude());
        };
        for (unsigned j = 0; j < n; ++j)
            for (unsigned i = 0; i < n; ++i)
                values_[j*n+i] = height(x0+i*hx, y0+j*hy, j*n+i);
        for (unsigned j = 0; j < n; ++j) {
            for (unsigned i = 0; i < n; ++i) {
                const unsigned k = j*n+i;
                const double z = values_[k];
                cell_[k] = invalid;
                if (!(__builtin_fabs(z) < 1e6)) continue;
                const auto slope = [&](unsigned a, unsigned b, double h) {
                    if (!__builtin_isfinite(values_[a])) a = k;
                    if (!__builtin_isfinite(values_[b])) b = k;
                    return (values_[a] - values_[b]) / (a == k || b == k ? h : 2*h);
                };
                const double dx = slope(i ? k-1 : k, i+1 < n ? k+1 : k,hx);
                const double dy = slope(j ? k-n : k, j+1 < n ? k+n : k,hy);
                cell_[k] = add(x0+i*hx, y0+j*hy, z, dx, dy, 1);
                if (complex && cell_[k] != invalid) colors[cell_[k]] = colors[k];
                if (!i || !j) continue;
                const double a = values_[k-1], b = values_[k-n], c = values_[k-n-1];
                const auto smaller = [](double u, double v) { return u < v ? u : v; };
                const auto larger = [](double u, double v) { return u > v ? u : v; };
                const double low = smaller(smaller(a,b), smaller(c,z));
                const double high = larger(larger(a,b), larger(c,z));
                if (low > 1 || high < -1) continue;
                // Reject a jump across an asymptote, but keep steep planes.
                if (high - low > .5) {
                    const double center = height(x0+(i-.5)*hx, y0+(j-.5)*hy, invalid);
                    if (!(__builtin_fabs(center - (a+b+c+z)*.25) < .2 * (high-low))) continue;
                }
                quad(cell_[k-n-1], cell_[k-n], cell_[k], cell_[k-1]);
            }
        }
    }

    // Surface nets: one vertex per intersected cell at the average of its
    // edge crossings. Four adjacent cells form a face around a crossing.
    void level_set(const Program& f, Box box) noexcept {
        constexpr double h = 2. / (side - 2);
        constexpr unsigned stride[] = {1, side, plane};
        const auto coord = [](unsigned i) { return (i-.5)*h-1; };
        double xs[side], ys[side], zs[side];
        for (unsigned i = 0; i < side; ++i) {
            xs[i] = box.x.value(coord(i));
            ys[i] = box.y.value(coord(i));
            zs[i] = box.z.value(coord(i));
        }
        for (unsigned z = 0; z < side; ++z)
            for (unsigned y = 0; y < side; ++y)
                for (unsigned x = 0; x < side; ++x)
                    values_[x + y*side + z*plane] = f(xs[x], ys[y], zs[z]);
        for (unsigned z = 0; z+1 < side; ++z)
        for (unsigned y = 0; y+1 < side; ++y)
        for (unsigned x = 0; x+1 < side; ++x) {
            const unsigned k = x + y*side + z*plane;
            cell_[k] = invalid;
            double v[8];
            unsigned mask = 0;
            bool valid = true;
            for (unsigned i = 0; i < 8; ++i) {
                v[i] = values_[k + (i&1) + ((i>>1)&1)*side + (i>>2)*plane];
                if (!__builtin_isfinite(v[i])) { valid = false; break; }
                if (v[i] < 0) mask |= 1u << i;
            }
            if (!valid || !mask || mask == 255) continue;
            double p[3]{}, normal[3]{};
            unsigned count = 0;
            for (unsigned d = 0; d < 3; ++d) {
                const unsigned axis = 1u << d;
                for (unsigned i = 0; i < 8; ++i) {
                    if (i & axis) continue;
                    const double a = v[i], b = v[i|axis];
                    normal[d] += b-a;
                    if ((a < 0) == (b < 0)) continue;
                    p[0] += i&1; p[1] += (i>>1)&1; p[2] += i>>2;
                    p[d] += a / (a-b);
                    ++count;
                }
            }
            const double px = coord(x)+h*p[0]/count, py = coord(y)+h*p[1]/count, pz = coord(z)+h*p[2]/count;
            // A change of sign at a pole need not be a zero crossing.
            const double residual = f(box.x.value(px), box.y.value(py), box.z.value(pz));
            if (!(__builtin_fabs(residual) <= .25 * (__builtin_fabs(normal[0]) +
                    __builtin_fabs(normal[1]) + __builtin_fabs(normal[2])))) continue;
            if (vertex_count == capacity) { overflow = true; return; }
            cell_[k] = add(px, py, pz, normal[0], normal[1], normal[2]);
            const unsigned pos[] = {x, y, z};
            for (unsigned d = 0; d < 3; ++d) {
                if ((v[0] < 0) == (v[1u<<d] < 0)) continue;
                const auto a = (d+1)%3, b = (d+2)%3;
                if (!pos[a] || !pos[b]) continue;
                quad(cell_[k], cell_[k-stride[a]], cell_[k-stride[a]-stride[b]], cell_[k-stride[b]]);
            }
        }
    }

public:
    Vertex vertices[capacity];
    double colors[max_side*max_side];
    unsigned indices[capacity * 6];
    unsigned vertex_count, index_count;
    bool overflow;

    void build(const Program& f, Box box, bool implicit, bool complex, bool real_imag) noexcept {
        vertex_count = index_count = 0;
        overflow = false;
        if (!box.x.valid() || !box.y.valid() || !box.z.valid()) return;
        if (implicit) level_set(f, box);
        else height_field(f, box, complex, real_imag);
    }
};

} // namespace conum
