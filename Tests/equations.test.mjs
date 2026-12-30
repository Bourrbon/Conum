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
  for (const method of ['crank','implicit']) {
    const pde = {method,profile:'cos(pi*x/4)'};
    near(evaluate(solve('∂u/∂t=∂²u/∂x²',{pde}).code,0),Math.exp(-k*k),method === 'crank' ? 1e-5 : .001);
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
