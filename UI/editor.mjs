import { language, tr } from '../i18n.mjs';
import { mentionsVariable } from 'expression';

// The native text field owns composition, copy/paste and selection. Draw its
// selection over the laid-out MathML, including reordered bounds of ∑ and ∫.
const editors = new WeakMap();
export function refreshSelection(target) { editors.get(target)?.(); }

function boxes(target) {
  const result = [];
  for (const el of target.querySelectorAll('[data-start], [data-after]')) {
    const { left, right, top, height } = el.getBoundingClientRect();
    if (el.hasAttribute('data-after')) {
      const a = +el.dataset.after, size = parseFloat(getComputedStyle(el).fontSize);
      result.push({ el, a, b:a, after:true, top:top+(height-size)/2, height:size, x:() => right+1 });
    }
    const a = +el.dataset.start, b = +el.dataset.end;
    const end = el.localName === 'msqrt' ? el.firstElementChild.getBoundingClientRect().left : right;
    const width = end - left;
    if (!height || !Number.isFinite(a + b)) continue;
    const hole = a === b && (el.textContent === '□' || el.localName === 'mi');
    if ((a === b && !hole) || el.hasAttribute('data-pending')) continue;
    const pad = Math.max(0, (parseFloat(getComputedStyle(el).fontSize)*.95-height)/2);
    // Unparseable drafts use a single proportional text run.
    const range = el.localName === 'mtext' && b-a === el.textContent.length ? document.createRange() : null;
    function x(pos) {
      if (!range || pos === a || pos === b) return left + width * (pos - a) / (b - a || 1);
      range.setStart(el.firstChild, pos-a);
      range.collapse(true);
      return range.getBoundingClientRect().left;
    }
    result.push({ el, a, b, top:top-pad, height:height+2*pad, at:+el.dataset.at, hole, x });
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
      if (d < best) { best = d; found = { i, a, b, el:box.el }; }
    }
  }
  return found;
}

// Work on the actual input, including unmatched parentheses, so the hint
// follows the caret even before the expression can be typeset.
export function argumentHint(text, cursor, complex = false, timeAxis) {
  const stack = [];
  let call;
  for (let i=0; i<text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '{' || ch === '[') {
      const match = ch === '(' ? text.slice(0,i).match(/(integral|int|∫|sum|∑|σ|approx|solve|diffn?|d\s*\/\s*d[xyzt])\s*$/i) : null;
      const name = match?.[1].toLowerCase().replace(/\s/g,'');
      const frame = { name, start:i+1, end:text.length, semi:[], comma:[] };
      stack.push(frame);
      if (name && i < cursor) call = frame;
    } else if (ch === ')' || ch === '}' || ch === ']') {
      const frame = stack.pop();
      if (frame) {
        frame.end = i;
        frame.closed = true;
        if (frame === call && i < cursor) call = stack.findLast(parent => parent.name);
      }
    } else if (ch === ';') stack.at(-1)?.semi.push(i);
    else if (ch === ',') stack.at(-1)?.comma.push(i);
  }
  if (!call) return;
  const { name, start, end, closed } = call;
  const cuts = call.semi.length ? call.semi : call.comma;
  const index = cuts.filter(offset => offset < cursor).length;
  const second = cuts.length ? text.slice(cuts[0]+1,cuts[1] ?? end).trim().toLowerCase() : '';
  const variable = /^[a-z](?:_(?:\d+|[a-z]\d*))?$/i.test(second) && second !== 'e';
  const body = text.slice(start,cuts[0] ?? end).toLowerCase();
  const named = variable && (second === timeAxis || /^[xyz]$/.test(second) || mentionsVariable(body,second,complex));
  const expr = [tr('hint.expression'),tr('hint.differentiate')];
  const point = [tr('hint.point'),tr('hint.pointDescription')];
  let args, example;
  if (name === 'solve') {
    if (complex) return;
    args = [['A',tr('hint.coefficients')],['b',tr('hint.rhs')]];
    example = 'solve({{2, 3}, {4, -1}}; {8, 2})';
  } else if (name === 'approx') {
    if (complex) return;
    args = [[tr('hint.function'),tr('hint.univariate')],[tr('hint.from'),tr('hint.left')],[tr('hint.to'),tr('hint.right')]];
    example = 'approx(sin(x); -π; π)';
  } else if (['sum','∑','σ'].includes(name)) {
    args = [[tr('hint.term'),tr('hint.termDescription')],[tr('hint.index'),tr('hint.indexDescription')],
      [tr('hint.from'),tr('hint.firstIndex')],[tr('hint.to'),tr('hint.lastIndex')]];
    example = 'sum(n²; n; 1; 10)';
  } else if (['int','integral','∫'].includes(name)) {
    args = [[tr('hint.function'),tr('hint.integrand')],[tr('hint.from'),tr('hint.lower')],
      [tr('hint.to'),tr('hint.upper')]];
    const full = cuts.length >= 3 || (!(closed && cuts.length === 2) && (!second || named || (variable && !closed)));
    if (full) args.splice(1,0,[tr('hint.variable'),tr('hint.integrateBy')]);
    example = full ? 'int(t²; t; 0; 1)' : 'int(x²; 0; 1)';
  } else if (name === 'diffn' || (name === 'diff' && cuts.length >= 3)) {
    const full = cuts.length >= 3 || (named && cuts.length >= 2) || (!closed && (!second || named));
    args = [expr,[tr('hint.order'),tr('hint.orderRange')],point];
    if (full) args.splice(1,0,[tr('hint.variable'),tr('hint.differentiateBy')]);
    if (closed && cuts.length === args.length-2) args.pop();
    const x = complex ? 'z' : 'x';
    example = name+'('+x+'³; '+(full ? x+'; ' : '')+'2'+(args.at(-1) === point ? '; 3' : '')+')';
  } else {
    const alias = name.startsWith('d/d');
    const full = !alias && (cuts.length >= 2 || !second || named);
    args = [expr,point];
    if (full) args.splice(1,0,[tr('hint.variable'),tr('hint.differentiateBy')]);
    const x = alias ? name.at(-1) : 'x';
    example = name+'('+x+'²; '+(full ? x+'; ' : '')+'2)';
  }
  if (timeAxis && (name.startsWith('diff') || name.startsWith('d/d'))) {
    if (args.at(-1) === point) args.pop();
    if (name === 'diffn') args[args.length-1] = [tr('hint.order'),tr('hint.equationOrder')];
    example = 'diff(u; '+timeAxis+') = 0.1diffn(u; x; 2)';
  }
  return { name, args, index, example };
}

let owner;
function updateHint(input) {
  const hint = document.querySelector('#argument-hint');
  if (document.activeElement !== input || !input.isConnected) {
    if (owner === input) {
      hint.hidden = true;
      owner = undefined;
      input.removeAttribute('aria-describedby');
    }
    return;
  }
  owner = input;
  const pos = input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
  const complex = document.querySelector('[data-mode="complex"]').getAttribute('aria-pressed') === 'true';
  const data = argumentHint(input.value,pos,complex,input.dataset.timeAxis);
  const rect = input.getBoundingClientRect();
  const bounds = input.closest('.scroll').getBoundingClientRect();
  if (!data || rect.bottom < bounds.top || rect.top > bounds.bottom) {
    hint.hidden = true;
    input.removeAttribute('aria-describedby');
    return;
  }
  const { name,args,index,example } = data;
  const key = [language,name,args.length,index,example].join();
  if (hint.dataset.key !== key) {
    hint.dataset.key = key;
    hint.replaceChildren();
    function line(className) {
      const el = document.createElement('div');
      el.className = className;
      hint.append(el);
      return el;
    }
    const signature = line('signature');
    signature.append(name+'(');
    args.forEach(([label],i) => {
      if (i) signature.append('; ');
      const field = document.createElement(i === index ? 'mark' : 'span');
      field.textContent = label;
      signature.append(field);
    });
    signature.append(')');
    const description = line('argument');
    const current = document.createElement('b');
    current.textContent = (index+1)+tr('hint.of')+args.length;
    description.append(current,' · '+(args[index]?.[1] ?? tr('hint.extra')));
    line('example').textContent = tr('hint.example')+example;
  }
  hint.hidden = false;
  input.setAttribute('aria-describedby',hint.id);
  const panel = document.querySelector('#panel').getBoundingClientRect();
  const mobile = panel.right >= innerWidth-1;
  const left = mobile ? 10 : panel.right+14;
  hint.style.maxWidth = Math.max(0,innerWidth-left-(mobile ? 10 : 74))+'px';
  hint.style.left = left+'px';
  const top = mobile ? panel.top-hint.offsetHeight-8 :
    Math.max(68, (rect.top+rect.bottom-hint.offsetHeight)/2);
  hint.style.top = Math.max(4,Math.min(top,innerHeight-hint.offsetHeight-8))+'px';
}

export function setupArgumentHint() {
  const refresh = () => { if (owner) updateHint(owner); };
  new MutationObserver(refresh).observe(document.querySelector('#rows'),{ childList:true });
  document.querySelector('#panel .scroll').addEventListener('scroll',refresh);
  new ResizeObserver(refresh).observe(document.querySelector('#panel'));
  window.addEventListener('resize',refresh);
}

export function attachEditor(input, target, refit) {
  const host = target.parentElement;
  const layer = document.createElement('span');
  layer.className = 'selection';
  layer.setAttribute('aria-hidden', true);
  host.append(layer);
  let request = 0, anchor, picked;
  function draw(reveal = true) {
    request = 0;
    layer.replaceChildren();
    updateHint(input);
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
    let distance = Infinity, priority = -1, current, x;
    const pos = input.selectionDirection === 'backward' ? start : end;
    if (picked && (picked.i !== pos || !picked.el?.isConnected)) picked = undefined;
    for (const box of items) {
      const { a, b } = box;
      const nearest = Math.min(b, Math.max(a, pos));
      const d = Math.abs(pos - nearest);
      // Draft arguments can share an input offset. Their order in MathML
      // differs from source order for sums, integrals and derivatives.
      // The order in diffn appears twice. Keep the copy the user clicked.
      const rank = box.el === picked?.el ? 4 : box.hole ? 3 : box.after ? 2 : nearest === b ? 1 : 0;
      if (d < distance || (d === distance && (rank > priority ||
          (rank === priority && box.hole && box.at < current.at)))) {
        distance = d;
        priority = rank;
        current = box;
        x = box.x(nearest);
      }
      if (start < end && a < b && a < end && b > start) {
        const left = box.x(Math.max(a, start));
        highlight(box, left, box.x(Math.min(b, end)) - left);
      }
    }
    if (!current) return;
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
  input.addEventListener('blur', () => { layer.replaceChildren(); updateHint(input); refit(); });
  for (const event of ['input', 'selectionchange', 'select', 'keyup']) input.addEventListener(event, schedule);
  target.addEventListener('scroll', () => draw(false));
  function select(point) {
    picked = point;
    const index = point.i;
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
    select(point);
  });
  input.addEventListener('pointermove', event => {
    if (!input.hasPointerCapture(event.pointerId) || anchor === undefined) return;
    const point = hit(target, event);
    if (point) select(point);
  });
  input.addEventListener('lostpointercapture', () => { anchor = undefined; });
  input.addEventListener('dblclick', event => {
    const point = hit(target, event);
    if (point) input.setSelectionRange(point.a, point.b);
  });
}
