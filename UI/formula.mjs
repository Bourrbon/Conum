import { normalize, draftFormula, isBuiltin } from 'expression';
import { attachEditor, refreshSelection } from 'editor';

// Native MathML keeps the standalone build independent of font and script CDNs.
function math(tag, ...children) {
  const el = document.createElementNS('http://www.w3.org/1998/Math/MathML', tag);
  el.append(...children);
  return el;
}
const row = (...items) => math('mrow', ...items);
const op = symbol => math('mo', symbol);
function delimiter(symbol, stretchy = true) {
  const el = op(symbol);
  el.setAttribute('lspace', '0');
  el.setAttribute('rspace', '0');
  el.setAttribute('stretchy', stretchy);
  return el;
}
function mark(el, at, length = 1) {
  if (Number.isInteger(at)) {
    el.dataset.at = at;
    el.dataset.length = length;
  }
  return el;
}
function fence(body, left = '(', right = ')', open, close) {
  const tall = 'mfrac, msqrt, munderover, .limits, .terms, .matrix';
  const stretch = body.matches(tall) || !!body.querySelector(tall);
  return row(mark(delimiter(left, stretch), open), body, mark(delimiter(right, stretch), close));
}
const fraction = (a, b) => math('mfrac', a, b);
const space = () => math('mtext', ' ');
const upright = name => {
  const result = math('mi', name);
  result.setAttribute('mathvariant', 'normal');
  return result;
};

function identifier(token, at, power) {
  const [name, index] = token.split('_');
  const base = mark(math('mi', name === 'pi' ? 'π' : name), at, name.length);
  if (!index) return power ? math('msup', base, power) : base;
  const sub = /^\d/.test(index) ? math('mn', index) : math('mi', index);
  mark(sub, at + name.length + 1, index.length);
  return power ? math('msubsup', base, sub, power) : math('msub', base, sub);
}

function number(text, at) {
  const [mantissa, exponent] = text.split('e');
  const digits = mark(math('mn', mantissa), at, mantissa.length);
  if (!exponent) return digits;
  const expAt = at + mantissa.length;
  const value = exponent.replace(/^[+-]/, '');
  const power = mark(math('mn', value), at + text.length - value.length, value.length);
  return row(digits, op('⋅'), math('msup', mark(math('mn', '10'), expAt),
    exponent.startsWith('-') ? row(mark(op('−'), expAt + 1), power) : power));
}

function render(node, unwrap = false) {
  let result = content(node.display ? { ...node, ...node.display } : node);
  // Some closing parentheses have no glyph (or the final argument was
  // moved into a limit). Anchor their far side to the whole operation.
  const end = node.close ?? (['/', '^'].includes(node.token) ? node.arg.groups?.at(-1)?.[1] : undefined);
  if (end !== undefined) result.dataset.closeAt = end;
  // The fraction bar, exponent position or radical already groups its contents.
  const groups = node.groups ?? [];
  for (let i = 0; i < groups.length - Number(unwrap); ++i)
    result = fence(result, '(', ')', ...groups[i]);
  return result;
}

function matrixTable(rows, open, close) {
  const table = math('mtable', ...rows.map(items => math('mtr', ...items.map(item => math('mtd', item)))));
  table.classList.add('matrix');
  return fence(table,'[',']',open,close);
}

export function matrixResult(data, format) {
  return math('math',matrixTable(data.map(items => items.map(x => math('mn',format(x))))));
}

function content({ token, left, arg, second, separator, args, separators, binder, body, prime, order, at, open, close, binderAt, alias, partial, sign, signAt, notation, argumentAt, timeAt, timeAxis }) {
  const call = (child, a, b) => fence(child, a, b, open, close);
  if (notation) {
    const { symbol, time, axis, order } = notation;
    const slash = token.indexOf('/'), openAt = token.indexOf('(');
    const symbolAt = token.lastIndexOf(symbol,time ? openAt : slash);
    const d = notation.partial ? '∂' : 'd', bottom = slash+1;
    const axisAt = token.lastIndexOf(axis);
    const power = (base,start,end) => order === 1 ? base :
      math('msup',base,mark(math('mn',String(order)),at+start,end-start));
    const top = power(mark(upright(d),at),1,symbolAt);
    const dx = power(identifier(axis,at+axisAt),axisAt+1,token.length);
    const numerator = row(top,identifier(symbol,at+symbolAt));
    if (time) {
      const sep = token.indexOf(';');
      numerator.append(fence(row(identifier('x',at+token.indexOf('x',openAt)),mark(op(';'),at+sep),
        identifier(time,at+token.indexOf(time,sep))), '(', ')', at+openAt, at+token.indexOf(')')));
    }
    return fraction(numerator,row(mark(upright(d),at+bottom,axisAt-bottom),dx));
  }
  if (args) {
    if (token === '{' && args.every(item => item.token === '{'))
      return matrixTable(args.map(item => item.args.map(cell => render(cell))),at,close);
    const list = row();
    args.forEach((item,i) => {
      if (i) list.append(mark(op(';'), separators[i-1]));
      const label = token === 'solve' && item.token === '□' && ['A','b'][i];
      list.append(label ? identifier(label,item.at) : render(item));
    });
    if (token === '{') {
      list.classList.add('terms');
      return fence(list, '{', '}', at, close);
    }
    return row(mark(upright(token), at, token.length), call(list));
  }
  switch (token) {
    case 'inf': case 'infinity': {
      const symbol = mark(upright('∞'), at, token.length);
      return sign ? row(mark(op(sign === '-' ? '−' : '+'), signAt), symbol) : symbol;
    }
    case '+': case '-': {
      const sign = mark(op(token === '+' ? '+' : '−'), at);
      if (!left) return row(sign, render(arg));
      const result = render(left);
      const terms = result.classList.contains('terms') ? result : row(result);
      terms.classList.add('terms');
      terms.append(sign, render(arg));
      return terms;
    }
    case '*': case '': {
      const result = row(render(left));
      if (token) result.append(mark(op('⋅'), at));
      else if (isBuiltin(arg.token)) result.append(space());
      result.append(render(arg));
      return result;
    }
    case '/': return fraction(render(left, true), render(arg, true));
    case '^': {
      const power = render(arg, true);
      if (!left.groups && !left.args && left.arg?.token === undefined && left.token.includes('_')) return identifier(left.token, left.at, power);
      const base = render(left);
      const needsGroup = !left.groups && (['sum', 'int', 'diff', 'diffn'].includes(left.token) || /\de/.test(left.token));
      return math('msup', needsGroup ? fence(base) : base, power);
    }
    case '!': {
      const base = render(arg);
      const group = !arg.groups && (['sum', 'int', 'diff', 'diffn'].includes(arg.token) || /\de/.test(arg.token));
      return row(group ? fence(base) : base, mark(delimiter('!', false), at));
    }
    case 'gamma': return row(mark(upright('Γ'), at, token.length), call(render(arg)));
    case 'conj': case 'conjugate': case 'overline': {
      const bar = mark(delimiter('¯'), at, token.length);
      const result = math('mover', render(arg, true), bar);
      result.setAttribute('accent', 'true');
      return result;
    }
    case 'sqrt': return mark(math('msqrt', render(arg, true)), at, token.length);
    case '|': case 'abs': return call(render(arg), '|', '|');
    case 'floor': return call(render(arg), '⌊', '⌋');
    case 'ceil': return call(render(arg), '⌈', '⌉');
    case 'sum': {
      const symbol = mark(op('∑'), at, token.length);
      symbol.classList.add('sum-symbol');
      const lower = row(identifier(binder, binderAt), op('='), render(left, true));
      const limits = math('munderover', symbol, lower, render(arg, true));
      return row(limits, fence(render(body, true), '(', ')', open));
    }
    case 'int': {
      const limits = math('msubsup', mark(op('∫'), at, token.length), render(left, true), render(arg, true));
      limits.classList.add('limits');
      const inside = render(body);
      const group = body.left && ['+', '-'].includes(body.token) && !body.groups;
      return row(limits, group ? fence(inside) : inside, space(), upright('d'), identifier(binder, binderAt));
    }
    case 'diffn': case 'diff': {
      const d = partial ? '∂' : 'd';
      let numerator = mark(upright(d), at, alias ? 1 : token.length), power;
      if (order) {
        power = render(order);
        // Both exponents refer to the same editable order.
        numerator = math('msup',numerator,power.cloneNode(true));
      }
      const dx = row(mark(upright(d),alias ? at+2 : undefined), identifier(binder, binderAt, power));
      const result = row(fraction(numerator, dx),
        fence(render(body, true), '(', ')', open, arg.token === undefined ? close : undefined));
      if (arg.token === undefined) return result;
      return math('msub', row(result, delimiter('|')), row(identifier(binder), op('='), render(arg)));
    }
  }
  if (/^[\d.]/.test(token)) return number(token, at);
  if (prime || argumentAt !== undefined) {
    const exponent = !prime ? undefined : prime.length <= 3 ? row(...prime.map(pos => mark(delimiter('′',false),pos))) :
      mark(fence(math('mn',String(prime.length))),prime[0],prime.at(-1)-prime[0]+1);
    const symbol = identifier(token,at,exponent);
    if (timeAt !== undefined) return row(symbol,call(row(identifier('x',argumentAt),
      mark(op(';'),separator),identifier(timeAxis,timeAt))));
    if (argumentAt !== undefined) return row(symbol,call(identifier('x',argumentAt)));
    return arg ? row(symbol,call(render(arg))) : symbol;
  }
  if (arg?.token === undefined) return identifier(token, at);
  const name = token === 'log2' || token === 'log10' ?
    math('msub', mark(upright('log'), at, 3), mark(math('mn', token.slice(3)), at+3, token.length-3)) :
    token.length > 1 && !token.includes('_') ? mark(upright(token), at, token.length) : identifier(token, at);
  return row(name, call(second ? row(render(arg), mark(op(';'), separator), render(second)) : render(arg)));
}

// Chrome lays out a MathML expression as one unbreakable box. Split long
// sums between terms, keeping each fraction, function and exponent intact.
function fit(target) {
  const root = target.firstElementChild;
  if (!root || !target.clientWidth) return;
  root.style.fontSize = '';
  target.classList.remove('wide');
  for (const table of root.querySelectorAll('mtable:not(.matrix)')) {
    const terms = row();
    terms.classList.add('terms');
    for (const line of table.children) terms.append(...line.firstChild.childNodes);
    table.replaceWith(terms);
  }
  const width = target.clientWidth - 5;
  const measure = el => el.getBoundingClientRect().width;
  if (measure(root) <= width) return;
  const minSize = 16;
  const idealSize = parseFloat(getComputedStyle(root).fontSize);
  const available = width * idealSize / minSize;
  for (const terms of [...root.querySelectorAll('.terms')].reverse()) {
    const excess = measure(root) - available;
    if (excess <= 0) break;
    const size = measure(terms);
    if (size < width / 2) continue;
    const limit = Math.max(width * .55, size - excess - 12);
    const table = math('mtable');
    const parts = [...terms.children];
    const widths = parts.map(measure);
    let line = math('mtd', parts[0]), used = widths[0];
    table.append(math('mtr', line));
    for (let i = 1; i < parts.length; i += 2) {
      const next = widths[i] + widths[i + 1] + 10;
      if (used + next > limit) {
        line = math('mtd');
        table.append(math('mtr', line));
        used = 0;
      }
      line.append(parts[i], parts[i + 1]);
      used += next;
    }
    terms.replaceWith(table);
  }
  const size = measure(root);
  if (size > width) {
    const font = Math.max(minSize, idealSize * width / size);
    root.style.fontSize = font + 'px';
    // Stretchy delimiters switch glyphs in steps as the font size changes.
    if (font > minSize && target.scrollWidth > target.clientWidth)
      root.style.fontSize = Math.max(minSize, font - .75) + 'px';
  }
  target.classList.toggle('wide', target.scrollWidth > target.clientWidth);
}

const sizes = new WeakMap();
const observer = new ResizeObserver(entries => {
  for (const { target, contentRect: { width } } of entries) {
    if (!width || sizes.get(target) === width) continue;
    sizes.set(target, width);
    fit(target);
    refreshSelection(target);
  }
});

const saved = new WeakMap();
export function typeset(target, source, result) {
  let { formula, calls } = result;
  const input = target.parentElement.querySelector('input');
  if (result.equation?.timeAxis) input.dataset.timeAxis = result.equation.timeAxis;
  else delete input.dataset.timeAxis;
  if (!saved.has(target)) {
    const refit = () => {
      const current = saved.get(target);
      if (!current.result.formula) typeset(target, input.value, current.result);
    };
    attachEditor(input, target, refit);
  }
  const draft = !formula && !!source.trim() && document.activeElement === input;
  const key = JSON.stringify([source, calls, draft, result.spatial, result.functionNames && [...result.functionNames]]);
  // A definition elsewhere can turn a product like f(x) into a function call.
  if (saved.get(target)?.key === key) return;
  saved.set(target, { key, result });
  observer.unobserve(target);
  sizes.delete(target);
  if (!formula && !draft) {
    target.classList.remove('wide');
    target.textContent = source.trim() ? source : '';
    return;
  }
  let offsets = [], text = normalize(source, offsets);
  if (draft) {
    const preview = draftFormula(text, offsets, result.functionNames, result.spatial);
    if (preview.formula) ({ formula, text, offsets } = preview);
  }
  let cursor = 0;
  const parts = formula ? formula.map(part => {
    if (typeof part !== 'string') return render(part);
    const at = text.indexOf(part, cursor);
    cursor = at + 1;
    return mark(op(part), at);
  }) : [mark(math('mtext', source), 0, source.length)];
  // Keep the left side with the first term if the right side wraps.
  if (formula?.[1] === '=' && parts[2].classList.contains('terms')) {
    const [lhs, equals, terms] = parts;
    terms.prepend(row(lhs, equals, terms.firstElementChild));
    parts.splice(0, 2);
  }
  const root = math('math', ...parts);
  for (const el of root.querySelectorAll('[data-close-at]')) {
    const at = +el.dataset.closeAt;
    // A closing delimiter supplied by the draft has not been typed yet.
    if (offsets[at+1] > offsets[at]) el.dataset.after = offsets[at+1];
  }
  for (const el of root.querySelectorAll('[data-at]')) {
    const at = +el.dataset.at;
    const a = formula ? offsets[at] : 0;
    let b = formula ? offsets[at + +el.dataset.length] : source.length;
    if (source[a-1] === '{' && source[b-1] === '}') --b;
    el.dataset.start = a;
    el.dataset.end = b;
    if (source[a] === ',' && el.textContent === ';') el.textContent = ',';
    if (el.localName === 'mi' && b === a+1 && /[A-Z]/.test(source[a]) &&
        el.textContent === source[a].toLowerCase()) el.textContent = source[a];
    if (a === b && draft) {
      el.classList.add('placeholder');
      // Arguments beyond an auto-inserted separator cannot yet receive input.
      if (text[at-1] === ';' && offsets[at-1] === a) el.dataset.pending = '';
    }
  }
  target.replaceChildren(root);
  observer.observe(target);
  refreshSelection(target);
}
