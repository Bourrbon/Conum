import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createKernel } from '../Engine/wasm.mjs';
import { compile, solveRows, normalize, draftFormula } from '../Numerical Methods/expression.mjs';
import { projection, pickSurface, rasterize, phaseColor, imaginaryColor } from '../Engine/surfaces.mjs';
import { gridStep, formatNumber, axisTicks, formatAxis } from '../Engine/grid.mjs';
import { styledSegments } from '../Engine/renderer.mjs';

const kernel = await createKernel(readFileSync(new URL('../Engine/kernel.wasm', import.meta.url)));
const view = { width: 900, height: 630, scale: 60, ox: 450, oy: 315 };
const value = (source, x = 0) => kernel.evaluate(compile(source), x);
const sample = (source, options) => kernel.sample(compile(source), { ...view, ...options });

test('orbiting keeps the projected scale and center fixed and fits the measured mesh extent', () => {
  for (const [width,height] of [[1200,650],[360,720]]) {
    for (const mode of [{},{complex:true},{complex:true,realImag:true}]) {
      const viewport = { width, height, ...mode };
      const orbit = { zoom: 2, focus: [1,-2,.5] };
      // A mesh reaching the upper corners passes its full radius to projection.
      const top = Math.sqrt(3);
      const start = projection(viewport, { ...orbit, yaw: .65, pitch: .78 }, top);
      for (const yaw of [0, Math.PI/4, 2.4, -1.5]) {
        for (const pitch of [-1.56, 0, Math.atan(Math.SQRT2), 1.56]) {
          const v = projection(viewport, { ...orbit, yaw, pitch }, top);
          assert.equal(v.scale, start.scale);
          assert.deepEqual(v.xy(0,0,0), start.xy(0,0,0));
          assert.deepEqual(v.centers, start.centers);
          for (const x of [-1,1]) for (const y of [-1,1]) for (const z of [-1,1]) {
            const [px,py] = v.xy(x,y,z);
            assert.ok(px>=0 && px<=width && py>=0 && py<=height);
          }
        }
      }
    }
  }
});

test('patterns follow path length across segments and restart at discontinuities', () => {
  const data = Float32Array.of(0,0,3,4, 3,4,12,16, 40,0,45,0);
  assert.equal(styledSegments(data, { lineType: 'solid' }), data);
  const dashed = styledSegments(data, { lineType: 'dashed', width: 2 });
  assert.deepEqual(dashed, Float32Array.of(0,0,3,4, 3,4,6,8, 10.8,14.4,12,16, 40,0,45,0));
  const dots = styledSegments([0,0,30,0], { lineType: 'dotted', width: 2 });
  assert.equal(dots.length, 5 * 4);
  for (let i = 0; i < dots.length; i += 4) assert.ok(Math.abs(dots[i+2] - dots[i] - .02) < .001);
});

test('implicit paths retain gaps through reversed edges and closed contours', () => {
  const data = Float32Array.of(0,0,5,0, 15,0,10,0, 5,0,10,0, 15,0,20,0);
  const style = { lineType: 'dashed', width: 2, implicit: true };
  assert.deepEqual(styledSegments(data, style), Float32Array.of(0,0,5,0, 5,0,10,0, 18,0,20,0));
  const square = Float32Array.of(0,0,5,0, 5,5,0,5, 5,0,5,5, 0,0,0,5);
  assert.deepEqual(styledSegments(square, style), Float32Array.of(0,0,5,0, 5,0,5,5, 0,2,0,0));
});

test('unary signs, right-associative powers, products and decimal comma', () => {
  for (const [source, x, result] of [
    ['y = 2sin(x)', Math.PI/2, 2], ['f(x) = 0,25х² − 2', 4, 2],
    ['−0.5x + 1', -3, 2.5], ['-x^2', -2, -4], ['2^-2', 1, .25],
    ['(x + 1)(x - 1)', 4, 15], ['2^3^2', 0, 512], ['1e-3x', 20, .02],
    ['x/2*3', 4, 6], ['2πx', .5, Math.PI], ['xx', -3, 9], ['2(x^2+1)', 3, 20],
    ['3÷2×4', 0, 6], ['x**2', 3, 9], ['sin x^2', 2, Math.sin(4)],
    ['xsin(x)', Math.PI/2, Math.PI/2], ['2xlog2(x)', 4, 16],
    ['log2(8)+log(100)+ln(e)', 0, 6], ['√(x)', 16, 4], ['tg(π/4)', 0, 1],
  ]) assert.ok(Math.abs(value(source, x) - result) < 1e-12, source);
});

test('each supported numeric instruction agrees with Math', () => {
  for (const name of ['sin','cos','tan','sqrt','abs','exp','asin','acos','atan','floor',
    'ceil','round','sign','sinh','cosh','tanh','asinh','acosh','atanh','log2','ln','log','cot']) {
    const fn = ({log: Math.log10, ln: Math.log, cot: x => 1/Math.tan(x)})[name] || Math[name];
    for (const x of [-2,-.5,.4,1,3.8]) {
      const expected = fn(x), result = value(name + '(x)', x);
      assert.ok(result === expected || (Number.isNaN(result) && Number.isNaN(expected)), name);
    }
  }
});

test('invalid input produces a controlled error', () => {
  for (const text of ['','1..2','2 3','1+','x)','(x','sin()','x==5','z','y=', 'x%3',
    'window.alert(1)','constructor','a(x) = x;','1e999','x+'.repeat(256)+'1','x'.repeat(300)])
    assert.throws(() => compile(text), Error, text);
});

test('rejects malformed bytecode and can reselect the previous expression', () => {
  const valid = compile('x+1');
  for (const invalid of [
    [], [1], [1,0,1,0], [1,0,2,0], [7,0], [-1,0], [0.5,0],
    [NaN,0], [Infinity,0], [29,0], Array(514).fill(0),
  ]) {
    assert.equal(kernel.evaluate(valid, 2), 3);
    assert.throws(() => kernel.evaluate(new Float64Array(invalid), 2), RangeError);
    assert.equal(kernel.evaluate(valid, 2), 3);
  }
  const full = new Float64Array(256 * 2);
  full[0] = 1;
  for (let i=2; i<full.length; i+=2) full[i] = 7; // x, then 255 negations
  assert.equal(kernel.evaluate(full, 2), -2);
});

const solve = (...sources) => solveRows(sources, kernel.evaluate);

test('Fourier constant detects factorial poles even for open quadrature rules', () => {
  const rows = ['f_1=x!', 'a=-1', 'b=1', 'a_0=2/(b-a) int(f_1;a;b)'];
  for (const method of ['midpoint','trapezoid','simpson','kronrod']) {
    const result = solveRows(rows, kernel.evaluate, [,,, { integrals:[{method}] }])[3];
    assert.match(result.error,/расходится.*полюс при x = −1/);
    assert.equal(result.zeroBound,'a');
  }
  rows[1] = 'a=0';
  near(solve(...rows)[3].value, 1.84549190136126);
  assert.match(solve('int(gamma(x);1;-1)')[0].error,/полюс при x = 0/);
  assert.equal(solve('int(x!;-1;-1)')[0].value,0);
  near(solve('int((x+1)*x!;-1;0)')[0].value, .92274595068063);
});
const spatial = (...sources) => solveRows(sources, kernel.evaluate, [], true);
const complex = (...sources) => solveRows(sources, kernel.evaluateComplex, [], 'complex');

test('pointwise extrema support named curves, nesting and both separator styles', () => {
  const [hi,lo] = solve('y=max(f_1, f_2, 1)', 'g=min(f_1; f_2; -1)', 'f_1=x', 'f_2=-x');
  for (const x of [-3,-.25,0,1,4]) {
    assert.equal(kernel.evaluate(hi.code,x), Math.max(x,-x,1));
    assert.equal(kernel.evaluate(lo.code,x), Math.min(x,-x,-1));
  }
  assert.ok(kernel.sample(hi.code,view).length);
  assert.equal(value('3+2max(min(x, 2), -1)^2', 4),11);
  assert.equal(value('min(2,5; 3,5; max(1,2,3))'),2.5);
  assert.equal(value('sum(max(n, 2); n; 1; 3)'),7);
  assert.ok(Math.abs(value('int(max(x,-x), -1, 1)')-1)<1e-10);
  assert.ok(Number.isNaN(value('min(3, sqrt(-1), 0)')));
  for (const bad of ['max()', 'min(x)', 'max(x,)', 'min(,x)', 'min(1,,2)']) assert.throws(()=>compile(bad));
  for (const item of complex('max(z,1)', 'min(2,3)')) assert.match(item.error, /только в 2D/);
  assert.throws(()=>kernel.evaluateComplex(compile('min(1,2)')), RangeError);
  for (const count of [NaN,0,1,1.5,3]) assert.throws(()=>kernel.evaluate(Float64Array.of(0,1,0,2,52,count)), RangeError);
});

test('pointwise extrema in surfaces, implicit equations, and derivatives', () => {
  const [surface, field, dx] = spatial('z=max(z_1,z_2,-1)', 'max(abs(x),abs(y),abs(z))=1',
    'z=diff(min(z_1,z_2);x)', 'z_1=x+y', 'z_2=y-x');
  assert.equal(surface.kind,'explicit');
  assert.equal(field.kind,'implicit');
  for (const x of [-2,1]) {
    assert.equal(kernel.evaluate(surface.code,x,3),3+Math.abs(x));
    assert.equal(kernel.evaluate(dx.code,x,3),-Math.sign(x));
  }
  assert.equal(kernel.evaluate(field.code,.5,0,-1),0);
  assert.ok(kernel.surface(surface.code,4).indices.length);
  assert.ok(kernel.surface(field.code,3,true).indices.length);
  assert.equal(value('diff(max(1,x,-x);x;0)'),0);
  assert.ok(Number.isNaN(value('diff(max(x,-x);x;0)')));
  assert.equal(value('diffn(max(x^2,0);x;2;0)'),2);
  assert.equal(value('diffn(min(x^2,0);x;2;0)'),0);
  assert.ok(Number.isNaN(value('diffn(min(x^3,-x^3);x;3;0)')));
});

test('arithmetic and geometric means of named functions, numbers and surfaces', () => {
  const [a,g] = solve('y=avg(f_1,f_2,0)', 'y=geom_mean(f_1; f_2)', 'f_1=x^2', 'f_2=4');
  for (const x of [-3,-1,0,2]) {
    near(kernel.evaluate(a.code,x),(x*x+4)/3);
    near(kernel.evaluate(g.code,x),2*Math.abs(x));
  }
  assert.ok(kernel.sample(a.code,view).length && kernel.sample(g.code,view).length);
  const [surface, field] = spatial('z=avg(z_1,z_2,geom_mean(z_1,z_2))',
    'avg(x,y,z)=1','z_1=x^2','z_2=y^2');
  near(kernel.evaluate(surface.code,-2,3),19/3);
  assert.ok(kernel.surface(surface.code,4).indices.length);
  assert.equal(field.kind,'implicit');
  assert.equal(kernel.evaluate(field.code,0,1,2),0);
  near(value('avg(2,5; 3,5; max(1,2))'),8/3);
  near(value('geom_mean(1,8,27)'),6);
  near(value('geom_mean(2,avg(6,10))^2'),16);
  near(value('sum(avg(n,2);n;1;3)'),6);
  near(value('int(geom_mean(x^2,4);x;0;1)'),1);
  near(value('diff(avg(x^2,x,0);x;2)'),5/3);
  near(value('diff(geom_mean(x,2);x;2)'),.5);
  near(value('diffn(avg(x^2,x^3);x;2;2)'),7);
  near(value('diffn(geom_mean(x,2);x;2;2)'),-.125);
});

test('named vectors compile to the same pointwise operations as explicit arguments', () => {
  for (const op of ['min','max','avg','geom_mean']) {
    const [curve, direct, vector, point] = solve('y='+op+'(v_1)', 'y='+op+'(f_1, f_2)',
      'v_1 = {f_1, f_2}', op+'(v_1(3))', 'f_1=x^2', 'f_2(x)=x+1');
    assert.equal(vector.kind,'vector');
    assert.equal(vector.size,2);
    assert.equal(vector.code,undefined);
    assert.deepEqual(curve.code,direct.code);
    near(point.value,kernel.evaluate(direct.code,3));
    assert.ok(kernel.sample(curve.code,view).length);
  }
  const [mean, derivative, integral] = solve('g=avg(v, 0)', 'diff(g;x;2)', 'int(avg(v);0;1)',
    'v={x^2, f}', 'f=a*x', 'a=4');
  near(kernel.evaluate(mean.code,2),4);
  near(derivative.value,8/3);
  near(integral.value,7/6);
});

test('vectors preserve nesting, repeated terms, separators and both surface axes', () => {
  const [surface,dy,at] = spatial('z=max(v_1)', 'z=diff(avg(v_1);y)', 'avg(v_1(2;3))',
    'v_1={z_1, z_2}', 'z_1=x^2', 'z_2=y^2');
  near(kernel.evaluate(surface.code,2,3),9);
  near(kernel.evaluate(dy.code,2,3),3);
  near(at.value,6.5);
  assert.ok(kernel.surface(surface.code,4).indices.length);
  const [mixed] = solve('avg(v_2,v_1,0)', 'v_2={v_1, max(1,2)}', 'v_1={1,5; 3,5}');
  near(mixed.value,2);
  near(value('avg({1,3}, {5,7}, 9)'),5);
  near(value('sum(max({n, 2});n;1;3)'),7);
  near(value('int(avg({x, 2}), 0, 1)'),1.25);
  const offsets = [], text = normalize('v_{1}={f₁, f_2,',offsets);
  const draft = draftFormula(text,offsets,new Map());
  assert.equal(draft.text,'v_1={f_1; f_2;□}');
  assert.equal(draft.formula[2].args.length,3);
});

test('vectors require valid definitions and a reduction in scalar contexts', () => {
  for (const bad of ['v={}', 'v={x,}', 'v={,x}', 'v={x,2)', 'v={x,2', 'y={x,1}', 'min({x})'])
    assert.equal(solve(bad)[0].kind,'error',bad);
  for (const bad of ['sin(v)', 'v+1', 'max(v^2,0)', 'approx(v;0;1)', 'v'])
    assert.match(solve(bad,'v={x,1}')[0].error,/вектор/);
  assert.match(solve('v={w,x}', 'w={v,1}')[0].error,/Циклическая/);
  assert.match(solve('v={x,1}', 'v=2')[0].error,/несколько раз/);
  assert.deepEqual(solve('max(v)', 'v={x,a}')[0].missing,['a']);
  assert.match(complex('v={z,1}')[0].error,/только в 2D/);
  const large = ['v_0={1,2}', ...Array.from({length:8},(_,i) => 'v_'+(i+1)+'={v_'+i+',v_'+i+'}')];
  assert.match(solve(...large).at(-1).error,/слишком длинное/);
});

test('linear algebra supports named arrays, sliders, scalar graphs and vector reductions', () => {
  const [u,v,w,dot,length,dir,scaled,curve,average] = solve('u={a,4}', 'v=[1,-1]',
    'w=2u-v', 'dot(u,v)', 'norm(u)', 'unit(u)', 'u/2', 'y=x*norm(u)', 'avg(w)', 'a=3');
  assert.deepEqual(u.data,[3,4]);
  assert.deepEqual(v.data,[1,-1]);
  assert.deepEqual(w.data,[5,9]);
  assert.equal(dot.value,-1);
  assert.equal(length.value,5);
  assert.deepEqual(dir.data,[.6,.8]);
  assert.deepEqual(scaled.data,[1.5,2]);
  assert.equal(kernel.evaluate(curve.code,2),10);
  assert.equal(average.value,7);
  assert.equal(solve('u*v','u={3,4}','v={1,-1}')[0].value,-1);
  assert.equal(solve('|{3,4}|')[0].value,5);
  assert.deepEqual(solve('cross({1,0,0},{0,1,0})')[0].data,[0,0,1]);
  assert.deepEqual(solve('v={2,5; 3,5}')[0].data,[2.5,3.5]);
  assert.equal(value('dot({1,2},{3,4})'),11);
});

test('matrix arithmetic, inverse, determinant, rank, transpose and linear systems', () => {
  const [rotated,row,det,inv,power,trace,identity,answer,rank,trans,rect,product] = solve(
    'A*v','v*A','det(A)','inv(A)','A^(-2)','trace(A)','A*inv(A)','solve(A,v)',
    'rank(B)','transpose(B)','B*{1,1,1}','B*transpose(B)',
    'v={3,2}', 'A={{0,-1},{1,0}}','B=[[1,2,3],[2,4,6]]');
  assert.deepEqual(rotated.data,[-2,3]);
  assert.deepEqual(row.data,[2,-3]);
  assert.equal(det.value,1);
  assert.equal(inv.kind,'matrix');
  assert.equal(inv.data[0][1],1);
  assert.deepEqual(power.data,[[-1,0],[0,-1]]);
  assert.equal(trace.value,0);
  assert.deepEqual(identity.data,[[1,0],[0,1]]);
  assert.deepEqual(answer.data,[2,-3]);
  assert.equal(rank.value,1);
  assert.deepEqual(trans.data,[[1,2],[2,4],[3,6]]);
  assert.deepEqual(rect.data,[6,12]);
  assert.deepEqual(product.data,[[14,28],[28,56]]);
  const [v,square,area] = spatial('solve(A,A*b)','2*A-A+A^0','det(A)',
    'A={{1,2,0},{2,1,1},{0,3,2}}','b={1,2,3}');
  assert.equal(v.data.length,3);
  v.data.forEach((x,i) => near(x,i+1));
  assert.deepEqual(square.data,[[2,2,0],[2,2,1],[0,3,3]]);
  near(area.value,-9);
});

test('matrix exponential and positive scalar powers compose with ordinary algebra', () => {
  const [exp, power, rotated, inverse, square, jordan, half, one] = solve(
    'R=exp(t*A)', 'e^(t*A)', 'R*{3,2}', 'exp(-t*A)*R', 'A^2',
    'b^{{1,1},{0,1}}', '(1/2)^{{-1,0},{0,3}}', '1^A',
    'A={{0,-1},{1,0}}', 't=pi/2', 'b=2');
  assert.equal(exp.kind, 'matrix');
  assert.deepEqual(exp.data,power.data);
  near(rotated.data[0],-2);
  near(rotated.data[1],3);
  assert.deepEqual(inverse.data.map(row => row.length),[2,2]);
  inverse.data.forEach((row,i) => row.forEach((v,j) => near(v,Number(i===j))));
  assert.deepEqual(square.data,[[-1,0],[0,-1]]);
  near(jordan.data[0][0],2);
  near(jordan.data[0][1],2*Math.LN2);
  near(half.data[0][0],2);
  near(half.data[1][1],.125);
  assert.deepEqual(one.data,[[1,0],[0,1]]);
  const [nil,zero,area] = spatial('exp(A)','exp(0*A)','det(exp(A))','A={{0,2,0},{0,0,3},{0,0,0}}');
  assert.deepEqual(nil.data,[[1,2,3],[0,1,3],[0,0,1]]);
  assert.deepEqual(zero.data,[[1,0,0],[0,1,0],[0,0,1]]);
  near(area.value,1);
  near(value('exp(1)'),Math.E);
  near(value('trace(exp({{1}}))'),Math.E);
});

test('matrix Taylor scaling handles large rotations, decay and very different magnitudes', () => {
  const [rotation, decay, mixed, triangular] = solve('exp({{0,-1000},{1000,0}})',
    'exp({{700,0},{0,-700}})', 'exp({{-1e20,0},{0,1}})', 'exp({{1,1e20},{0,1}})');
  near(rotation.data[0][0],Math.cos(1000));
  near(rotation.data[1][0],Math.sin(1000));
  near(decay.data[0][0]/Math.exp(700),1);
  near(decay.data[1][1]/Math.exp(-700),1);
  assert.equal(mixed.data[0][0],0);
  near(mixed.data[1][1],Math.E);
  near(triangular.data[0][1]/1e20,Math.E);
});

test('matrix exponential rejects invalid dimensions, bases and overflow', () => {
  for (const bad of ['exp({1,2})','exp({{1,2}})','2^{{1,2}}','e^{1,2}'])
    assert.match(solve(bad)[0].error,/квадратная матрица/);
  for (const base of ['0','(-2)']) assert.match(solve(base+'^{{1}}')[0].error,/положительным/);
  assert.match(solve('exp({{1000}})')[0].error,/диапазона/);
});

test('linear algebra rejects inconsistent shapes and singular or undefined operations', () => {
  for (const bad of ['{{1,2},{3}}', 'det({1,2})', 'det({{1,2}})', 'inv(A)', 'solve(A,v)',
    'cross(v,v)','dot(v,{1})','unit({0,0})','v+2','v/0','v+{1}', 'A*v+1','A^0.5',
    'A*{1,2,3}','A+v','sin(A)','solve(A)','rank(2)','norm()','trace(A,A)']) {
    const [r] = solve(bad,'A={{1,2},{2,4}}','v={1,2}');
    assert.equal(r.kind,'error',bad);
    assert.doesNotMatch(r.error,/undefined|not a function|Cannot/);
  }
  assert.equal(solve('det({{1,2},{2,4}})')[0].value,0);
  assert.match(solve('inv({{1,2,3},{4,5,6},{7,8,9}})')[0].error,/вырождена/);
  assert.equal(solve('det({{1e-20,0},{0,1}})')[0].value,1e-20);
  assert.match(complex('det({{1,2},{3,4}})')[0].error,/только в 2D/);
});

test('means handle extreme scales, domain errors and malformed calls', () => {
  assert.equal(value('avg(1e20,1,-1e20)'),1/3);
  assert.equal(value('avg(1e308,1e308,1e308)'),1e308);
  near(value('geom_mean(1e300,1e-300)'),1);
  near(value('geom_mean(1e-300,1e-302,1e-301)')/1e-301,1);
  near(value('geom_mean(1e300,1e302,1e301)')/1e301,1);
  assert.equal(value('geom_mean(0,4,0)'),0);
  for (const s of ['geom_mean(-1,-1)','geom_mean(0,-1)','avg(1,sqrt(-1))','geom_mean(0,1/0)'])
    assert.ok(Number.isNaN(value(s)),s);
  for (const name of ['avg','geom_mean']) {
    for (const args of ['', 'x', 'x,', ',1']) assert.throws(()=>compile(name+'('+args+')'));
    assert.match(complex(name+'(1,z)')[0].error,/только в 2D/);
    assert.throws(()=>kernel.evaluateComplex(compile(name+'(1,2)')),RangeError);
  }
});

test('least squares reproduces polynomials, clips to the interval and supports calculus', () => {
  const [p,at,first,second,area] = solve('p=approx(f; a; b)', 'p(1.5)', "p'(1)",
    "p''(1)", 'int(p;0;2)', 'f=x^3-2x+1','a=0','b=2');
  assert.equal(p.kind,'explicit');
  assert.ok(p.fits[0].rms < 1e-14);
  for (const x of [0,.001,.1,.25,.5,1,1.3,1.75,2]) near(kernel.evaluate(p.code,x),x**3-2*x+1);
  for (const x of [-.01,2.01]) assert.ok(Number.isNaN(kernel.evaluate(p.code,x)));
  near(at.value,1.375);
  near(first.value,1);
  near(second.value,6);
  near(area.value,2);
  assert.ok(kernel.sample(p.code,view).length);
  const compiled = compile('approx(sin(x), -pi, pi)',[],kernel.evaluate);
  near(kernel.evaluate(compiled,0),0);
  for (const degree of [0,1,2,3,7,12,16]) {
    const [curve] = solveRows(['approx((x-1000)^'+degree+';999;1001)'],kernel.evaluate,
      [{approximations:[{method:'leastSquares',degree}]}]);
    for (const x of [-1,-.9,0,.4,.7,1])
      near(kernel.evaluate(curve.code,1000+x),x**degree,2e-12);
  }
});

test('least squares minimizes discrete residuals and updates only changed fits', () => {
  const cache = [], settings = {cache,approximations:[{method:'leastSquares',degree:1}]};
  const fit = (a,b) => solveRows(['approx(a*x^2;-b;b)','a='+a,'b='+b],kernel.evaluate,[settings])[0];
  const p = fit(1,1);
  near(kernel.evaluate(p.code,.3),129/384);
  let sum = 0, slope = 0, sq = 0;
  for (let j=0; j<=256; ++j) {
    const x = j/128-1, r = kernel.evaluate(p.code,x)-x*x;
    sum+=r; slope+=x*r; sq+=r*r;
  }
  near(sum,0); near(slope,0); near(p.fits[0].rms,Math.sqrt(sq/257));
  assert.equal(fit(1,1).fits[0],p.fits[0]);
  near(kernel.evaluate(fit(3,1).code,0),3*129/384);
  near(kernel.evaluate(fit(3,2).code,0),12*129/384);
  settings.approximations[0].degree=2;
  near(kernel.evaluate(fit(3,2).code,.5),.75);
  const [two] = solveRows(['approx(x^2;-1;1)+approx(x^2;-1;1)'],kernel.evaluate,
    [{approximations:[{method:'leastSquares',degree:0},{method:'leastSquares',degree:2}]}]);
  near(kernel.evaluate(two.code,.5),129/384+.25);
  const [surface] = spatial('z=x+approx(y^2; -1; 1)');
  near(kernel.evaluate(surface.code,2,.5),2.25);
  assert.ok(kernel.surface(surface.code,3).indices.length);
});

test('approx rejects invalid bounds, sampled poles, multiple axes, and bad programs', () => {
  for (const s of ['approx(x;0;0)','approx(x;1;0)','approx(x;x;1)','approx(x;1)',
    'approx(x;0;1;2)','approx(ln(x);0;1)','approx(1/x;-1;1)','approx(x*y;0;1)'])
    assert.equal(solve(s)[0].kind,'error',s);
  assert.equal(complex('approx(z;0;1)')[0].kind,'error');
  assert.equal(spatial('approx(x+y;0;1)')[0].kind,'error');
  for (const degree of [-1,1.5,17]) {
    const [row] = solveRows(['approx(x;0;1)'],kernel.evaluate,[{approximations:[{method:'leastSquares',degree}]}]);
    assert.equal(row.kind,'error');
    assert.throws(()=>kernel.evaluate(Float64Array.of(1,0,0,0,0,1,0,2,56,degree)),RangeError);
  }
  assert.throws(()=>kernel.evaluate(Float64Array.of(1,0,0,0,0,1,56,0)),RangeError);
  assert.throws(()=>kernel.evaluateComplex(Float64Array.of(1,0,0,0,0,1,0,2,56,0)),RangeError);
});

function model(source, method, settings = {}, bounds = '-1;1') {
  const [p,d,h,area] = solveRows(['p=approx(f;'+bounds+')',
    "p'(.25)","p''(.25)",'int(p;0;0.5)','f='+source],kernel.evaluate,
    [{approximations:[{method,...settings}]}]);
  return { p,d,h,area,at:x=>kernel.evaluate(p.code,x) };
}

test('Taylor coefficients use the selected center and update on parameter changes', () => {
  const {p,at,d,h,area} = model('exp(x)','taylor',{degree:2,center:'0'});
  near(at(.5),1+.5+.125);
  near(d.value,1.25); near(h.value,1);
  near(area.value,.5+.125+1/48);
  assert.ok(Number.isNaN(at(1.1)));
  near(model('exp(x)','taylor',{degree:1,center:'0,5'}).at(0),.5*Math.exp(.5));
  near(model('exp(x)','taylor',{degree:0},'0;2').at(0),Math.E);
  near(model('sin(x)','taylor',{degree:32}).at(1),Math.sin(1));
  assert.match(model('abs(x)','taylor').p.error,/Тейлора/);
  assert.match(model('x','taylor',{center:2}).p.error,/центр/);
  assert.ok(p.fits[0].rms>0);
});

test('Fourier series on shifted intervals projects the requested harmonics', () => {
  const {at,d,h} = model('3+sin(pi*x)+2cos(3pi*x)','fourier',{degree:3},'0;2');
  for (const x of [0,.25,.7,1.25,2]) near(at(x),3+Math.sin(Math.PI*x)+2*Math.cos(3*Math.PI*x));
  near(d.value, Math.PI*Math.cos(Math.PI*.25)-6*Math.PI*Math.sin(3*Math.PI*.25));
  near(h.value, -(Math.PI**2) * Math.sin(Math.PI*.25)-18*Math.PI**2 * Math.cos(3*Math.PI*.25),1e-10);
  near(model('x','fourier',{degree:0},'0;2').at(0),1);
  near(model('cos(2pi*x)','fourier',{degree:1}).at(0),0);
  assert.ok(model('cos(pi*x)','fourier',{degree:32}).p.fits[0].rms<1e-12);
});

test('natural cubic splines interpolate every knot with zero endpoint curvature', () => {
  for (const degree of [1,3,8,32]) {
    const {at,p} = model('exp(x)','spline',{degree});
    for (let j=0;j<=degree;++j) near(at(-1+2*j/degree),Math.exp(-1+2*j/degree));
    assert.ok(kernel.sample(p.code,view).length);
  }
  const rows = solveRows(['p=approx(x^2;-1;1)',"p''(-1)","p''(1)","p'(0)","p''(0)","p(.5)"],
    kernel.evaluate,[{approximations:[{method:'spline',degree:2}]}]);
  [0,0,0,3,.3125].forEach((v,i)=>near(rows[i+1].value,v));
});

test('Pade approximants handle exact rational functions, inconsistent systems and poles', () => {
  const {at,p,d,h} = model('1/(1+x^2)','pade',{degree:0,denominator:2});
  for (const x of [-1,.3,1]) near(at(x),1/(1+x*x));
  near(d.value,-.5/1.0625**2); near(h.value,(6*.25**2-2)/1.0625**3);
  near(p.fits[0].rms,0);
  near(model('1/(1+x^2)','pade').at(.75),.64);
  near(model('exp(x)','pade',{degree:1,denominator:1,center:0}).at(.5),5/3);
  assert.match(model('cos(x)','pade',{degree:1,denominator:1}).p.error,/Паде/);
  const pole = model('exp(x)','pade',{degree:1,denominator:1,center:0},'-4;4');
  assert.ok(Number.isNaN(pole.at(2)));
  assert.ok(!Number.isFinite(pole.p.fits[0].rms));
});

test('different models use independent settings in 3D and invalidate the fit cache', () => {
  const cache = [], opts = [{cache,approximations:[]}];
  for (const method of ['leastSquares','taylor','spline','fourier','pade']) {
    opts[0].approximations[0] = {method};
    const [curve] = solveRows(['z=x+approx(sin(y);-1;1)'],kernel.evaluate,opts,true);
    assert.equal(curve.fits[0].method,method);
    near(kernel.evaluate(curve.code,2,0),2);
    assert.ok(kernel.surface(curve.code,3).indices.length);
  }
  for (const [op,arg] of [[57,33],[58,33],[59,0],[59,33],[60,0],[60,9],[60,145]])
    assert.throws(()=>kernel.evaluate(Float64Array.of(1,0,0,0,0,1,0,1,op,arg)),RangeError);
});

test('inverse and hyperbolic functions, aliases, domains and calculus', () => {
  for (const [source, expected] of [
    ['arcsin(.5)',Math.PI/6], ['arccos(.5)',Math.PI/3], ['arctg(1)',Math.PI/4],
    ['arcctg(-1)',3*Math.PI/4], ['acot(0)',Math.PI/2], ['arccot(1)',Math.PI/4],
    ['2sh(1)ch(1)',Math.sinh(2)], ['th(1)cth(1)',1], ['arsh(sh 2)',2],
    ['arch(ch(2))',2], ['arth(th(1))',1], ['arcth(cth(1))',1],
    ['arcsinh(1)',Math.asinh(1)], ['arcosh(2)',Math.acosh(2)],
    ['arctanh(.2)',Math.atanh(.2)], ['arcoth(-2)',Math.atanh(-.5)],
    ['arcsec(-2)',2*Math.PI/3], ['arccsc(2)',Math.PI/6],
    ['diff(acot(2x))',-2/5], ['diff(asinh(2x))',2/Math.sqrt(5)],
    ['diff(acosh(2x))',2/Math.sqrt(3)], ['diff(atanh(x/2))',2/3],
    ['diff(acoth(2x))',-2/3], ['diff(coth(x))',-1/Math.sinh(1)**2],
    ['int(sech(x)^2;0;1)',Math.tanh(1)], ['int(asinh(x);-1;1)',0],
  ]) near(value(source,1), expected);
  for (const source of ['acosh(.5)','atanh(1)','atanh(-2)','acoth(.5)','acoth(0)','coth(0)',
                        'asec(0)','acsc(.5)','asech(-1)','acsch(0)','diff(acosh(x);1)'])
    assert.equal(solve(source)[0].kind,'error',source);
  const [surface] = spatial('z=asinh(x)+acosh(y)');
  near(kernel.evaluate(surface.code,1,2),Math.asinh(1)+Math.acosh(2));
  const [,,product] = solve('c=2','h=3','chx');
  near(kernel.evaluate(product.code,2),12);
});

test('complex trig inverses and derivatives compose on both sides of the cuts', () => {
  for (const name of ['sin','cos','tan','cot','sec','csc','sinh','cosh','tanh','coth','sech','csch']) {
    const source = name+'(a'+name+'(z))';
    const [f,d] = complex(source,'diff('+source+';z)');
    for (const x of [-1.4,.4]) for (const y of [-.6,.6]) {
      const z = kernel.evaluateComplex(f.code,x,y);
      near(z.re,x); near(z.im,y);
      const slope = kernel.evaluateComplex(d.code,x,y);
      near(slope.re,1); near(slope.im,0);
    }
  }
  for (const [source, re, im] of [
    ['asin(1e200)',Math.PI/2,Math.acosh(1e200)],
    ['asin(-2)',-Math.PI/2,Math.acosh(2)],
    ['asin(2-1e-14i)',Math.PI/2,-Math.acosh(2)],
    ['asinh(2i)',Math.acosh(2),Math.PI/2],
    ['asinh(-1e-14+2i)',-Math.acosh(2),Math.PI/2],
    ['acosh(-2)',Math.acosh(2),Math.PI], ['acosh(0)',0,Math.PI/2],
    ['asinh(i)',0,Math.PI/2], ['atanh(i)',0,Math.PI/4], ['acot(-1)',3*Math.PI/4,0],
    ['atanh(2)',Math.atanh(.5),Math.PI/2], ['atanh(2-1e-12i)',Math.atanh(.5),-Math.PI/2],
    ['acoth(2)',Math.atanh(.5),0],
  ]) {
    const [row] = complex(source);
    near(row.value.re ?? row.value,re);
    near(row.value.im ?? 0,im);
  }
  for (const source of ['atanh(1)','acoth(-1)','coth(0)','acot(i)'])
    assert.equal(complex(source)[0].kind,'error',source);
});

test('postfix factorial, Γ and ordinary function syntax share the same continuation', () => {
  for (const [source, expected] of [
    ['0!',1], ['5!',120], ['Γ(5)',24], ['gamma(6)',120], ['fact(5)',120], ['factorial(5)',120],
    ['-3!',-6], ['2^3!',64], ['3!^2',36], ['(2^3)!',40320], ['(3!)!',720],
    ['2x!x',36], ['(x+1)!',24], ['sin x!',Math.sin(6)], ['|−3|!',6],
    ['0,5!',Math.sqrt(Math.PI)/2], ['(-.5)!',Math.sqrt(Math.PI)], ['(-1.5)!',-2*Math.sqrt(Math.PI)],
    ['gamma(-2.4)',-1.1080299470333461], ['sum(1/n!;n;0;20)',Math.E],
  ]) near(value(source,3),expected);
  for (const source of ['!x','x!!','x+!','gamma()']) assert.throws(() => compile(source));
  for (const source of ['(-1)!','(-5)!','gamma(0)','Γ(-13)','ln((-1.5)!)','171!'])
    assert.equal(solve(source)[0].kind,'error',source);
  near(value('170!')/7.257415615307999e306,1);
  const x = -3+1e-10;
  near(value('gamma(x)',x)*(x+3),-1/6,1e-9);
  near(value('ln(1000!)'),5912.128178488163,2e-12);
  near(value('log(1000!)'),2567.6046442221327,2e-12);
  near(value('log2(1000!)'),8529.398004204773,4e-12);
  near(solve('f=x!', 'ln(f(1000))')[1].value,5912.128178488163,2e-12);
  near(value('ln(sum(n!;n;1;3))'),Math.log(9));
  near(value('ln(diff(x!;x;1))'),Math.log(1-.57721566490153286));
  assert.throws(() => kernel.evaluate(Float64Array.of(0,1,39,0)),RangeError);
  assert.throws(() => kernel.evaluateComplex(Float64Array.of(0,1,49,0)),RangeError);
});

test('Γ derivatives follow the chain rule, including named functions, sums and integrals', () => {
  const euler = .57721566490153286;
  near(value('diff(gamma(x);x;1)'),-euler);
  near(value('diff(x!;x;0)'),-euler);
  near(value('diff(sin((2x)!);x;1)'),4*Math.cos(2)*(1.5-euler));
  near(value('diff(ln(x!);x;1000)'),7.485470860550345-euler);
  near(value('diff(gamma(x);x;-.5)'),-2*Math.sqrt(Math.PI)*(2-euler-2*Math.LN2));
  near(value('int(t!;t;0;1)'),.9227459506806306);
  near(value('diff(int(t!;t;0;x))',2),2);
  const [f,d,a] = solve('f=x!',"f'(1)",'int(f;0;1)');
  assert.equal(f.kind,'explicit');
  near(d.value,1-euler);
  near(a.value,.9227459506806306);
  const [surface] = spatial('z = diff((x+y)!;y)');
  near(kernel.evaluate(surface.code,1,2),6*(11/6-euler));
  const data = sample('x!');
  assert.ok(data.length > 100);
  for (let i=0; i<data.length; i+=4) for (const pole of [-1,-2,-3]) {
    const px = view.ox + pole*view.scale;
    assert.ok((data[i]-px)*(data[i+2]-px)>0);
  }
});

test('complex factorial supports reflection, principal logarithms, calculus and both meshes', () => {
  const [f,atI,d,integral,delta] = complex('f(z)=z!','f(i)',"f'(i)",'int(t!;t;0;i)',
    'int(diff(t!;t);t;0;i)');
  near(atI.value.re,.49801566811835604);
  near(atI.value.im,-.15494982830181068);
  near(d.value.re,.213967801454691);
  near(d.value.im,.521534494166596);
  near(integral.value.re,.1557298495106504);
  near(integral.value.im,.786196334749032);
  near(delta.value.re,atI.value.re-1);
  near(delta.value.im,atI.value.im);
  const [reflection, recurrence, log, realLog] = complex('Γ(z)Γ(1-z)sin(πz)/π',
    'z!/(z*gamma(z))','ln(z!)','ln(gamma(-.5))');
  for (const [x,y] of [[-2.7,.1],[.3,-1.2],[2,4],[-5,12]]) {
    for (const row of [reflection,recurrence]) {
      const {re,im} = kernel.evaluateComplex(row.code,x,y);
      near(re,1);
      near(im,0);
    }
    const v = kernel.evaluateComplex(f.code,x,y);
    const w = kernel.evaluateComplex(log.code,x,y);
    near(w.re,Math.log(Math.hypot(v.re,v.im)));
    near(w.im,Math.atan2(v.im,v.re));
  }
  near(realLog.value.im,Math.PI);
  near(complex('ln(abs(gamma(400i)))')[0].value,.5*Math.log(2*Math.PI/400)-200*Math.PI);
  for (const source of ['(-1)!','Γ(0)','diff(z!;z;-2)','ln(gamma(-2))'])
    assert.equal(complex(source)[0].kind,'error',source);
  for (const realImag of [false,true]) {
    const mesh = kernel.surface(f.code,2,false,true,realImag);
    assert.ok(mesh.indices.length > 1000);
    assert.equal(mesh.vertices.length/6,129*129-2);
    assert.ok(mesh.vertices.every(Number.isFinite));
  }
});

test('complex input, arithmetic, principal branches and named functions', () => {
  const [g, f, a, point, alias] = complex('g = f(z) + a', 'f(z) = z^2', 'a=1+i', 'g(1+i)', 'w=x+iy');
  assert.deepEqual(point.value, { re: 1, im: 3 });
  assert.deepEqual(a.value, { re: 1, im: 1 });
  assert.deepEqual(kernel.evaluateComplex(f.code, 2, 3), { re: -5, im: 12 });
  assert.deepEqual(kernel.evaluateComplex(g.code, 2, 3), { re: -4, im: 13 });
  assert.deepEqual(kernel.evaluateComplex(alias.code, 2, 3), { re: 2, im: 3 });
  for (const [source, re, im=0] of [
    ['i^2',-1], ['(1+i)/(2-i)',.2,.6], ['1e200i/(1e200i)',1],
    ['sqrt(-4)',0,2], ['(-4)^0.5',0,2], ['(1+i)^-2',0,-.5], ['i^i',Math.exp(-Math.PI/2)],
    ['ln(-1)',0,Math.PI], ['log(-10)',1,Math.PI/Math.LN10], ['exp(iπ)',-1], ['e^(iπ/2)',0,1],
    ['sin(2i)',0,Math.sinh(2)], ['cos(i)',Math.cosh(1)], ['tan(i)',0,Math.tanh(1)],
    ['sinh(i)',0,Math.sin(1)], ['cosh(i)',Math.cos(1)], ['tanh(i)',0,Math.tan(1)],
    ['sin(asin(1+i))',1,1], ['cos(acos(1-i))',1,-1], ['tan(atan(1+i))',1,1],
    ['conj(2-3i)',2,3], ['re(3+4i)',3], ['im(3+4i)',4], ['arg(-i)',-Math.PI/2], ['|3+4i|',5],
  ]) {
    const [row] = complex(source);
    assert.equal(row.kind, 'value', source + ' ' + row.error);
    near(row.value.re ?? row.value, re);
    near(row.value.im ?? 0, im);
  }
  for (const source of ['1/0', 'arg(0)', 'ln(0)', 'i=4', 'z^2=1', 'sum(z;i;1;2)'])
    assert.equal(complex(source)[0].kind, 'error', source);
  assert.equal(solve('i=3','i^2')[1].value, 9);
  assert.equal(spatial('i=3','i^2')[1].value, 9);
  assert.throws(() => kernel.evaluate(complex('iz')[0].code), RangeError);
  assert.throws(() => kernel.evaluateComplex(Float64Array.of(42,0)), RangeError);
  assert.throws(() => kernel.evaluateComplex(Float64Array.of(43,0)), RangeError);
});

test('complex scoped sums, derivatives, segment integrals and invalid points', () => {
  const [s, d, integral, constant, combined, prime, fn, series] = complex(
    'sum(n*z^n;n;1;3)', 'diff(z^3;z)', 'int(t;t;0;z)', 'a=int(z;0;1+i)',
    'diff(int(t*z;t;0;z);z)', "f'(i)", 'f(z)=exp(z)', 'sum(i^n;n;1;3)+a');
  const atI = row => kernel.evaluateComplex(row.code,0,1);
  assert.deepEqual(atI(s), { re:-2, im:-2 });
  near(atI(d).re,-3);
  near(atI(integral).re,-.5);
  near(constant.value.im,1);
  near(atI(combined).re,-1.5);
  near(prime.value.re,atI(fn).re);
  near(prime.value.im,atI(fn).im);
  near(series.value.re,-1);
  near(series.value.im,1);
  assert.ok(complex('diff(conj(z);z;1)')[0].error);
  assert.ok(complex('sum(z;n;i;4)')[0].error);
  assert.throws(() => kernel.surface(complex('sum(z*n;n;1;100000)')[0].code, 1, false, true), RangeError);
});

test('complex meshes use modulus on the vertical scale and a cyclic phase palette', () => {
  const [curve, reciprocal] = complex('z','1/z');
  const mesh = kernel.surface(curve.code, 2, false, true);
  assert.equal(mesh.angles.length, mesh.vertices.length/6);
  assert.equal(mesh.angles.length, 129*129);
  for (let k=0; k<mesh.angles.length; k++) {
    const [x,y,z] = mesh.vertices.subarray(k*6,k*6+3);
    near(z+1,Math.hypot(x,y),1e-6);
    if (x || y) near(mesh.angles[k],Math.atan2(y,x),1e-6);
    else assert.ok(Number.isNaN(mesh.angles[k]));
  }
  const v = projection({ ...view, complex:true }, { pitch:Math.PI/2, yaw:0, zoom:2.5 });
  const [x,y] = v.xy(.5,0,-.5);
  const hit = pickSurface(v,[{curve,mesh}],{x,y});
  near(hit.coords[0],1,1e-6);
  near(hit.coords[2],1,1e-6);
  const pole = kernel.surface(reciprocal.code, 2, false, true);
  const [px,py] = v.xy(0,0,0);
  assert.equal(pickSurface(v,[{curve:reciprocal,mesh:pole}],{x:px,y:py}),undefined);
  assert.deepEqual(phaseColor(-Math.PI),phaseColor(Math.PI));
  assert.deepEqual(phaseColor(-Math.PI+1e-6),phaseColor(Math.PI-1e-6));
  assert.notDeepEqual(phaseColor(0),phaseColor(Math.PI));
  assert.notDeepEqual(phaseColor(Math.PI/2),phaseColor(-Math.PI/2));
});

test('Re–Im plots signed real heights and imaginary values in the standard 3D viewing cube', () => {
  const [curve, plane] = complex('f(z)=z^2', 'w=2z-1');
  const radius = 2;
  const mesh = kernel.surface(curve.code,radius,false,true,true);
  assert.equal(mesh.angles, undefined);
  assert.equal(mesh.imaginary.length, 129*129);
  for (let k=0; k<mesh.imaginary.length; ++k) {
    const [x,y,z] = mesh.vertices.subarray(k*6,k*6+3);
    near(z*radius,(x*x-y*y)*radius**2,1e-6);
    near(mesh.imaginary[k],2*x*y*radius**2,1e-6);
  }
  const v = projection({...view,complex:true,realImag:true}, {yaw:-.375,pitch:.37,zoom:2.5});
  const surface = { curve: plane, mesh: kernel.surface(plane.code,radius,false,true,true) };
  const high = complex('f(z)=3+i')[0];
  assert.equal(kernel.surface(high.code,radius,false,true,true).indices.length,0);
  const polar = projection({...view,complex:true}, {yaw:-.375,pitch:.37,zoom:2.5});
  assert.deepEqual(v.xy(.6,-.4,.9),polar.xy(.6,-.4,.9));
  for (const [a,b] of [[.391,-.15],[-.18,.65]]) {
    const [x,y] = v.xy(a,b,2*a-.5);
    const hit = pickSurface(v,[surface],{x,y});
    near(hit.coords[0],a*radius,2e-6);
    near(hit.coords[1],b*radius,2e-6);
    near(hit.coords[2],2*a*radius-1,2e-6);
  }
  const [outsideX,outsideY] = v.xy(-.48,.65,-1.46);
  assert.equal(pickSurface(v,[surface],{x:outsideX,y:outsideY}),undefined);
  const brightness = x => {
    const [r,g,b] = imaginaryColor(x,radius);
    return .2126*r+.7152*g+.0722*b;
  };
  assert.ok(brightness(-10)<5 && brightness(10)>235);
  for (let i=-4; i<4; i++) assert.ok(brightness(i) < brightness(i+1));
});

test('typesetting maps aliases back to the original source and never evaluates drafts', () => {
  const source = '  f_{12} = πx**2 + √(x²)  ', map = [];
  const text = normalize(source, map);
  assert.equal(text, 'f_12 = pix^2 + sqrt(x^2)');
  assert.equal(map.length, text.length+1);
  for (const [token, raw] of [['pi','π'], ['^','**'], ['sqrt','√'], ['_12','_{12}']]) {
    const at = text.indexOf(token);
    assert.equal(source.slice(map[at], map[at+token.length]), raw);
  }
  for (const input of ['y=1/(^2+1)', 'x^', 'a_', 'x+sum(n^2;', 'y=(x^2 +', 'sqrt(1/']) {
    const offsets = [], draft = draftFormula(normalize(input, offsets), offsets, new Set(), false);
    assert.ok(draft.formula, input);
    assert.equal(draft.offsets.length, draft.text.length+1);
    assert.equal(draft.offsets.at(-1), input.length);
    assert.ok(solve(input)[0].error);
  }
});

test('spatial coordinates, bindings, sums and z as a 2D parameter', () => {
  const [height, sphere, plane, constant, sum, f, a] = spatial(
    'z = f + a*y', 'x^2+y^2+z^2=9', 'y=x', 'z=3', 'sum(n*z;n;1;3)=y', 'f=x^2', 'a=2');
  assert.equal(height.kind, 'explicit');
  assert.ok(a.literal);
  assert.equal(f.name, 'f');
  near(kernel.evaluate(height.code, 3, 4), 17);
  near(kernel.evaluate(constant.code, 0, 0), 3);
  assert.equal(sphere.kind, 'implicit');
  near(kernel.evaluate(sphere.code, 1, 2, 2), 0);
  near(kernel.evaluate(sphere.code, 1, 2, 3), 5);
  assert.equal(plane.kind, 'implicit');
  near(kernel.evaluate(plane.code, 5, 5, 3), 0);
  near(kernel.evaluate(sum.code, 0, 12, 2), 0);
  const [z, y] = solve('z=2','y=zx');
  assert.equal(z.value, 2);
  near(kernel.evaluate(y.code, 4), 8);
  assert.equal(spatial('sin(x)cos(y)')[0].kind, 'explicit');
  assert.ok(spatial('z=sum(z;z;1;2)')[0].error);
});

test('named 3D surfaces retain both coordinates in partial derivatives and aliases', () => {
  const [height, dx, dy, alias, bell, origin] = spatial(
    'z = diff(z_1; x) + diff(z_1; y)', 'diff(z_1;x)', 'diff(z_2;y)',
    'z_2=z₁', 'z_1 = e^(-x^2-y^2)', 'z_2(0;0)');
  for (const row of [height, dx, dy, alias, bell]) assert.equal(row.kind, 'explicit');
  assert.equal(bell.name, 'z_1');
  assert.equal(alias.signature, 'xy');
  assert.ok(dx.formula[0].partial && dy.formula[0].partial);
  near(origin.value, 1);
  for (const [x, y] of [[0,0],[1,0],[0,-1],[.5,.25],[-1,1]]) {
    const f = Math.exp(-x*x-y*y);
    near(kernel.evaluate(bell.code,x,y), f);
    near(kernel.evaluate(dx.code,x,y), -2*x*f);
    near(kernel.evaluate(dy.code,x,y), -2*y*f);
    near(kernel.evaluate(height.code,x,y), -2*(x+y)*f);
  }
  assert.ok(kernel.surface(height.code, 3).indices.length > 10000);
});

test('spatial function arguments bind independently in calls, integrals and forward references', () => {
  const [partial, area, point, slope, swapped, onlyY, fixed, composition, chain] = spatial(
    'diff(z_2;y;3)', 'int(z_1;y;0;2)', 'z_1(2;3)', 'diff(q)', 'z_1(y;x)',
    'q=y^2', 'q(4)', 'diff(z_1(x;x^2);x)', 'diff(g(x;y);y)',
    'z_2=x+z_1', 'z_1=a*x*y^2', 'a=2', 'g(x;y)=int(x*t+y;t;0;1)');
  near(kernel.evaluate(partial.code,2,7), 24);
  near(kernel.evaluate(area.code,3,7), 16);
  near(point.value, 36);
  near(kernel.evaluate(slope.code,3,7), 14);
  near(kernel.evaluate(swapped.code,3,7), 126);
  assert.equal(onlyY.signature, 'y');
  near(fixed.value, 16);
  near(kernel.evaluate(composition.code,2), 160);
  near(kernel.evaluate(chain.code,2,3), 1);
  assert.match(spatial('z_1(2)', 'z_1=x*y')[0].error, /две координаты/);
  assert.match(spatial('z_1=z_2+x','z_2=z_1+y')[0].error, /Циклическая/);
  assert.match(spatial('z_1=x*y','z_1=y')[0].error, /несколько раз/);
  assert.equal(spatial('z_1=x*y+z')[0].kind, 'error');
  assert.equal(solve('z_1=x*y','z_1=3')[0].kind, 'implicit');
});

test('Gaussian surface integrates once per column and follows changes to the slider', () => {
  const radius = 2.5;
  for (const c of [1, -.75]) {
    const [row] = spatial('z=c*diff(z_1;y)+c*diff(z_1;x)+int(z_1;y;-10;10)',
      'z_1=c*e^(-x^2-y^2)', 'c='+c);
    const { vertices: p, indices } = kernel.surface(row.code, radius);
    assert.equal(kernel.integrationCount(), 129);
    assert.equal(p.length, 129*129*6);
    assert.ok(indices.length > 10000);
    for (let k=0; k<p.length; k+=6) {
      const x = p[k]*radius, y = p[k+1]*radius;
      const expected = c*Math.exp(-x*x)*(Math.sqrt(Math.PI) - 2*c*(x+y)*Math.exp(-y*y));
      near(p[k+2]*radius, expected, 3e-7);
    }
  }
});

test('surface quadrature distinguishes both limits, free axes and separate integrals', () => {
  for (const [source, count, expected] of [
    ['z=int(x*t;t;0;1)+int(y*t;t;0;1)', 258, (x,y) => (x+y)/2],
    ['z=int(t;t;0;x)+int(t;t;y;1)', 258, (x,y) => (x*x+1-y*y)/2],
    ['z=int(x*t;t;0;y)', 129*129, (x,y) => x*y*y/2],
    ['z=int(t;t;x;y)', 129*129, (x,y) => (y*y-x*x)/2],
    ['z=sum(int(n*x*t;t;0;1);n;1;2)', 258, x => 1.5*x],
  ]) {
    const { vertices: p } = kernel.surface(spatial(source)[0].code, 1);
    assert.equal(kernel.integrationCount(), count, source);
    assert.equal(p.length, 129*129*6);
    for (let k=0; k<p.length; k+=6) near(p[k+2], expected(p[k],p[k+1]), 1e-7);
  }
  const [plane] = spatial('int(z*t;t;0;1)=x');
  const { vertices: p } = kernel.surface(plane.code, 1, true);
  assert.ok(p.length > 1000);
  // Surface nets also evaluate the residual at off-grid coordinates.
  assert.ok(kernel.integrationCount() < 1000);
  for (let k=0; k<p.length; k+=6) near(p[k+2]/2, p[k], 1e-6);
});

test('sections fix the requested axis and select the complex component before contouring', () => {
  const [height,implicit] = spatial('z=x+2y','x+2y+3z=14');
  near(kernel.evaluatePlane(height.code,{axis:0,fixed:1},false,2),5);
  near(kernel.evaluatePlane(height.code,{axis:1,fixed:1},false,2),4);
  near(kernel.evaluatePlane(height.code,{axis:2,fixed:5},false,1,2),0);
  for (const [axis,fixed,u,v] of [[0,1,2,3],[1,2,1,3],[2,3,1,2]])
    near(kernel.evaluatePlane(implicit.code,{axis,fixed},true,u,v),0);
  const [square] = complex('f(z)=z^2');
  // (2 + i)^2 = 3 + 4i
  for (const [component,expected] of [[1,3],[2,4],[3,5],[4,Math.atan2(4,3)]]) {
    near(kernel.evaluatePlane(square.code,{axis:1,fixed:1,component},false,2),expected);
    near(kernel.evaluatePlane(square.code,{axis:2,fixed:expected,component},false,2,1),0);
  }
});

test('indexed height fields, holes and poles, sphere accuracy and shared edges', () => {
  const mesh = source => {
    const row = spatial(source)[0];
    return kernel.surface(row.code,5,row.kind === 'implicit');
  };
  const plane = mesh('z=x+y');
  assert.ok(plane.indices.length > 10000);
  for (let k=0;k<plane.vertices.length;k+=6) {
    const p = plane.vertices;
    near(p[k]+p[k+1], p[k+2], 1e-6);
    near(Math.hypot(p[k+3],p[k+4],p[k+5]), 1, 1e-6);
  }
  for (const [source,pole] of [['z=1/(x-.014)',.014], ['z=sqrt(x)',null], ['z=1/x',0]]) {
    const { indices, vertices } = mesh(source);
    assert.ok(indices.length);
    for (let i=0;i<indices.length;i+=3) {
      const xs=[0,1,2].map(j=>vertices[indices[i+j]*6]*5);
      if (pole === null) assert.ok(Math.min(...xs)>=0);
      else assert.ok(Math.min(...xs)>pole || Math.max(...xs)<pole,source);
    }
  }
  const { vertices, indices } = mesh('x^2+y^2+z^2=9');
  assert.ok(indices.length>3000);
  const edges = new Map();
  for (let i=0;i<indices.length;i++) {
    const a=indices[i], b=indices[i%3===2?i-2:i+1];
    const key=Math.min(a,b)*(vertices.length/6)+Math.max(a,b);
    edges.set(key,(edges.get(key) ?? 0)+1);
    assert.ok(6*a<vertices.length);
    near(5*Math.hypot(...vertices.subarray(6*a,6*a+3)), 3, .025);
  }
  for (const count of edges.values()) assert.equal(count,2,'each sphere edge belongs to two triangles');
  assert.equal(mesh('z=20').indices.length, 0);
  assert.equal(mesh('x^2+y^2+z^2=-1').indices.length, 0);
  assert.throws(() => mesh('z=sum(k*x;k;1;100000)'), RangeError);
  assert.ok(mesh('z=0').indices.length);
});

test('3D probe follows camera orientation and picks the front surface', () => {
  const meshes = spatial('z=1','z=-1').map((curve, i) => ({
    curve: { ...curve, color: i }, mesh: kernel.surface(curve.code,5),
  }));
  for (const pitch of [.7,-.7]) {
    const v = projection(view, { pitch, yaw: .65, zoom: 1 });
    const items = meshes.map(item => ({ ...item }));
    const hit = pickSurface(v,items,{x:450,y:315});
    assert.equal(hit.color, pitch>0 ? 0 : 1);
    near(hit.coords[2],Math.sign(pitch),1e-6);
    assert.equal(pickSurface(v,items,{x:1,y:1}),undefined);
  }
});
test('transparent surfaces share edges, respect opaque depth and mix independently of row order', () => {
  const canvas = { width: 65, height: 65, dpr: 1 };
  const v = projection(canvas, { pitch: Math.PI/2, yaw: 0, zoom: 1 });
  v.lines = [5,5,5];
  const [front, back] = spatial('z=1','z=-1').map((curve, i) => ({
    curve: { color: i ? '#0000ff' : '#ff0000', width: 2, opacity: .5 },
    mesh: kernel.surface(curve.code,5),
  }));
  function center(...items) {
    let pixels;
    rasterize({ canvas, createImageData: (w,h) => ({ data: new Uint8ClampedArray(w*h*4) }),
      putImageData: frame => { pixels = frame.data; } }, v, items);
    const start = 4*(32*65+32);
    return [...pixels.slice(start,start+4)];
  }
  assert.equal(center(front)[3], 128, 'a vertex shared by several triangles contributes once');
  const mixed = center(front,back);
  assert.deepEqual(center(back,front), mixed);
  assert.equal(mixed[3], 191);
  assert.ok(mixed[0] > mixed[2] && mixed[2] > mixed[1]);
  front.curve.opacity = 1;
  assert.deepEqual(center(back,front),center(front));
  front.curve.opacity = 0;
  assert.deepEqual(center(front,back),center(back));
  assert.equal(pickSurface(v,[front,back],{x:32.5,y:32.5}).color, back.curve.color);
});

const integrate = (text, method, intervals = 128, tolerance = 1e-11) =>
  kernel.evaluate(compile(text, [{ method, intervals, tolerance }]));
function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) < tolerance, actual + ' vs ' + expected);
}

test('finite sums bind only the summand, including nested sums and function calls', () => {
  near(value('sum(n^2; n; 1; 10)'), 385);
  near(value('Σ(k,k,-3,2)'), -3);
  near(value('∑(0,5k; k; 0,1; 3,8)'), 3);
  near(value('sum(1/0; i; 4; 3)'), 0);
  near(value('sum(sum(k*n;k;1;n);n;1;4)'), 65);
  near(value('sum(sum(n;n;1;n)+n;n;1;3)'), 16);
  near(value('sum(i;i;1;x)', 3.4), 6);
  near(value('sum(n;n;1;100000)'), 5000050000);
  near(value('sum(1/10;k;1;100000)'), 10000);
  near(value('sum(|x-n|;n;1;3)', 2), 2);
  near(value('int(sum(k*x;k;1;4);0;1)'), 5);
  near(value('sum(int(n*x;0;n);n;1;3)'), 18);
  near(value('diff(sum(n*x^2;n;1;4)^2;2)'), 3200);
  near(value('sum(diff(n*x^2;2);n;1;4)'), 40);
  const [v, w, , , missing] = solve('sum(n;n;1;n)+n', 'sum(f(n);n;1;3)',
    'f=sum(x*k;k;1;4)', 'n=3', 'sum(n*t;n;1;c)');
  near(v.value, 9);
  near(w.value, 60);
  assert.deepEqual(missing.missing, ['t', 'c']);
  const [chained, global] = solve('sum(b_n;n;1;3)', 'b_n+1', 'b_n=2a_n', 'a_n=n^2', 'n=4');
  near(chained.value, 28);
  near(global.value, 33);
  const [line] = solve('y=x+sum(n;n;1;100000)');
  near(kernel.evaluate(line.code, 1), 5000050001);
  assert.ok(kernel.sample(line.code, view).length === 0);
  const [implicit] = solve('sum(k*y;k;1;3)=x');
  near(kernel.evaluate(implicit.code, 2, 3), 16);
});

test('Fourier coefficients use the local index and reuse quadrature across the plot', () => {
  const sources = ['y=a_0/2+sum(a_n cos(2πnx/(b-a))+b_n sin(2πnx/(b-a));n;1;c)',
    'a_n=2/(b-a) int(f_1 cos(2πnx/(b-a));a;b)',
    'b_n=2/(b-a) int(f_1 sin(2πnx/(b-a));a;b)',
    'a_0=2/(b-a) int(f_1;a;b)', 'f_1=2|x+sin(x)cos(x)|', 'a=-1','b=1','a<=x<=b'];
  const [graph, an, bn, a0, , , , band] = solve(...sources, 'c=10');
  assert.equal(an.kind, 'sequence');
  assert.equal(bn.kind, 'sequence');
  assert.deepEqual(band.interval, [-1,1]);
  near(a0.value, 3 - Math.cos(2));
  assert.ok(kernel.sample(graph.code, view).length > 500);
  assert.equal(kernel.integrationCount(), 20);
  near(kernel.evaluate(graph.code, 0), .07824932322747);
  near(kernel.evaluate(graph.code, 1), 2.8831400274563);
  near(kernel.evaluate(graph.code, 2.5), 1.8437948166012);
  const [constant] = solve(...sources, 'c=0');
  near(kernel.evaluate(constant.code, 3), a0.value / 2);
  const [nested] = solve('sum(sum(a_n*k;k;1;2);n;1;4)', 'a_n=int(n*x;0;1)');
  near(nested.value, 15);
  const [custom] = solveRows(['a_k=int(k*x^2;0;1)', 'sum(a_k;k;1;3)'], kernel.evaluate,
    [{integrals:[{method:'midpoint',intervals:1}]}]).slice(1);
  near(custom.value, 1.5);
});

test('bad sums, malformed index scopes and excessive work are isolated', () => {
  for (const source of ['sum(n;n;1)', 'sum(n;n;0;1;2)', 'sum(x;x;1;2)', 'sum(n;3;1;2)',
    'sum(n;n;1;100001)', 'sum(n;n;1;1/0)', 'sum(1/n;n;-1;1)', '0≤x≤x', '2|x'])
    assert.equal(solve(source)[0].kind, 'error', source);
  for (const code of [[35,0], [0,1,0,2,34,1,35,1], [0,1,0,2,34,1,35,.5],
    [0,1,0,2,34,2,35,0], [0,1,0,2,34,1,35,-1]])
    assert.throws(() => kernel.evaluate(new Float64Array(code)), RangeError);
  assert.throws(() => sample('sum(n*x;n;1;100000)'), /слагаемых/);
  near(value('sum(n;n;1;4)'), 10);
});

test('finite integration rules, orientation, zero intervals and convergence order', () => {
  for (const [method, expected] of [['midpoint', .3125], ['trapezoid', .375],
    ['simpson', 1/3], ['kronrod', 1/3]]) {
    near(integrate('int(x^2;0;1)', method, 2), expected);
    near(integrate('int(x^2;1;0)', method, 2), -expected);
    near(integrate('int(1/x;0;0)', method, 2), 0);
    near(integrate('int(3x + 1;-3;1)', method, 2), -8);
    near(integrate('int(sin(x);0;π)', method, 1024), 2, 2e-6);
  }
  near(integrate('int(x^3;0;1)', 'simpson', 2), .25);
  for (const [method, ratio] of [['midpoint', 4], ['trapezoid', 4], ['simpson', 16]]) {
    const error = n => Math.abs(integrate('int(x^4;0;1)', method, n) - .2);
    near(error(16) / error(32), ratio, .01);
  }
});

test('Gaussian rules integrate weighted moments on both rays and respect orientation', () => {
  const whole = 'int(x^2*exp(-x^2);-inf;inf)';
  const right = 'int(x^2*exp(-x);0;inf)';
  // One node is exact only through degree one. This also detects a silent
  // fallback to the default adaptive method.
  near(integrate(whole,'hermite',1),0);
  near(integrate(right,'laguerre',1),1);
  for (const n of [2,8,128]) {
    near(integrate(whole,'hermite',n),Math.sqrt(Math.PI)/2);
    near(integrate('int(exp(-x^2);inf;-inf)','hermite',n),-Math.sqrt(Math.PI));
    near(integrate(right,'laguerre',n),2);
    near(integrate('int(exp(x-2);-inf;2)','laguerre',n),1);
    near(integrate('int(exp(2-x);inf;2)','laguerre',n),-1);
  }
});

test('Gaussian rules reject incompatible limits, invalid node counts and divergent tails', () => {
  for (const [method,valid,wrong] of [
    ['hermite','int(exp(-x^2);-inf;inf)','int(exp(-x^2);0;inf)'],
    ['laguerre','int(exp(-x);0;inf)','int(exp(-x^2);-inf;inf)'],
  ]) {
    for (const n of [0,1.5,129]) assert.throws(() => integrate(valid,method,n), /узлов/);
    for (const source of [wrong,'int(x;0;1)']) assert.throws(() => integrate(source,method,8), /квадратуры/);
  }
  assert.ok(Number.isNaN(integrate('int(1;-inf;inf)','hermite',8)));
  assert.ok(Number.isNaN(integrate('int(1/x;1;inf)','laguerre',8)));
});

test('quadrature preview preserves node weights, pages of trapezoids and independent snapshots', () => {
  const gaussian = compile('int(x^2*exp(-x);0;inf)',[{method:'laguerre',intervals:2}]);
  const nodes = kernel.preview(gaussian,{});
  assert.equal(nodes.count,2);
  const code = compile('int(x^2;0;1)',[{method:'trapezoid',intervals:256}]);
  const first = kernel.preview(code,{});
  const last = kernel.preview(code,{offset:999});
  assert.deepEqual([first.first,first.last,last.first,last.last,last.count],[0,128,128,256,256]);
  near(first.coordinates.at(-1),.5);
  near(last.coordinates[0],.5);
  near(first.curve.at(-1),.25);
  near(last.curve.at(-1),1);
  assert.deepEqual([...last.pieces.slice(0,6)],[.5,129/256,.5,.25,129/256,(129/256)**2]);
  let sum = 0;
  for (let i=0; i<nodes.count; ++i) {
    const [x,y,weight] = nodes.pieces.subarray(i*32+2,i*32+5);
    near(x,2+(i ? 1 : -1)*Math.SQRT2);
    near(y,x*x*Math.exp(-x));
    assert.ok(weight > 0);
    sum += weight*y;
  }
  near(sum,2);
  assert.equal(kernel.preview(compile('x'),{}),undefined);
});

test('complex preview uses the chosen component of the integrand along the path', () => {
  const [row] = solveRows(['int((1+2i)*t;t;0;1)'],kernel.evaluateComplex,
    [{integrals:[{method:'trapezoid',intervals:4}]}],'complex');
  assert.deepEqual(row.value,{re:.5,im:1});
  for (const imaginary of [false,true]) {
    const trace = kernel.preview(row.timings[0].code,{complex:true,imaginary});
    assert.equal(trace.count,4);
    near(trace.curve[128],imaginary ? 1 : .5);
    near(trace.pieces[5],imaginary ? .5 : .25);
  }
});

test('infinite limits use separate rays, four mapped rules and signed orientation', () => {
  for (const method of ['midpoint', 'trapezoid', 'simpson', 'kronrod']) {
    const tol = method === 'kronrod' ? 1e-10 : method === 'simpson' ? 1e-8 : 5e-5;
    for (const [source, expected] of [
      ['int(exp(x);-inf;0)', 1], ['int(exp(-x);0;+inf)', 1],
      ['∫(exp(-x^2);−∞;∞)', Math.sqrt(Math.PI)],
      ['int(1/(1+x^2),Infinity,-INF)', -Math.PI],
      ['int(exp(-t);t;inf;2)', -Math.exp(-2)], ['int(exp(x);-1;-inf)', -Math.exp(-1)],
      ['int(1/(1+x)^1.5;0;inf)', 2], ['int(exp(-x)/sqrt(x);0;inf)', Math.sqrt(Math.PI)],
    ]) near(integrate(source, method), expected, tol);
    for (const source of ['int(1;0;inf)', 'int(x;-inf;inf)', 'int(1/x;1;inf)',
      'int(x/(1+x^2);-inf;inf)', 'int(1/x^2;0;inf)'])
      assert.ok(Number.isNaN(integrate(source, method)), method + ' ' + source);
  }
  for (const source of ['inf', 'sum(n;n;0;∞)', 'int(x;inf;inf)', 'int(x;0;inf+1)',
    'int(exp(-x);0;1/0)', 'int(exp(-x);0;exp(1000))', 'int(exp(-x);0;sqrt(-1))'])
    assert.equal(solve(source)[0].kind, 'error', source);
});

test('infinite limits support variable bounds, free coordinates, derivatives and complex values', () => {
  const [, graph, constant] = solve('f(x)=exp(-x)', 'y=int(f(t);t;x;+inf)', 'int(f;0;inf)');
  for (const x of [-1,0,1,3]) near(kernel.evaluate(graph.code,x), Math.exp(-x), 1e-9);
  near(constant.value, 1);
  assert.ok(constant.timings[0].count > 0);
  near(value('diff(int(exp(-t);t;x;inf);x;1)'), -Math.exp(-1));
  near(value('diff(int(exp(-t*x);t;0;inf);x;2)'), -.25, 1e-9);
  const [surface] = spatial('z=int(exp(-t^2)*(x+y);t;-inf;+inf)');
  near(kernel.evaluate(surface.code,2,3), 5*Math.sqrt(Math.PI), 1e-9);
  const [both, ray, slope, invalid] = complex('int((1+i)*exp(-z^2);-inf;inf)',
    'int(exp(z);-inf;0)', 'diff(int(exp(-t);t;z;inf);z;1)', 'int(exp(-z);i;inf)');
  near(both.value.re, Math.sqrt(Math.PI));
  near(both.value.im, Math.sqrt(Math.PI));
  near(ray.value, 1);
  near(slope.value, -Math.exp(-1));
  assert.equal(invalid.kind, 'error');
});

test('adaptive Gauss-Kronrod refines non-smooth panels and flags undefined values', () => {
  near(value('int(sqrt(x);0;1)'), 2/3, 1e-8);
  near(value('int(1/sqrt(x);0;1)'), 2, 1e-8);
  near(value('int(abs(x-.123);0;1)'), (.123**2 + .877**2)/2, 1e-8);
  near(value('int(exp(-x^2);-10;10)'), Math.sqrt(Math.PI), 1e-8);
  near(value('int(sin(2000x);0;1)'), (1-Math.cos(2000))/2000, 1e-8);
  for (const source of ['int(1/x;-1;1)', 'int(1/x;0;1)', 'int(sqrt(x);-1;1)', 'int(1;0;1/0)'])
    assert.match(solve(source)[0].error, /Интеграл/);
  assert.ok(Number.isNaN(integrate('int(1/x;0;1)', 'trapezoid')));
});

test('calculus grammar, bound x, sliders, scalar folding and separate methods in one row', () => {
  const [a, curve, b, d, f] = solve('a=int(f(x);0;b)', 'y=a*x', 'b=2', "f′(b)", 'f(x)=x^3');
  near(a.value, 4);
  near(kernel.evaluate(curve.code, 3), 12);
  near(d.value, 12);
  assert.ok(f.code && b.literal);
  near(value('∫(2,5x;0;1)'), 1.25);
  near(value('integral(sin(x),0,pi)'), 2);
  near(value('int(diff(x^3);0;1)'), 1);
  near(value('diff(int(sin(x);0;x);π/2)'), 1);
  const [mixed] = solveRows(['int(x^2;0;1)+int(x^2;0;1)'], kernel.evaluate,
    [{ integrals: [{method:'midpoint',intervals:2}, {method:'trapezoid',intervals:2}] }]);
  near(mixed.value, .3125+.375);
  assert.equal(mixed.timings.length, 2);
  for (const t of mixed.timings) assert.ok(t.ms >= 0 && t.count >= 1 && t.count <= 4096);
  const [equation] = solveRows(['x+int(x^2;0;1)=int(x^2;0;1)'], kernel.evaluate,
    [{ integrals: [{method:'midpoint',intervals:2}, {method:'trapezoid',intervals:2}] }]);
  near(kernel.evaluate(equation.code, 0), .3125-.375);
  assert.deepEqual(solve('int(ax;0;b)')[0].missing, ['a','b']);
  assert.match(solve('a=int(x;0;a)')[0].error, /Циклическая/);
  assert.equal(solve('int(x;0;1)*x')[0].code.length, 6);
});

test('timings survive unrelated edits and are invalidated by bounds, methods and bindings', () => {
  const options = { cache: [] };
  const measure = (a, b, extra) => solveRows(['int(ax;0;b)', 'a='+a, 'b='+b, extra],
    kernel.evaluate, [options])[0].timings[0];
  const first = measure(1, 1, '1');
  assert.strictEqual(measure(1, 1, '2'), first);
  near(measure(2, 1, '2').value, 1);
  const second = measure(2, 2, '2');
  near(second.value, 4);
  options.integrals = [{method:'midpoint'}];
  assert.notStrictEqual(measure(2, 2, '2'), second);
});

test('higher derivatives cover nested calls, order limits, parameters and partial derivatives', () => {
  near(value('diff(diff(x))',2),0);
  near(value('diff(diff(x^3))',2),12);
  near(value('diffn(exp(x);x;64;0)'),1);
  near(value('diffn(sin(x);x;63;0)'),-1);
  for (const order of [0,-1,2.5,65])
    assert.match(solve('diffn(x^2;x;'+order+';0)')[0].error,/Порядок производной/);
  near(solve('diffn(x^4;x;n;2)','n=3')[0].value,48);
  const [partial] = spatial('z=diffn(x*y^3;y;2)');
  near(kernel.evaluate(partial.code,2,3),36);
  assert.deepEqual(complex('diffn(z^4;z;2;1+i)')[0].value,{re:0,im:24});
});

test('first derivatives in wasm, including composition, powers, and undefined points', () => {
  for (const [s, x, expected] of [
    ['x^3', -2, 12], ['x^2', 0, 0], ['2^x', 2, 4*Math.LN2], ['x^x', 2, 4*(1+Math.LN2)],
    ['sin(2x)', 1, 2*Math.cos(2)], ['cos(x)', 1, -Math.sin(1)],
    ['ln(x)/x', Math.E, 0], ['x*exp(x)', 1, 2*Math.E], ['sqrt(x)',4,.25],
    ['log(x)', 1, Math.LOG10E], ['log2(x)', 1, Math.LOG2E],
    ['abs(x)', -1, -1], ['tan(x)', 0, 1], ['cot(x)', Math.PI/4, -2],
    ['sinh(x)', 1, Math.cosh(1)], ['cosh(x)', 1, Math.sinh(1)], ['tanh(x)', 0, 1],
    ['asin(x)', .5, 2/Math.sqrt(3)], ['acos(x)', .5, -2/Math.sqrt(3)], ['atan(x)', 1, .5],
    ['floor(x)+ceil(x)+round(x)+sign(x)', 1.1, 0], ['-x', 2, -1], ['7', 0, 0],
    ['sqrt(0)+abs(0)+floor(3)+x', 1, 1], ['0^x', 2, 0],
  ]) near(value('diff('+s+')', x), expected);
  near(value('d/dx(x^3)', 2), 12);
  near(value('diff(x^3,2)'), 12);
  for (const s of ['diff(abs(x);0)','diff(sqrt(x);0)','diff(ln(x);-1)','diff(floor(x);1)'])
    assert.equal(solve(s)[0].kind, 'error');
  const [p, q, r, h] = solve("f'(2x)", 'diff(f(2x))', 'g(3)', "g(x)=f'(x)", 'f(x)=x^2');
  near(kernel.evaluate(p.code, 3), 12);
  near(kernel.evaluate(q.code, 3), 24);
  near(r.value, 6);
  assert.ok(kernel.sample(h.code, view).length > 100);
});

test('variable limits preserve local arguments in function calls and respect work limits', () => {
  const [v, derivative, graph] = solve('g(-2)', "g'(1)", 'g(x)=int(x^2;0;2x)');
  near(v.value, -64/3);
  assert.ok(v.total.ms >= 0);
  near(derivative.value, 8);
  assert.ok(graph.variableIntegral);
  const data = kernel.sample(graph.code, view);
  assert.ok(kernel.integrationCount() > 100);
  assert.ok(data.length > 100);
  for (let i=0; i<data.length; i+=2) {
    const x = (data[i]-view.ox)/view.scale;
    // At the clip boundary the renderer intersects a straight chord.
    const clipped = data[i+1] === -8 || data[i+1] === view.height + 8;
    near((view.oy-data[i+1])/view.scale, (2*x)**3/3, clipped ? .22/view.scale : 1e-5);
  }
  const slow = compile('int(x^2;0;x)', [{method:'midpoint',intervals:100000}]);
  assert.throws(() => kernel.sample(slow, view), /разбиений/);
  near(kernel.evaluate(slow, 1), 1/3, 1e-9);
  assert.ok(kernel.sample(graph.code, view).length > 100);
});

test('each calculus call infers its own coordinate and leaves other axes free', () => {
  const [surface, partial, chosen, fixed, field, scalar, other] = spatial(
    'z=diff(sin(x))+diff(cos(y^2))', 'diff(x*y^2;y)', 'd/dy(x*y^2)',
    'diff(x*y^2;y;3)', 'diff(z^3)+x=y', 'int(z^2;0;3)', 'diff(y^2;2)');
  assert.equal(surface.kind, 'explicit');
  for (const [x,y] of [[0,0],[.4,1],[-2,-1.2]])
    near(kernel.evaluate(surface.code,x,y), Math.cos(x)-2*y*Math.sin(y*y));
  assert.ok(kernel.surface(surface.code, 3).indices.length > 1000);
  for (const row of [partial, chosen]) near(kernel.evaluate(row.code, 3, 4), 24);
  near(kernel.evaluate(fixed.code, 2, 5), 12);
  assert.equal(field.kind, 'implicit');
  near(kernel.evaluate(field.code, 2, 3, 4), 47);
  near(scalar.value, 9);
  near(other.value, 4);
  const [y, area, line, point] = solve('diff(y)', 'int(y;0;1)', 'y=int(x*y;y;0;2)', 'diff(x^2;b)', 'b=3');
  assert.equal(y.kind, 'implicit');
  near(kernel.evaluate(y.code, 0, 3), 1);
  near(area.value, .5);
  assert.equal(line.kind, 'explicit');
  near(kernel.evaluate(line.code, 3), 6);
  near(point.value, 6);
});

test('explicit variables shadow parameters only in the body and survive function expansion', () => {
  const [s, r, p, q, t, u, v] = solve('int(x*t;t;0;t)', 'diff(a_1^3;a_1)', 'diff(a_1*x;a_1;4)',
    'int(t^2;t;0;3)', 'sum(int(n*t;t;0;1);n;1;3)', 'diff(f(y);y;3)', 'int(f_1(t);t;0;1)',
    't=2', 'a_1=3', 'f(x)=int(x*y;y;0;1)', 'f_1(x)=diff(x*y^2;y;2)');
  near(kernel.evaluate(s.code, 4), 8);
  near(r.value, 27);
  near(kernel.evaluate(p.code, 7), 7);
  near(q.value, 9);
  near(t.value, 3);
  near(u.value, .5);
  near(v.value, 2);
  near(value('int(t^3;t;0;2)'), 4);
  near(value('diff(t^2;t;3)'), 6);
  near(value('sum(diff(n^2;n);n;1;3)'), 12);
});

test('quadrature includes free coordinates in cache keys and differentiates the integrand and limits', () => {
  for (const method of ['midpoint','trapezoid','simpson','kronrod']) {
    const code = compile('diff(int(x*y;y;0;x);x;3)', [{method, intervals: 8}]);
    near(kernel.evaluate(code), 13.5);
  }
  const [s, d, g, h] = spatial('sum(int(n*x*y*z;y;0;1);n;1;2)', 'diff(int(x*y;x;0;2);y;4)',
    'int(diff(x*y;x);y;0;2)', 'int(x*y;z;0;z)');
  for (const [x,y,z] of [[1,2,3],[2,2,3],[2,2,5],[2,7,5]]) {
    near(kernel.evaluate(s.code,x,y,z), 1.5*x*z);
    assert.equal(kernel.integrationCount(), y === 7 ? 0 : 2);
  }
  near(kernel.evaluate(g.code,3,4,5), 2);
  near(kernel.evaluate(h.code,3,4,5), 60);
  near(d.value, 2);
});

test('invalid methods, settings, scoped expressions and malformed blocks are rejected', () => {
  for (const options of [{ method:'simpson', intervals:3 }, { method:'trapezoid', intervals:0 },
    {method:'midpoint',intervals:1e6}, {method:'midpoint', intervals:2.5}, {method:'invalid'},
    {method:'kronrod',tolerance:0}, {method:'kronrod',tolerance:1}])
    assert.throws(() => compile('int(x;0;1)', [options]));
  for (const s of ['int(x;0)','int(x;0;)','int(;0;1)','int(y;xy;0;1)','diff(y;2;3)',
    'int(int(x;0;x);0;1)', 'diff(x;1;2)', "f'(1)"]) assert.equal(solve(s)[0].kind, 'error', s);
  for (const code of [[37,0], [1,0,29,1,37,1], [0,2,29,1], [1,0,29,1,3,0], [1,0,30,1,1,0], [1,0,29,NaN,1,0],
    [1,0,29,2.5,1,0,7,0,7,0], [1,0,29,3,1,0,29,1,1,0], [1,0,34,1,1,0]])
    assert.throws(() => kernel.evaluate(new Float64Array(code)), RangeError);
});

test('scalar formulas, forward references, subscripts and explicit horizontal lines', () => {
  const [line, expr, b, a, r, horizontal, y, constant] = solve(
    'a_0x+b', 'b + a₀', 'b = 2a_{0}', 'a_0 = 6*0.154', 'r = -2,5', 'y = b', 'y=x+y', '3');
  assert.equal(line.kind, 'explicit');
  assert.ok(Math.abs(kernel.evaluate(line.code, 3) - 4.62) < 1e-12);
  assert.equal(expr.kind, 'value');
  assert.ok(Math.abs(expr.value - 2.772) < 1e-12);
  assert.equal(b.kind, 'variable');
  assert.equal(a.literal, false);
  assert.equal(a.value.toFixed(3), '0.924');
  assert.equal(r.literal, true);
  assert.equal(r.value, -2.5);
  assert.equal(horizontal.kind, 'explicit');
  assert.equal(kernel.evaluate(horizontal.code, 4), b.value);
  assert.equal(y.kind, 'implicit');
  assert.equal(kernel.evaluate(y.code, 2, 4), -2);
  assert.equal(constant.value, 3);
});

test('bare function names propagate through forward references and local calculus scopes', () => {
  const [sum, point, alias, g, f, area, slope, product, a] = solve(
    'y = f_1 + x', 'h(3)', 'h=g', 'g=f₁+1', 'f_1 = x^2',
    's=int(f_1;0;1)', "f_1'(3)", 'a(x+1)', 'a=f_1(2)');
  for (const row of [sum, alias, g, f, product]) assert.equal(row.kind, 'explicit');
  near(kernel.evaluate(sum.code, 3), 12);
  near(point.value, 10);
  near(area.value, 1/3);
  near(slope.value, 6);
  near(a.value, 4);
  near(kernel.evaluate(product.code, 2), 12);
  assert.match(solve('f=g+x', 'g=f')[0].error, /Циклическая/);
  assert.equal(solve('f=y+x', 'f=3')[0].kind, 'implicit');
  near(kernel.evaluate(solve('f+1', 'f(x)=x^2')[0].code, 2), 5);
});

test('named functions share parameters, allow composition and respect instruction bounds', () => {
  const [v, curve, eq] = solve('g(2)', 'g(x) = f(2x) + 1', 'f(y) = x', 'f(x) = ax^2', 'a=3');
  assert.equal(v.value, 49);
  assert.equal(kernel.evaluate(curve.code, -2), 49);
  assert.equal(eq.kind, 'implicit');
  assert.equal(kernel.evaluate(eq.code, 12, 2), 0);
  const [tooLarge] = solve('f(f(f(f(f(f(f(f(x))))))))', 'f(x) = x+x');
  assert.match(tooLarge.error, /длинное/);
});

test('bad definitions only affect dependent rows and missing names are unique', () => {
  const [curve, a, b, c, d, bad, independent, missing] = solve(
    'y=ax', 'a=b', 'b=a+1', 'c=2', 'c=3', 'sqrt(-1)', '6*7', 'x^2 + y^2 = r^2+q_2+r');
  for (const row of [curve, a, b]) assert.match(row.error, /Циклическая/);
  for (const row of [c, d]) assert.match(row.error, /несколько раз/);
  assert.match(bad.error, /не определено/);
  assert.equal(independent.value, 42);
  assert.deepEqual(missing.missing, ['r', 'q_2']);
  assert.equal(solve('a=2','a=3','a+1')[2].kind, 'error');
  assert.equal(solve('a=3','a+1')[1].value, 4);
});

test('implicit circles are closed, accurate and move with the viewport', () => {
  const [circle] = solve('(x-a)^2+(y-b)^2=r^2', 'a=1', 'b=-0.5', 'r=2');
  assert.equal(circle.kind, 'implicit');
  for (const v of [view, { ...view, scale: 104.7, ox: 371.1, oy: 245.8 }]) {
    const data = kernel.sample(circle.code, v, true);
    assert.ok(data.length > 500);
    const ends = new Set();
    let length = 0;
    for (let i=0; i<data.length; i+=2) {
      const x = data[i], y = data[i+1];
      const radius = Math.hypot(x - v.ox - v.scale, y - v.oy - 0.5*v.scale);
      assert.ok(Math.abs(radius - 2*v.scale) < 0.08);
      const key = x + ',' + y;
      if (ends.has(key)) ends.delete(key);
      else ends.add(key);
      if (i%4 === 0) length += Math.hypot(data[i+2] - x, data[i+3] - y);
    }
    assert.equal(ends.size, 0, 'no gaps');
    assert.ok(Math.abs(length - 4*Math.PI*v.scale) < 0.5);
  }
});

test('vertical lines, hyperbolas, empty contours and poles', () => {
  const contour = (text, v = view) => kernel.sample(compile(text), v, true);
  const line = contour('x=5');
  assert.ok(line.length > 0 && line[1] <= 0 && line.at(-1) >= view.height);
  for (let i=0; i<line.length; i+=2) assert.equal(line[i], view.ox + 5*view.scale);
  const xy = contour('xy=1');
  assert.ok(xy.length > 300);
  for (let i=0; i<xy.length; i+=2) {
    const x = (xy[i] - view.ox)/view.scale, y = (view.oy - xy[i+1])/view.scale;
    assert.ok(Math.abs(x*y - 1) < 0.0001);
  }
  for (const source of ['1/(x-0.123)=0','x^2+y^2=-1','x=500','sqrt(-1)=x','x=x'])
    assert.equal(contour(source).length, 0, source);
  for (const width of [-1, 0, Infinity, NaN, 1e9])
    assert.equal(contour('x=1', { ...view, width }).length, 0);
});

test('flat roots and sign-preserving powers keep their zero sets', () => {
  for (const text of ['abs(x)=0', 'x^2=0', '0 = (x^2+y^2-1)^2', '(x^2+y^2-1)^3=x^2y^3']) {
    const code = compile(text);
    for (let offset=0; offset<4; offset+=0.5) {
      const v = { ...view, width: 984, height: 768, scale: 65.6, ox: 492+offset, oy: 384+offset };
      const data = kernel.sample(code, v, true);
      assert.ok(data.length > 200, text);
      const ends = new Set();
      for (let i=0; i<data.length; i+=2) {
        const x = data[i], y = data[i+1];
        if (x <= 0 || y <= 0 || x >= v.width || y >= v.height) continue;
        const key = x + ',' + y;
        if (ends.has(key)) ends.delete(key);
        else ends.add(key);
      }
      assert.equal(ends.size, 0, text);
    }
  }
});

test('axis hits distinguish tangencies and domain endpoints from poles and jumps', () => {
  const v = { ...view, sx:60, sy:45 };
  function hits(source, expected, implicit = false) {
    const data = kernel.intercepts(compile(source),v,implicit);
    assert.equal(data.length,4*expected.length,source);
    for (const [x,y] of expected) {
      const i = data.findIndex((px,i) => i%4 === 0 && Math.abs(px-v.ox-x*v.sx)<1e-7 &&
        Math.abs(data[i+1]-v.oy+y*v.sy)<1e-7);
      assert.ok(i >= 0,source+' at '+[x,y]);
      near(data[i+2],x,1e-9);
      near(data[i+3],y,1e-9);
    }
  }
  hits('x',[[0,0]]);
  hits('x^2+y^2=4',[[0,2],[0,-2],[2,0],[-2,0]],true);
  hits('(x-1.23)^2',[[0,1.23**2],[1.23,0]]);
  hits('sqrt(x-1.23)',[[1.23,0]]);
  hits('1/(x-1.23)',[[0,-1/1.23]]);
  hits('sign(x-1.23)',[[0,-1]]);
  assert.deepEqual([...kernel.intercepts(compile('x^2'),{...v,logX:true,logY:true})],[v.ox,v.oy,1,1]);
});

test('each sampling pass starts with a fresh viewport and budget', () => {
  const original = sample('sin(x)').slice();
  for (const invalid of [{width: Infinity}, {height: -10}, {scale: 0}, {ox: NaN}])
    assert.equal(sample('sin(x)', invalid).length, 0);
  sample('sin(1000x)', { width: 3840, height: 2160, ox: 1700, scale: 111 });
  assert.deepEqual(sample('sin(x)'), original);
});

test('draws the complete visible width and preserves coordinates', () => {
  const segments = sample('2sin(x)');
  assert.ok(segments[0] <= 0 && segments.at(-2) >= view.width);
  for (let i=0; i<segments.length; i+=2) {
    const x = (segments[i]-view.ox)/view.scale;
    assert.ok(Math.abs(segments[i+1] - (view.oy - 2*view.scale*Math.sin(x))) < 0.0001);
  }
  assert.equal(sample('sqrt(-1)').length, 0);
  assert.equal(sample('1/0').length, 0);
  assert.equal(sample('x+100').length, 0);
});

test('does not bridge poles, floor discontinuities or invalid domains', () => {
  for (const source of ['1/x', '1/(x-0.123)', 'tan(x)', 'floor(x)', 'sign(x)', 'sqrt(x)', 'ln(x)']) {
    const data = sample(source);
    assert.ok(data.length > 10, source);
    for (let i=0; i<data.length; i+=4) {
      const [x,y,u,v] = data.subarray(i,i+4);
      assert.ok([x,y,u,v].every(Number.isFinite));
      assert.ok(Math.abs(y-v) < 50, source + ' jump ' + Math.abs(y-v));
      if (source === 'sqrt(x)' || source === 'ln(x)') assert.ok(x >= view.ox);
      if (source === '1/x') assert.ok((x-view.ox)*(u-view.ox) > 0);
    }
  }
});

test('keeps steep straight lines and clips their endpoints', () => {
  const data = sample('100000x');
  assert.ok(data.length > 0);
  assert.ok(data[1] >= view.height && data.at(-1) <= 0);
  assert.ok(data.every(Number.isFinite));
});

test('high frequencies use a bounded buffer across the entire viewport', () => {
  for (const frequency of [100, 1000, 10000]) {
    const data = sample('sin(' + frequency + 'x)', { width: 3840, scale: 95, ox: 1920 });
    assert.ok(data.length <= 65536 * 4);
    assert.ok(data[0] <= 0 && data.at(-2) >= 3840);
    assert.ok(data.every(Number.isFinite));
  }
  assert.ok(sample('sqrt(0.00001 - x^2)').length > 0);
});

test('explicit and implicit 2D sampling use independent linear and logarithmic scales', () => {
  const v = { ...view, sx: 145, sy: 80 };
  for (const [source,logX,logY,implicit,slope] of [
    ['2x',false,false,false,2], ['10^x',false,true,false,1],
    ['log(x)',true,false,false,1], ['x^2',true,true,false,2], ['xy=1',true,true,true,-1],
  ]) {
    const data = kernel.sample(compile(source), { ...v,logX,logY }, implicit);
    assert.ok(data.length > 300, source);
    for (let i=0; i<data.length; i+=2) {
      const px = (data[i]-v.ox)/v.sx, py = (v.oy-data[i+1])/v.sy;
      assert.ok(Math.abs(py-slope*px)*v.sy < .08, source);
    }
  }
  for (const source of ['0','-1','-x^2']) assert.equal(sample(source,{ ...v,logY:true }).length,0);
  assert.equal(kernel.sample(compile('x=-1'), { ...v,logX:true },true).length,0);
});

test('3D meshes and picking agree in original coordinates on mixed scales', () => {
  const orbit = { yaw:0, pitch:Math.PI/2, zoom:1, zoomY:2, zoomZ:4 };
  const v = projection({ ...view, logX:true, logZ:true },orbit);
  assert.deepEqual(v.radii,[2,2.5,.5]);
  const [plane, negative, implicit] = spatial('z=x','z=-1','x*z=1');
  for (const curve of [plane,implicit]) {
    const mesh = kernel.surface(curve.code,v.radius,curve===implicit,false,false,v);
    assert.ok(mesh.indices.length > 500);
    const [x,y] = v.xy(.125,.5,0);
    const hit = pickSurface(v,[{curve,mesh}],{x,y});
    near(hit.coords[0],10**.25,1e-5);
    near(hit.coords[1],1.25,1e-5);
    near(hit.coords[2],10**(curve===implicit ? -.25 : .25),.025);
  }
  assert.equal(kernel.surface(negative.code,v.radius,false,false,false,v).indices.length,0);
  for (const realImag of [false,true]) {
    const [curve] = complex('z');
    const mesh = kernel.surface(curve.code,v.radius,false,true,realImag,v);
    const [x,y] = v.xy(.125,0,0);
    const hit = pickSurface(v,[{curve,mesh}],{x,y});
    near(hit.coords[0],10**.25,1e-5);
    near(hit.coords[2],10**.25,1e-5);
  }
});

test('log ticks use decades, decimal subdivisions and distinct labels at high zoom', () => {
  const ticks = axisTicks(-2,2,140,true);
  assert.deepEqual(ticks.filter(t=>!t.minor).map(t=>t.label),['0.01','0.1','1','10','100']);
  assert.ok(ticks.some(t=>t.minor && t.t === Math.log10(2)));
  assert.equal(formatAxis(1e-24,3,true),'1e−24');
  const fine = axisTicks(-.00001,.00001,1e7,true).filter(t=>t.label);
  assert.ok(fine.length >= 3);
  assert.equal(new Set(fine.map(t=>t.label)).size,fine.length);
});

test('grid stays readable across zoom levels', () => {
  for (let scale=0.001; scale<1e7; scale*=1.33) {
    const spacing = gridStep(scale)*scale;
    assert.ok(spacing >= 46.99 && spacing <= 118);
  }
  assert.equal(formatNumber(0.1+0.2, 1), '0.3');
  assert.equal(formatNumber(-0), '0');
  assert.equal(formatNumber(-1e-17), '−1e−17');
});
