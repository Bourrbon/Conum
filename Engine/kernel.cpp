#include "contour.hpp"
#include "intercepts.hpp"
#include "surface.hpp"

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
