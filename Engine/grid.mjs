export function formatComplex(re, im, format) {
  const real = format(re), imag = format(Math.abs(im));
  if (imag === '0') return real;
  const part = (imag === '1' ? '' : imag) + 'i';
  if (real === '0') return (im < 0 ? '−' : '') + part;
  return real + (im < 0 ? ' − ' : ' + ') + part;
}

export function formatNumber(value, digits = 6) {
  if (Math.abs(value) < 1e-14) return '0';
  if (Math.abs(value) >= 1e7 || Math.abs(value) < 1e-5)
    return value.toExponential(3).replace(/\.?0+e/, 'e').replace('-', '−');
  return String(+value.toFixed(digits)).replace('-', '−');
}

// Pick a 1, 2 or 5 times power-of-ten interval in both dimensions.
export function gridStep(scale) {
  const desired = 47 / scale;
  const base = 10 ** Math.floor(Math.log10(desired));
  return [1, 2, 5, 10].find(n => n * base >= desired) * base;
}

export const axisPosition = (value, log) => log ? Math.log10(value) : value;
export const axisValue = (position, log) => log ? 10 ** position : position;

export function formatAxis(value, digits, log) {
  if (!log || !value || !Number.isFinite(value)) return formatNumber(value, digits);
  const number = +value.toPrecision(Math.min(14, Math.max(5, digits + 1)));
  const absolute = Math.abs(number);
  return (absolute >= 1e6 || absolute < 1e-4 ? number.toExponential() : String(number)).replaceAll('-', '−');
}

// Positions are in display units (decades on a log axis). Subdivide each
// decade at 2, 3, ... 9, then add finer decimal ticks when zoomed in.
export function axisTicks(low, high, scale, log) {
  const ticks = [];
  if (!log) {
    const step = gridStep(scale);
    const digits = Math.max(0, Math.ceil(-Math.log10(step)));
    const first = Math.ceil(5*low/step), last = Math.floor(5*high/step);
    for (let index=0; index<=last-first; index++) {
      const i = first + index;
      const t = i*step/5;
      ticks.push({ t, minor: !!(i%5), label: i%5 ? '' : formatNumber(t, digits) });
    }
    return ticks;
  }
  const stride = Math.max(1, gridStep(scale));
  const digits = Math.ceil(Math.log10(scale)) + 2;
  for (let e=Math.max(-308, Math.floor(low)); e<=Math.min(308, high); e++) {
    function add(m, minor) {
      const t = e + Math.log10(m);
      if (t < low || t > high || t > Math.log10(Number.MAX_VALUE)) return;
      ticks.push({ t, minor, label: minor ? '' : formatAxis(m * 10**e, digits, true) });
    }
    if (scale < 500) {
      if (!(e%stride) || scale >= 6) add(1, !!(e%stride));
      if (scale >= 60) for (let m=2; m<10; m++) {
        if (m > 2 && m !== 5 && scale < 110) continue;
        add(m, scale < 170 || (m !== 2 && m !== 5));
      }
    } else {
      const from = 10**Math.max(0,low-e), to = 10**Math.min(1,high-e);
      const step = Math.min(1, gridStep(scale / (Math.LN10*from)));
      for (let i=Math.ceil(5*from/step); i<=5*to/step && i*step < 50; ++i)
        add(i*step/5, !!(i%5));
    }
  }
  return ticks;
}

function planeTicks({ width, height, ox, oy, sx, sy, logX, logY }) {
  return [
    axisTicks(-ox/sx, (width-ox)/sx, sx, logX),
    axisTicks((oy-height)/sy, oy/sy, sy, logY),
  ];
}

export function grid(ctx, view, settings, colors) {
  const { width: w, height: h, ox, oy, sx, sy, dpr } = view;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, w, h);
  const onPixel = v => (Math.floor(v * dpr) + 0.5) / dpr;

  if (settings.grid) {
    const [xs,ys] = planeTicks(view);
    for (const minor of settings.minor ? [true, false] : [false]) {
      ctx.beginPath();
      for (const tick of xs) if (tick.minor === minor) {
        const x = onPixel(ox + sx*tick.t);
        ctx.moveTo(x, 0); ctx.lineTo(x, h);
      }
      for (const tick of ys) if (tick.minor === minor) {
        const y = onPixel(oy - sy*tick.t);
        ctx.moveTo(0, y); ctx.lineTo(w, y);
      }
      ctx.lineWidth = Math.max(0.7, 1 / dpr);
      ctx.strokeStyle = minor ? colors.minor : colors.major;
      ctx.stroke();
    }
  }
  if (!settings.axes) return;
  ctx.strokeStyle = ctx.fillStyle = colors.axis;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(ox, h); ctx.lineTo(ox, 8);
  ctx.moveTo(0, oy); ctx.lineTo(w - 8, oy);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ox, 4); ctx.lineTo(ox - 4, 14); ctx.lineTo(ox + 4, 14); ctx.closePath();
  ctx.moveTo(w - 4, oy); ctx.lineTo(w - 14, oy - 4); ctx.lineTo(w - 14, oy + 4); ctx.closePath();
  ctx.fill();
}

export function labels(ctx, view, settings, colors) {
  if (!settings.labels || !settings.axes) return;
  const { width: w, height: h, ox, oy, sx, sy, dpr, logX, logY } = view;
  const [xs,ys] = planeTicks(view);
  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = colors.background;
  function write(text, x, y) {
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  }
  ctx.fillStyle = colors.label;
  ctx.font = '14px "Segoe UI", Arial, sans-serif';
  ctx.textBaseline = 'middle';
  const baseline = clamp(oy + 17, 12, h - 12);
  ctx.textAlign = 'center';
  let end = 0;
  for (const { t, label } of xs) {
    if (!label || t === 0) continue;
    const x = ox + sx*t, half = ctx.measureText(label).width/2;
    if (x-half < end || x+half > w-4 || Math.abs(x-ox) < half+20) continue;
    write(label, x, baseline);
    end = x+half+10;
  }
  ctx.textAlign = 'right';
  let bottom = h;
  for (const { t, label } of ys) {
    if (!label || t === 0) continue;
    const y = oy - sy*t;
    if (y < 12 || y > bottom-10 || Math.abs(y-oy)<12 || Math.abs(y-baseline)<16) continue;
    write(label, clamp(ox - 11, ctx.measureText(label).width + 6, w - 7), y + 1);
    bottom = y-10;
  }
  if (ox > 18 && ox < w && oy > 0 && oy < h - 20) {
    write(logX ? '1' : '0', ox - 11, baseline);
    if (logX !== logY) write(logY ? '1' : '0', ox - 11, oy-12);
  }
  ctx.font = 'italic 19px Georgia, serif';
  if (oy > 24 && oy < h) write(logX ? 'log x' : 'x', w - 13, oy - 17);
  if (ox >= 0 && ox < w - 30) write(logY ? 'log y' : 'y', ox + (logY ? 48 : 22), 21);
}
