// The native text field owns composition, copy/paste and selection. Draw its
// selection over the laid-out MathML, including reordered bounds of ∑ and ∫.
const editors = new WeakMap();
export function refreshSelection(target) { editors.get(target)?.(); }

function boxes(target) {
  const result = [];
  for (const el of target.querySelectorAll('[data-start]')) {
    const a = +el.dataset.start, b = +el.dataset.end;
    const { left, right, top, height } = el.getBoundingClientRect();
    const end = el.localName === 'msqrt' ? el.firstElementChild.getBoundingClientRect().left : right;
    const width = end - left;
    if (!height || !Number.isFinite(a + b)) continue;
    const pad = Math.max(0, (parseFloat(getComputedStyle(el).fontSize)*.95-height)/2);
    result.push({ a, b, left, top: top-pad, height: height+2*pad, width,
      hole: el.textContent === '□',
      x: pos => left + width * (pos - a) / (b - a || 1) });
  }
  return result;
}

function hit(target, event) {
  let best = Infinity, found;
  const root = target.firstElementChild?.getBoundingClientRect();
  if (root && event.clientX > root.right+2) {
    const end = target.nextElementSibling.value.length;
    return { i: end, a: end, b: end };
  }
  for (const box of boxes(target)) {
    const { a, b, top, height } = box;
    const dy = Math.max(0, Math.abs(event.clientY - top - height / 2) - height * .38);
    for (let i = a; i <= b; i++) {
      const d = (box.x(i) - event.clientX) ** 2 + 3 * dy ** 2;
      if (d < best) { best = d; found = { i, a, b }; }
    }
  }
  return found;
}

export function attachEditor(input, target, refit) {
  const host = target.parentElement;
  const layer = document.createElement('span');
  layer.className = 'selection';
  layer.setAttribute('aria-hidden', true);
  host.append(layer);
  let request = 0, anchor;
  function draw(reveal = true) {
    request = 0;
    layer.replaceChildren();
    if (document.activeElement !== input || !input.value) return;
    const start = input.selectionStart, end = input.selectionEnd;
    const bounds = host.getBoundingClientRect();
    function highlight(box, x, width) {
      const el = document.createElement('span');
      el.className = width === undefined ? 'caret' : 'highlight';
      el.style.left = x - bounds.left + 'px';
      el.style.top = box.top - bounds.top + 'px';
      el.style.height = box.height + 'px';
      if (width !== undefined) el.style.width = width + 'px';
      layer.append(el);
    }
    if (start === 0 && end === input.value.length && target.firstElementChild) {
      const rect = target.firstElementChild.getBoundingClientRect();
      highlight(rect, rect.left, rect.width);
      return;
    }
    const items = boxes(target);
    let distance = Infinity, current, x;
    const pos = input.selectionDirection === 'backward' ? start : end;
    for (const box of items) {
      const { a, b } = box;
      const nearest = Math.min(b, Math.max(a, pos));
      const d = Math.abs(pos - nearest);
      if (d < distance || (!d && a === b && box.hole && !current?.hole)) {
        distance = d;
        current = box;
        x = box.x(nearest);
      }
      if (start < end && a < end && b > start) {
        const left = box.x(Math.max(a, start));
        highlight(box, left, box.x(Math.min(b, end)) - left);
      }
    }
    if (!current) return;
    // At a hidden closing parenthesis the next character belongs outside
    // the radical, fraction or summation, not next to its last inner token.
    if (pos === input.value.length && /\)\s*$/.test(input.value)) {
      const root = target.firstElementChild.getBoundingClientRect();
      current = { top: root.top + root.height / 2 - 11, height: 22 };
      x = root.right + 1;
    }
    if (start === end) highlight(current, x);
    if (!reveal) return;
    if (x < bounds.left + 2) target.scrollLeft -= Math.ceil(bounds.left + 2 - x);
    else if (x > bounds.right - 3) target.scrollLeft += Math.ceil(x - bounds.right + 3);
  }
  function schedule() {
    if (!request && document.activeElement === input) request = requestAnimationFrame(() => draw());
  }
  editors.set(target, schedule);
  input.addEventListener('focus', () => { refit(); schedule(); });
  input.addEventListener('blur', () => { layer.replaceChildren(); refit(); });
  for (const event of ['input', 'selectionchange', 'select', 'keyup']) input.addEventListener(event, schedule);
  target.addEventListener('scroll', () => draw(false));
  function select(index) {
    input.setSelectionRange(Math.min(anchor, index), Math.max(anchor, index),
      index < anchor ? 'backward' : 'forward');
    schedule();
  }
  input.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !input.value.trim()) return;
    event.preventDefault();
    input.focus({ preventScroll: true });
    const point = hit(target, event);
    if (!point) return;
    anchor = event.shiftKey ? (input.selectionDirection === 'backward' ? input.selectionEnd : input.selectionStart) : point.i;
    input.setPointerCapture(event.pointerId);
    select(point.i);
  });
  input.addEventListener('pointermove', event => {
    if (!input.hasPointerCapture(event.pointerId) || anchor === undefined) return;
    const point = hit(target, event);
    if (point) select(point.i);
  });
  input.addEventListener('lostpointercapture', () => { anchor = undefined; });
  input.addEventListener('dblclick', event => {
    const point = hit(target, event);
    if (point) input.setSelectionRange(point.a, point.b);
  });
}
