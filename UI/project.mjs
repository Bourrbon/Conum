import { tr } from '../i18n.mjs';
import { initialCamera, defaultSettings, initialOrbit } from 'plot';
import { approximationSettings, compile } from 'expression';
import { projectionTargets } from 'arrows';

export const palette = ['#3365f6', '#ee5058', '#00a480', '#9252db', '#ef8b22', '#27354f'];
export const weights = [1.75, 2.8, 4.5];
export const lineTypes = ['solid', 'dashed', 'dotted'];
export const limit = 48;
export const storageKey = 'conum.graph.v1';

export function makeRow(index, source = '') {
  return { source, visible: true, color: palette[index % palette.length], width: weights[1], lineType: 'solid' };
}

export function project(demo = false) {
  const sources = demo ? ['2sin(x)', '0.25x^2 - 2', '-0.5x + 1'] : [''];
  return {
    version: 2, title: 'ui.newGraph', autoTitle: true,
    rows: sources.map((source, i) => makeRow(i, source)),
    settings: defaultSettings(), camera: initialCamera(), mode: '2d', realImag: true, orbit: initialOrbit(),
  };
}

export function validBounds({ min, max, step }) {
  const span = max - min;
  return [min, max, step, span].every(Number.isFinite) && min < max &&
    step > 0 && step <= span && span / step <= Number.MAX_SAFE_INTEGER;
}

function migrate(source) {
  // In v1 a bare constant meant a horizontal line. Keep it visible.
  if (!source.trim() || source.includes('=')) return source;
  try {
    const code = compile(source);
    if (!code.some((op, i) => i % 2 === 0 && (op === 1 || op === 28)))
      return 'y=' + source.trim();
  } catch { /* Leave incomplete input editable. */ }
  return source;
}

export function parseProject(text) {
  const value = JSON.parse(text);
  function check(test) { if (!test) throw Error(tr('project.invalid')); }
  check([1, 2].includes(value?.version) && Array.isArray(value.rows) && value.rows.length <= limit);
  check(typeof value.title === 'string' && value.title.trim() && value.title.length <= 60);
  const state = project();
  state.title = value.title.trim();
  if (value.autoTitle && typeof value.titleKey === 'string' &&
      /^(ui\.(newGraph|sliceSurface)|example\.\w{1,40})$/.test(value.titleKey)) state.title = value.titleKey;
  if (value.autoTitle !== false && state.title === 'Новый график') state.title = 'ui.newGraph';
  state.autoTitle = value.autoTitle === true || (value.autoTitle === undefined && state.title === 'ui.newGraph');
  state.rows = value.rows.map(({ source, visible, color, width, lineType = 'solid', transparency = 0,
    phase = true, imaginaryColor = true, slider, integrals, approximations, projections, ode, pde }) => {
    check(typeof source === 'string' && source.length <= 512 && typeof visible === 'boolean');
    check(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color));
    check(weights.includes(width) && lineTypes.includes(lineType));
    check(Number.isInteger(transparency) && transparency >= 0 && transparency <= 100);
    check(typeof phase === 'boolean' && typeof imaginaryColor === 'boolean');
    const row = { source: value.version === 1 ? migrate(source) : source, visible,
      color: color.toLowerCase(), width, lineType };
    if (transparency) row.transparency = transparency;
    if (!phase) row.phase = false;
    if (!imaginaryColor) row.imaginaryColor = false;
    for (const [type,fields] of Object.entries({ ode,pde })) {
      if (fields === undefined) continue;
      check(fields && typeof fields === 'object' && !Array.isArray(fields));
      row[type] = {};
      for (const [key,value] of Object.entries(fields)) {
        if (key === 'sliders') {
          check(value && typeof value === 'object' && !Array.isArray(value));
          const sliders = row[type].sliders = {};
          for (const [name,bounds] of Object.entries(value)) {
            check(type === 'ode' ? /^(initial|boundary)[0-7]$/.test(name) : /^(end|profile|velocity|left2?|right2?)$/.test(name));
            check(bounds && validBounds(bounds));
            const { min,max,step,factor } = bounds;
            if (name === 'end') check(min/128 > 0 && factor === undefined);
            sliders[name] = { min,max,step };
            if (factor !== undefined) {
              check(Number.isFinite(factor));
              sliders[name].factor = factor;
            }
          }
          continue;
        }
        check(/^(method|problem|nodes|a|b|x0|end|time|profile|velocity|left2?|right2?|(initial|boundary|target)[0-7])$/.test(key));
        check(typeof value === 'string' && value.length <= 160);
        row[type][key] = value;
      }
    }
    if (projections !== undefined) {
      const allowed = projectionTargets(3);
      check(Array.isArray(projections) && projections.length <= allowed.length &&
        projections.every(target => allowed.includes(target)));
      row.projections = [...new Set(projections)];
    }
    if (value.version === 2 && integrals !== undefined) {
      check(Array.isArray(integrals) && integrals.length <= 64);
      row.integrals = integrals.map(item => {
        if (item === null) return null;
        const { method, intervals, tolerance } = item;
        check(['midpoint', 'trapezoid', 'simpson', 'kronrod', 'hermite', 'laguerre'].includes(method));
        // Preserve incomplete edits so undo and reloading also work mid-entry.
        check([intervals, tolerance].every(v => typeof v === 'string' && v.length <= 16));
        return { method, intervals, tolerance };
      });
    }
    if (value.version === 2 && approximations !== undefined) {
      check(Array.isArray(approximations) && approximations.length <= 64);
      row.approximations = approximations.map(item => {
        if (item === null) return null;
        check(Number.isInteger(item.degree));
        return approximationSettings(item.method,item);
      });
    }
    if (value.version === 2 && slider !== undefined) {
      check(slider && validBounds(slider));
      row.slider = { min: slider.min, max: slider.max, step: slider.step };
      if (slider.hidden === true) row.slider.hidden = true;
    }
    return row;
  });
  const { x, y, zoom } = value.camera;
  check([x,y,zoom].every(Number.isFinite) && zoom > 0);
  state.camera = { x, y, zoom };
  function readZoom(source, target, key) {
    const n = source[key];
    if (n === undefined) return;
    check(Number.isFinite(n) && n > 0);
    target[key] = n;
  }
  readZoom(value.camera, state.camera, 'zoomY');
  if (value.mode !== undefined) {
    check(['2d','3d','complex'].includes(value.mode));
    state.mode = value.mode;
  }
  if (value.realImag !== undefined) {
    check(typeof value.realImag === 'boolean');
    state.realImag = value.realImag;
  }
  if (value.section !== undefined) {
    const { axis, fixed, component, camera } = value.section;
    check(state.mode !== '2d' && [0,1,2].includes(axis) && Number.isFinite(fixed));
    check(state.mode === 'complex' ? [1,2,3,4].includes(component) : component === 0);
    check([camera.x,camera.y,camera.zoom].every(Number.isFinite) && camera.zoom > 0);
    state.section = { axis, fixed, component, camera: { x: camera.x, y: camera.y, zoom: camera.zoom } };
    readZoom(camera, state.section.camera, 'zoomY');
  }
  for (const key of ['orbit','reOrbit']) {
    if (value[key] === undefined) continue;
    const { yaw, pitch, zoom } = value[key];
    check([yaw,pitch,zoom].every(Number.isFinite) && Math.abs(yaw) <= 2*Math.PI &&
      Math.abs(pitch) <= 1.56 && zoom > 0);
    state[key] = { yaw, pitch, zoom };
    const { focus } = value[key];
    if (focus !== undefined) {
      check(Array.isArray(focus) && focus.length === 3 && focus.every(Number.isFinite));
      state[key].focus = focus;
    }
    readZoom(value[key], state[key], 'zoomY');
    readZoom(value[key], state[key], 'zoomZ');
  }
  for (const key of Object.keys(state.settings)) {
    if ((key.startsWith('log') || key === 'fixedAxes' || key === 'transparentAxes') &&
        value.settings[key] === undefined) continue;
    check(typeof value.settings[key] === 'boolean');
    state.settings[key] = value.settings[key];
  }
  return state;
}
