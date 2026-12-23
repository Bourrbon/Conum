import { gridStep, formatNumber, axisPosition, axisTicks } from 'grid';
import { projection, surfaceRenderer, rasterize, pickSurface, phaseStops, phaseColor,
  imaginaryStops, imaginaryColor } from 'surfaces';

export const initialOrbit = () => ({ yaw: .65, pitch: .78, zoom: 1, focus: [0,0,0] });

// Keep the picked point at the same place in the newly sampled cube.
// In empty space use the plane through the center facing the camera.
export function anchorZoom(orbit, before, after, point, destination, hit) {
  const depth = hit ? before.depth.reduce((sum,n,i) =>
    sum + n*(hit[i]-before.centers[i])/before.radii[i], 0) : 0;
  const horizontal = (point.x-before.width/2)/before.scale;
  const vertical = (before.centerY-point.y)/before.scale;
  orbit.focus = before.radii.map((r,i) => {
    const position = horizontal*before.right[i] + vertical*before.up[i] + depth*before.depth[i];
    const motion = ((destination.x-point.x)*before.right[i] - (destination.y-point.y)*before.up[i])/before.scale;
    const shift = before.centers[i]-after.centers[i] + position*(r-after.radii[i]) - motion*after.radii[i];
    const limit = before.logs[i] ? 300 : 1e8;
    return Math.max(-limit, Math.min(limit, orbit.focus[i]+shift));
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
function sceneAxes(v) {
  const { xy, complex } = v;
  const modulus = complex && !v.realImag;
  const floor = modulus || v.depth[2] >= 0 ? -1 : 1;
  const edge = modulus && v.depth[2] < 0 ? -1 : 1;
  const frontX = edge*(Math.sign(v.depth[0]) || 1), frontY = edge*(Math.sign(v.depth[1]) || 1);
  const leftX = -Math.sign(v.right[0]) || -1, leftY = -Math.sign(v.right[1]) || -1;
  return { floor, axes: [
    { name: complex ? 'Re z' : 'x', point: t => xy(t,frontY,floor) },
    { name: complex ? 'Im z' : 'y', point: t => xy(frontX,t,floor) },
    { name: modulus ? '|f(z)|' : complex ? 'Re f(z)' : 'z', point: t => xy(leftX,leftY,t) },
  ] };
}

export function nearestAxis(view, orbit, p) {
  const v = projection(view, orbit);
  const { axes } = sceneAxes(v);
  let nearest;
  axes.forEach(({ name, point }, axis) => {
    const [x,y] = point(0);
    const dx = v.right[axis], dy = -v.up[axis], length = Math.hypot(dx,dy);
    if (length < .07) return;
    const t = Math.max(-1, Math.min(1, ((p.x-x)*dx+(p.y-y)*dy)/(v.scale*length**2)));
    const [a,b] = point(t);
    const distance = Math.hypot(p.x-a, p.y-b);
    if (!nearest || distance < nearest.distance)
      nearest = { axis, name, distance, dx: dx/length, dy: dy/length };
  });
  return nearest;
}

function frame(ctx, v, settings, colors, bands) {
  const { xy, radii, centers, logs, scale, dpr, width, height, complex } = v;
  const { floor, axes } = sceneAxes(v);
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
    stroke(colors.axis, .65);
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
  if (!settings.axes) return;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.fillStyle = colors.label;
  ctx.beginPath();
  const [x0,y0,z0] = origin;
  if (Math.abs(y0)<=1 && Math.abs(z0)<=1) line(xy(-1,y0,z0), xy(1,y0,z0));
  if (Math.abs(x0)<=1 && Math.abs(z0)<=1) line(xy(x0,-1,z0), xy(x0,1,z0));
  if (Math.abs(x0)<=1 && Math.abs(y0)<=1) line(xy(x0,y0,-1), xy(x0,y0,1));
  ctx.setLineDash([4,4]);
  stroke(colors.major,1.1);
  ctx.setLineDash([]);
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
    if (length < .07) continue;
    const dx = x/length, dy = y/length;
    const { point } = axes[axis];
    const name = (logs[axis] ? 'log ' : '') + axes[axis].name;
    const [cx,cy] = point(0);
    const sign = Math.sign((cx-width/2)*dy-(cy-v.centerY)*dx) || 1;
    ctx.beginPath();
    const tip = point(1+Math.min(.2, 14/(scale*length)));
    line(point(-1), tip);
    for (const s of [1,-1]) line(tip, [tip[0]-dx*9+s*dy*4,tip[1]-dy*9-s*dx*4]);
    for (const { t, minor } of ticks[axis]) {
      if (minor) continue;
      const [a,b] = point(t);
      line([a+dy*3,b-dx*3],[a-dy*3,b+dx*3]);
    }
    stroke(colors.axis,1.1);
    if (!settings.labels) continue;
    ctx.font = complex ? 'italic 17px Georgia, serif' : 'italic 19px Georgia, serif';
    if (complex && axis === 2) label(name, Math.max(28,tip[0] - (width < 500 ? 14 : 0)), tip[1]-13);
    else if (complex) label(name,Math.max(22,Math.min(width-22,tip[0]+dx*22)),tip[1]+dy*13);
    else label(name,tip[0]+dx*13,tip[1]+dy*13);
    ctx.font = '12px "Segoe UI", sans-serif';
    for (const tick of ticks[axis]) {
      if (!tick.label || Math.abs(tick.t) > .98 && tick.label !== '0') continue;
      const [a,b] = point(tick.t);
      label(tick.label, a+sign*dy*15, b-sign*dx*15);
    }
  }
}

export function createSpace(kernel, host, redraw) {
  const renderer = surfaceRenderer(host, redraw);
  const samples = new WeakMap();
  let visible;
  function sample(curve, v) {
    let data = samples.get(curve.code);
    const key = [v.radius, ...v.radii, ...v.centers, ...v.logs, curve.complex, v.realImag].join();
    if (data?.key !== key) {
      const start = performance.now();
      data = { key };
      try {
        data.mesh = kernel.surface(curve.code, v.radius, curve.implicit, curve.complex, v.realImag, v);
        if (curve.complex && !data.mesh.vertices.length) data.error = 'Нет доступных значений в этой области.';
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
    get name() { return renderer.name; },
    draw(ctx, view, orbit, settings, colors, curves, exporting = false) {
      const v = projection(view, orbit);
      v.lines = v.radii.map((r,i) => {
        const step = gridStep(Math.max(125,v.scale*1.15)/r);
        return 2*r/(v.logs[i] && r >= 1 ? Math.max(1,step) : step);
      });
      v.gridOffset = v.lines.map((lines,i) => (v.centers[i]/v.radii[i]*lines) % 1);
      const meshes = [], bands = [];
      for (const curve of curves) {
        if (curve.interval) { bands.push(curve); continue; }
        const mesh = sample(curve, v);
        if (mesh?.indices.length) meshes.push({ mesh, curve });
      }
      frame(ctx, v, settings, colors, bands);
      const showKey = v.complex && meshes.some(({ curve }) => curve.phase);
      if (showKey) legend(ctx, v, colors);
      if (exporting) {
        const layer = document.createElement('canvas');
        layer.width = ctx.canvas.width;
        layer.height = ctx.canvas.height;
        rasterize(layer.getContext('2d'), v, meshes);
        ctx.resetTransform();
        ctx.drawImage(layer, 0, 0);
      } else {
        visible = { v, meshes };
        renderer.draw(v, meshes);
      }
    },
    hit(p) { return visible && pickSurface(visible.v, visible.meshes, p); },
    pick(p) {
      const hit = this.hit(p);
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
