import { tr } from '../i18n.mjs';
import { drawDiagram, drawNode } from 'preview';
import { drawArrows } from 'arrows';
import { grid, labels, formatNumber, formatComplex, formatAxis, axisValue, axisPosition } from 'grid';
import { createRenderer, exportCurves, strokeSegments } from 'renderer';
import { icon } from 'icons';
import { planeScale, limitCenter } from 'scale';
import { planeCrossings } from 'crossings';

export const initialOrbit = () => ({ yaw: .65, pitch: .78, zoom: 1, focus: [0,0,0] });
let spaceModule;
export async function prepareSpace() {
  spaceModule ??= await import('space');
}

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const initialCamera = () => ({ x: 0, y: 0, zoom: 1 });
export const defaultSettings = () => ({ grid: true, minor: true, axes: true, labels: true, probe: true,
  transparentAxes: false, fixedAxes: true, logX: false, logY: false, logZ: false });

const xAt = (v, px) => axisValue((px - v.ox) / v.sx, v.logX);
const yAt = (v, py) => axisValue((v.oy - py) / v.sy, v.logY);
const zooms = cam => [cam.zoom, cam.zoomY ?? cam.zoom, cam.zoomZ ?? cam.zoom];
const pinchSensitivity = 1.2;
export const sectionNames = ({ component },secondAxis = 'y') => component
  ? ['Re z', 'Im z', ['', 'Re f(z)', 'Im f(z)', '|f(z)|', 'arg f(z)'][component]]
  : ['x', secondAxis, 'z'];
const sectionAxes = section => [0,1,2].filter(i => i !== section.axis);

export function createPlot(kernel, readCurves, save) {
  const plot = document.querySelector('#plot');
  const gridCanvas = document.querySelector('#grid');
  const gridContext = gridCanvas.getContext('2d');
  const labelCanvas = document.querySelector('#labels');
  const labelContext = labelCanvas.getContext('2d');
  const probe = document.querySelector('#probe');
  const output = probe.querySelector('output');
  const fullscreen = document.querySelector('#fullscreen');
  const planeCamera = initialCamera();
  let camera = planeCamera, section, secondAxis = 'y';
  let modeState = ['2d',false], preview, autoFit = false;
  const previewCamera = initialCamera();
  const visibleCurves = () => preview && (preview.mapped || modeState[0] !== '2d') ? [] : readCurves();
  const orbit = initialOrbit(), reOrbit = initialOrbit();
  let activeOrbit = orbit;
  const surfaceHost = document.querySelector('#surfaces');
  const planeLabel = plot.getAttribute('aria-label');
  let spatial = false, complex = false, space;
  const settings = defaultSettings();
  const pointers = new Map();
  let pair, pairMoved = false, pinching = false;
  const samples = new WeakMap();
  let colors, frame = 0, gridKey = '', moved = false;
  const renderer = createRenderer(document.querySelector('#curves'), () => redraw());

  function planeLogs() {
    if (preview) return { logX: false, logY: false };
    if (!section) return settings;
    const [x,y] = sectionAxes(section);
    const logs = [settings.logX, settings.logY, settings.logZ];
    return { logX: logs[x], logY: logs[y] };
  }
  function view() {
    const width = Math.max(1, plot.clientWidth);
    const height = Math.max(1, plot.clientHeight);
    const { logX, logY } = planeLogs();
    const { logZ, fixedAxes } = settings;
    if (preview && autoFit) {
      const { lo,hi,low,high } = preview;
      const base = planeScale(width,height,initialCamera(),{}).sx;
      camera.x = limitCenter(lo/2 + hi/2,false);
      camera.y = limitCenter(low/2 + high/2,false);
      camera.zoom = .74*width/base/(hi-lo || 1);
      camera.zoomY = .56*height/base/(high-low || 1);
    }
    const { sx, sy } = planeScale(width, height, camera, { logX, logY });
    const slice = preview ? { names: [preview.mapped ? 'u' : 'x','y'] } : section && { axis: section.axis, fixed: section.fixed, component: section.component,
      names: sectionNames(section,secondAxis).filter((_,i) => i !== section.axis) };
    const dpr = Math.min(window.devicePixelRatio || 1, 3, 8192 / Math.max(width, height));
    return { width, height, dpr, sx, sy, logX, logY, logZ, fixedAxes, complex, realImag: activeOrbit === reOrbit,
      ox: width / 2 - camera.x * sx, oy: height / 2 + camera.y * sy, ...slice };
  }
  function sample(curve, v) {
    // Keep an owned copy for hit testing, export and unrelated slider changes.
    const saved = samples.get(curve.code);
    if (saved && ['width','height','sx','sy','ox','oy','logX','logY','axis','fixed','component']
      .every(k => v[k] === saved.view[k])) {
      curve.report?.(saved.ms, saved.error, saved.count);
      return saved.segments;
    }
    const start = performance.now();
    let segments, error;
    try {
      segments = kernel.sample(curve.code, v, curve.surfaceImplicit ?? curve.implicit);
      if (section && !segments.length) error = tr('plot.noSlice');
    } catch (err) {
      if (!curve.report || !(err instanceof RangeError)) throw err;
      error = err.message;
      segments = new Float32Array();
    }
    const ms = performance.now() - start;
    const count = kernel.integrationCount();
    curve.report?.(ms, error, count);
    segments = segments.slice();
    samples.set(curve.code, { view: v, segments, ms, error, count });
    return segments;
  }
  function drawIntervals(ctx, v, bands) {
    if (v.axis === 0) return;
    ctx.save();
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    for (const band of bands) {
      const { interval: [a, b], color } = band;
      if (a > b || (v.logX && b <= 0)) continue;
      const left = v.ox + axisPosition(v.logX ? Math.max(0,a) : a, v.logX)*v.sx;
      const right = v.ox + axisPosition(b, v.logX)*v.sx;
      if (left > v.width || right < 0) continue;
      ctx.fillStyle = color;
      ctx.globalAlpha = .11;
      ctx.fillRect(Math.max(0, left), 0, Math.min(v.width, right) - Math.max(0, left), v.height);
      ctx.globalAlpha = .85;
      for (const px of [left, right]) {
        if (px >= -3 && px <= v.width + 3) strokeSegments(ctx, [px, 0, px, v.height], band);
      }
    }
    ctx.restore();
  }
  const interceptCache = new WeakMap();
  let crossings;
  let markers = [];
  function drawPlane(ctx,v,curves,exporting = false) {
    const points = [];
    const strokes = [];
    const key = [v.width,v.height,v.sx,v.sy,v.ox,v.oy,v.logX,v.logY].join();
    const show = modeState[0] === '2d' && !section && settings.axes &&
      ((v.ox >= 0 && v.ox <= v.width) || (v.oy >= 0 && v.oy <= v.height));
    function withPoints(curve,view) {
      const segments = sample(curve,view);
      if (!preview && segments.length) strokes.push({ curve,segments });
      if (show && segments.length) {
        let saved = interceptCache.get(curve.code);
        if (saved?.key !== key) {
          const hits = kernel.intercepts(curve.code,view,curve.implicit);
          saved = { key,hits };
          interceptCache.set(curve.code,saved);
        }
        const { hits } = saved;
        for (let i=0; i<hits.length; i+=4) {
          points.push({px:hits[i],py:hits[i+1],x:hits[i+2],y:hits[i+3],color:curve.color});
        }
      }
      return segments;
    }
    const lines = curves.filter(c => c.code);
    if (exporting) exportCurves(ctx,v,lines,withPoints);
    else {
      renderer.render(v,lines,withPoints);
      ctx.resetTransform();
      ctx.clearRect(0,0,labelCanvas.width,labelCanvas.height);
    }
    if (strokes.length > 1) {
      if (crossings?.strokes.length !== strokes.length ||
          strokes.some(({segments},i) => segments !== crossings.strokes[i].segments))
        crossings = { strokes, hits:planeCrossings(kernel,v,strokes) };
      for (const hit of crossings.hits)
        points.push({ ...hit, color:colors.label, crossing:true });
    } else crossings = undefined;
    if (!exporting) markers = points;
    if (!preview) drawArrows(ctx,v,curves);
    labels(ctx,v,settings,colors);
    ctx.save();
    ctx.setTransform(v.dpr,0,0,v.dpr,0,0);
    ctx.lineWidth = 1.6;
    for (const point of points) {
      ctx.fillStyle = point.color;
      ctx.strokeStyle = point.crossing ? colors.background : point.color;
      drawNode(ctx,point.px,point.py,point.crossing ? 4.8 : 3.2);
    }
    ctx.restore();
  }
  function draw() {
    // Both touch pointers report separately. Use their positions from the same frame.
    if (pairMoved) updatePair();
    frame = 0;
    const v = view();
    const curves = visibleCurves();
    if (spatial) {
      const w = Math.round(v.width*v.dpr), h = Math.round(v.height*v.dpr);
      if (gridCanvas.width !== w) gridCanvas.width = w;
      if (gridCanvas.height !== h) gridCanvas.height = h;
      const scene = space.draw(gridContext, v, activeOrbit, settings, colors, curves);
      labelCanvas.hidden = !scene.crossings.length && !curves.some(c => c.data);
      if (!labelCanvas.hidden) {
        if (labelCanvas.width !== w) labelCanvas.width = w;
        if (labelCanvas.height !== h) labelCanvas.height = h;
        labelContext.resetTransform();
        labelContext.clearRect(0,0,w,h);
        spaceModule.drawCrossings(labelContext,scene,colors);
        drawArrows(labelContext,scene,curves,settings.labels && colors.background);
      }
      return;
    }
    const bands = curves.filter(c => c.interval);
    const key = JSON.stringify([v, settings, bands]);
    if (gridKey !== key) {
      gridKey = key;
      const w = Math.round(v.width * v.dpr), h = Math.round(v.height * v.dpr);
      for (const canvas of [gridCanvas, labelCanvas]) {
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
      }
      grid(gridContext, v, settings, colors);
      drawIntervals(gridContext, v, bands);
      if (preview) drawDiagram(gridContext,v,preview,colors);
    }
    drawPlane(labelContext,v,curves);
  }
  function redraw() {
    probe.hidden = true;
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function updateCamera(x, y) {
    autoFit = false;
    const logs = planeLogs();
    camera.x = limitCenter(x, logs.logX);
    camera.y = limitCenter(y, logs.logY);
    redraw();
    save();
  }
  function zoomBy(factor, point, axis) {
    const cam = spatial ? activeOrbit : camera;
    const before = view();
    autoFit = false;
    const scene = spatial && space.scene(before, cam);
    const next = zooms(cam).map((z,i) => axis === undefined || axis === i
      ? z*factor : z);
    cam.zoom = next[0];
    cam.zoomY = next[1];
    if (spatial) {
      cam.zoomZ = next[2];
      const after = space.scene(before, cam);
      if (point) spaceModule.anchorZoom(cam, scene, after, point, space.hit(point)?.position);
      redraw();
      save();
      return;
    }
    const after = view();
    const dx = (point?.x ?? before.width/2) - before.width/2;
    const dy = (point?.y ?? before.height/2) - before.height/2;
    updateCamera(camera.x + dx*(1/before.sx - 1/after.sx), camera.y - dy*(1/before.sy - 1/after.sy));
  }
  function pan(dx, dy) {
    if (spatial) {
      activeOrbit.yaw = (activeOrbit.yaw - dx*.009) % (2*Math.PI);
      activeOrbit.pitch = clamp(activeOrbit.pitch + dy*.009,-1.56,1.56);
      redraw();
      save();
      return;
    }
    const { sx, sy } = view();
    updateCamera(camera.x - dx / sx, camera.y + dy / sy);
  }
  function panGround(dx, dy) {
    if (!spatial) return pan(dx, dy);
    const v = space.scene(view(), activeOrbit);
    // Invert the projection on XY. Near an edge-on view, smoothly limit
    // depth travel as the vertical component of the plane disappears.
    const vertical = dy / Math.max(.04, v.depth[2] ** 2);
    for (let i=0; i<2; i++) {
      const shift = (vertical*v.up[i] - dx*v.right[i]) / v.scale * v.radii[i];
      activeOrbit.focus[i] = limitCenter(activeOrbit.focus[i]+shift, v.logs[i]);
    }
    redraw();
    save();
  }
  function readPair() {
    const [a,b] = pointers.values();
    return { x: (a.x+b.x)/2, y: (a.y+b.y)/2, distance: Math.hypot(a.x-b.x, a.y-b.y) };
  }
  function updatePair() {
    pairMoved = false;
    const next = readPair();
    // Accumulate small changes until the fingers clearly spread or close.
    if (pair.distance > 0 && next.distance > 0) {
      if (Math.abs(next.distance - pair.distance) >= 4) pinching = true;
      if (!pinching) next.distance = pair.distance;
      if (next.distance !== pair.distance) zoomBy((next.distance / pair.distance) ** pinchSensitivity, pair);
    }
    if (next.x !== pair.x || next.y !== pair.y) panGround(next.x-pair.x, next.y-pair.y);
    pair = next;
  }
  function home() {
    if (preview) autoFit = true;
    else if (!spatial) Object.assign(camera, initialCamera(), { zoomY: 1 });
    else Object.assign(activeOrbit, initialOrbit(), { zoomY: 1, zoomZ: 1 });
    redraw();
    save();
  }

  function nearestContour(curve, v, p, radius) {
    const data = sample(curve, v);
    let best = radius ** 2, point;
    for (let i = 0; i < data.length; i += 4) {
      const x = data[i], y = data[i+1], dx = data[i+2] - x, dy = data[i+3] - y;
      const t = clamp(((p.x - x)*dx + (p.y - y)*dy) / (dx*dx + dy*dy || 1), 0, 1);
      const px = x + t*dx, py = y + t*dy;
      const d = (p.x - px)**2 + (p.y - py)**2;
      if (d < best) { best = d; point = { px, py }; }
    }
    if (!point) return;
    // Project the chord estimate back onto F=0 along the local normal.
    // Work in pixels so the normal accounts for both local axis scales.
    const f = (x, y) => kernel.evaluatePlane(curve.code, v, curve.surfaceImplicit ?? curve.implicit, xAt(v,x), yAt(v,y));
    const h = 0.01;
    let { px: x, py: y } = point;
    for (let i = 0; i < 2; ++i) {
      const dx = f(x+h,y) - f(x-h,y), dy = f(x,y+h) - f(x,y-h);
      const step = 2*h*f(x,y) / (dx*dx + dy*dy);
      if (!(Math.hypot(step*dx, step*dy) < 1)) break;
      x -= step*dx;
      y -= step*dy;
    }
    return { px: x, py: y };
  }
  function inspect(p, touch = false) {
    probe.hidden = true;
    if (!settings.probe) return;
    const v = view();
    if (spatial) {
      const hit = space.pick(p,touch);
      if (hit) showProbe(hit, hit.coords, v, clamp(Math.ceil(Math.log10(Math.max(...zooms(activeOrbit))))+3, 3, 17));
      return;
    }
    const x = xAt(v, p.x);
    if (!Number.isFinite(x) || (v.logX && !x)) return;
    let best = touch ? 30 : 13, match;
    if (preview) {
      for (const point of preview.nodes) {
        const px = v.ox + point.x*v.sx, py = v.oy - point.y*v.sy;
        const distance = Math.hypot(px-p.x,py-p.y);
        if (distance < best) {
          best = distance;
          match = { px, py, color: colors.accent, point };
        }
      }
      if (match) return showProbe(match,[match.point.x,match.point.y],v,8);
    }
    for (const hit of markers) {
      const d = Math.hypot(hit.px-p.x,hit.py-p.y);
      if (d <= best) { best = d; match = hit; }
    }
    if (match) {
      const coords = [match.x,match.y];
      if (section) coords.splice(section.axis,0,section.fixed);
      return showProbe(match,coords,section ? { ...v,...settings } : v,
        clamp(Math.ceil(Math.log10(Math.max(v.sx,v.sy))) + 4, 8, 17));
    }
    for (const curve of visibleCurves()) {
      if (!curve.code) continue;
      const hit = curve.implicit ? nearestContour(curve, v, p, best)
        : { px: p.x, py: v.oy - axisPosition(kernel.evaluatePlane(curve.code, v, false, x), v.logY)*v.sy };
      if (!hit) continue;
      const d = Math.hypot(hit.px - p.x, hit.py - p.y);
      if (d < best && hit.py >= 0 && hit.py <= v.height && hit.px >= 0 && hit.px <= v.width) {
        best = d;
        match = { ...hit, color: curve.color, code: curve.code };
      }
    }
    if (!match) return;
    const digits = clamp(Math.ceil(Math.log10(Math.max(v.sx,v.sy))) + 1, 3, 17);
    const mx = xAt(v,match.px), my = yAt(v,match.py);
    if (section) {
      const coords = [mx,my];
      coords.splice(section.axis,0,section.fixed);
      if (complex) {
        const { re, im } = kernel.evaluateComplex(match.code, coords[0], coords[1]);
        const modulus = Math.hypot(re,im);
        if (!Number.isFinite(modulus)) return;
        match.value = {re,im,modulus,angle: modulus ? Math.atan2(im || 0,re) : NaN};
      }
      showProbe(match, coords, { ...v, ...settings, realImag: section.component <= 2 }, digits);
    } else showProbe(match, [mx, my], v, digits);
  }
  function showProbe(match, coords, v, digits) {
    const logs = [v.logX, v.logY, v.logZ];
    const format = n => formatAxis(n, digits, logs.some(Boolean) && n !== 0);
    if (match.value) {
      const { re, im, modulus, angle } = match.value;
      const arg = Number.isFinite(angle) ? formatNumber(angle, 4) + tr('plot.radians') : tr('plot.undefined');
      output.textContent = v.realImag ? 'z = ' + formatComplex(coords[0], coords[1], format) +
        '\nRe f(z) = ' + format(re) + '\nIm f(z) = ' + format(im) :
        'z = ' + formatComplex(coords[0], coords[1], format) +
        '\nf(z) = ' + formatComplex(re, im, format) + '\n|f(z)| = ' + format(modulus) + '\narg f(z) ' +
        (Number.isFinite(angle) ? '= ' : '') + arg;
    } else output.textContent = '(' + coords.map((n,i) => formatAxis(n,digits,logs[i])).join(', ') + ')';
    if (match.point?.weight !== undefined)
      output.textContent += tr('plot.weight') + formatNumber(match.point.weight,8);
    probe.hidden = false;
    probe.style.setProperty('--curve', match.color);
    probe.style.left = match.px + 'px';
    probe.style.top = match.py + 'px';
    const width = output.offsetWidth, height = output.offsetHeight;
    output.style.left = clamp(match.px - width/2, 6, v.width - width - 6) - match.px + 'px';
    output.style.top = (match.py < height + 24 ? 15 : -height - 15) + 'px';
  }
  function position(event) {
    const rect = plot.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  const hint = plot.querySelector('#axis-hint');
  let hover, drag;
  function axisAt(p, delta) {
    const v = view();
    if (spatial) return spaceModule.nearestAxis(space.scene(v, activeOrbit), p);
    const anchor = { x: v.ox >= 0 && v.ox <= v.width ? v.ox : v.width/2,
      y: v.oy >= 0 && v.oy <= v.height ? v.oy : v.height/2 };
    const x = p.x-anchor.x, y = p.y-anchor.y;
    // Near a scale grab it directly. Elsewhere follow the initial gesture.
    const horizontal = delta && (Math.min(Math.abs(x),Math.abs(y)) > 20 || Math.hypot(x,y) < 24)
      ? Math.abs(delta.x) >= Math.abs(delta.y) : Math.abs(x) >= Math.abs(y);
    return horizontal ? { axis: 0, name: v.names?.[0] ?? 'X', dx: p.x < anchor.x-12 ? -1 : 1, dy: 0, anchor }
      : { axis: 1, name: v.names?.[1] ?? 'Y', dx: 0, dy: p.y > anchor.y+12 ? 1 : -1, anchor };
  }
  function showAxis(p, target) {
    if (!target && hint.hidden) return;
    hint.hidden = !target;
    if (!target) {
      plot.style.cursor = '';
      return;
    }
    probe.hidden = true;
    const { dx, dy, name } = target;
    plot.style.cursor = Math.abs(dx)<.38 ? 'ns-resize' : Math.abs(dy)<.38 ? 'ew-resize' :
      dx*dy > 0 ? 'nwse-resize' : 'nesw-resize';
    hint.textContent = tr('plot.scale') + name;
    hint.style.left = clamp(p.x+15, 5, plot.clientWidth-hint.offsetWidth-5)+'px';
    hint.style.top = clamp(p.y-40, 5, plot.clientHeight-hint.offsetHeight-5)+'px';
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Shift' && hover && !e.repeat && !pointers.size) showAxis(hover,axisAt(hover));
  });
  function clearAxis() {
    drag = undefined;
    showAxis();
  }
  document.addEventListener('keyup', e => { if (e.key === 'Shift') clearAxis(); });
  window.addEventListener('blur', clearAxis);
  let lastScroll = -Infinity;
  plot.addEventListener('wheel', e => {
    if (e.target.closest?.('#section-controls, #quadrature')) return;
    e.preventDefault();
    const p = position(e);
    const target = e.shiftKey ? axisAt(p) : undefined;
    showAxis(p,target);
    plot.focus({ preventScroll: true });
    // Touchpads send pixel scrolls and Ctrl+wheel for pinch. Keep fast steps
    // in the same scroll burst even when they grow as large as wheel ticks.
    // At fractional display scaling even a discrete mouse tick can be fractional.
    const wheelTick = e.wheelDeltaY && e.wheelDeltaY % 120 === 0;
    const smooth = e.deltaX || Math.abs(e.deltaY) < 50 || (!wheelTick && !Number.isInteger(e.deltaY));
    if (!target && !e.ctrlKey && e.deltaMode === 0 && (smooth || e.timeStamp - lastScroll < 150)) {
      lastScroll = e.timeStamp;
      panGround(-e.deltaX, -e.deltaY);
      return;
    }
    lastScroll = -Infinity;
    // Shift+wheel may arrive as horizontal scrolling on Windows.
    const delta = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 18 : 1);
    const sensitivity = e.ctrlKey ? pinchSensitivity : 1;
    zoomBy(Math.exp(clamp(-delta * .0018 * sensitivity, -.65, .65)), p, target?.axis);
  }, { passive: false });
  // Safari on macOS reports pinch as a cumulative scale instead of Ctrl+wheel.
  let gestureScale;
  plot.addEventListener('gesturestart', e => {
    e.preventDefault();
    if (!pointers.size) gestureScale = e.scale;
  }, { passive: false });
  plot.addEventListener('gesturechange', e => {
    e.preventDefault();
    if (gestureScale && !pointers.size && e.scale > 0) {
      const point = Number.isFinite(e.clientX) && Number.isFinite(e.clientY) ? position(e) : hover;
      zoomBy((e.scale / gestureScale) ** pinchSensitivity, point);
      gestureScale = e.scale;
    }
  }, { passive: false });
  plot.addEventListener('gestureend', () => { gestureScale = undefined; });
  plot.addEventListener('pointerdown', e => {
    const middle = e.pointerType === 'mouse' && e.button === 1;
    if (e.target !== plot || (e.button !== 0 && !middle) || pointers.size === 2) return;
    if (middle) e.preventDefault();
    plot.setPointerCapture(e.pointerId);
    const p = position(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      pair = readPair();
      pinching = false;
    }
    moved = middle || pointers.size > 1;
    clearAxis();
    if (e.shiftKey && !moved) showAxis(p,axisAt(p));
    probe.hidden = true;
  });
  plot.addEventListener('pointermove', e => {
    const p = position(e);
    const last = pointers.get(e.pointerId);
    if (!last) {
      hover = !pointers.size && e.pointerType !== 'touch' && e.target === plot ? p : undefined;
      if (hover && e.shiftKey) return showAxis(p,axisAt(p));
      clearAxis();
      if (hover) inspect(p);
      else probe.hidden = true;
      return;
    }
    if (!moved && Math.hypot(p.x-last.x, p.y-last.y) < 3) return;
    moved = true;
    if (e.pointerType === 'mouse' && (e.buttons & 4)) {
      clearAxis();
      panGround(p.x-last.x, p.y-last.y);
    } else if (pointers.size === 2) {
      pairMoved = true;
      redraw();
    } else if (e.shiftKey) {
      const dx = p.x-last.x, dy = p.y-last.y;
      drag ??= axisAt(last, { x: dx, y: dy });
      showAxis(p,drag);
      zoomBy(Math.exp((dx*drag.dx + dy*drag.dy)*.008), drag.anchor, drag.axis);
    } else {
      clearAxis();
      pan(p.x-last.x, p.y-last.y);
    }
    pointers.set(e.pointerId, p);
  });
  function release(e) {
    if (!pointers.has(e.pointerId)) return;
    if (pairMoved) updatePair();
    pointers.delete(e.pointerId);
    clearAxis();
    if (pointers.size || e.type !== 'pointerup') return;
    const p = position(e);
    hover = e.pointerType !== 'touch' && p.x >= 0 && p.x <= plot.clientWidth &&
      p.y >= 0 && p.y <= plot.clientHeight ? p : undefined;
    if (hover && e.shiftKey) showAxis(p,axisAt(p));
    else if (!moved) inspect(p, true);
  }
  plot.addEventListener('pointerup', release);
  plot.addEventListener('pointercancel', release);
  plot.addEventListener('lostpointercapture', release);
  plot.addEventListener('auxclick', e => {
    if (e.target === plot && e.button === 1) e.preventDefault();
  });
  plot.addEventListener('pointerleave', e => {
    hover = undefined;
    if (!pointers.size) clearAxis();
    if (e.pointerType !== 'touch') probe.hidden = true;
  });
  plot.addEventListener('dblclick', e => { if (e.target === plot && !e.shiftKey) zoomBy(1.5, position(e)); });
  document.querySelector('#zoom-in').onclick = () => zoomBy(1.35);
  document.querySelector('#zoom-out').onclick = () => zoomBy(1/1.35);
  document.querySelector('#home').onclick = home;
  function setExpanded(on) {
    document.body.classList.toggle('expanded', on);
    fullscreen.innerHTML = icon(on ? 'shrink' : 'expand');
    fullscreen.title = on ? tr('plot.exit') : tr('ui.fullscreen');
    fullscreen.setAttribute('aria-label', fullscreen.title);
  }
  fullscreen.onclick = () => {
    const expanded = !document.body.classList.contains('expanded');
    setExpanded(expanded);
    if (expanded) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen();
  };
  document.addEventListener('fullscreenchange', () => setExpanded(!!document.fullscreenElement));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.fullscreenElement) setExpanded(false);
  });
  plot.addEventListener('keydown', e => {
    if (e.target !== plot || e.ctrlKey || e.metaKey) return;
    const actions = {
      '+': () => zoomBy(1.35), '=': () => zoomBy(1.35), '-': () => zoomBy(1/1.35), '0': home,
      ArrowUp: () => pan(0, 45), ArrowDown: () => pan(0, -45),
      ArrowLeft: () => pan(45, 0), ArrowRight: () => pan(-45, 0),
    };
    if (Object.hasOwn(actions, e.key)) { e.preventDefault(); actions[e.key](); }
  });

  function syncSettings() {
    document.querySelectorAll('[data-setting]').forEach(input => {
      const key = input.dataset.setting;
      input.checked = settings[key];
      input.disabled = (key === 'minor' && !settings.grid) ||
        ((key === 'labels' || key === 'transparentAxes') && !settings.axes);
    });
  }
  document.querySelector('#plot-settings').onchange = e => {
    if (!e.target.dataset.setting) return;
    const key = e.target.dataset.setting;
    settings[key] = e.target.checked;
    if (key === 'logX') planeCamera.x = 0;
    if (key === 'logY') planeCamera.y = 0;
    if (key.startsWith('log')) {
      const axis = ['logX','logY','logZ'].indexOf(key);
      if (section) {
        const i = sectionAxes(section).indexOf(axis);
        if (i >= 0) camera[i === 0 ? 'x' : 'y'] = 0;
      }
      for (const cam of [orbit, reOrbit]) cam.focus[axis] = 0;
    }
    syncSettings();
    redraw();
    save();
  };
  new ResizeObserver(redraw).observe(plot);
  window.addEventListener('resize', redraw);
  function setMode(mode, realImag, slice) {
    markers = [];
    modeState = [mode,realImag,slice];
    section = preview ? undefined : slice;
    camera = preview ? previewCamera : section?.camera ?? planeCamera;
    const logs = planeLogs();
    camera.x = limitCenter(camera.x, logs.logX);
    camera.y = limitCenter(camera.y, logs.logY);
    complex = mode === 'complex';
    activeOrbit = complex && realImag ? reOrbit : orbit;
    spatial = !preview && !section && (mode === '3d' || complex);
    document.querySelector('#axis-settings').hidden = !!preview;
    if (spatial) space ??= spaceModule.createSpace(kernel, surfaceHost, redraw);
    clearAxis();
    const names = section ? sectionNames(section,secondAxis) :
      complex ? ['Re z', 'Im z', realImag ? 'Re f(z)' : '|f(z)|'] : ['X', secondAxis === 't' ? 't' : 'Y', 'Z'];
    document.querySelectorAll('#axis-settings label').forEach((label,i) => {
      label.hidden = section ? i === section.axis : i === 2 && !spatial;
      label.querySelector('span').textContent = tr('plot.axis') + names[i];
    });
    surfaceHost.hidden = !spatial;
    document.querySelector('#fixed-axes').hidden = !spatial;
    document.querySelector('#curves').hidden = spatial;
    labelCanvas.hidden = spatial;
    plot.setAttribute('aria-label', preview ? tr('plot.integrand') : section ? tr('plot.slice') + names[section.axis] : complex && realImag ?
      tr('plot.cartesian') : complex ?
      tr('plot.complex') : spatial ?
      tr('plot.surface') : tr(planeLabel));
    for (const button of plot.querySelectorAll('[data-mode]'))
      button.setAttribute('aria-pressed', button.dataset.mode === mode);
    gridKey = '';
    redraw();
  }
  return {
    redraw, camera: planeCamera, orbit, reOrbit, settings, setMode,
    setSecondAxis(name) {
      if (secondAxis === name) return;
      secondAxis = name;
      setMode(...modeState);
    },
    setPreview(next) {
      if (!preview && !next) return;
      const changed = !preview || !next || preview.lo !== next.lo || preview.hi !== next.hi;
      if (changed) autoFit = !!next;
      preview = next;
      setMode(...modeState);
    },
    setColors(next) {
      colors = next;
      gridKey = '';
      redraw();
    },
    get backend() { return spatial ? space.name : renderer.name; },
    restore(state) {
      Object.assign(settings, state.settings);
      Object.assign(planeCamera, { zoomY: undefined }, state.camera);
      planeCamera.x = limitCenter(planeCamera.x, settings.logX);
      planeCamera.y = limitCenter(planeCamera.y, settings.logY);
      for (const [cam, data] of [[orbit,state.orbit],[reOrbit,state.reOrbit]]) {
        Object.assign(cam, initialOrbit(), { zoomY: undefined, zoomZ: undefined }, data);
        cam.focus = cam.focus.map((n,i) => limitCenter(n, [settings.logX, settings.logY, settings.logZ][i]));
      }
      setMode(state.mode, state.realImag, state.section);
      syncSettings();
      redraw();
    },
    exportPNG(callback) {
      // Draw a fresh snapshot so exporting also works after GPU presentation.
      const canvas = document.createElement('canvas');
      const v = view();
      v.dpr = Math.min(2, 8192 / Math.max(v.width, v.height));
      canvas.width = Math.round(v.width * v.dpr);
      canvas.height = Math.round(v.height * v.dpr);
      const ctx = canvas.getContext('2d');
      if (spatial) {
        const curves = readCurves();
        const scene = space.draw(ctx, v, activeOrbit, settings, colors, curves, true);
        spaceModule.drawCrossings(ctx,scene,colors);
        drawArrows(ctx,scene,curves,settings.labels && colors.background);
        canvas.toBlob(callback);
        return;
      }
      grid(ctx, v, settings, colors);
      const curves = visibleCurves();
      drawIntervals(ctx, v, curves.filter(c => c.interval));
      if (preview) drawDiagram(ctx,v,preview,colors);
      drawPlane(ctx,v,curves,true);
      if (section) {
        ctx.setTransform(v.dpr,0,0,v.dpr,0,0);
        ctx.font = '15px "Segoe UI", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillStyle = colors.label;
        const names = sectionNames(section,secondAxis);
        ctx.fillText(names[section.axis]+' = '+section.fixed+'   ·   '+v.names.join(' / '),16,26);
      }
      canvas.toBlob(callback);
    },
  };
}
