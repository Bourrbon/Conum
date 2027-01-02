import { tr } from '../i18n.mjs';
import { gridStep, formatNumber, axisPosition, axisTicks, axisOpacity } from 'grid';
import { limitCenter } from 'scale';
import { projection, surfaceRenderer, rasterize, pickSurface, markOccluded, phaseStops, phaseColor,
  imaginaryStops, imaginaryColor } from 'surfaces';
import { surfaceCrossings } from 'seams';
import { drawNode } from 'preview';

export function drawCrossings(ctx,v,colors) {
  if (!v.crossings.length) return;
  ctx.save();
  ctx.setTransform(v.dpr,0,0,v.dpr,0,0);
  ctx.lineCap = 'round';
  for (const hidden of [true,false]) {
    ctx.globalAlpha = hidden ? .38 : 1;
    ctx.beginPath();
    for (const stroke of v.crossings) {
      if (!!stroke.hidden!==hidden || stroke.point) continue;
      ctx.moveTo(stroke.a[0],stroke.a[1]);
      ctx.lineTo(stroke.b[0],stroke.b[1]);
    }
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = colors.background;
    ctx.stroke();
    ctx.lineWidth = 2.3;
    ctx.strokeStyle = colors.label;
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = colors.background;
    ctx.fillStyle = colors.label;
    for (const { a,point,hidden:covered } of v.crossings)
      if (point && !!covered===hidden) drawNode(ctx,a[0],a[1],4.8);
  }
  ctx.restore();
}

function pickCrossing({ v,crossings,color },p,touch) {
  let best = touch ? 22 : 8, depth = -Infinity, hit;
  for (const { a,b,start,end } of crossings) {
    const dx = b[0]-a[0], dy = b[1]-a[1];
    const t = Math.max(0,Math.min(1,((p.x-a[0])*dx+(p.y-a[1])*dy)/(dx*dx+dy*dy || 1)));
    const px = a[0]+t*dx, py = a[1]+t*dy, z = a[2]+t*(b[2]-a[2]);
    const d = Math.hypot(p.x-px,p.y-py);
    if (d>best || d===best && z<=depth) continue;
    best = d;
    depth = z;
    const position = start.map((n,i) => v.centers[i]+v.radii[i]*(n+t*(end[i]-n)));
    hit = { px,py,position,coords:position.map((n,i) => v.logs[i] ? 10**n : n),color };
  }
  return hit;
}

// Keep the picked point at the same place in the newly sampled cube.
// In empty space use the plane through the center facing the camera.
export function anchorZoom(orbit, before, after, point, hit) {
  const depth = hit ? before.depth.reduce((sum,n,i) =>
    sum + n*(hit[i]-before.centers[i])/before.radii[i], 0) : 0;
  const horizontal = (point.x-before.width/2)/before.scale;
  const vertical = (before.centerY-point.y)/before.scale;
  orbit.focus = before.radii.map((r,i) => {
    const position = horizontal*before.right[i] + vertical*before.up[i] + depth*before.depth[i];
    const shift = before.centers[i]-after.centers[i] + position*(r-after.radii[i]);
    return limitCenter(orbit.focus[i]+shift, before.logs[i]);
  });
}

// Keep the scale in the plot itself so a PNG is also self-explanatory.
function legend(ctx, { width, height, dpr, realImag, radius }, colors) {
  const inset = width < 500 ? 14 : 24;
  const x = inset + 65, y = height - inset - 23;
  const length = Math.min(196, width - x - 82);
  if (length < 90 || height < 155) return;
  ctx.save();
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic 16px Georgia, serif';
  ctx.fillStyle = colors.label;
  ctx.fillText(realImag ? 'Im f(z)' : 'arg f(z)', inset, y + 6);
  const gradient = ctx.createLinearGradient(x,0,x+length,0);
  const stops = realImag ? imaginaryStops : phaseStops;
  stops.forEach((rgb,i) => gradient.addColorStop(i/(stops.length-1), 'rgb(' + rgb + ')'));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.roundRect(x, y, length, 11, 5);
  ctx.fill();
  ctx.font = '12px "Segoe UI", sans-serif';
  ctx.fillStyle = colors.label;
  ctx.textAlign = 'center';
  const half = +(radius*Math.atanh(.5)).toPrecision(3);
  const labels = realImag ? ['−∞',formatNumber(-half),'0',formatNumber(half),'+∞'] : ['−π','−π/2','0','π/2','π'];
  labels.forEach((label,i) => {
    if (length >= 128 || !(i%2)) ctx.fillText(label, x + length*i/4, y+23);
  });
  ctx.restore();
}

// Match the draggable segments to the graduated edges used for drawing.
export function sceneAxes(v) {
  const { xy, complex } = v;
  const modulus = complex && !v.realImag;
  const floor = v.fixedAxes || modulus || v.depth[2] >= 0 ? -1 : 1;
  const edge = modulus && v.depth[2] < 0 ? -1 : 1;
  const frontX = v.fixedAxes ? -1 : edge*(Math.sign(v.depth[0]) || 1);
  const frontY = v.fixedAxes ? -1 : edge*(Math.sign(v.depth[1]) || 1);
  const leftX = v.fixedAxes ? -1 : -Math.sign(v.right[0]) || -1;
  const leftY = v.fixedAxes ? -1 : -Math.sign(v.right[1]) || -1;
  // With fixed axes, all three edges start at the same world-space
  // corner. Rotation never moves a scale to another side of the box.
  const axes = [
    { name: complex ? 'Re z' : 'x', point: t => xy(t,frontY,floor) },
    { name: complex ? 'Im z' : v.evolution ? 't' : 'y', point: t => xy(frontX,t,floor) },
    { name: modulus ? '|f(z)|' : complex ? 'Re f(z)' : 'z',
      point: t => xy(leftX,leftY,t) },
  ];
  // In an edge-on view use the longer of two coincident scales. Hit
  // testing and labels must agree about which scale is visible.
  for (const [i,axis] of axes.entries()) {
    const length = Math.hypot(v.right[i],v.up[i]);
    // At some rotations the fixed vertical edge extends above a short
    // surface. Stop the arrow at the viewport, keeping its scale unchanged.
    const [x,y] = axis.point(0);
    const dx = v.scale*v.right[i], dy = -v.scale*v.up[i];
    const limit = (pos,delta,size) => delta === 0 ? Infinity :
      ((delta > 0 ? size-6 : 6)-pos)/delta;
    axis.tip = Math.min(1+Math.min(.2,14/(v.scale*length)),
      limit(x,dx,v.width), limit(y,dy,v.height));
    axis.end = Math.min(1,axis.tip - 8/(v.scale*length));
    axis.hidden = length < .07 || (v.fixedAxes && axes.some((_,j) => {
      const other = Math.hypot(v.right[j],v.up[j]);
      return (other > length || (other === length && j < i)) &&
        v.right[i]*v.right[j]+v.up[i]*v.up[j] > .995*length*other;
    }));
  }
  // With automatic axes the vertical scale may lie on only one front face.
  const faces = {
    xy: { point: ([x,y]) => xy(x,y,floor), axes: 'xy' },
    xz: { point: ([x,,z]) => xy(x,frontY,z), axes: leftY === frontY ? 'xz' : 'x' },
    yz: { point: ([,y,z]) => xy(frontX,y,z), axes: leftX === frontX ? 'yz' : 'y' },
  };
  return { floor, axes, faces };
}

export function nearestAxis(v, p) {
  const { axes } = sceneAxes(v);
  let nearest;
  axes.forEach(({ name, point, hidden, end }, axis) => {
    const [x,y] = point(0);
    const dx = v.right[axis], dy = -v.up[axis], length = Math.hypot(dx,dy);
    if (hidden) return;
    const t = Math.max(-1, Math.min(end, ((p.x-x)*dx+(p.y-y)*dy)/(v.scale*length**2)));
    const [a,b] = point(t);
    const distance = Math.hypot(p.x-a, p.y-b);
    if (!nearest || distance < nearest.distance)
      nearest = { axis, name, distance, dx: dx/length, dy: dy/length };
  });
  return nearest;
}

function frame(ctx, v, settings, colors, bands) {
  const { xy, radii, centers, logs, scale, dpr, width, height, complex } = v;
  const { floor, axes, faces } = sceneAxes(v);
  const origin = radii.map((radius,i) => -centers[i]/radius);
  const ticks = radii.map((radius,i) => {
    return axisTicks(centers[i]-radius, centers[i]+radius, Math.max(125,scale*1.15)/radius, logs[i])
      .map(tick => ({ ...tick, t: (tick.t-centers[i])/radius }));
  });
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.fillStyle = colors.background;
  ctx.fillRect(0,0,width,height);
  function line(a, b) { ctx.moveTo(...a); ctx.lineTo(...b); }
  function stroke(color, weight) {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
  if (settings.grid) {
    for (const minor of settings.minor ? [true,false] : [false]) {
      ctx.beginPath();
      for (const tick of ticks[0]) if (tick.minor === minor)
        line(xy(tick.t,-1,floor),xy(tick.t,1,floor));
      for (const tick of ticks[1]) if (tick.minor === minor)
        line(xy(-1,tick.t,floor),xy(1,tick.t,floor));
      stroke(minor ? colors.minor : colors.major, minor ? .75 : 1);
    }
    ctx.beginPath();
    ctx.moveTo(...xy(-1,-1,floor));
    for (const [x,y] of [[1,-1],[1,1],[-1,1]]) ctx.lineTo(...xy(x,y,floor));
    ctx.closePath();
    stroke(colors.major, .65);
  }
  for (const { interval: [lo,hi], color } of bands) {
    if (logs[0] && hi <= 0) continue;
    const a = Math.max(-1, (axisPosition(logs[0] ? Math.max(0,lo) : lo,logs[0])-centers[0])/radii[0]);
    const b = Math.min(1, (axisPosition(hi,logs[0])-centers[0])/radii[0]);
    if (a > b) continue;
    ctx.beginPath();
    ctx.moveTo(...xy(a,-1,floor));
    for (const [x,y] of [[b,-1],[b,1],[a,1]]) ctx.lineTo(...xy(x,y,floor));
    ctx.fillStyle = color;
    ctx.globalAlpha = .17;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  return { ticks, axes, origin, faces };
}

function drawAxes(ctx, v, settings, colors, { ticks, axes, origin }) {
  const { xy, logs, dpr, width, height, complex } = v;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  function line(a,b) { ctx.moveTo(...a); ctx.lineTo(...b); }
  function stroke(color, weight) {
    ctx.save();
    ctx.globalAlpha = axisOpacity(settings);
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
    ctx.restore();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.fillStyle = colors.label;
  ctx.beginPath();
  if (!v.fixedAxes) {
    const [x0,y0,z0] = origin;
    if (Math.abs(y0)<=1 && Math.abs(z0)<=1) line(xy(-1,y0,z0), xy(1,y0,z0));
    if (Math.abs(x0)<=1 && Math.abs(z0)<=1) line(xy(x0,-1,z0), xy(x0,1,z0));
    if (Math.abs(x0)<=1 && Math.abs(y0)<=1) line(xy(x0,y0,-1), xy(x0,y0,1));
    ctx.setLineDash([4,4]);
    stroke(colors.major,1.1);
    ctx.setLineDash([]);
  }
  const used = [];
  function label(text, x, y) {
    const half = ctx.measureText(text).width/2;
    if (x < half || x > width-half || y < 9 || y > height-9 ||
        used.some(p => Math.abs(x-p[0])<half+p[2]+7 && Math.abs(y-p[1])<17)) return;
    used.push([x,y,half]);
    ctx.strokeStyle = colors.background;
    ctx.lineWidth = 3.5;
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  }
  for (let axis=0; axis<3; ++axis) {
    const x = v.right[axis], y = -v.up[axis], length = Math.hypot(x,y);
    if (axes[axis].hidden) continue;
    const dx = x/length, dy = y/length;
    const { point } = axes[axis];
    const name = (logs[axis] ? 'log ' : '') + axes[axis].name;
    const [cx,cy] = point(0);
    const sign = Math.sign((cx-width/2)*dy-(cy-v.centerY)*dx) || 1;
    ctx.beginPath();
    const tip = point(axes[axis].tip);
    line(point(-1), tip);
    for (const s of [1,-1]) line(tip, [tip[0]-dx*9+s*dy*4,tip[1]-dy*9-s*dx*4]);
    for (const { t, minor } of ticks[axis]) {
      if (minor || t > axes[axis].end) continue;
      const [a,b] = point(t);
      line([a+dy*3,b-dx*3],[a-dy*3,b+dx*3]);
    }
    if (v.fixedAxes && !settings.transparentAxes) stroke(colors.background,3);
    stroke(colors.axis,1.1);
    if (!settings.labels) continue;
    ctx.font = complex ? 'italic 17px Georgia, serif' : 'italic 19px Georgia, serif';
    const half = ctx.measureText(name).width/2 + 3;
    const offset = axis === 2 && tip[1] < 24 ? half+5 : dx*(complex ? 22 : 13);
    label(name, Math.max(half,Math.min(width-half,tip[0]+offset)),
      Math.max(12, Math.min(height-12,tip[1]+dy*13)));
    ctx.font = '12px "Segoe UI", sans-serif';
    for (const tick of ticks[axis]) {
      if (!tick.label || tick.t > axes[axis].end || Math.abs(tick.t) > .98 && tick.label !== '0') continue;
      const [a,b] = point(tick.t);
      label(tick.label, a+sign*dy*15, b-sign*dx*15);
    }
  }
}

export function createSpace(kernel, host, redraw) {
  const renderer = surfaceRenderer(host, redraw);
  const samples = new WeakMap();
  const pairs = new WeakMap();
  function intersections(v,meshes) {
    const strokes = [];
    const screen = p => [...v.xy(...p),p[0]*v.depth[0]+p[1]*v.depth[1]+p[2]*v.depth[2]];
    for (let i=0; i<meshes.length; i++) for (let j=i+1; j<meshes.length; j++) {
      const a = meshes[i], b = meshes[j];
      if (!pairs.has(a.mesh)) pairs.set(a.mesh,new WeakMap());
      const cache = pairs.get(a.mesh);
      if (!cache.has(b.mesh)) cache.set(b.mesh,surfaceCrossings(kernel,v,a,b));
      const { lines,points } = cache.get(b.mesh);
      for (const [start,end] of lines)
        strokes.push({ start,end,a:screen(start),b:screen(end) });
      for (const start of points) {
        const a = screen(start);
        strokes.push({ start,end:start,a,b:a,point:true });
      }
    }
    if (strokes.length) markOccluded(v,meshes,strokes);
    return strokes;
  }
  let mask;
  // Preserve the bare grid under translucent surfaces. Saturating the alpha
  // of a copy leaves the actual surface colors and opacity untouched.
  function coveredGrid(grid, surface, opacity) {
    mask ??= document.createElement('canvas').getContext('2d');
    const { canvas } = mask;
    if (canvas.width !== grid.width) canvas.width = grid.width;
    if (canvas.height !== grid.height) canvas.height = grid.height;
    mask.globalCompositeOperation = 'copy';
    mask.drawImage(surface, 0, 0);
    mask.globalCompositeOperation = 'lighter';
    // At a silhouette edge just one of four MSAA samples may be covered.
    // Double until even that sample saturates in the 8-bit mask.
    const minAlpha = Math.max(1, Math.floor(255*opacity/4));
    for (let a=minAlpha; a<255; a*=2) mask.drawImage(canvas, 0, 0);
    mask.globalCompositeOperation = 'source-in';
    mask.drawImage(grid, 0, 0);
    return canvas;
  }
  let visible;
  let top = Math.SQRT2;
  const scene = (view, orbit) => projection(view, orbit, top);
  function sample(curve, v) {
    let data = samples.get(curve.code);
    const key = [v.radius, ...v.radii, ...v.centers, ...v.logs, curve.complex, v.realImag].join();
    if (data?.key !== key) {
      const start = performance.now();
      data = { key };
      try {
        data.mesh = kernel.surface(curve.code, v.radius, curve.implicit, curve.complex, v.realImag, v);
        const { indices, vertices } = data.mesh;
        let extent = 2;
        for (const index of indices) {
          const i = index*6;
          const z = v.complex && !v.realImag ? Math.max(0,vertices[i+2]) : vertices[i+2];
          extent = Math.max(extent, vertices[i]**2 + vertices[i+1]**2 + z**2);
        }
        data.mesh.top = Math.sqrt(Math.min(3,extent));
        if (curve.complex && !data.mesh.vertices.length) data.error = tr('space.noValues');
      }
      catch (err) {
        if (!(err instanceof RangeError)) throw err;
        data.error = err.message;
      }
      data.ms = performance.now()-start;
      data.count = kernel.integrationCount();
      samples.set(curve.code, data);
    }
    curve.report?.(data.ms, data.error, data.count);
    return data.mesh;
  }
  return {
    scene,
    get name() { return renderer.name; },
    draw(ctx, view, orbit, settings, colors, curves, exporting = false) {
      let v = scene(view, orbit);
      const meshes = [], bands = [];
      for (const curve of curves) {
        if (curve.interval) { bands.push(curve); continue; }
        if (!curve.code) continue;
        const mesh = sample(curve, v);
        if (mesh?.indices.length) meshes.push({ mesh, curve });
      }
      top = Math.max(Math.SQRT2, ...meshes.map(({mesh}) => mesh.top));
      v = scene(view, orbit);
      v.evolution = !!meshes.length && meshes.every(({curve}) => curve.timeAxis === 't');
      v.lines = v.radii.map((r,i) => {
        const step = gridStep(Math.max(125,v.scale*1.15)/r);
        return 2*r/(v.logs[i] && r >= 1 ? Math.max(1,step) : step);
      });
      v.gridOffset = v.lines.map((lines,i) => (v.centers[i]/v.radii[i]*lines) % 1);
      const layout = frame(ctx, v, settings, colors, bands);
      const crossings = intersections(v,meshes);
      let layer;
      if (exporting) {
        layer = document.createElement('canvas');
        layer.width = ctx.canvas.width;
        layer.height = ctx.canvas.height;
        rasterize(layer.getContext('2d'), v, meshes);
      } else {
        visible = { v, meshes, crossings, color:colors.label };
        layer = renderer.draw(v, meshes);
      }
      if (settings.axes) {
        const opacity = Math.min(1, ...meshes.map(({curve}) => curve.opacity || 1));
        const cover = opacity < 1 && layer && coveredGrid(ctx.canvas, layer, opacity);
        drawAxes(ctx,v,settings,colors,layout);
        if (cover) {
          ctx.resetTransform();
          ctx.drawImage(cover, 0, 0);
        }
      }
      if (v.complex && meshes.some(({ curve }) => curve.phase)) legend(ctx, v, colors);
      if (exporting) {
        ctx.resetTransform();
        ctx.drawImage(layer, 0, 0);
      }
      return { ...v, crossings, axes: layout.axes, faces: layout.faces };
    },
    hit(p,touch) {
      return visible && (pickCrossing(visible,p,touch) ?? pickSurface(visible.v, visible.meshes, p));
    },
    pick(p,touch) {
      const hit = this.hit(p,touch);
      if (!hit?.curve?.complex) return hit;
      const [x,y] = hit.coords;
      const { re, im } = kernel.evaluateComplex(hit.curve.code, x, y);
      const modulus = Math.hypot(re, im);
      if (!Number.isFinite(modulus)) return;
      hit.value = { re, im, modulus, angle: modulus ? Math.atan2(im || 0, re) : NaN };
      if (hit.curve.phase) {
        const color = visible.v.realImag ? imaginaryColor(im, visible.v.radius) : phaseColor(hit.value.angle);
        hit.color = 'rgb(' + color.subarray(0,3) + ')';
      }
      return hit;
    },
  };
}
