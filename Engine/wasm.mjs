export async function createKernel(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, { math: Math });
  const wasm = instance.exports;
  const instructions = new Float64Array(wasm.memory.buffer, wasm.program(), wasm.programCapacity() * 2);
  const output = new Float32Array(wasm.memory.buffer, wasm.segments(), wasm.segmentCapacity() * 4);
  let selected, complexProgram;
  function select(code, complex = false) {
    if (!(code instanceof Float64Array) || !code.length || code.length % 2 || code.length > instructions.length)
      throw new RangeError('Некорректная длина программы');
    if (selected === code && complexProgram === complex) return;
    instructions.set(code);
    if (!wasm.selectProgram(code.length / 2, complex)) {
      selected = undefined;
      throw new RangeError('Некорректная программа вычислений');
    }
    selected = code;
    complexProgram = complex;
  }
  return {
    integrationCount: wasm.integrationCount,
    evaluate(code, x = 0, y = 0, z = 0) {
      select(code);
      return wasm.evaluate(x, y, z);
    },
    evaluateComplex(code, x = 0, y = 0) {
      select(code, true);
      const [re, im] = new Float64Array(wasm.memory.buffer, wasm.evaluateComplex(x, y), 2);
      return { re, im };
    },
    surface(code, radius, implicit = false, complex = false, realImag = false, axes = {}) {
      if (realImag) complex = true;
      if (complex && implicit) throw new RangeError('Задайте комплексную функцию в виде f(z)');
      select(code, complex);
      const { radii = [radius, radius, radius], logs = [false, false, false] } = axes;
      const centers = axes.centers ?? [0, 0, complex && !realImag && !logs[2] ? radii[2] : 0];
      const count = wasm.surface(...radii, ...logs, implicit, complex, realImag, ...centers);
      if (count < 0 || wasm.exhausted())
        throw new RangeError('Слишком много вычислений для поверхности. Упростите выражение или увеличьте масштаб.');
      return {
        vertices: new Float32Array(wasm.memory.buffer, wasm.vertices(), wasm.vertexCount() * 6).slice(),
        indices: new Uint32Array(wasm.memory.buffer, wasm.indices(), count).slice(),
        [realImag ? 'imaginary' : 'angles']: complex ?
          new Float32Array(wasm.memory.buffer, wasm.colorValues(), wasm.vertexCount()).slice() : undefined,
      };
    },
    // The returned view is valid up to the next call to sample().
    sample(code, view, implicit = false) {
      select(code);
      const sample = implicit ? wasm.contour : wasm.sample;
      const n = sample(view.width, view.height, view.sx ?? view.scale, view.sy ?? view.scale,
        view.ox, view.oy, view.logX, view.logY);
      if (wasm.exhausted()) throw new RangeError('Слишком много вычислений для графика. Уменьшите число слагаемых или разбиений либо ослабьте допуск.');
      return output.subarray(0, n * 4);
    },
  };
}
