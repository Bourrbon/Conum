import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createKernel } from '../Engine/wasm.mjs';
import { solveRows, compile } from '../Numerical Methods/expression.mjs';

const kernel = await createKernel(readFileSync(new URL('../Engine/kernel.wasm',import.meta.url)));
const { evaluate } = kernel;
const transport = 'df/dt = -2.5df/dx + x^5';
function solve(text, options = {}, spatial = false) {
  const [r] = solveRows([text],evaluate,[options],spatial);
  assert.ok(r.code,text+' — '+r.error);
  return r;
}
const near = (x,y,eps = 1e-7) => assert.ok(Math.abs(x-y) <= eps, x+' vs '+y);

test('both sides, implicit products, higher orders, x0 and prime aliases', () => {
  const equation = solve("y'' + 3y' - yx + x^2 = 4");
  assert.equal(equation.equation.order,2);
  assert.equal(equation.equation.values.method,'dopri');
  const direct = solve("y″=4-3y′+x*y-x²",{ode:{method:'rk4'}});
  for (const x of [-1,0,.2,1.2,2]) near(evaluate(equation.code,x),evaluate(direct.code,x),3e-7);
  const cubic = solve("y'''(x)=6",{ode:{x0:'2',initial0:'8',initial1:'12',initial2:'12'}});
  for (const x of [-2,0,2,3]) near(evaluate(cubic.code,x),x**3);
  assert.ok(Number.isNaN(evaluate(cubic.code,11)));
  near(evaluate(solve("y''''''''=40320",{ode:{a:'-1',b:'1',initial0:'0'}}).code,1),1);
  near(evaluate(solve('dy/dx=2x').code,-1),2);
  near(evaluate(solve("2y'+y=3y' - y").code,.5),Math.E);
  near(evaluate(solve("y'=y^2",{ode:{a:'0',b:'.6'}}).code,.5),2);
});

test('each ODE method, nonlinear forcing, and two-point shooting with mixed conditions', () => {
  for (const method of ['dopri','rk4','midpoint']) {
    const ode = {method,a:'-pi',b:'pi'};
    const cosine = solve("y''+y=0",{ode});
    for (const x of [-Math.PI,-1,0,1.5,Math.PI])
      near(evaluate(cosine.code,x),Math.cos(x),1e-5);
    const bvp = solve("y''=-y",{ode:{method,problem:'boundary',b:'pi/2'}});
    near(evaluate(bvp.code,1),Math.sin(1),1e-6);
  }
  const mixed = solve("y'' = 2",{ode:{problem:'boundary',target0:'a1',boundary0:'0',boundary1:'3'}});
  near(evaluate(mixed.code,.5),2.25);
  const multi = solve("y''''=0",{ode:{problem:'boundary',target2:'b0',target3:'b1',boundary2:'1',boundary3:'0'}});
  near(evaluate(multi.code,.5),.5);
});

test('Chebyshev initial problems propagate in both directions up to order eight', () => {
  const ode = {method:'spectral',a:'-2',b:'2',x0:'.25',initial0:'0'};
  const poly = solve("y''''''''=40320",{ode});
  assert.equal(poly.equation.values.method,'spectral');
  for (const x of [-2,-.8,0,.25,.375,2]) near(evaluate(poly.code,x),(x-.25)**8,2e-10);
  const nonlinear = solve("y'=y^2",{ode:{method:'spectral',a:'0',b:'.75'}});
  near(evaluate(nonlinear.code,.677),1/.323,1e-10);
  for (const x0 of ['-2','2']) {
    const cosine = solve("y''=-y",{ode:{...ode,x0,initial0:'1'}});
    for (const x of [-2,.341,2]) near(evaluate(cosine.code,x),Math.cos(x-Number(x0)),1e-10);
  }
});

test('direct Chebyshev boundary collocation enforces mixed derivatives and nonlinear equations', () => {
  const ode = {method:'spectral',problem:'boundary'};
  const mixed = {...ode};
  for (let j=0; j<8; ++j) {
    mixed['target'+j] = (j<4 ? 'a' : 'b')+(j%4);
    mixed['boundary'+j] = j<4 ? '1' : 'e';
  }
  const exp = solve("y''''''''=y",{ode:mixed});
  const nonlinear = solve("y''=y^2",{ode:{...ode,boundary0:'6',boundary1:'1.5'}});
  for (const x of [0,.16,.5,.715,1]) {
    near(evaluate(exp.code,x),Math.exp(x),1e-10);
    near(evaluate(nonlinear.code,x),6/(1+x)**2,1e-10);
  }
  for (const target of ['a1','b1']) {
    const [row] = solveRows(["y''=0"],evaluate,[{ode:{...ode,target0:'a1',target1:target}}]);
    assert.equal(row.kind,'error');
  }
});

test('spectral transport, diffusion and wave retain smooth modes between output samples', () => {
  const pde = {method:'spectral',profile:'cos(pi*x/4)'}, k = Math.PI/4;
  const heat = solve('du/dt=d2u/dx2',{pde},true);
  const wave = solve('d2u/dt2=d2u/dx2',{pde:{...pde,profile:'0',velocity:pde.profile}},true);
  assert.equal(heat.equation.values.nodes,'33');
  for (const x of [-2,-1.23,0,.156,2]) for (const t of [0,.013,.719,1]) {
    near(evaluate(heat.code,x,t),Math.cos(k*x)*Math.exp(-k*k*t),1e-9);
    near(evaluate(wave.code,x,t),Math.cos(k*x)*Math.sin(k*t)/k,1e-9);
  }
  for (const sign of [-1,1]) {
    const profile = 'sin(x)', left = 'sin(-2+'+sign+'t)', right = 'sin(2+'+sign+'t)';
    const row = solve('du/dt='+sign+'du/dx',{pde:{...pde,profile,left,right}});
    for (const x of [-2,-.187,2]) near(evaluate(row.code,x),Math.sin(x+sign),4e-9);
  }
  const source = solve('du/dt=u^2',{pde:{...pde,profile:'.5'}});
  near(evaluate(source.code,1),1,2e-9);
});

test('fourth-order diffusion converges with node count, reuses slices and supports beam motion', () => {
  const text = 'du/dt=-0.01d4u/dx4', cache = {}, k = 11*Math.PI/4;
  const pde = {profile:'cos(11*pi*x/4)',end:'.01'};
  const exact = Math.exp(-.0001*k**4);
  let previous;
  for (const nodes of ['17','33','49','65']) {
    const opts = {cache,pde:{...pde,nodes}};
    const slice = solve(text,opts);
    assert.equal(slice.equation.values.method,'spectral');
    assert.notEqual(slice.code.samples,previous);
    assert.equal(solve(text,opts,true).code.samples,slice.code.samples);
    const error = Math.abs(evaluate(slice.code,0)-exact);
    if (nodes === '17') assert.ok(error > .01);
    else assert.ok(error < (nodes === '33' ? 1e-6 : 1e-9));
    previous = slice.code.samples;
  }
  const beam = solve('∂²u/∂t²=-4∂⁴u/∂x⁴',{pde:{profile:'cos(pi*x/4)+0.25sin(pi*x/2)',end:'4'}},true);
  assert.ok(kernel.surface(beam.code,5).indices.length);
  const w = Math.PI**2/8;
  for (const t of [0,.32,1,4]) for (const x of [-2,-1,.3,1,2])
    near(evaluate(beam.code,x,t),Math.cos(Math.PI*x/4)*Math.cos(w*t)+.25*Math.sin(Math.PI*x/2)*Math.cos(4*w*t),1e-5);
});

test('fourth derivatives use both curvature conditions and the requested time axis', () => {
  const pde = {profile:'0',left:'4*y^2',right:'4*y^2',left2:'y^2',right2:'2y^2',sliders:{left2:{factor:2}}};
  const {code} = solve('diff(u;y)=-diffn(u;x;4)+2y*x^2',{pde},true);
  for (const x of [-2,-.75,.3,1,2]) for (const t of [0,.13,.78,1])
    near(evaluate(code,x,t),t*t*x*x,1e-7);
  for (const text of ['du/dt=d4u/dx4','du/dt=-d4u/dx4+d3u/dx3','du/dt=-x*d4u/dx4','du/dt=-d6u/dx6']) {
    const [row] = solveRows([text],evaluate);
    assert.equal(row.kind,'error',text);
  }
});

test('spectral heat keeps corner jumps local at t=0 and resolves the early boundary layer', () => {
  const pde = {method:'spectral',profile:'10',end:'100'};
  const {code,equation} = solve('du/dt=d2u/dx2',{pde},true);
  assert.equal(equation.cornerMismatch,true);
  for (const x of [-2,-1.99,-1.52,0,.45,1.98,2]) near(evaluate(code,x,0),Math.abs(x) === 2 ? 0 : 10,1e-10);
  near(evaluate(code,1.875,.01),6.232408822,.002);
  near(evaluate(code,0,100),0,1e-22);
});

test('stationary transport integrates x^5 exactly at grid nodes including the inflow front', () => {
  for (const sign of [-1,1]) {
    const row = solve(sign < 0 ? transport : '∂f/∂t=2.5∂f/∂x+x^5',{},true);
    assert.equal(row.equation.inflow,sign < 0 ? 'left' : 'right');
    for (let j=0; j<=128; j+=4) for (let i=0; i<=256; ++i) {
      const t = j/128, x = i/64-2;
      const foot = Math.min(2,Math.max(-2,x+sign*2.5*t));
      near(evaluate(row.code,x,t),(foot**6-x**6)/(sign*15),1e-12);
    }
    assert.ok(Number.isNaN(evaluate(row.code,0,-.01)));
    assert.ok(Number.isNaN(evaluate(row.code,-2.01,0)));
  }
});

test('transport handles either direction, time-dependent inflow, source, and zero velocity', () => {
  for (const method of ['characteristics','upwind']) {
    const pde = {method,profile:'x+2',left:'-2t',right:'4+2t'};
    const l = solve('df/dt=-2df/dx',{pde}), r = solve('du/dt = 2du/dx',{pde});
    for (const x of [-2,-1,0,1,2]) {
      near(evaluate(l.code,x),x);
      near(evaluate(r.code,x),x+4);
    }
  }
  const nonlinear = solve('df/dt = -df/dx + f(x,t) + t',{pde:{profile:'1'}});
  assert.equal(nonlinear.equation.cornerMismatch,true);
  near(evaluate(nonlinear.code,0),2*Math.E-2,1e-8);
  const stationary = solve('df/dt = x+t');
  assert.equal(stationary.equation.inflow,null);
  near(evaluate(stationary.code,2),2.5);
  near(evaluate(stationary.code,-2),-1.5);
});

test('heat and wave eigenmodes, second time condition, nonzero boundaries and CFL limit', () => {
  const k = Math.PI/4;
  for (const method of ['rannacher','crank','implicit']) {
    const pde = {method,profile:'cos(pi*x/4)'};
    near(evaluate(solve('∂u/∂t=∂²u/∂x²',{pde}).code,0),Math.exp(-k*k),method === 'implicit' ? .001 : 1e-5);
    const line = solve('du/dt=d^2u/dx^2',{pde:{method,profile:'x',left:'-2',right:'2'}});
    near(evaluate(line.code,.25),.25);
  }
  for (const method of ['verlet','waveRK']) {
    const pde = {method,velocity:'cos(pi*x/4)'};
    const wave = solve('d2f/dt2=d2f/dx2',{pde});
    near(evaluate(wave.code,0),Math.sin(k)/k,1e-5);
    const local = solve('d2f/dt2=-f',{pde:{method,profile:'x'}});
    for (const x of [-2,1,2]) near(evaluate(local.code,x),x*Math.cos(1),1e-5);
  }
  const [error] = solveRows(['df/dt=1e9df/dx'],evaluate,[{pde:{method:'upwind'}}]);
  assert.match(error.error,/лимит/);
});

test('Rannacher starts with four Euler half steps, then switches to Crank–Nicolson', () => {
  // A smooth eigenmode on a short interval needs no rejected steps.
  const end = 1/64, step = end/128/2, dx = 4/256;
  const z = 4*step*Math.sin(Math.PI/512)**2/dx**2;
  const euler = 1/(1+z), crank = (1-z/2)/(1+z/2);
  for (const method of ['rannacher','crank','implicit']) {
    const pde = {profile:'cos(pi*x/4)',method,end:String(end)};
    const {code} = solve('du/dt=d2u/dx2',{pde},true);
    for (const n of [2,4,6,16,256]) {
      const e = method === 'rannacher' ? Math.min(n,4) : method === 'implicit' ? n : 0;
      near(evaluate(code,0,n*step),euler**e*crank**(n-e),1e-12);
    }
  }
});

test('long heat run with incompatible initial and edge values resolves early and late slices', () => {
  const cache = {};
  const text = 'diff(u;t)=diffn(u;x;2)';
  const profile = {profile:'10',end:'100',left:'0',right:'0'};
  const exact = (x,t) => 40/Math.PI*Math.cos(Math.PI*x/4)*Math.exp(-t*Math.PI**2/16);
  for (const method of ['rannacher','crank','implicit']) {
    const pde = {...profile,method,time:'5.11811'};
    const slice = solve(text,{pde,cache});
    assert.ok(slice.equation.cornerMismatch);
    const {code} = solve(text,{pde,cache},true);
    assert.equal(code.samples,slice.code.samples);
    assert.equal(evaluate(code,0,0),10);
    // At t = 0.01 the opposite edge is effectively infinitely far away.
    // The half-line solution at x = 1.875 is 10 erf(0.625).
    near(evaluate(code,1.875,.01),6.232408822, .02);
    for (let i=0; i<=256; ++i) {
      const x = -2+i/64;
      near(evaluate(slice.code,x),exact(x,5.11811),method === 'implicit' ? .005 : .0003);
      for (const t of [79.6875,79.9213,80.46875,100]) {
        const value = evaluate(code,x,t);
        assert.ok(value >= 0 && value < 1e-15,method+' at '+x+', '+t+' = '+value);
      }
    }
    for (const t of [0,.001,5.11811,100]) for (const x of [-2,2])
      assert.equal(evaluate(code,x,t),0);
  }
});

test('diffusion substeps use both moving boundaries and the time-dependent source', () => {
  for (const method of ['rannacher','crank','implicit']) {
    const pde = {method,profile:'x+2',left:'t',right:'4+t',end:'3.7'};
    const {code} = solve('du/dt=0.25d2u/dx2-0.25du/dx+1.25+u-(x+2+t)',{pde},true);
    for (const t of [0,.001,.34,1.5,3.7]) for (const x of [-2,-1.25,0,1.5,2])
      near(evaluate(code,x,t),x+2+t,1e-9);
  }
});

test('Euler can refine a long run with moving boundaries and a cached source', () => {
  const pde = {profile:'10',left:'sin(t)',right:'cos(t)',end:'100'};
  const text = 'du/dt=d2u/dx2';
  const reference = solve(text,{pde}).code;
  const implicit = solve(text,{pde:{...pde,method:'implicit'}}).code;
  near(evaluate(implicit,-2),Math.sin(100));
  near(evaluate(implicit,2),Math.cos(100));
  for (const x of [-1,0,1]) near(evaluate(implicit,x),evaluate(reference,x),.003);
});

test('heat equation calls, explicit arguments and Leibniz notation share the same solution', () => {
  const pde = {profile:'cos(pi*x/4)',time:'0.5'};
  const k = Math.PI/4;
  for (const text of [
    'diff(u;t) = diffn(u;x;2)', 'diff(z, y) = diffn(z, x, 2)',
    'diff(f(x,t);t) = diffn(f(x,t);x;2)', 'diff(u(x,y);y) = diff(diff(u;x);x)',
    'd/dt(u)=diffn(u;2)', 'du/dy=diffn(u;x;2)', 'diff(u;y)=∂²u/∂x²',
    '∂u(x, t)/∂t = ∂²u(x, t)/∂x²',
    'diffn(u;x;2) - diff(u;t) = 0',
  ]) {
    const row = solve(text,{pde});
    assert.equal(row.equation.family,'heat',text);
    assert.equal(row.equation.values.method,'rannacher');
    assert.equal(row.equation.zeroSolution,false);
    near(evaluate(row.code,0),Math.exp(-k*k/2),1e-5);
    const surface = solve(text,{pde},true);
    assert.ok(kernel.surface(surface.code,5).indices.length,text);
    for (const t of [0,.5,1]) for (const x of [-2,-1,0,1,2])
      near(evaluate(surface.code,x,t),Math.cos(k*x)*Math.exp(-k*k*t),1e-5);
  }
  assert.equal(solve('du/dt=d2u/dx2').equation.zeroSolution,true);
  const [heat] = solveRows(['diff(z;y)=a^2diffn(z;x;2)+1','a=0.5'],evaluate,
    [{pde:{left:'y',right:'y'}}],true);
  for (const x of [-2,0,2]) near(evaluate(heat.code,x,.5),.5);
});

test('PDE detection preserves named functions and rejects mixed axes and evaluation points', () => {
  const [surface, partial, implicit] = solveRows(['f(x,y)=x*y','z=diff(f;y)','diff(f;y)=diffn(f;x;2)'],evaluate,[],true);
  assert.equal(surface.kind,'explicit');
  near(evaluate(partial.code,2,3),2);
  assert.equal(implicit.equation,undefined);
  for (const text of ['diff(u;y)=du/dt','diff(u;t)=diffn(v;x;2)','diff(u;t)=diffn(u;x;3)',
    'diff(u;t)=diff(diff(u;x);t)','diff(u;t)=diff(u;x;2)']) {
    const [row] = solveRows([text],evaluate);
    assert.equal(row.kind,'error',text);
    assert.equal(row.code,undefined);
  }
});

test('time slices reuse solutions, scalar and named bindings invalidate their data', () => {
  const cache = {};
  const pair = (a,time) => solveRows(['du/dt = -a du/dx','a='+a,'g(x)=a*x'],evaluate,
    [{cache,pde:{profile:'g(x)',time,left:'-2a-a^2*t'}}])[0];
  const first = pair(1,'0'), last = pair(1,'1'), changed = pair(2,'1');
  assert.equal(first.code.samples,last.code.samples);
  assert.notEqual(last.code.samples,changed.code.samples);
  near(evaluate(first.code,1),1);
  near(evaluate(last.code,1),0);
  near(evaluate(changed.code,1),-2);
  const [fn,derivative,ode] = solveRows(['f=x^2',"y=f'(x)","y' = f + a",'a=1'],evaluate);
  near(evaluate(fn.code,3),9);
  near(evaluate(derivative.code,3),6);
  near(evaluate(ode.code,1),2+1/3);
});

test('graphs, sections and surface meshes select independent solutions in the Wasm kernel', () => {
  const curve = solve("y'' = -y").code;
  const surface = solve(transport,{pde:{end:'.005'}},true).code;
  const view = {width:600,height:400,sx:50,sy:50,ox:300,oy:200};
  assert.ok(kernel.sample(curve,view).length);
  assert.ok(kernel.surface(surface,5).indices.length);
  assert.ok(kernel.intercepts(curve,view).length);
  near(kernel.evaluatePlane(surface,{axis:1,fixed:0},false,1),0);
  assert.ok(kernel.sample(surface,{...view,axis:1,fixed:.003}).length);
  assert.ok(kernel.surface(surface,5,false,false,false,{centers:[0,7,0]}).indices.length === 0);
  near(evaluate(compile('x^2'),3),9);
  near(evaluate(curve,Math.PI),-1);
  assert.throws(() => evaluate(Float64Array.of(61,0)),RangeError);
});

test('condition multipliers apply to the entire formula, including parameters, velocity and inflow', () => {
  const cache = {};
  const sliders = { initial0:{factor:-2}, initial1:{factor:.5} };
  const [ode] = solveRows(["y''=0",'k=3'],evaluate,[{ode:{initial0:'k+1',initial1:'2*pi',sliders}}]);
  near(evaluate(ode.code,1),-8+Math.PI);
  const boundary = { problem:'boundary', boundary1:'pi', sliders:{boundary1:{factor:-1}} };
  near(evaluate(solve("y''=0",{ode:boundary}).code,.5),-Math.PI/2);
  const pde = {profile:'x+2',left:'sin(t)',sliders:{profile:{factor:2},left:{factor:-3}}};
  const before = solve('df/dt=-df/dx',{pde,cache}).code;
  near(evaluate(before,1),4);
  near(evaluate(before,-2),-3*Math.sin(1));
  pde.sliders.profile.factor = 0;
  const after = solve('df/dt=-df/dx',{pde,cache}).code;
  near(evaluate(after,1),0);
  near(evaluate(before,1),4);
  const wave = {velocity:'cos(pi*x/4)',sliders:{velocity:{factor:2}}};
  near(evaluate(solve('d2f/dt2=d2f/dx2',{pde:wave}).code,0),8*Math.sin(Math.PI/4)/Math.PI,2e-5);
});

test('invalid input keeps the row editable, with no fabricated solution', () => {
  for (const [source,options] of [
    ["y'^2 = x"], ["y'' = sin(y'')"], ["y' = x",{ode:{initial0:''}}],
    ["y'=y",{ode:{x0:'12'}}], ["y''=0",{ode:{problem:'boundary',target1:'a0'}}],
    ["y'=y",{ode:{a:'1',b:'1'}}], ["y'''''''''=0"], ['df/dt=dg/dx'],
    ['df/dt=-d2f/dx2'], ['df/dt=xd f/dx'], ['df/dt=(df/dx)^2'],
    ['df/dt=d2f/dx3'], ['df/dt=df/dx',{pde:{right:'x'}}],
    ['df/dt=df/dx',{pde:{profile:'1/x'}}], [transport,{pde:{time:'-1'}}],
  ]) {
    const [row] = solveRows([source],evaluate,[options]);
    assert.equal(row.kind,'error',source);
    assert.equal(row.code,undefined);
    assert.ok(row.error);
  }
});
