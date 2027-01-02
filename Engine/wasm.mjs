import { tr } from '../i18n.mjs';
export async function createKernel(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, { math: Math });
  const wasm = instance.exports;
  const instructions = new Float64Array(wasm.memory.buffer, wasm.program(), wasm.programCapacity() * 2);
  const output = new Float32Array(wasm.memory.buffer, wasm.segments(), wasm.segmentCapacity() * 4);
  const nx = wasm.spaceSteps(), nt = wasm.timeSteps();
  const table = new Float64Array(wasm.memory.buffer, wasm.solution(), wasm.solutionCapacity());
  const conditions = new Float64Array(wasm.memory.buffer, wasm.conditions(), 2*(nx+1)+4*(nt+1));
  let selected, complexProgram;
  function select(code, complex = false) {
    if (selected === code && complexProgram === complex && code) return;
    if (!complex && code?.samples instanceof Float64Array) {
      selected = undefined;
      table.set(code.samples);
      if (!wasm.selectSolution(code.samples.length, code.grid, code.time, code.spectral, code.cornerMismatch))
        throw new RangeError(tr('wasm.invalidTable'));
      selected = code;
      complexProgram = false;
      return;
    }
    if (!(code instanceof Float64Array) || !code.length || code.length % 2 || code.length > instructions.length)
      throw new RangeError(tr('wasm.invalidLength'));
    instructions.set(code);
    if (!wasm.selectProgram(code.length / 2, complex)) {
      selected = undefined;
      throw new RangeError(tr('wasm.invalidProgram'));
    }
    selected = code;
    complexProgram = complex;
  }
  function evaluate(code, x = 0, y = 0, z = 0) {
    select(code);
    return wasm.evaluate(x, y, z);
  }
  evaluate.equation = ({ rhs, order, method, a, b, x0, end, speed = 0, diffusion = 0,
    initial, profiles, endpointOnly, targets, boundary, nodes, bending = 0 }) => {
    const grid = !!profiles;
    let cornerMismatch = false;
    if (grid) {
      // Initial displacement and velocity are functions of x, edges of t.
      conditions.fill(0);
      let offset = 0;
      for (const [i, code] of profiles.entries()) {
        const n = i < 2 ? (nodes ? nodes-1 : nx) : nt;
        if (code) for (let j = 0; j <= n; ++j) {
          const unit = nodes && i < 2 && 2*j !== n ? .5*(1-Math.cos(Math.PI*j/n)) : j/n;
          const x = j === n ? b : a+(b-a)*unit;
          const value = i < 2 ? evaluate(code,x) : evaluate(code,0,end*(j/n));
          if (!Number.isFinite(value)) throw Error(tr('wasm.condition'));
          conditions[offset+j] = value;
          if (!j && (i === 2 || i === 3)) {
            const start = conditions[i === 2 ? 0 : nodes ? nodes-1 : nx];
            if (Math.abs(start-value) > 1e-10*(1+Math.abs(start))) cornerMismatch = true;
          }
        }
        offset += (i < 2 ? nx : nt)+1;
      }
    } else if (initial) conditions.set(initial);
    else {
      conditions.set(boundary);
      conditions.set(targets.map(id => (id[0] === 'b' ? order : 0)+Number(id[1])),nx+1);
    }
    selected = undefined;
    instructions.set(rhs);
    const stationary = !rhs.some((op,i) => !(i%2) && (op === 28 || op === 61));
    const size = wasm.solveEquation(rhs.length/2,order,method,a,b,grid ? end : x0 ?? a,speed,diffusion,stationary,
      nodes ? nodes-1 : 0,bending,!!targets && !initial);
    if (size === -5) throw Error(tr('wasm.tooFewNodes'));
    if (size === -4) throw Error(tr('wasm.collocation'));
    if (size === -3) throw Error(tr('wasm.equation'));
    if (size === -2) throw Error(tr('wasm.stepLimit'));
    if (size <= 0) throw Error(tr('wasm.divergent'));
    if (endpointOnly) return conditions.slice(0,order);
    const samples = table.slice(0,size);
    // Adaptive diffusion rows start with a time stamp, even for u = 0.
    const zeroSolution = grid && size > 3+(nx+1)*(nt+1) &&
      !samples.subarray(3).some((value,i) => i%(nx+2) !== 0 && value !== 0);
    return { samples, grid, spectral:!!nodes, time: -1, cornerMismatch, zeroSolution };
  };
  evaluate.approximate = (code, a, b, axis, op, parameter, center) => {
    select(code);
    const count = wasm.approximate(a,b,op,parameter,center,axis === 'y');
    if (wasm.exhausted()) throw Error(tr('wasm.approxLimit'));
    if (count === -2) throw Error(tr('wasm.taylor'));
    if (count === -3) throw Error(tr('wasm.pade'));
    if (count === -4) throw Error(tr('wasm.overflow'));
    if (count <= 0) throw Error(tr('wasm.interval'));
    return { coefficients: new Float64Array(wasm.memory.buffer,wasm.fitCoefficients(),count).slice(), rms: wasm.fitRms() };
  };
  return {
    evaluate,
    integrationCount: wasm.integrationCount,
    preview(code, { complex = false, imaginary = false, second = false, offset = 0,
      x = 0, y = 0, z = 0 } = {}) {
      select(code, complex);
      const pointer = wasm.preview(x, y, z, complex, imaginary, second, offset);
      if (!pointer) return;
      // Trace layout in quadrature.hpp. Copy the populated section only.
      const data = new Float64Array(wasm.memory.buffer, pointer, 8 + 2*257 + 512*32);
      const [a,b,origin,direction,count,first,last,shifted] = data;
      return { a,b,origin,direction,count,first,last,shifted,
        curve: data.slice(8,265), coordinates: data.slice(265,522),
        pieces: data.slice(522,522+32*(last-first)) };
    },
    evaluateComplex(code, x = 0, y = 0) {
      select(code, true);
      const [re, im] = new Float64Array(wasm.memory.buffer, wasm.evaluateComplex(x, y), 2);
      return { re, im };
    },
    surface(code, radius, implicit = false, complex = false, realImag = false, axes = {}) {
      if (realImag) complex = true;
      if (complex && implicit) throw new RangeError(tr('wasm.complex'));
      select(code, complex);
      const { radii = [radius, radius, radius], logs = [false, false, false] } = axes;
      const centers = axes.centers ?? [0, 0, complex && !realImag && !logs[2] ? radii[2] : 0];
      const count = wasm.surface(...radii, ...logs, implicit, complex, realImag, ...centers);
      if (count < 0 || wasm.exhausted())
        throw new RangeError(tr('wasm.surfaceLimit'));
      return {
        vertices: new Float32Array(wasm.memory.buffer, wasm.vertices(), wasm.vertexCount() * 6).slice(),
        indices: new Uint32Array(wasm.memory.buffer, wasm.indices(), count).slice(),
        [realImag ? 'imaginary' : 'angles']: complex ?
          new Float64Array(wasm.memory.buffer, wasm.colorValues(), wasm.vertexCount()).slice() : undefined,
      };
    },
    evaluatePlane(code, view, implicit, u, v = 0) {
      select(code, !!view.component);
      return wasm.evaluatePlane(u,v,view.axis ?? 3,view.fixed ?? 0,view.component ?? 0,implicit);
    },
    intercepts(code, view, implicit = false) {
      select(code);
      const n = wasm.intercepts(view.width, view.height, view.sx, view.sy, view.ox, view.oy,
        view.logX, view.logY, implicit);
      return new Float64Array(wasm.memory.buffer, wasm.hits(), 4*n).slice();
    },
    // The returned view is valid up to the next call to sample().
    sample(code, view, implicit = false) {
      select(code, !!view.component);
      const n = wasm.samplePlane(view.width, view.height, view.sx ?? view.scale, view.sy ?? view.scale,
        view.ox, view.oy, view.logX, view.logY, view.axis ?? 3,view.fixed ?? 0,view.component ?? 0,implicit);
      if (wasm.exhausted()) throw new RangeError(tr('wasm.graphLimit'));
      return output.subarray(0, n * 4);
    },
  };
}
