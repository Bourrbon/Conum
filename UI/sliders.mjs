import { tr } from '../i18n.mjs';
import { icon } from 'icons';
import { validBounds } from 'project';

function boundsFor(saved, value, positive) {
  if (saved && value >= saved.min && value <= saved.max) {
    const index = (value - saved.min) / saved.step;
    if (Math.abs(index - Math.round(index)) < 1e-7) return saved;
  }
  const magnitude = Math.abs(value);
  if (positive) {
    // Even the first tick must allow 128 nonzero time steps.
    const ticks = 1000, max = Math.max(magnitude,Number.MIN_VALUE * 128 * ticks);
    const step = +(max / ticks).toPrecision(14);
    return { min:step, max, step };
  }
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
  const digits = Math.max(0, decimals(min), decimals(step));
  const value = min + index * step;
  return Math.min(max, digits > 100 ? value : +value.toFixed(digits));
}

// Shared by worksheet parameters and individual equation conditions.
export function createRange(slider, { configure, beforeEdit, hide, change, positive = false }) {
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
    if (!validBounds(bounds) || positive && !(bounds.min/128 > 0)) {
      error.textContent = positive && !(bounds.min/128 > 0) ? tr('slider.positiveTime')
        : bounds.min >= bounds.max ? tr('slider.range')
        : tr('slider.step');
      error.hidden = false;
      return;
    }
    const { min, max, step } = bounds;
    const n = Math.min(Math.floor((max-min)/step+1e-9),Math.max(0,Math.round((control.value-min)/step)));
    edit(false);
    change(tick(bounds,n),bounds);
  };
  const cancel = form.querySelector('.hide-slider');
  if (!hide) cancel.textContent = tr('slider.cancel');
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
    const { min, max, step } = control.bounds = boundsFor(saved,value,positive);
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

// Unlike configurable parameter grids, slices must cover the exact solution interval.
export function createSliceRange(host, sliders, row, change) {
  const range = document.createElement('input');
  range.type = 'range';
  range.step = 'any';
  const play = document.createElement('button');
  play.className = 'play';
  const track = document.createElement('div');
  track.className = 'track';
  const low = document.createElement('span'), high = document.createElement('span');
  track.append(low,range,high);
  host.append(play,track);
  const c = { row, play, range };
  sliders.bind(c, value => change(value));
  range.onpointerdown = c.stop;
  range.oninput = () => {
    c.stop();
    change(sliceValue(c.bounds,range.valueAsNumber),range);
  };
  c.sync = (name,value,min,max,disabled = false) => {
    c.name = name;
    c.value = value;
    c.bounds = { min,max };
    if (disabled) c.stop();
    play.disabled = range.disabled = disabled;
    sliders.label(c);
    range.setAttribute('aria-label',name);
    if (range.min !== String(min) || range.max !== String(max)) {
      Object.assign(range,{ min,max });
      low.title = low.textContent = String(min).replace('-','−');
      high.title = high.textContent = String(max);
    }
    range.value = value;
    range.style.setProperty('--position',100*(value-min)/(max-min)+'%');
  };
  return c;
}

function sliceValue({min,max},value) {
  return value <= min ? min : value >= max ? max : Math.max(min,Math.min(max,+value.toPrecision(8)));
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

  function label(c) {
    const on = playing.has(c);
    const title = (on ? tr('slider.pause') : tr('slider.play')) + (c.input ? '' : tr('slider.animation')) + c.name;
    if (c.play.title === title) return;
    c.play.innerHTML = icon(on ? 'pause' : 'play');
    c.play.title = title;
    c.play.setAttribute('aria-label',title);
    c.play.setAttribute('aria-pressed',on);
  }

  function bind(c, apply) {
    c.stop = () => {
      if (playing.delete(c)) label(c);
    };
    c.play.onclick = () => {
      if (playing.has(c)) return c.stop();
      c.edit?.(false);
      remember();
      const { min,max,step } = c.bounds;
      const span = step ? step*Math.floor((max-min)/step+1e-9) : max-min;
      const start = Math.max(0,Math.min(1,(c.value-min)/span));
      playing.set(c,{ apply,start,time:performance.now() });
      label(c);
      if (!frame) frame = requestAnimationFrame(animate);
    };
  }

  function animate(now) {
    frame = 0;
    let changed = false;
    for (const [c,{ apply,start,time }] of playing) {
      if (!c.play.isConnected || c.play.closest('[hidden]') || c.play.disabled) {
        c.stop();
        continue;
      }
      // A round trip takes 12 seconds, independent of frame rate.
      const phase = (start + Math.max(0,now-time)/6000) % 2;
      const position = 1 - Math.abs(1 - phase);
      const { min,max,step } = c.bounds;
      const value = step ? tick(c.bounds,Math.round(position*Math.floor((max-min)/step+1e-9)))
        : sliceValue(c.bounds,min+position*(max-min));
      if (value !== c.value && apply(value)) changed = true;
    }
    if (changed) refresh();
    if (playing.size) frame = requestAnimationFrame(animate);
  }

  function stop(row) {
    for (const c of playing.keys()) if (c.row === row) c.stop();
  }
  function stopAll() { for (const c of playing.keys()) c.stop(); }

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
    controls.set(el, c);
    bind(c,value => {
      row.slider = c.bounds;
      return setValue(c,value);
    });
    return c;
  }

  function sync(row, el, result) {
    const show = result.literal && !row.slider?.hidden;
    el.querySelector('.play').hidden = !show;
    el.querySelector('.configure').hidden = !show;
    el.querySelector('.slider').hidden = !show;
    const existing = controls.get(el);
    if (!show) {
      if (existing) {
        stop(row);
        existing.slider.replaceChildren();
        existing.configure.setAttribute('aria-expanded', false);
        controls.delete(el);
      }
      return;
    }
    const c = existing ?? mount(row, el);
    if (c.name !== result.name) {
      c.name = result.name;
      c.stop();
      label(c);
    }
    c.sync(tr('slider.name') + c.name,result.value,row.slider);
  }
  return { sync, stop, stopAll, bind, label };
}
