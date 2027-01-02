import { axisValue, axisPosition } from './grid.mjs';

const axes = [0,1,2];
const mix = (a,b,t) => a.map((n,i) => n+t*(b[i]-n));
const inside = p => p.every(n => Math.abs(n)<=1.000001);

// Work in the normalized viewing cube, independently of camera rotation.
// Parameterize the first surface and trace the zero set of the second on it.
function surfaceField(kernel,v,curve) {
  const coord = (i,t) => axisValue(v.centers[i]+t*v.radii[i],v.logs[i]);
  const { code,implicit,complex } = curve;
  const field = ([x,y,z]) => {
    const u = coord(0,x), w = coord(1,y);
    if (implicit) return kernel.evaluate(code,u,w,coord(2,z));
    let height;
    if (complex) {
      const { re,im } = kernel.evaluateComplex(code,u,w);
      height = v.realImag ? re : Math.hypot(re,im);
    } else height = kernel.evaluate(code,u,w);
    return (axisPosition(height,v.logs[2])-v.centers[2])/v.radii[2]-z;
  };
  field.implicit = implicit;
  return field;
}

// A surface-net vertex is an average of edge roots. Put it back on the
// implicit surface along the dominant normal coordinate before testing it.
function project(field,p,axis) {
  const q = [...p];
  if (axis===2 && !field.implicit) {
    q[2] = 0;
    q[2] = field(q);
    return q;
  }
  for (let k=0; k<6; k++) {
    const a = field(q);
    if (a===0) return q;
    q[axis] += 1e-6;
    const step = a*1e-6/(field(q)-a);
    q[axis] -= step+1e-6;
    if (!(Math.abs(q[axis]-p[axis])<.1)) break;
    if (Math.abs(step)<1e-12) return q;
  }
  q[axis] = NaN;
  return q;
}

// An isolated contact need not lie on a mesh vertex or change sign. Look
// for a stationary zero in a local two-coordinate chart around a minimum.
function contact(p,axis,at,scale) {
  const i = (axis+1)%3, j = (axis+2)%3;
  const q = [...p], h = 1e-5;
  function value(x,y) {
    const r = [...q];
    r[i] += x;
    r[j] += y;
    return at(r);
  }
  for (let n=0; n<6; n++) {
    const f = at(q), l = value(-h,0), r = value(h,0), b = value(0,-h), t = value(0,h);
    const xx = l+r-2*f, yy = b+t-2*f;
    const xy = (value(h,h)+value(-h,-h)-value(h,-h)-value(-h,h))/4;
    const det = xx*yy-xy*xy;
    if (!(det>0)) return;
    const dx = .5*h*((r-l)*yy-(t-b)*xy)/det, dy = .5*h*((t-b)*xx-(r-l)*xy)/det;
    q[i] -= dx;
    q[j] -= dy;
    if (!(Math.hypot(q[i]-p[i],q[j]-p[j])<.07)) return;
    if (Math.hypot(dx,dy)<1e-8) return Math.abs(at(q))<=scale*1e-8 ? q : undefined;
  }
}

export function surfaceCrossings(kernel,v,a,b) {
  if (a.curve.implicit && !b.curve.implicit) [a,b] = [b,a];
  const { vertices:xyz,indices } = a.mesh, other = b.mesh.vertices;
  const f = surfaceField(kernel,v,a.curve), g = surfaceField(kernel,v,b.curve);
  if (xyz.length===other.length && xyz.every((n,i) => n===other[i]))
    return { lines:[],points:[] };
  const count = xyz.length/6;
  const values = new Float64Array(count), candidates = new Uint8Array(count);
  const magnitude = new Float64Array(count);
  function normal(i) {
    if (!a.curve.implicit) return 2;
    const x = Math.abs(xyz[i*6+3]), y = Math.abs(xyz[i*6+4]), z = Math.abs(xyz[i*6+5]);
    return z>=x && z>=y ? 2 : x>y ? 0 : 1;
  }
  const vertex = i => [xyz[6*i],xyz[6*i+1],xyz[6*i+2]];
  // Explicit height fields usually share a lattice. Reuse its samples,
  // particularly for integrals, without assuming domains or holes match.
  const aligned = !a.curve.implicit && !b.curve.implicit && xyz.length===other.length &&
    xyz.every((n,i) => i%6>1 || n===other[i]);
  for (let i=0; i<count; i++) {
    if (aligned) values[i] = other[6*i+2]-xyz[6*i+2];
    else {
      const p = project(f,vertex(i),normal(i));
      values[i] = g(p);
      // Suppress round-off sign noise on coincident implicit sheets.
      if (f.implicit && values[i]!==0) {
        p[normal(i)] += 1e-5;
        if (Math.abs(values[i])<1e-8*Math.abs(g(p)-values[i])) values[i]=0;
      }
    }
  }
  const lines = [], points = [], edges = new Map(), zeroEdges = new Set();
  const key = (i,j) => Math.min(i,j)*count+Math.max(i,j);
  // Parallel sheets may touch along a whole curve between mesh rows.
  // Use stored normals to bracket an extremum along a shared lattice edge,
  // then test the actual gap at the extremum, not just its interpolant.
  function tangent(i,j) {
    const dx = xyz[6*j]-xyz[6*i], dy = xyz[6*j+1]-xyz[6*i+1];
    const slope = (data,k) => -(dx*data[6*k+3]+dy*data[6*k+4])/data[6*k+5];
    const l = slope(other,i)-slope(xyz,i), r = slope(other,j)-slope(xyz,j);
    if (!(l*values[i]<0 && r*values[j]>0)) return;
    const id = key(i,j);
    if (edges.has(id)) return edges.get(id);
    const scale = Math.abs(values[i])+Math.abs(values[j]);
    let t = l/(l-r);
    if (Math.abs(values[i]+.5*t*l)>.15*scale) return;
    const p = vertex(i), q = vertex(j);
    const at = u => project(f,mix(p,q,u),2);
    for (let k=0; k<5 && t>0 && t<1; k++) {
      const hit = at(t), gap = g(hit);
      if (Math.abs(gap)<1e-10*scale) {
        edges.set(id,hit);
        return hit;
      }
      const a = g(at(t-.001)), b = g(at(t+.001));
      t -= .0005*(b-a)/(a+b-2*gap);
    }
    edges.set(id,null);
  }
  function crossing(i,j) {
    const id = key(i,j);
    if (edges.has(id)) return edges.get(id);
    const axis = normal(i);
    let l = vertex(i), r = vertex(j), left = values[i], right = values[j];
    const scale = Math.max(Math.abs(left),Math.abs(right));
    for (let k=0; k<18; k++) {
      const p = project(f,mix(l,r,k%4===3 ? .5 : left/(left-right)),axis);
      const value = g(p);
      if (!Number.isFinite(value)) break;
      if (Math.abs(value)<=scale*1e-7) {
        edges.set(id,p);
        return p;
      }
      if ((value<0)===(left<0)) { l=p; left=value; }
      else { r=p; right=value; }
    }
    // A discontinuity can flip the sign without ever reaching zero.
    edges.set(id,null);
  }
  function segment(p,q) {
    if (!p || !q) return;
    let lo = 0, hi = 1;
    for (const i of axes) {
      const d = q[i]-p[i];
      if (!d) { if (Math.abs(p[i])>1) return; continue; }
      const s = (-1-p[i])/d, t = (1-p[i])/d;
      lo = Math.max(lo,Math.min(s,t));
      hi = Math.min(hi,Math.max(s,t));
    }
    if (lo<hi) lines.push([mix(p,q,lo),mix(p,q,hi)]);
  }
  const linked = new Set();
  for (let k=0; k<indices.length; k+=3) {
    const tri = [indices[k],indices[k+1],indices[k+2]];
    const [x,y,z] = tri.map(i => values[i]);
    if (!Number.isFinite(x+y+z)) continue;
    const min = Math.min(x,y,z), max = Math.max(x,y,z);
    if (min===0 && max===0) {
      for (const i of tri) candidates[i]=2;
      continue;
    }
    const hits = [];
    for (let m=0; m<3; m++) {
      const i = tri[m], j = tri[(m+1)%3], value = values[i];
      magnitude[i] = Math.max(magnitude[i],Math.abs(min),Math.abs(max));
      if (Math.abs(value)>Math.abs(values[j]) || Math.abs(value)>Math.abs(values[tri[(m+2)%3]]) ||
          min<0 && max>0) candidates[i]=2;
      else if (!candidates[i]) candidates[i]=1;
      if (value===0) hits.push(i);
      else if (values[j]!==0 && (value<0)!==(values[j]<0)) hits.push(crossing(i,j));
      else if (aligned && (min>0 || max<0)) {
        const p = tangent(i,j);
        if (p) hits.push(p);
      }
    }
    if (hits.length!==2) continue;
    const [i,j] = hits;
    if (typeof i==='number' && typeof j==='number') {
      if (zeroEdges.has(key(i,j))) continue;
      zeroEdges.add(key(i,j));
    }
    const ends = hits.map(h => {
      if (typeof h!=='number') return h;
      linked.add(h);
      const p = project(f,vertex(h),normal(h));
      return Math.abs(g(p))<=magnitude[h]*1e-7 ? p : null;
    });
    segment(...ends);
  }
  let attempts = 0;
  for (let i=0; i<count && attempts<512; i++) {
    if (candidates[i]!==1 || linked.has(i) || Math.abs(values[i])>=magnitude[i]*.6) continue;
    attempts++;
    const axis = normal(i), p = vertex(i);
    const q = contact(p,axis,r => g(project(f,r,axis)),magnitude[i]);
    if (!q) continue;
    const hit = project(f,q,axis);
    if (inside(hit) && !points.some(r => axes.every(j => Math.abs(hit[j]-r[j])<1e-5))) points.push(hit);
  }
  return { lines,points };
}
