import { icon } from 'icons';
import { validBounds } from 'project';

function boundsFor(row, value) {
  const saved = row.slider;
  if (saved && value >= saved.min && value <= saved.max) {
    const index = (value - saved.min) / saved.step;
    if (Math.abs(index - Math.round(index)) < 1e-7) return saved;
  }
  const magnitude = Math.abs(value);
  if (magnitude > 1e12) {
    const min = Math.min(value, 0), max = Math.max(value, 0);
    return { min, max, step: magnitude / 100 };
  }
  const extent = Math.max(10, Math.ceil(magnitude / 10) * 10);
  let step = 0.1;
  while (Math.abs(value / step - Math.round(value / step)) > 1e-7 && step > 1e-8)
    step = +(step / 10).toPrecision(2);
  return { min: -extent, max: extent, step: Math.max(step, 2 * extent / Number.MAX_SAFE_INTEGER) };
}

// Round to the precision of the grid, so e.g. -0.3 + 3*0.1 becomes 0.
function tick({ min, max, step }, index) {
  function decimals(n) {
    const [base, exp = 0] = String(n).split('e');
    return (base.split('.')[1]?.length ?? 0) - Number(exp);
  }
  const digits = Math.min(100, Math.max(0, decimals(min), decimals(step)));
  return Math.min(max, +(min + index * step).toFixed(digits));
}

// Keep the original text to the left of the value, including any subscript.
function setValue(control, value) {
  const { row, input } = control;
  const text = row.source.replace(/(=\s*).*$/, (_, prefix) => prefix + value);
  if (row.source === text) return false;
  input.value = row.source = text;
  return true;
}

export function setupSliders(remember, refresh) {
  const controls = new WeakMap();
  const playing = new Map();
  let frame = 0;

  function setPlaying(c, on) {
    c.play.innerHTML = icon(on ? 'pause' : 'play');
    c.play.title = (on ? 'Приостановить ' : 'Запустить ') + c.name;
    c.play.setAttribute('aria-label', c.play.title);
    if (!on) { playing.delete(c.row); return; }
    remember();
    c.row.slider = c.bounds;
    const { min, max, step } = c.bounds;
    const count = Math.floor((max - min) / step + 1e-9);
    const start = (c.value - min) / step;
    playing.set(c.row, { c, count, start, time: performance.now() });
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function animate(now) {
    frame = 0;
    let changed = false;
    for (const { c, count, start, time } of playing.values()) {
      // A round trip takes 12 seconds, independent of frame rate.
      const phase = (start + (now - time) * count / 6000) % (2 * count);
      const index = Math.round(count - Math.abs(count - phase));
      if (setValue(c, tick(c.bounds, index))) changed = true;
    }
    if (changed) refresh();
    if (playing.size) frame = requestAnimationFrame(animate);
  }

  function stop(row) {
    const current = playing.get(row);
    if (current) setPlaying(current.c, false);
  }
  function stopAll() { for (const row of playing.keys()) stop(row); }

  function mount(row, el) {
    const slider = el.querySelector('.slider');
    slider.replaceChildren(document.querySelector('#slider').content.cloneNode(true));
    const input = el.querySelector('.rhs input'), play = el.querySelector('.play');
    const configure = el.querySelector('.configure'), form = slider.querySelector('form');
    const range = slider.querySelector('input[type=range]');
    const error = form.querySelector('.error');
    const c = { row, input, play, slider, range, configure, form };
    controls.set(row, c);
    function edit(open, key = 'min') {
      form.hidden = !open;
      configure.setAttribute('aria-expanded', open);
      if (!open) return;
      stop(row);
      error.hidden = true;
      for (const field of ['min', 'max', 'step']) form.elements[field].value = c.bounds[field];
      form.elements[key].focus({ preventScroll: true });
      form.elements[key].select();
      form.scrollIntoView({ block: 'nearest' });
    }
    play.onclick = () => {
      edit(false);
      setPlaying(c, !playing.has(row));
    };
    configure.onclick = () => edit(form.hidden);
    for (const key of ['min','max']) slider.querySelector('.' + key).onclick = () => edit(true, key);
    form.onkeydown = e => { if (e.key === 'Escape') { edit(false); configure.focus(); } };
    form.onsubmit = e => {
      e.preventDefault();
      const bounds = Object.fromEntries([...new FormData(form)].map(([k,v]) => [k, Number(v)]));
      if (!validBounds(bounds)) {
        error.textContent = bounds.min >= bounds.max ? 'Минимум должен быть меньше максимума'
          : 'Задайте положительный шаг в пределах диапазона';
        error.hidden = false;
        return;
      }
      remember();
      const { min, max, step } = row.slider = bounds;
      const n = Math.min(Math.floor((max - min) / step + 1e-9), Math.max(0, Math.round((c.value - min) / step)));
      setValue(c, tick(bounds, n));
      edit(false);
      refresh();
    };
    form.querySelector('.hide-slider').onclick = () => {
      remember();
      row.slider = { ...c.bounds, hidden: true };
      refresh();
    };
    range.onpointerdown = () => stop(row);
    range.oninput = () => {
      stop(row);
      remember(range);
      row.slider = c.bounds;
      setValue(c, range.valueAsNumber);
      refresh();
    };
    return c;
  }

  function sync(row, el, result) {
    const show = result.literal && !row.slider?.hidden;
    el.querySelector('.play').hidden = !show;
    el.querySelector('.configure').hidden = !show;
    el.querySelector('.slider').hidden = !show;
    const existing = controls.get(row);
    if (!show) {
      if (existing) {
        stop(row);
        existing.slider.replaceChildren();
        existing.configure.setAttribute('aria-expanded', false);
        controls.delete(row);
      }
      return;
    }
    const c = existing ?? mount(row, el);
    if (c.name !== result.name) {
      c.name = result.name;
      c.range.setAttribute('aria-label', 'Слайдер ' + c.name);
      setPlaying(c, false);
    }
    c.value = result.value;
    const { min, max, step } = c.bounds = boundsFor(row, c.value);
    if (c.range.min !== String(min) || c.range.max !== String(max) || c.range.step !== String(step)) {
      Object.assign(c.range, { min, max, step });
      c.slider.querySelector('.min').textContent = String(min).replace('-', '−');
      c.slider.querySelector('.max').textContent = max;
    }
    if (c.range.valueAsNumber !== c.value) c.range.value = c.value;
    const progress = 100 * ((c.value - min) / (max - min));
    c.range.style.setProperty('--position', progress + '%');
  }
  return { sync, stop, stopAll };
}
