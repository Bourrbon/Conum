#include "contour.hpp"
#include "intercepts.hpp"
#include "surface.hpp"
#include "../Numerical Methods/evolution.hpp"
#include "../Numerical Methods/spectral_ode.hpp"
#include "../Numerical Methods/spectral_pde.hpp"

// Only the wire buffers and the selected expression persist across Wasm calls.
// Each sample() owns its own viewport, recursion budget and write position.
namespace {
using conum::Program;
using conum::Sampler;

constinit Program::Input input{};
constinit Program selected{};
constinit Sampler::Output output{};
constinit conum::Intercepts::Output hits{};
constinit conum::Surface surface{};
constinit conum::cx::Complex result{};
constinit conum::quadrature::Trace preview{};
constinit conum::approximation::Fit fit{};
namespace de = conum::differential;
constinit de::Solution solution{};
constinit de::Conditions conditions{};
static_assert(sizeof(conditions) == (2*(de::nx+1)+4*(de::nt+1))*sizeof(double));
}

extern "C" {

[[clang::export_name("program")]]
auto program() noexcept -> conum::EncodedInstruction* { return input; }

[[clang::export_name("programCapacity")]]
unsigned program_capacity() noexcept { return Program::capacity; }

[[clang::export_name("segments")]]
auto segments() noexcept -> conum::Segment* { return output; }

[[clang::export_name("segmentCapacity")]]
unsigned segment_capacity() noexcept { return Sampler::capacity; }

[[clang::export_name("selectProgram")]]
bool select_program(unsigned length, bool complex) noexcept { return selected.load(input, length, complex); }

[[clang::export_name("solution")]]
auto solution_buffer() noexcept -> double* { return solution.data; }

[[clang::export_name("solutionCapacity")]]
unsigned solution_capacity() noexcept { return de::Solution::buffer_size; }

[[clang::export_name("conditions")]]
auto initial_data() noexcept -> de::Conditions* { return &conditions; }

[[clang::export_name("spaceSteps")]]
unsigned space_steps() noexcept { return de::nx; }

[[clang::export_name("timeSteps")]]
unsigned time_steps() noexcept { return de::nt; }

[[clang::export_name("selectSolution")]]
bool select_solution(unsigned length, bool surface_grid, double time, bool spectral, bool corner_mismatch) noexcept {
    if (surface_grid) {
        if (!(solution.data[0] < solution.data[1] && solution.data[2] > 0)) return false;
        if (length != de::Solution::capacity) {
            constexpr auto stride = de::Solution::heat_stride;
            if (length < 3+(de::nt+1)*stride || length > de::Solution::buffer_size ||
                (length-3)%stride || solution.data[3] != 0 || solution.data[length-stride] != solution.data[2]) return false;
            for (unsigned i = 3+stride; i < length; i += stride)
                if (!(solution.data[i] > solution.data[i-stride])) return false;
        }
    } else if (length < 6 || length > de::Solution::capacity || length%3) return false;
    solution.length = length;
    solution.surface = surface_grid;
    solution.spectral = spectral;
    solution.corner_mismatch = corner_mismatch;
    solution.time = time;
    selected.use_solution(solution);
    return true;
}

[[clang::export_name("solveEquation")]]
int solve_equation(unsigned length, unsigned order, unsigned method, double a, double b,
                   double start_or_end, double speed, double diffusion, bool stationary_source,
                   unsigned degree, double bending, bool boundary) noexcept {
    const bool evolution = method >= 3 && method != 10;
    if (!order || order > (evolution ? 2 : de::max_order) || method > 11 ||
        !(a < b && __builtin_isfinite(b-a)) ||
        (evolution ? !(start_or_end > 0 && (diffusion >= 0 || (method == 11 && bending > 0))) :
                     !(a <= start_or_end && start_or_end <= b)) ||
        !selected.load(input,length,false,order)) return -3;
    selected.begin_batch();
    const auto rhs = [](double x, double time, const double* values) {
        return selected.rhs(x,time,values);
    };
    int size;
    if (method == 10)
        size = de::chebyshev::solve_ode(rhs,solution.data,order,a,b,start_or_end,conditions.initial,
                                        boundary ? conditions.velocity : nullptr);
    else if (method == 11)
        size = de::chebyshev::solve_pde(rhs,solution.data,conditions,degree,order == 2,a,b,start_or_end,
                                        speed,diffusion,bending,stationary_source);
    else if (evolution)
        size = de::evolve(rhs,solution.data,conditions,static_cast<de::Scheme>(method-3),a,b,start_or_end,speed,diffusion,stationary_source);
    else
        size = de::ode(rhs,solution.data,order,a,b,start_or_end,conditions.initial,static_cast<de::OdeMethod>(method));
    return selected.exhausted() ? -2 : size;
}

[[clang::export_name("evaluate")]]
double evaluate(double x, double y, double z) noexcept {
    selected.begin_batch();
    return selected(x, y, z);
}

[[clang::export_name("approximate")]]
int approximate(double a, double b, unsigned op, unsigned parameter, double center, bool use_y) noexcept {
    selected.begin_batch();
    const auto sample = [&](double t) { return use_y ? selected(0,t) : selected(t); };
    const auto expand = [&](double x, unsigned degree, double* output) {
        return selected.expand(x,degree,use_y,output);
    };
    const auto method = static_cast<conum::approximation::Method>(op);
    const auto status = fit.compute(sample,expand,a,b,method,parameter,center);
    return status ? -static_cast<int>(status) : static_cast<int>(conum::approximation::terms(method,parameter));
}

[[clang::export_name("fitCoefficients")]]
auto fit_coefficients() noexcept -> const double* { return fit.coefficients; }

[[clang::export_name("fitRms")]]
double fit_rms() noexcept { return fit.rms; }

[[clang::export_name("evaluateComplex")]]
auto evaluate_complex(double x, double y) noexcept -> const conum::cx::Complex* {
    selected.begin_batch();
    result = selected.complex(x, y);
    return &result;
}

[[clang::export_name("surface")]]
int build_surface(double rx, double ry, double rz, bool log_x, bool log_y, bool log_z,
                  bool implicit, bool complex, bool real_imag, double cx, double cy, double cz) noexcept {
    selected.begin_batch();
    const conum::Box box{{1/rx, log_x, cx}, {1/ry, log_y, cy}, {1/rz, log_z, cz}};
    surface.build(selected, box, implicit, complex, real_imag);
    return surface.overflow ? -1 : static_cast<int>(surface.index_count);
}

[[clang::export_name("preview")]]
auto integral_preview(double x, double y, double z, bool complex, bool imaginary,
                      bool second, unsigned offset) noexcept -> const conum::quadrature::Trace* {
    preview.imaginary = imaginary;
    preview.second = second;
    preview.offset = offset;
    preview.direction = preview.origin = preview.count = preview.shifted = 0;
    selected.begin_batch(&preview);
    const bool valid = complex ? selected.complex(x,y).finite() : __builtin_isfinite(selected(x,y,z));
    return valid && !selected.exhausted() && preview.count > 0 ? &preview : nullptr;
}

[[clang::export_name("vertices")]]
auto vertices() noexcept -> conum::Vertex* { return surface.vertices; }

[[clang::export_name("colorValues")]]
auto color_values() noexcept -> double* { return surface.colors; }

[[clang::export_name("vertexCount")]]
unsigned vertex_count() noexcept { return surface.vertex_count; }

[[clang::export_name("indices")]]
auto indices() noexcept -> unsigned* { return surface.indices; }

[[clang::export_name("exhausted")]]
bool exhausted() noexcept { return selected.exhausted(); }

[[clang::export_name("integrationCount")]]
unsigned integration_count() noexcept { return selected.integrals(); }

[[clang::export_name("evaluatePlane")]]
double evaluate_plane(double u, double v, unsigned axis, double fixed, unsigned component, bool implicit) noexcept {
    selected.begin_batch();
    return conum::PlaneFunction{selected, axis, fixed, component, implicit}(u,v);
}

[[clang::export_name("hits")]]
auto axis_hits() noexcept -> conum::Intercepts::Hit* { return hits; }

[[clang::export_name("intercepts")]]
unsigned intercepts(double width, double height, double sx, double sy, double ox, double oy,
                    bool log_x, bool log_y, bool implicit) noexcept {
    selected.begin_batch();
    const conum::Viewport view{width, height, ox, oy, {sx, log_x}, {sy, log_y}};
    return conum::Intercepts{selected,view,hits}.run(implicit);
}

[[clang::export_name("samplePlane")]]
unsigned sample_plane(double width, double height, double sx, double sy, double ox, double oy,
                      bool log_x, bool log_y, unsigned axis, double fixed, unsigned component, bool implicit) noexcept {
    selected.begin_batch();
    const conum::Viewport view{width, height, ox, oy, {sx, log_x}, {sy, log_y}};
    const conum::PlaneFunction field{selected, axis, fixed, component, implicit};
    if (implicit || axis == 2) return conum::Contour{field, view, output}.run();
    return Sampler{field, view, output}.run();
}

// Keep the original 2D entry points for standalone users of kernel.wasm.
[[clang::export_name("sample")]]
unsigned sample(double width, double height, double sx, double sy, double ox, double oy,
                bool log_x, bool log_y) noexcept {
    return sample_plane(width,height,sx,sy,ox,oy,log_x,log_y,3,0,0,false);
}

[[clang::export_name("contour")]]
unsigned contour(double width, double height, double sx, double sy, double ox, double oy,
                 bool log_x, bool log_y) noexcept {
    return sample_plane(width,height,sx,sy,ox,oy,log_x,log_y,3,0,0,true);
}

} // extern "C"
