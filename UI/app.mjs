import { solveRows } from 'expression';
import { createKernel } from 'wasm';
import { formatComplex } from 'grid';
import { icon, hydrateIcons } from 'icons';
import { createPlot, initialCamera, sectionNames } from 'plot';
import { projectionTargets } from 'arrows';
import { setupKeyboard } from 'keyboard';
import { openMatrix } from 'matrix';
import { setupPanel } from 'panel';
import { setupReorder } from 'reorder';
import { setupSliders, createSliceRange } from 'sliders';
import { setupCalculus } from 'calculus';
import { typeset, matrixResult } from 'formula';
import { setupArgumentHint } from 'editor';
import { palette, weights, lineTypes, limit, storageKey, makeRow, project, parseProject } from 'project';

const $ = selector => document.querySelector(selector);
const rows = $('#rows');
const modal = $('#modal');
const undo = [], redo = [];
let lastInput, lastEdit, editTime, saveTimer, toastTimer, menu;
let state = project(true);
let storageWarning = false;
try {
  const local = localStorage.getItem(storageKey);
  if (local) state = parseProject(local);
} catch { storageWarning = true; }

function toast(text, duration = 3100) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, duration);
}

hydrateIcons(document);
hydrateIcons($('#row').content);
setupPanel();
setupArgumentHint();
const bytes = Uint8Array.from(atob($('#wasm').textContent), c => c.charCodeAt(0));
const kernel = await createKernel(bytes);
const darkTheme = $('#dark-theme');
darkTheme.checked = document.documentElement.dataset.theme === 'dark';
// Keep the original palette in saved projects and history.
const darkPalette = ['#76a2ff', '#ff727d', '#36d3ac', '#be93ff', '#ffaf56', '#cdd6e6'];
const curveColor = color => darkTheme.checked ? darkPalette[palette.indexOf(color)] ?? color : color;
const programs = new WeakMap();
const sliders = setupSliders(remember, refresh);
const realImagView = () => state.mode === 'complex' && state.realImag === true;
const colorSetting = () => realImagView() ? 'imaginaryColor' : 'phase';
function colorIndicator(el, enabled) {
  const marker = el.querySelector('.color');
  marker.classList.toggle('phase', enabled && !realImagView());
  marker.classList.toggle('cartesian', enabled && realImagView());
}
function activeCurves() {
  const curves = [];
  for (const row of state.rows) {
    const result = programs.get(row);
    if (state.mode !== '2d' && !state.section && result?.code && row.transparency === 100) continue;
    if (row.visible && (result?.code || result?.interval || result?.drawable)) curves.push({
      data: result.data, matrix: result.kind === 'matrix', projections: row.projections,
      interval: result.interval, timeAxis: result.equation?.timeAxis,
      opacity: (100 - (row.transparency ?? 0)) / 100,
      color: curveColor(row.color), width: row.width, lineType: row.lineType,
      code: result.code, implicit: result.kind === 'implicit' || state.section?.axis === 2,
      surfaceImplicit: result.kind === 'implicit',
      complex: state.mode === 'complex', phase: state.mode === 'complex' && row[colorSetting()] !== false,
      report: result.report,
    });
  }
  return curves;
}
const plot = createPlot(kernel, activeCurves, saveSoon);
const calculus = setupCalculus(remember, refresh, kernel, plot, sliders);
function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = darkTheme.checked ? 'dark' : 'light';
  const style = getComputedStyle(root);
  const color = name => style.getPropertyValue(name).trim();
  $('meta[name="theme-color"]').content = color('--surface');
  plot.setColors({
    background: color('--plot-bg'), minor: color('--grid-minor'), major: color('--grid-major'),
    axis: color('--axis'), label: color('--axis-label'), accent: color('--accent'),
  });
  rows.querySelectorAll('.row').forEach((el, i) => {
    const row = state.rows[i];
    const result = programs.get(row);
    el.style.setProperty('--curve', result?.code || result?.interval || result?.drawable ? curveColor(row.color) : 'var(--accent)');
  });
}
applyTheme();
darkTheme.onchange = () => {
  applyTheme();
  try { localStorage.setItem('conum.theme', document.documentElement.dataset.theme); }
  catch { /* The switch still works for the current session. */ }
};

function save() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(storageKey, snapshot()); }
  catch {
    if (!storageWarning) toast('Сохранение в браузере недоступно. Экспортируйте проект в JSON.');
    storageWarning = true;
  }
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 180);
}
window.addEventListener('pagehide', save);
function snapshot() {
  return JSON.stringify({ ...state, settings: plot.settings, camera: plot.camera, orbit: plot.orbit,
    reOrbit: plot.reOrbit });
}
function buttons() {
  $('#undo').disabled = !undo.length;
  $('#redo').disabled = !redo.length;
  $('#count').textContent = state.rows.length;
  for (const handle of rows.querySelectorAll('.grip')) handle.disabled = state.rows.length < 2;
  $('#add').disabled = state.rows.length >= limit;
  $('#add').title = state.rows.length >= limit ? 'До ' + limit + ' строк' : '';
}
function remember(edit) {
  const now = performance.now();
  if (!edit || edit !== lastEdit || now - editTime > 650) {
    undo.push(snapshot());
    if (undo.length > 100) undo.shift();
  }
  lastEdit = edit;
  editTime = now;
  redo.length = 0;
  buttons();
}
function historyStep(from, to) {
  if (!from.length) return;
  const current = snapshot();
  const previous = parseProject(from.pop());
  to.push(current);
  lastEdit = null;
  load(previous);
}
$('#undo').onclick = () => historyStep(undo, redo);
$('#redo').onclick = () => historyStep(redo, undo);

function closeMenu() {
  if (!menu) return;
  menu.el.hidden = true;
  menu.trigger.setAttribute('aria-expanded', false);
  menu = null;
}
function showMenu(trigger, el, side = 'below') {
  const same = menu?.trigger === trigger;
  closeMenu();
  if (same) return;
  menu = { el, trigger, scrollTop: $('.scroll').scrollTop };
  trigger.setAttribute('aria-expanded', true);
  el.hidden = false;
  const rect = trigger.getBoundingClientRect();
  let x = rect.left, y = rect.bottom + 7;
  if (side === 'left') {
    x = rect.left - el.offsetWidth - 10;
    y = rect.top;
  } else if (side === 'right' && rect.right + el.offsetWidth + 60 <= innerWidth) {
    x = rows.getBoundingClientRect().right + 12;
    y = rect.top;
  } else if (y + el.offsetHeight + 10 > innerHeight && rect.top > el.offsetHeight + 17) {
    y = rect.top - el.offsetHeight - 7;
  }
  el.style.left = Math.max(10, Math.min(innerWidth - el.offsetWidth - 10, x)) + 'px';
  el.style.top = Math.max(10, Math.min(innerHeight - el.offsetHeight - 10, y)) + 'px';
}
document.addEventListener('pointerdown', e => {
  if (menu && !menu.el.contains(e.target) && !menu.trigger.contains(e.target)) closeMenu();
});
window.addEventListener('resize', closeMenu);
$('.scroll').addEventListener('scroll', e => {
  // A scroll that revealed the trigger may be delivered after the menu opened.
  if (menu && menu.scrollTop !== e.currentTarget.scrollTop) closeMenu();
});
$('#document').onclick = e => showMenu(e.currentTarget, $('#doc-menu'));
$('#settings').onclick = e => showMenu(e.currentTarget, $('#plot-settings'), 'left');

function dialog(title, id) {
  closeMenu();
  $('#modal-heading').textContent = title;
  for (const child of modal.querySelectorAll(':scope > [id]')) child.hidden = child.id !== id;
  modal.showModal();
}
$('#close').onclick = () => modal.close();
modal.onclick = e => {
  const r = modal.getBoundingClientRect();
  if (e.target === modal && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom))
    modal.close();
};
$('#help').onclick = () => {
  $('#runtime').textContent = 'Вычисления · WebAssembly      Отрисовка · ' + plot.backend;
  dialog('Как построить график', 'guide');
};
$('#rename').onclick = () => {
  $('#name').value = state.title;
  dialog('Название графика', 'rename-form');
  $('#name').select();
};
function setTitle() {
  $('#title').textContent = state.title;
  document.title = state.title + ' — Conum';
}
$('#rename-form').onsubmit = e => {
  e.preventDefault();
  const title = $('#name').value.trim();
  if (!title) return;
  if (state.title !== title) {
    remember();
    state.title = title;
    setTitle();
    saveSoon();
  }
  modal.close();
};
$('.brand').onclick = () => {
  remember();
  keyboard.hide();
  load(project());
};
$('#new').onclick = () => {
  remember();
  load({ ...project(), mode: state.mode, realImag: state.realImag });
  rows.querySelector('input').focus();
};
$('#demo').onclick = () => { remember(); load(project(true)); };
$('#ode-demo').onclick = () => {
  const next = project();
  next.title = 'Дифференциальное уравнение';
  next.rows = [makeRow(0,"y'' + 3y' - yx + x^2 = 4")];
  next.camera = { x:1, y:3, zoom:1.55 };
  remember();
  load(next);
};
$('#pde-demo').onclick = () => {
  const next = project();
  next.title = 'Перенос в 3D';
  next.mode = '3d';
  next.rows = [makeRow(0,'df/dt = -2.5df/dx + x^5')];
  next.rows[0].pde = { profile:'cos(pi*x/4)', end:'1.5' };
  next.orbit = { ...next.orbit, zoom:2.3, focus:[0,.75,-1], zoomZ:1.25 };
  remember();
  load(next);
};
$('#beam-demo').onclick = () => {
  const next = project();
  next.title = 'Колебания балки в 3D';
  next.mode = '3d';
  next.rows = [makeRow(0,'d2u/dt2 = -4d4u/dx4')];
  next.rows[0].pde = { method:'spectral', profile:'cos(pi*x/4)+0.25sin(pi*x/2)', end:'4' };
  next.orbit = { ...next.orbit, zoom:2.1, focus:[0,2,0] };
  remember();
  load(next);
};
function rotationDemo(next) {
  next.rows[0].slider = { min: -3.14, max: 3.14, step: .01 };
  remember();
  keyboard.hide();
  load(next);
  $('.scroll').scrollTop = 0;
}
$('#rotation-demo').onclick = () => {
  const next = project();
  next.title = 'Поворот вектора';
  next.rows = ['t = 1.5', 'A = {{cos(t), -sin(t)}, {sin(t), cos(t)}}',
    'v = {3, 2}', 'w = A*v', 'norm(v)', 'norm(w)'].map((source,i) => makeRow(Math.max(0,i-1),source));
  rotationDemo(next);
};
$('#rotation-3d-demo').onclick = () => {
  const next = project();
  next.mode = '3d';
  next.title = 'Поворот вектора в 3D';
  next.orbit = { ...next.orbit, yaw: 1.15, pitch: .32, zoom: .7 };
  next.rows = [
    makeRow(0, 't = 1'),
    makeRow(1, 'v = {3, 2, 2}'),
    makeRow(5, 'A = {{1, 0, 0}, {0, cos(t), -sin(t)}, {0, sin(t), cos(t)}}'),
    makeRow(0, 'B = {{cos(t), 0, sin(t)}, {0, 1, 0}, {-sin(t), 0, cos(t)}}'),
    makeRow(1, 'C = {{cos(t), -sin(t), 0}, {sin(t), cos(t), 0}, {0, 0, 1}}'),
    makeRow(2, 'w = A*B*C*v'),
  ];
  rotationDemo(next);
};
$('#waves').onclick = () => {
  const next = project();
  next.mode = '3d';
  next.title = 'Волны в 3D';
  next.rows = ['z = a cos(sqrt(x^2 + y^2))', 'a = 1.5', 'x^2 + y^2 + z^2 = 9']
    .map((source, i) => makeRow(i, source));
  next.rows[1].slider = { min: -3, max: 3, step: .1 };
  next.rows[2].visible = false;
  remember();
  load(next);
};
$('#re-im-demo').onclick = () => {
  const next = project();
  next.mode = 'complex';
  next.realImag = true;
  next.reOrbit = { ...next.orbit, yaw: .375, zoom: 5 };
  next.title = 'Квадрат z² · Re–Im';
  next.rows = [makeRow(0, 'f(z) = z^2')];
  remember();
  load(next);
};
$('#complex-demo').onclick = () => {
  const next = project();
  next.mode = 'complex';
  next.realImag = false;
  next.title = 'Нули и полюса в ℂ';
  next.orbit.zoom = 2.5;
  next.rows = ['f(z) = (z^3 - a)/(z^3 + a)', 'a = 1', 'f(1 + i)']
    .map((source, i) => makeRow(i, source));
  next.rows[1].slider = { min: .1, max: 4, step: .1 };
  remember();
  load(next);
};
$('#fourier').onclick = () => {
  const next = project();
  next.title = 'Ряд Фурье';
  next.camera = { x: 0, y: 1.7, zoom: 1.6 };
  next.rows = [
    'f_1 = 2|x + sin(x)cos(x)|', 'a = -1', 'b = 1',
    'a_0 = 2/(b-a) int(f_1; a; b)',
    'a_n = 2/(b-a) int(f_1 cos(2πnx/(b-a)); a; b)',
    'b_n = 2/(b-a) int(f_1 sin(2πnx/(b-a)); a; b)',
    'y = a_0/2 + sum(a_n cos(2πnx/(b-a)) + b_n sin(2πnx/(b-a)); n; 1; c)',
    'c = 10', 'a ≤ x ≤ b',
  ].map((source, i) => makeRow(i, source));
  next.rows[6].color = palette[2];
  next.rows[7].slider = { min: 0, max: 50, step: 1 };
  next.rows[8].color = palette[3];
  remember();
  load(next);
  keyboard.hide();
  $('.scroll').scrollTop = 0;
};
$('#open').onclick = () => { closeMenu(); $('#file').click(); };
$('#file').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = '';
  try {
    if (file.size > 200000) throw Error();
    const next = parseProject(await file.text());
    remember();
    load(next);
  } catch { toast('Не удалось открыть файл. Выберите проект Conum в формате JSON.'); }
};
function download(blob, extension) {
  if (!blob) { toast('Не удалось создать файл'); return; }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = state.title.replace(/[\\/:*?"<>|]/g, '_') + '.' + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
$('#export').onclick = () => dialog('Экспорт графика', 'downloads');
$('#json').onclick = () => {
  download(new Blob([snapshot()], { type: 'application/json' }), 'json');
  modal.close();
};
$('#png').onclick = () => { plot.exportPNG(blob => download(blob, 'png')); modal.close(); };

function showStyle(row, el) {
  const popup = $('#style-menu'), colors = $('#palette'), widths = $('#weights');
  const types = $('#line-types'), picker = $('#custom-color');
  const surface = state.mode !== '2d' && !state.section && !!programs.get(row)?.code;
  const complex = surface && state.mode === 'complex';
  const result = programs.get(row);
  const field = result.kind === 'matrix';
  popup.querySelector('h2').textContent = result.drawable ? (field ? 'Векторное поле' : 'Вектор') :
    surface ? 'Цвет поверхности' : 'Цвет линии';
  $('#arrow-style').hidden = !result.drawable;
  $('#arrow-style span').textContent = field ? 'Показывать поле' : 'Показывать стрелку';
  const visible = $('#arrow-visible');
  const targets = result.drawable && !field ? projectionTargets(result.size) : [];
  const axes = $('#projection-axes'), planes = $('#projection-planes'), all = $('#all-projections');
  $('#projections').hidden = !targets.length;
  planes.parentElement.hidden = result.size !== 3;
  axes.replaceChildren();
  planes.replaceChildren();
  const projectionButtons = targets.map(target => {
    const button = document.createElement('button');
    button.textContent = target.toUpperCase();
    button.dataset.projection = target;
    button.title = (target.length === 1 ? 'Проекция на ось ' : 'Проекция на плоскость ') + button.textContent;
    button.onclick = () => {
      const selected = row.projections ?? [];
      change('projections', selected.includes(target) ? selected.filter(t => t !== target) : [...selected,target]);
    };
    (target.length === 1 ? axes : planes).append(button);
    return button;
  });
  const allSelected = () => targets.every(target => row.projections?.includes(target));
  all.onclick = () => {
    const other = (row.projections ?? []).filter(target => !targets.includes(target));
    change('projections', allSelected() ? other : [...other,...targets]);
  };
  visible.checked = row.visible;
  visible.onchange = () => {
    remember();
    row.visible = visible.checked;
    sync();
    refresh();
  };
  $('#phase-style').hidden = !complex;
  $('#phase-style span').textContent = realImagView() ? 'Цвет по мнимой части' : 'Цвет по аргументу';
  const key = colorSetting();
  const phase = $('#phase');
  phase.onchange = () => {
    remember();
    if (phase.checked) delete row[key];
    else row[key] = false;
    sync();
    if (popup.getBoundingClientRect().bottom > innerHeight - 10)
      popup.style.top = Math.max(10, innerHeight - popup.offsetHeight - 10) + 'px';
    plot.redraw();
    saveSoon();
  };
  $('#surface-style').hidden = !surface;
  const transparency = $('#transparency');
  function showPercent() {
    const text = transparency.value + '%';
    $('#surface-style output').value = text;
    transparency.setAttribute('aria-valuetext', text);
  }
  transparency.value = row.transparency ?? 0;
  showPercent();
  let adjusting = false;
  transparency.oninput = () => {
    if (!adjusting) remember();
    adjusting = true;
    if (transparency.valueAsNumber) row.transparency = transparency.valueAsNumber;
    else delete row.transparency;
    showPercent();
    plot.redraw();
    saveSoon();
  };
  transparency.onchange = () => { adjusting = false; };
  colors.replaceChildren();
  widths.replaceChildren();
  types.replaceChildren();
  const choices = [];
  function sync() {
    all.textContent = allSelected() ? 'Снять все' : 'Все';
    all.disabled = !row.visible;
    for (const button of projectionButtons) {
      button.disabled = !row.visible;
      button.setAttribute('aria-pressed', row.projections?.includes(button.dataset.projection) ?? false);
    }
    phase.checked = complex && row[key] !== false;
    colorIndicator(el, phase.checked);
    popup.querySelector('.swatches').hidden = phase.checked;
    popup.style.setProperty('--curve', curveColor(row.color));
    picker.value = row.color;
    picker.parentElement.classList.toggle('custom', !palette.includes(row.color));
    for (const { button, key, value } of choices) {
      button.setAttribute('aria-pressed', row[key] === value);
      if (key === 'color') button.innerHTML = row.color === value ? icon('check') : '';
    }
  }
  function change(key, value) {
    if (row[key] === value) return;
    remember();
    row[key] = value;
    sync();
    el.style.setProperty('--curve', curveColor(row.color));
    plot.redraw();
    saveSoon();
  }
  picker.onchange = () => change('color', picker.value);
  function choice(key, value, name) {
    const button = document.createElement('button');
    button.setAttribute('aria-label', name);
    button.title = name;
    choices.push({ button, key, value });
    button.onclick = () => change(key, value);
    return button;
  }
  palette.forEach((color, i) => {
    const name = ['Синий','Красный','Зелёный','Фиолетовый','Оранжевый','Графитовый'][i];
    const button = choice('color', color, name);
    button.style.backgroundColor = curveColor(color);
    colors.append(button);
  });
  lineTypes.forEach((type, i) => {
    const button = choice('lineType', type, ['Сплошная', 'Штриховая', 'Точечная'][i]);
    const dash = ['none', '8 6', '0 7'][i];
    button.innerHTML = '<svg aria-hidden="true" width="46" height="12"><path d="M2 6H44" ' +
      'stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="' + dash + '"/></svg>';
    types.append(button);
  });
  weights.forEach((width, i) => {
    const button = choice('width', width, ['Тонкая','Обычная','Толстая'][i]);
    const line = document.createElement('span');
    line.style.height = width + 'px';
    button.append(line);
    widths.append(button);
  });
  sync();
  showMenu(el.querySelector('.style'), popup, 'right');
}

function suggestions(row, el, result) {
  const host = el.querySelector('.suggestions');
  const names = result.missing;
  const hiddenSlider = result.literal && row.slider?.hidden;
  const switchMode = result.arrayMode && !result.drawable;
  const { logX, logY, logZ } = plot.settings;
  const logarithmic = result.drawable && row.visible && (logX || logY || (state.mode === '3d' && logZ));
  host.hidden = !names && !hiddenSlider && !result.zeroBound && !switchMode && !logarithmic;
  if (host.hidden) return;
  const key = switchMode ? result.arrayMode : logarithmic ? 'axes' :
    result.zeroBound ? 'zero:' + result.zeroBound : names?.join(',') ?? 'hidden';
  if (host.dataset.key === key) return;
  host.dataset.key = key;
  host.replaceChildren();
  function action(label, run) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = run;
    host.append(button);
  }
  if (switchMode) {
    action('Перейти в ' + result.arrayMode.toUpperCase(), () => $('[data-mode="'+result.arrayMode+'"]').click());
    return;
  }
  if (logarithmic) {
    host.textContent = 'Для стрелок отключите логарифмические шкалы.';
    return;
  }
  if (result.zeroBound) {
    const name = result.zeroBound;
    action('Взять ' + name + ' = 0', () => {
      const i = state.rows.findIndex(item => programs.get(item)?.name === name);
      if (i < 0) return;
      const target = state.rows[i];
      remember();
      sliders.stop(target);
      target.source = target.source.replace(/(=\s*).*$/, (_, prefix) => prefix + '0');
      rows.children[i].querySelector('.rhs input').value = target.source;
      refresh();
    });
    return;
  }
  if (hiddenSlider) {
    action('+ Слайдер', () => { remember(); delete row.slider.hidden; refresh(); });
    return;
  }
  host.append(names.length > 1 ? 'Добавить слайдеры' : 'Добавить слайдер');
  const add = params => insertRows(state.rows.indexOf(row) + 1, params.map(name => name + ' = 1'), false);
  for (const name of names) action(name, () => add([name]));
  if (names.length > 1) action('Все', () => add(names));
}

function numericLiteral(node) {
  if (node.token === '{') return node.args.every(numericLiteral);
  if (node.op === 7 || node.positive) return numericLiteral(node.arg);
  return node.op === 0 && /^[\d.]/.test(node.token);
}
function update(row, el, result) {
  const previous = programs.get(row);
  if (previous?.code && previous.spatial === result.spatial && previous.kind === result.kind &&
      result.code instanceof Float64Array && previous.code.length === result.code.length &&
      previous.code.every((v, i) => Object.is(v, result.code[i]))) result.code = previous.code;
  programs.set(row, result);
  const input = el.querySelector('.rhs input');
  input.placeholder = state.mode === 'complex' ? 'f(z) = z^2 + 1' :
    state.mode === '3d' ? 'z = sin(x)cos(y)' : 'Введите выражение';
  const color = el.querySelector('.color');
  if (result.data && [2,3].includes(result.size) && (result.kind === 'vector' || result.data[0].length === result.size))
    result.arrayMode = result.size + 'd';
  result.drawable = !state.section && result.arrayMode === state.mode;
  const plotRow = !!(result.code || result.interval || result.drawable);
  const symbol = result.drawable ? result.kind : 'wave';
  if (!color.querySelector('.'+symbol)) color.innerHTML = icon(symbol);
  el.style.setProperty('--curve', plotRow ? curveColor(row.color) : 'var(--accent)');
  el.classList.toggle('muted', plotRow && !row.visible);
  const style = el.querySelector('.style');
  color.hidden = style.hidden = !plotRow;
  style.title = result.drawable && result.kind === 'vector' ? 'Цвет, толщина и проекции вектора' :
    result.drawable ? 'Видимость, цвет и толщина стрелок' :
    state.mode !== '2d' && !state.section && result.code ? 'Цвет, прозрачность и сетка поверхности' : 'Цвет, тип и толщина линии';
  colorIndicator(el, state.mode === 'complex' && !state.section && !!result.code && row[colorSetting()] !== false);
  color.setAttribute('aria-pressed', row.visible);
  color.title = row.visible ? 'Скрыть график' : 'Показать график';
  color.setAttribute('aria-label', color.title);
  el.querySelector('.number').hidden = plotRow || (result.literal && !row.slider?.hidden);
  const display = el.querySelector('.pretty');
  typeset(display, row.source, result);
  const output = el.querySelector('.result');
  output.hidden = result.data ? numericLiteral(result.formula.at(-1)) : result.value === undefined || result.literal;
  if (!output.hidden) {
    const format = n => {
      const value = Number(n.toPrecision(12));
      return String(Number.isFinite(value) ? value : n).replace('-', '−');
    };
    const list = values => '{' + values.map(format).join(', ') + '}';
    const text = result.data ? (result.kind === 'matrix' ? '{' + result.data.map(list).join(', ') + '}' : list(result.data)) :
      typeof result.value === 'number' ? format(result.value) :
      formatComplex(result.value.re, result.value.im, format);
    if (output.dataset.value !== text) {
      output.dataset.value = text;
      if (result.kind === 'matrix') output.replaceChildren(matrixResult(result.data,format));
      else output.textContent = text;
    }
    output.classList.toggle('below', !!result.data || text.length > 14 || text.length + row.source.length > 20);
    output.classList.toggle('compact-array', !!result.data && text.length > 26);
  }
  const error = el.querySelector(':scope > .error');
  error.hidden = !result.error || !!result.missing;
  if (!error.hidden) error.textContent = result.error;
  input.setAttribute('aria-invalid', !!result.error);
  suggestions(row, el, result);
  sliders.sync(row, el, result);
  calculus.sync(row, el, result);
  if (state.mode !== '2d' && !result.report && result.code) {
    result.report = (_, message) => {
      error.hidden = !message;
      if (message) error.textContent = message;
    };
  }
}
function refresh() {
  const complex = state.mode === 'complex';
  const results = solveRows(state.rows.map(row => row.source), complex ? kernel.evaluateComplex : kernel.evaluate,
    state.rows.map(calculus.options), complex ? 'complex' : state.mode === '3d');
  state.rows.forEach((row, i) => update(row, rows.children[i], results[i]));
  syncSection(results);
  calculus.preview.prune();
  plot.redraw();
  saveSoon();
}
$('#plot-settings').addEventListener('change', e => {
  if (!e.target.dataset.setting?.startsWith('log')) return;
  state.rows.forEach((row,i) => {
    const result = programs.get(row);
    if (result?.drawable) suggestions(row,rows.children[i],result);
  });
});
const cancelReorder = setupReorder(rows, (from, to) => {
  remember();
  const [row] = state.rows.splice(from, 1);
  state.rows.splice(to, 0, row);
  const node = rows.children[from];
  const before = rows.children[to + (from < to ? 1 : 0)] ?? null;
  if (rows.moveBefore) rows.moveBefore(node, before);
  else rows.insertBefore(node, before);
  refresh();
}, showMenu, closeMenu);
function remove(row, el) {
  remember();
  sliders.stop(row);
  state.rows.splice(state.rows.indexOf(row), 1);
  el.remove();
  buttons();
  refresh();
}
function nextRow(input) {
  const el = input.closest('.row');
  if (input.value.trim()) insertRows([...rows.children].indexOf(el) + 1, ['']);
  else el.nextElementSibling?.querySelector('.rhs input').focus();
}
function mount(row, index) {
  const el = $('#row').content.firstElementChild.cloneNode(true);
  const input = el.querySelector('.rhs input');
  input.value = row.source;
  const output = el.querySelector('.result');
  output.oncopy = e => {
    if (!output.querySelector('math')) return;
    e.clipboardData.setData('text/plain',output.dataset.value);
    e.preventDefault();
  };
  output.onclick = () => {
    // Include the complete value even when clicking on the decorative '='.
    window.getSelection().selectAllChildren(output);
  };
  input.onfocus = () => { lastInput = input; sliders.stop(row); };
  input.oninput = () => {
    remember(input);
    row.source = input.value;
    refresh();
  };
  input.onpaste = e => {
    const text = e.clipboardData?.getData('text/plain').trim();
    if (!text || !/[\n\r]/.test(text)) return;
    e.preventDefault();
    const lines = text.split(/\r\n?|\n/).map(s => s.trim()).filter(Boolean);
    lines[0] = input.value.slice(0, input.selectionStart) + lines[0];
    lines[lines.length-1] += input.value.slice(input.selectionEnd);
    if (!fits(lines, 1)) return;
    remember();
    input.value = row.source = lines.shift();
    insertRows(state.rows.indexOf(row) + 1, lines, true, false);
  };
  input.onkeydown = e => {
    if (e.isComposing || e.altKey) return;
    if (e.key === 'Enter') { e.preventDefault(); nextRow(input); }
    if (e.key === 'Escape') input.blur();
    if (e.key === 'ArrowUp') el.previousElementSibling?.querySelector('.rhs input').focus();
    if (e.key === 'ArrowDown') el.nextElementSibling?.querySelector('.rhs input').focus();
    if (e.key === 'Backspace' && !input.value && el.previousElementSibling) {
      e.preventDefault();
      el.previousElementSibling.querySelector('.rhs input').focus();
      remove(row, el);
    }
  };
  el.querySelector('.color').onclick = () => {
    remember();
    row.visible = !row.visible;
    refresh();
  };
  el.querySelector('.remove').onclick = () => remove(row, el);
  el.querySelector('.style').onclick = () => showStyle(row, el);
  el.onclick = e => { if (e.target === el || e.target.matches('.number')) input.focus(); };
  rows.insertBefore(el, rows.children[index] ?? null);
  return input;
}
function fits(sources, replaced = 0) {
  if (state.rows.length + sources.length - replaced > limit) { toast('В проекте может быть до ' + limit + ' строк'); return false; }
  if (sources.some(s => s.length > 512)) { toast('В одной строке может быть до 512 символов'); return false; }
  return true;
}
function insertRows(index, sources, focus = true, record = true) {
  if (!fits(sources)) return;
  if (record) remember();
  let input;
  for (const source of sources) {
    const row = makeRow(index, source);
    row.color = palette.find(c => !state.rows.some(r => r.color === c)) ?? row.color;
    state.rows.splice(index, 0, row);
    input = mount(row, index++);
  }
  buttons();
  refresh();
  if (focus) input.focus({ preventScroll: true });
  input.closest('.row').scrollIntoView({ block: 'nearest' });
  return input;
}
function addRow() { return insertRows(state.rows.length, ['']); }
const sectionAxis = $('#section-axis'), sectionValue = $('#section-value');
const component = $('#section-component'), sectionToggle = $('#section-toggle');
const sectionSlider = createSliceRange($('#section-slider'),sliders,null,(value,edit) => {
  if (edit) remember(edit);
  setFixed(value);
});
let sectionLimits, sectionExtent = 10;
function syncSection(results) {
  const surfaces = state.mode === '3d' ? results.filter((r,i) =>
    r.code && state.rows[i].visible && (state.section || state.rows[i].transparency !== 100)) : [];
  const secondAxis = surfaces.length && surfaces.every(r => r.equation?.timeAxis === 't') ? 't' : 'y';
  plot.setSecondAxis(secondAxis);
  const section = state.section;
  if (!section) return;
  const names = sectionNames(section,secondAxis);
  names.forEach((name,i) => {
    if (sectionAxis.options[i].textContent !== name) sectionAxis.options[i].textContent = name;
  });
  sectionLimits = undefined;
  // Keep all displayed solutions in range when their domains overlap.
  const equations = surfaces.map(r => r.equation).filter(eq => eq?.type === 'pde');
  if (equations.length && section.axis < 2) {
    const min = section.axis ? 0 : Math.max(...equations.map(eq => eq.a));
    const max = Math.min(...equations.map(eq => section.axis ? eq.end : eq.b));
    if (min < max) {
      sectionLimits = { min,max };
      section.fixed = Math.min(max,Math.max(min,section.fixed));
    }
  }
  if (document.activeElement !== sectionValue) sectionValue.value = section.fixed;
  syncFixedSlider();
}
function syncFixedSlider() {
  const { axis,fixed } = state.section;
  if (!sectionLimits) sectionExtent = Math.max(sectionExtent,Math.abs(fixed));
  const { min,max } = sectionLimits ?? { min:-sectionExtent,max:sectionExtent };
  sectionSlider.sync('Срез по '+sectionAxis.options[axis].textContent,fixed,min,max);
}
function setFixed(value,typing = false) {
  state.section.fixed = value;
  if (!typing) sectionValue.value = value;
  syncFixedSlider();
  plot.redraw();
  saveSoon();
}
function modeControls() {
  sectionSlider.stop();
  sectionExtent = 10;
  const complex = state.mode === 'complex', section = state.section;
  $('#complex-views').hidden = !complex || !!section;
  sectionToggle.hidden = state.mode === '2d';
  sectionToggle.setAttribute('aria-pressed', !!section);
  $('#section-controls').hidden = !section;
  if (section) {
    sectionAxis.value = section.axis;
    sectionValue.value = section.fixed;
    sectionValue.setAttribute('aria-invalid', 'false');
    component.hidden = !complex;
    component.value = section.component;
  }
  for (const button of document.querySelectorAll('#complex-views button'))
    button.setAttribute('aria-pressed', (button.dataset.view === 'cartesian') === realImagView());
  keyboard.setMode(state.mode);
}
function changeSection(next) {
  remember();
  if (next) state.section = next;
  else delete state.section;
  plot.setMode(state.mode, state.realImag, next);
  modeControls();
  refresh();
}
sectionToggle.onclick = () => changeSection(state.section ? undefined : {
  axis: 1, fixed: 0, component: state.mode === 'complex' ? (realImagView() ? 1 : 3) : 0,
  camera: initialCamera(),
});
$('#section-close').onclick = () => changeSection();
sectionAxis.onchange = () => changeSection({ ...state.section, axis: +sectionAxis.value, camera: initialCamera() });
component.onchange = () => changeSection({ ...state.section, component: +component.value });
sectionValue.onfocus = sectionSlider.stop;
sectionValue.oninput = () => {
  const raw = sectionValue.value.trim().replace(',', '.').replace('−','-');
  const fixed = Number(raw);
  const valid = !!raw && Number.isFinite(fixed) &&
    (!sectionLimits || fixed >= sectionLimits.min && fixed <= sectionLimits.max);
  sectionValue.setAttribute('aria-invalid', !valid);
  if (!valid || fixed === state.section.fixed) return;
  remember(sectionValue);
  setFixed(fixed,true);
};
sectionValue.onblur = () => {
  if (state.section) sectionValue.value = state.section.fixed;
  sectionValue.setAttribute('aria-invalid','false');
};
sectionValue.onkeydown = e => {
  if (e.key === 'Enter' || e.key === 'Escape') sectionValue.blur();
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  const step = e.shiftKey ? 1 : .1;
  const next = +(state.section.fixed + (e.key === 'ArrowUp' ? step : -step)).toPrecision(15);
  sectionValue.value = sectionLimits ? Math.max(sectionLimits.min,Math.min(sectionLimits.max,next)) : next;
  sectionValue.oninput();
};
for (const button of document.querySelectorAll('#complex-views button')) button.onclick = () => {
  const next = button.dataset.view === 'cartesian';
  if (realImagView() === next) return;
  remember();
  state.realImag = next;
  plot.setMode(state.mode, next);
  modeControls();
  refresh();
};
for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => {
  calculus.preview.close();
  if (button.dataset.mode === state.mode && !state.section) return;
  remember();
  delete state.section;
  state.mode = button.dataset.mode;
  plot.setMode(state.mode, state.realImag);
  modeControls();
  refresh();
};
function load(next) {
  calculus.preview.close();
  cancelReorder();
  closeMenu();
  sliders.stopAll();
  state = next;
  plot.restore(state);
  modeControls();
  setTitle();
  rows.replaceChildren();
  state.rows.forEach(mount);
  buttons();
  refresh();
}
$('#add').onclick = addRow;
function addOperation(id) {
  const approx = id === 'add-approx';
  const integral = id === 'add-integral', sum = id === 'add-sum', higher = id === 'add-higher';
  const active = lastInput?.isConnected ? lastInput : null;
  if (id === 'create-matrix') {
    const input = active ?? [...rows.querySelectorAll('.rhs input')].find(field => !field.value);
    if (!input && !fits([''])) return;
    openMatrix(dialog, input, state.mode === '3d', (text, start, end) => {
      modal.close();
      if (!input) return insertRows(state.rows.length, [text]);
      lastEdit = null;
      input.focus();
      input.setRangeText(text, start, end, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      lastEdit = null;
    });
    return;
  }
  const row = active && state.rows[[...rows.children].indexOf(active.closest('.row'))];
  const result = row && programs.get(row);
  const selection = active?.value.slice(active.selectionStart, active.selectionEnd);
  const wrap = selection && !selection.includes('=');
  let body = wrap ? selection : sum ? 'n^2' : approx ? 'sin(x)' : state.mode === 'complex' ? 'z^2' : 'x^2';
  if (!sum && !wrap && result?.kind === 'explicit')
    body = result.name ? (state.mode !== '2d' ? result.name : result.name + '(x)') :
      row.source.split('=').at(-1).trim();
  const prefix = sum ? 'sum(' : integral ? 'int(' : approx ? 'approx(' : higher ? 'diffn(' : 'diff(';
  const axis = state.mode === 'complex' ? 'z' : state.mode === '3d' ? result?.signature?.[0] : 'x';
  const suffix = higher ? (axis ? '; '+axis : '')+'; 2)' : ')';
  const text = prefix + body + (sum ? '; n; 1; 10)' : integral ? '; 0; 1)' : approx ? '; -pi; pi)' : suffix);
  let input = wrap || (active && !active.value.trim()) ? active :
    [...rows.querySelectorAll('.rhs input')].find(field => !field.value.trim());
  const start = wrap ? input.selectionStart : 0;
  if (input) {
    const end = wrap ? input.selectionEnd : input.value.length;
    if (!fits([input.value.slice(0, start) + text + input.value.slice(end)], 1)) return;
    input.setRangeText(text, start, end, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  } else input = insertRows(state.rows.length, [text]);
  if (!input) return;
  input.focus({ preventScroll: true });
  if (higher) input.setSelectionRange(start+text.length-2,start+text.length-1);
  else input.setSelectionRange(start + prefix.length, start + prefix.length + body.length);
  input.closest('.row').scrollIntoView({ block: 'nearest' });
}
const keyboard = setupKeyboard(() => {
  if (lastInput?.isConnected) return lastInput;
  return [...rows.querySelectorAll('.rhs input')].find(input => !input.value) || addRow();
}, nextRow, addOperation, name => state.rows.some(row => {
  const result = programs.get(row);
  return result?.kind === 'vector' && result.name === name;
}));
document.addEventListener('keydown', e => {
  if (modal.open || e.isComposing) return;
  if (e.key === 'Escape' && menu) {
    menu.trigger.focus({ preventScroll: true });
    closeMenu();
  }
  if (e.ctrlKey || e.metaKey) {
    if (e.code === 'KeyZ' || e.code === 'KeyY') {
      e.preventDefault();
      if (e.shiftKey || e.code === 'KeyY') historyStep(redo, undo);
      else historyStep(undo, redo);
    }
  } else if (e.key === '?' && e.target.tagName !== 'INPUT') $('#help').click();
});
load(state);
if (storageWarning) toast('Не удалось прочитать сохранённый график. Для сохранения доступен экспорт JSON.');
