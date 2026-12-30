import { icon } from 'icons';
import { validBounds } from 'project';

function boundsFor(saved, value) {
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

// Shared by worksheet parameters and individual equation conditions.
export function createRange(slider, { configure, beforeEdit, hide, change }) {
  slider.replaceChildren(document.querySelector('#slider').content.cloneNode(true));
  const form = slider.querySelector('form'), range = slider.querySelector('input[type=range]');
  const error = form.querySelector('.error');
  const minButton = slider.querySelector('.min'), maxButton = slider.querySelector('.max');
  const control = { slider, range, edit, sync };
  function edit(open, key = 'min') {
    form.hidden = !open;
    configure?.setAttribute('aria-expanded', open);
    if (!open) return;
    beforeEdit?.();
    error.hidden = true;
    for (const field of ['min','max','step']) form.elements[field].value = control.bounds[field];
    form.elements[key].focus({ preventScroll: true });
    form.elements[key].select();
    form.scrollIntoView({ block: 'nearest' });
  }
  if (configure) configure.onclick = () => edit(form.hidden);
  minButton.onclick = () => edit(true);
  maxButton.onclick = () => edit(true,'max');
  form.onkeydown = e => {
    if (e.key === 'Escape') { edit(false); (configure ?? range).focus(); }
  };
  form.onsubmit = e => {
    e.preventDefault();
    const bounds = Object.fromEntries([...new FormData(form)].map(([k,v]) => [k, Number(v)]));
    if (!validBounds(bounds)) {
      error.textContent = bounds.min >= bounds.max ? 'Минимум должен быть меньше максимума'
        : 'Задайте положительный шаг в пределах диапазона';
      error.hidden = false;
      return;
    }
    const { min, max, step } = bounds;
    const n = Math.min(Math.floor((max-min)/step+1e-9),Math.max(0,Math.round((control.value-min)/step)));
    edit(false);
    change(tick(bounds,n),bounds);
  };
  const cancel = form.querySelector('.hide-slider');
  if (!hide) cancel.textContent = 'Отмена';
  cancel.onclick = () => {
    edit(false);
    if (hide) hide(control.bounds);
    else range.focus();
  };
  range.onpointerdown = () => beforeEdit?.();
  range.oninput = () => {
    beforeEdit?.();
    change(range.valueAsNumber,control.bounds,range);
  };
  function sync(label,value,saved) {
    control.value = value;
    range.setAttribute('aria-label',label);
    const { min, max, step } = control.bounds = boundsFor(saved,value);
    if (range.min !== String(min) || range.max !== String(max) || range.step !== String(step)) {
      Object.assign(range,{ min,max,step });
      minButton.textContent = String(min).replace('-', '−');
      maxButton.textContent = max;
    }
    if (range.valueAsNumber !== value) range.value = value;
    range.style.setProperty('--position',100*((value-min)/(max-min))+'%');
  }
  return control;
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
    const input = el.querySelector('.rhs input'), play = el.querySelector('.play');
    const configure = el.querySelector('.configure');
    const c = createRange(slider,{
      configure, beforeEdit: () => stop(row),
      hide(bounds) {
        remember();
        row.slider = { ...bounds, hidden:true };
        refresh();
      },
      change(value,bounds,edit) {
        remember(edit);
        row.slider = bounds;
        setValue(c,value);
        refresh();
      },
    });
    Object.assign(c,{ row,input,play,configure });
    controls.set(row, c);
    play.onclick = () => {
      c.edit(false);
      setPlaying(c, !playing.has(row));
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
      setPlaying(c, false);
    }
    c.sync('Слайдер ' + c.name,result.value,row.slider);
  }
  return { sync, stop, stopAll };
}
