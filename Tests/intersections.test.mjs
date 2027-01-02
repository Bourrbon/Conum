import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solveRows } from '../Numerical Methods/expression.mjs';
import { createKernel } from '../Engine/wasm.mjs';
import { planeCrossings } from '../Engine/crossings.mjs';
import { surfaceCrossings } from '../Engine/seams.mjs';

const kernel = await createKernel(readFileSync(new URL('../Engine/kernel.wasm',import.meta.url)));
const close = (x,y) => assert.ok(Math.abs(x-y)<1e-6,x+' vs '+y);
function plane(sources,options={}) {
  const v = { width:903,height:651,sx:62,sy:65,ox:451.5,oy:325.5,...options };
  const lines = solveRows(sources,kernel.evaluate,[],v.axis!==undefined).map(({code,kind}) => {
    const surfaceImplicit = kind==='implicit';
    const curve = { code,surfaceImplicit,implicit:surfaceImplicit || v.axis===2 };
    return { curve,segments:kernel.sample(code,v,surfaceImplicit).slice() };
  });
  return planeCrossings(kernel,v,lines);
}

test('2D crossings use the original equations, with one marker at a triple intersection', () => {
  const [hit,...extra] = plane(['y=x','y=2-x','x=1']);
  assert.equal(extra.length,0);
  close(hit.x,1);
  close(hit.y,1);
  for (const [a,b,x,y] of [
    ['y=x','x^2+y^2=4',Math.sqrt(2),Math.sqrt(2)],
    ['x^2+y^2=4','(x-1)^2+y^2=4',.5,Math.sqrt(3.75)],
  ]) {
    const hits = plane([a,b]);
    assert.equal(hits.length,2);
    for (const p of hits) {
      close(Math.abs(p.x),x);
      close(Math.abs(p.y),y);
    }
  }
});

test('2D tangency, log scales, off-screen axes and sections', () => {
  const [touch] = plane(['y=(x-1.23)^2+2','y=2']);
  close(touch.x,1.23);
  close(touch.y,2);
  close(plane(['y=sqrt(x-1.23)','y=0'])[0].x,1.23);
  close(plane(['y=(x-1)^3','y=0'])[0].x,1);
  const [log] = plane(['y=x','y=100'],{logX:true,logY:true,ox:-50,oy:700});
  close(log.x,100);
  close(log.y,100);
  const [section] = plane(['z=x+y','z=x-y+2'],{axis:0,fixed:3});
  close(section.x,1);
  close(section.y,4);
  assert.equal(plane(['z=x^2+y^2','z=2x'],{axis:2,fixed:2}).length,2);
});

test('2D rejects gaps, coincident curves, near misses and poles', () => {
  for (const pair of [['y=x','y=x'],['y=x','y=x+.001'],['y=1/(x-.1)','y=0'],
    ['y=sign(x-.1)','y=.2'],['y=x^2+.00001','y=0'],['y=(x-1)^2','y=x^2-2x+1']])
    assert.deepEqual(plane(pair),[],pair.join(', '));
});

const scene = { centers:[0,0,0],radii:[5,5,5],logs:[false,false,false] };
function space(sources,v=scene) {
  const items = solveRows(sources,v.complex ? kernel.evaluateComplex : kernel.evaluate,[],
    v.complex ? 'complex' : true).map(({code,kind}) => {
    const curve = { code,implicit:kind==='implicit',complex:v.complex };
    const mesh = kernel.surface(code,5,curve.implicit,v.complex,v.realImag,v);
    assert.ok(mesh.indices.length);
    return { curve,mesh };
  });
  return surfaceCrossings(kernel,v,...items);
}

test('3D curves lie on both surfaces and stay inside the viewing cube', () => {
  for (const [a,b,z] of [['z=4','z=x^2+y^2',4],['x^2+y^2+z^2=4','z=0',0]]) {
    const { lines,points } = space([a,b]);
    assert.deepEqual(points,[]);
    assert.ok(lines.length>100);
    const counts = new Map();
    for (const p of lines.flat()) {
      const [x,y,h] = p.map(n => 5*n);
      close(x*x+y*y,4);
      close(h,z);
      const key = p.map(n => n.toFixed(7)).join();
      counts.set(key,(counts.get(key)??0)+1);
    }
    assert.ok([...counts.values()].every(n => n===2),'closed loop');
  }
  const { lines } = space(['z=x','z=y']);
  assert.ok(lines.length>0);
  for (const [x,y,z] of lines.flat()) {
    close(x,y);
    close(y,z);
    assert.ok(Math.abs(z)<=1);
  }
  const tangent = space(['z=(x-.13)^2','z=0']);
  assert.ok(tangent.lines.length>=128);
  for (const [x,,z] of tangent.lines.flat()) {
    close(x*5,.13);
    close(z,0);
  }
});

test('two implicit spheres and isolated contacts, including off-grid minima', () => {
  const sphere = 'x^2+y^2+z^2=4';
  const { lines } = space([sphere,'(x-1)^2+y^2+z^2=4']);
  assert.ok(lines.length>50);
  for (const [x,y,z] of lines.flat()) {
    close(x,.1);
    close(x*x+y*y+z*z,.16);
  }
  for (const [a,b,expected] of [
    [sphere,'z=2',[0,0,2]], [sphere,'(x-4)^2+y^2+z^2=4',[2,0,0]],
    ['z=(x-1.23)^2+(y-1.124)^2+2','z=2',[1.23,1.124,2]],
  ]) {
    const hit = space([a,b]);
    assert.equal(hit.lines.length,0);
    assert.equal(hit.points.length,1);
    hit.points[0].forEach((n,i) => close(5*n,expected[i]));
  }
});

test('no spurious 3D lines from overlapping projections, identical sheets or poles', () => {
  const sphere = 'x^2+y^2+z^2=4';
  for (const pair of [[sphere,sphere],['z=x','z=x'],['z=x','z=x+.001'],
    ['z=0','z=1/(x-.1)'],['z=x^2+y^2+.0001','z=0']])
    assert.deepEqual(space(pair),{ lines:[],points:[] },pair.join(', '));
});

test('3D compares plotted heights in complex modes and logarithmic coordinates', () => {
  for (const realImag of [true,false]) {
    const { lines } = space(['f(z)=z','w=1+i'],{...scene,complex:true,realImag});
    assert.ok(lines.length>100);
    for (const [x,y,z] of lines.flat()) {
      close(5*z,realImag ? 1 : Math.SQRT2);
      close(realImag ? x : Math.hypot(x,y),z);
    }
  }
  const { lines } = space(['z=x','z=2'],{...scene,logs:[true,false,true],radii:[2,5,3]});
  assert.ok(lines.length>100);
  for (const [x,,z] of lines.flat()) {
    close(10**(2*x),2);
    close(10**(3*z),2);
  }
});
