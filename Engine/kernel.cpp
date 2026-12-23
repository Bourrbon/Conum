#include "contour.hpp"
#include "surface.hpp"

// Only the wire buffers and the selected expression persist across Wasm calls.
// Each sample() owns its own viewport, recursion budget and write position.
namespace {
using conum::Program;
using conum::Sampler;

constinit Program::Input input{};
constinit Program selected{};
constinit Sampler::Output output{};
constinit conum::Surface surface{};
constinit conum::cx::Complex result{};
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

[[clang::export_name("vertices")]]
auto vertices() noexcept -> conum::Vertex* { return surface.vertices; }

[[clang::export_name("colorValues")]]
auto color_values() noexcept -> float* { return surface.colors; }

[[clang::export_name("vertexCount")]]
unsigned vertex_count() noexcept { return surface.vertex_count; }

[[clang::export_name("indices")]]
auto indices() noexcept -> unsigned* { return surface.indices; }

[[clang::export_name("exhausted")]]
bool exhausted() noexcept { return selected.exhausted(); }

[[clang::export_name("integrationCount")]]
unsigned integration_count() noexcept { return selected.integrals(); }

[[clang::export_name("contour")]]
unsigned contour(double width, double height, double sx, double sy, double ox, double oy,
                 bool log_x, bool log_y) noexcept {
    selected.begin_batch();
    const conum::Viewport view{width, height, ox, oy, {sx, log_x}, {sy, log_y}};
    return conum::Contour{selected, view, output}.run();
}

[[clang::export_name("sample")]]
unsigned sample(double width, double height, double sx, double sy, double ox, double oy,
                bool log_x, bool log_y) noexcept {
    selected.begin_batch();
    const conum::Viewport view{width, height, ox, oy, {sx, log_x}, {sy, log_y}};
    return Sampler{selected, view, output}.run();
}

} // extern "C"
