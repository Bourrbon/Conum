import { axisValue, axisPosition } from './grid.mjs';

// Use the actual, clipped strokes to seed the search. Only pairs of nearby
// segments need numerical work, even for unordered implicit contours.
function cells(data, visit) {
  for (let i=0; i<data.length; i+=4) {
    const x = data[i], y = data[i+1], u = data[i+2], v = data[i+3];
    const left = Math.floor((Math.min(x,u)-.25)/12), right = Math.floor((Math.max(x,u)+.25)/12);
    const top = Math.floor((Math.min(y,v)-.25)/12), bottom = Math.floor((Math.max(y,v)+.25)/12);
    for (let a=left; a<=right; a++) for (let b=top; b<=bottom; b++)
      visit(a+b*65536,i);
  }
}

export function planeCrossings(kernel, v, lines) {
  const found = [], bins = new Map();
  const xAt = px => axisValue((px-v.ox)/v.sx,v.logX);
  const yAt = py => axisValue((v.oy-py)/v.sy,v.logY);
  function field(curve) {
    const implicit = curve.surfaceImplicit ?? curve.implicit;
    if (curve.implicit) return (px,py) => kernel.evaluatePlane(curve.code,v,implicit,xAt(px),yAt(py));
    const height = x => kernel.evaluatePlane(curve.code,v,implicit,x);
    const residual = (px,py) => height(xAt(px))-yAt(py);
    residual.height = height;
    return residual;
  }
  function add(px,py,x=xAt(px),y=yAt(py)) {
    if (!(px>=0 && py>=0 && px<=v.width && py<=v.height)) return;
    if (!found.some(p => Math.hypot(p.px-px,p.py-py)<.75)) found.push({px,py,x,y});
  }
  // A domain endpoint (for instance sqrt(x-a)) has no two-sided derivative.
  // Bisect in world coordinates to retain the last representable argument.
  function endpoint(f,g,x,y,h) {
    if (!f.height) return;
    let a = xAt(x-h), b = xAt(x+h);
    if (!Number.isFinite(f.height(a))) [a,b]=[b,a];
    if (!Number.isFinite(f.height(a)) || Number.isFinite(f.height(b))) return;
    for (let k=0; k<54; k++) {
      const m = a+(b-a)*.5;
      if (m===a || m===b) break;
      if (Number.isFinite(f.height(m))) a=m;
      else b=m;
    }
    const value = f.height(a);
    const px = v.ox+axisPosition(a,v.logX)*v.sx, py = v.oy-axisPosition(value,v.logY)*v.sy;
    if (!(Math.abs(py-y)<2)) return;
    const change = Math.max(Math.abs(g(px+h,py)-g(px-h,py)),Math.abs(g(px,py+h)-g(px,py-h)));
    if (change>0 && Math.abs(g(px,py))<=change*1e-5) add(px,py,a,value);
  }
  // Solve F=G=0 in pixels so that independent zoom and log scales count
  // equally. A small final correction is required on both original graphs.
  function refine(f,g,x,y) {
    const h = .001, x0 = x, y0 = y;
    for (let k=0; k<28; k++) {
      const a = f(x,y), dx = f(x+h,y)-f(x-h,y), dy = f(x,y+h)-f(x,y-h);
      const b = g(x,y), du = g(x+h,y)-g(x-h,y), dv = g(x,y+h)-g(x,y-h);
      if (!Number.isFinite(dx) || !Number.isFinite(du)) {
        endpoint(f,g,x0,y0,1.5);
        endpoint(g,f,x0,y0,1.5);
        return;
      }
      const det = dx*dv-dy*du;
      const angle = Math.abs(det)/(Math.hypot(dx,dy)*Math.hypot(du,dv));
      if (!(angle>1e-12)) return;
      if (angle<1e-5 && f.height && g.height) {
        // A flat crossing can converge very slowly by Newton iteration.
        // Bisect the difference directly when there is a sign bracket.
        let l=x-.25, r=x+.25;
        const left=f(l,y)-g(l,y), right=f(r,y)-g(r,y);
        if (left*right<0 && Math.max(Math.abs(left),Math.abs(right))>
            64*Number.EPSILON*Math.max(Math.abs(f.height(xAt(l))),Math.abs(g.height(xAt(r))))) {
          for (let i=0; i<40; i++) {
            const mid=(l+r)/2, value=f(mid,y)-g(mid,y);
            if (!value) { l=r=mid; break; }
            if ((value<0)===(left<0)) l=mid; else r=mid;
          }
          const px=(l+r)/2, u=xAt(px), height=f.height(u);
          const py=v.oy-axisPosition(height,v.logY)*v.sy;
          if (Math.abs(py-y0)<6 && Math.abs(height-g.height(u))<Math.abs(left-right)*1e-7)
            add(px,py,u,height);
          return;
        }
      }
      const sx = 2*h*(a*dv-b*dy)/det, sy = 2*h*(b*dx-a*du)/det;
      x -= sx;
      y -= sy;
      if (!(Math.hypot(x-x0,y-y0) < 6)) return;
      if (Math.hypot(sx,sy) < 1e-7) {
        if (!(Math.abs(f(x,y))*2*h <= 1e-7*Math.hypot(dx,dy) &&
              Math.abs(g(x,y))*2*h <= 1e-7*Math.hypot(du,dv))) return;
        if (angle<1e-5 && f.height && g.height) {
          // Algebraically equal formulas can have different rounding errors.
          // Check that the curves actually separate on both sides.
          for (const p of [x-.25,x+.25]) {
            const u = f.height(xAt(p)), w = g.height(xAt(p));
            if (Math.abs(u-w)<=64*Number.EPSILON*Math.max(Math.abs(u),Math.abs(w))) return;
          }
        }
        if (Math.abs(x-v.ox)<1e-5 && f(v.ox,y)===0 && g(v.ox,y)===0) x=v.ox;
        if (Math.abs(y-v.oy)<1e-5 && f(x,v.oy)===0 && g(x,v.oy)===0) y=v.oy;
        add(x,y);
        return;
      }
    }
  }
  let budget = 8192;
  for (const [index,{ curve,segments:a }] of lines.entries()) {
    const f = field(curve);
    cells(a,(key,i) => {
      if (budget<=0) return;
      const bucket = bins.get(key);
      if (!bucket) return;
      const x = a[i], y = a[i+1], dx = a[i+2]-x, dy = a[i+3]-y;
      for (const other of bucket) {
        const { data:b,j,g } = other;
        const u = b[j]-x, w = b[j+1]-y, du = b[j+2]-b[j], dw = b[j+3]-b[j+1];
        if (Math.abs(2*u+du-dx)>Math.abs(dx)+Math.abs(du)+1 ||
            Math.abs(2*w+dw-dy)>Math.abs(dy)+Math.abs(dw)+1) continue;
        const det = dx*dw-dy*du;
        const t = (u*dw-w*du)/det, s = (u*dy-w*dx)/det;
        // Nearby chords need not cross at a tangency. Start slightly off
        // the vertex in that case, where the Jacobian still has full rank.
        const r = t>=0 && t<=1 && s>=0 && s<=1 ? t : .5;
        if (det===0 && u*dy===w*dx) continue;
        if (--budget<0) break;
        refine(f,g,x+r*dx,y+r*dy);
      }
    });
    if (budget<=0) break;
    if (index===lines.length-1) break;
    cells(a,(key,j) => {
      if (!bins.has(key)) bins.set(key,[]);
      bins.get(key).push({ data:a,j,g:f });
    });
  }
  return found;
}
