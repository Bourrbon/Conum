import { linearCalls, linearOperation, matrix } from './linear.mjs';
import { equationInfo, leibniz, leibnizNode, settingsFor, solveEquation, stateOp } from './differential.mjs';

// Stack instructions shared with Engine/program.hpp. Each occupies two f64 slots.
const binary = { '+': 2, '-': 3, '*': 4, '/': 5, '^': 6 };
const gamma = 43, logGamma = 44;
const functions = {
  sin: 8, cos: 9, tan: 10, sqrt: 11, abs: 12, ln: 13, log: 14, log10: 14, exp: 15,
  asin: 16, acos: 17, atan: 18, floor: 19, ceil: 20, round: 21, sign: 22,
  sinh: 23, cosh: 24, tanh: 25, cot: 26, log2: 27, gamma, fact: gamma, factorial: gamma,
  acot: 45, asinh: 46, acosh: 47, atanh: 48,
};
// Reuse the existing division and chain rules. For example, sech(x) is
// 1/cosh(x), whereas asech(x) is acosh(1/x). Keep the original display token.
for (const [name, base] of Object.entries({ sec:'cos', csc:'sin', sech:'cosh', csch:'sinh', coth:'tanh' })) {
  functions[name] = { reciprocalOf: functions[base] };
  functions['a' + name] = { atReciprocal: functions['a' + base] };
}
export const trigNames = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc'];
for (const name of trigNames) {
  functions['arc' + name] = functions['a' + name];
  functions['ar' + name + 'h'] = functions['arc' + name + 'h'] = functions['a' + name + 'h'];
}
// Require a delimiter after short names so products such as chx still work.
const shortNames = { sh:'sinh', ch:'cosh', th:'tanh', cth:'coth',
  arsh:'asinh', arch:'acosh', arth:'atanh', arcth:'acoth' };
for (const [alias, name] of Object.entries(shortNames)) functions[alias] = functions[name];
const variadic = { min: 52, max: 53, avg: 54, geom_mean: 55 };
export const isVariadic = token => Object.hasOwn(variadic, token);
export const isBuiltin = token => Object.hasOwn(complexFunctions, token) || isVariadic(token) || linearCalls.includes(token) || token === 'approx';
const polynomial = 56;
export const approximationMethods = {
  leastSquares: { op: polynomial, name: 'Полином · МНК', label: 'Степень', degree: 3, min: 0, max: 16 },
  taylor: { op: 57, name: 'Ряд Тейлора', label: 'Степень', degree: 5, min: 0, max: 32, centered: true },
  fourier: { op: 58, name: 'Ряд Фурье', label: 'Гармоник', degree: 5, min: 0, max: 32 },
  spline: { op: 59, name: 'Кубический сплайн', label: 'Участков', degree: 8, min: 1, max: 32 },
  pade: { op: 60, name: 'Паде', label: 'Числитель', degree: 4, min: 0, max: 8, centered: true },
};
export function approximationSettings(method, settings = {}) {
  if (!Object.hasOwn(approximationMethods,method)) throw Error('Выберите метод аппроксимации');
  const spec = approximationMethods[method];
  const degree = settings.degree ?? spec.degree;
  if (!Number.isInteger(degree) || degree < spec.min || degree > spec.max)
    throw Error(spec.label + ' — целое число от ' + spec.min + ' до ' + spec.max);
  const result = { method, degree };
  if (method === 'pade') {
    const d = settings.denominator ?? 4;
    if (!Number.isInteger(d) || d < 1 || d > 8) throw Error('Степень знаменателя должна быть от 1 до 8');
    result.denominator = d;
  }
  if (spec.centered) {
    const center = settings.center ?? '';
    if ((typeof center !== 'string' && !Number.isFinite(center)) || String(center).length > 32)
      throw Error('Укажите центр разложения');
    result.center = String(center);
  }
  return result;
}
export const defaultApproximation = approximationSettings('leastSquares');
const callNames = '(?:int|diffn?|sum|approx|d/d[xyz]|' + [...Object.keys(variadic), ...linearCalls].join('|') + ')';
const beforeParen = new RegExp(callNames + '\\s*$');
const constants = { pi: Math.PI, e: Math.E };
const precedence = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 4 };
const names = [...Object.keys(functions), 'pi', 'inf', 'infinity'].sort((a,b) => b.length-a.length)
  .map(name => Object.hasOwn(shortNames, name) ? name + '(?=\\s|\\()' : name);
const identifier = /^[a-z](?:_(?:\d+|[a-z]\d*))?$/;
const literal = /^[+-]?\s*(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/;
const functionHead = /^([a-z](?:_(?:\d+|[a-z]\d*))?)\s*\(\s*(x(?:\s*;\s*y)?|y|z)\s*\)\s*=/;
const subdigits = '₀₁₂₃₄₅₆₇₈₉';
const derivative = 29, higher = 51;
const isDerivative = op => op === derivative || op === higher;
const sum = 34, local = 35, axisZ = 36;
const bound = 37;
const imaginary = 38;
const complexFunctions = { ...functions, re: 39, im: 40, arg: 41, conj: 42, conjugate: 42, overline: 42 };
const coordinates = { x: 1, y: 28, z: axisZ };
const implicitAxis = symbol => ({ op: coordinates[symbol], symbol });
const rules = { midpoint: 30, trapezoid: 31, simpson: 32, kronrod: 33, hermite: 49, laguerre: 50 };
const integralOps = new Set(Object.values(rules));
const isIntegral = op => integralOps.has(op);
const isBlock = op => isDerivative(op) || op === sum || isIntegral(op);
export const gaussianRule = method => method === 'hermite' || method === 'laguerre';
export const defaultIntegral = { method: 'kronrod', intervals: '128', tolerance: '1e-11' };

// Keep decimal commas in ordinary expressions and in semicolon-separated
// calls. Accept comma-separated arguments when that call has no semicolons.
function separators(text) {
  if (!text.includes(',')) return text;
  const chars = text.split(''), stack = [];
  for (let i = 0; i < chars.length; ++i) {
    if (chars[i] === '{') stack.push([]);
    if (chars[i] === '(') stack.push(beforeParen.test(text.slice(0, i)) ? [] : null);
    if (chars[i] === ';' && stack.length) stack[stack.length - 1] = null;
    if (chars[i] === ',') stack.at(-1)?.push(i);
    if (chars[i] === ')' || chars[i] === '}') for (const j of stack.pop() ?? []) chars[j] = ';';
  }
  // Keep comma separators in unfinished calls for the live formula editor.
  for (const pending of stack) for (const j of pending ?? []) chars[j] = ';';
  return chars.join('').replace(/(x\s*),(?=\s*[ty]\s*\))/g,'$1;').replaceAll(',', '.');
}

const aliases = { '−':'-', '–':'-', '—':'-', '·':'*', '⋅':'*', '×':'*', '÷':'/', '**':'^',
  '²':'^2', '³':'^3', '⁴':'^4', 'π':'pi', '∞':'inf', '√':'sqrt', 'х':'x', 'у':'y', arctg:'arctan', ctg:'cot', tg:'tan', '∫':'int',
  integral:'int', '∑':'sum', 'σ':'sum', 'γ':'gamma', 'ₙ':'_n', '<=':'≤', '″':"''", '‴':"'''", '′':"'", '’':"'" };

// For the editor, map boundaries in normalized tokens back to UTF-16 offsets
// in the original input. For example π is one keystroke but two parser letters.
export function normalize(source, offsets) {
  const raw = source.trim().toLowerCase().replaceAll('[','{').replaceAll(']','}');
  const start = source.length - source.trimStart().length;
  let prev = 0;
  const text = raw.replace(/[−–—·⋅×÷²³⁴π∞√ху∫∑σγₙ′’″‴]|\*\*|arctg|ctg|tg|integral(?=\s*\()|d\s*\/\s*d[xyzt](?=\s*\()|<=|_\{(?:\d+|[a-z]\d*)\}|[₀-₉]+/g,
    (part, at) => {
      const replacement = aliases[part] ?? (part[0] === 'd' ? 'd/d' + part.at(-1) :
        part[0] === '_' ? '_' + part.slice(2, -1) : '_' + [...part].map(c => subdigits.indexOf(c)).join(''));
      if (offsets) {
        while (prev < at) offsets.push(start + prev++);
        for (let i = 0; i < replacement.length; i++) {
          const shift = part[0] === '_' ? i + (i > 0) : Math.floor(i * part.length / replacement.length);
          offsets.push(start + at + shift);
        }
        prev = at + part.length;
      }
      return replacement;
    });
  if (offsets) while (prev <= raw.length) offsets.push(start + prev++);
  return separators(text);
}

function isParameter(name) {
  return identifier.test(name) && !['x','y','e'].includes(name);
}

// A numeric condition edits its own value. Other expressions keep their
// source text and expose a separate multiplier to the slider.
export function conditionNumber(source) {
  const text = normalize(source);
  if (!literal.test(text)) return;
  const value = Number(text.replaceAll(/\s/g,''));
  if (Number.isFinite(value)) return value;
}

function header(text, spatial) {
  const match = text.match(functionHead);
  if (!match || !isParameter(match[1]) || (spatial && match[1] === 'z')) return;
  const signature = match[2].replace(/[\s;]/g, '');
  if (spatial === 'complex')
    return signature === 'z' && match[1] !== 'i' ? { name: match[1], signature } : undefined;
  if (signature === 'z') return;
  if (spatial || signature === 'x') return { name: match[1], signature };
}

// Longest built-in name first, then single-letter factors. Thus ax, xy,
// a_0x and xsin(x) all work without a multiplication sign.
const pattern = new RegExp(
  callNames + '(?=\\s*\\()|' +
  String.raw`\s+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z]_(?:\d+|[a-z]\d*|□)|` + names.join('|') + '|[a-z]|.', 'g');

const numeric = part => /^[\d.]/.test(part);

const complexPattern = new RegExp('conjugate|conj|overline|arg|re|im|' + pattern.source, 'g');
const equationPattern = new RegExp(leibniz.source + '|d/dt(?=\\s*\\()|' + pattern.source, 'g');
export const tokenLimit = 240;
function tokenize(source, positions, offset = 0, draft = false, complex = false, equation = false) {
  const tokens = [];
  for (const match of source.matchAll(equation ? equationPattern : complex ? complexPattern : pattern)) {
    const part = match[0];
    if (!part.trim()) continue;
    if (tokens.length >= tokenLimit) throw Error('Выражение слишком длинное');
    if (numeric(part)) {
      if (!Number.isFinite(+part) || numeric(tokens.at(-1)))
        throw Error('Проверьте запись числа');
    } else if (!"+-*/^(){};'|!".includes(part) && !/^[a-z∂]/.test(part) && !(draft && part === '□')) {
      throw Error('Лишний символ «' + part + '»');
    }
    tokens.push(part);
    positions?.push(offset + match.index);
  }
  return tokens;
}

// Use the parser's token boundaries when disambiguating a local variable
// and an order or point in a partially entered call, e.g. n in sin(x).
export function mentionsVariable(body, name, complex) {
  const tokens = normalize(body).matchAll(complex ? complexPattern : pattern);
  for (const match of tokens) if (match[0] === name) return true;
  return false;
}

function parseRow(text, functionNames, spatial = false, draft = false, equation, fieldAxis) {
  const complex = spatial === 'complex';
  const builtins = complex ? complexFunctions : functions;
  const parameter = name => isParameter(name) && !(spatial && name === 'z') && !(complex && name === 'i');
  const coordinate = name => name === 'x' || name === 'y' || (spatial && name === 'z');
  if (text.length > 512) throw Error('Выражение слишком длинное');
  const sides = text.split('=').map(s => s.trim());
  if (sides.length > 2) throw Error('В строке допустим один знак равенства');
  if (sides.some(s => !s)) throw Error('Введите выражение с каждой стороны знака равенства');
  const dependencies = new Set();
  let algebra = false;
  let axes = new Set();
  // The right side determines the row kind and is parsed first. Reserve
  // control indices for any integrals to the left of the equals sign.
  const leftTokens = sides.length === 2 ? tokenize(sides[0], undefined, 0, draft, complex, equation) : [];
  let integralCount = leftTokens.filter(token => token === 'int').length;
  let approximationCount = leftTokens.filter(token => token === 'approx').length;
  function parse(side, offset = 0) {
    const positions = [];
    const tokens = tokenize(side, positions, offset, draft, complex, equation);
    const locals = [];
    let index = 0, bars = 0;
    function group() {
      const arg = expression();
      if (tokens[index++] !== ')') throw Error('Не хватает закрывающей скобки');
      return arg;
    }
    // Read a local name before parsing the body. Limits and evaluation
    // points are always parsed in the enclosing scope.
    function separatorsAtLevel() {
      const result = [];
      let depth = 0;
      for (let i = index; i < tokens.length; ++i) {
        if (tokens[i] === '(' || tokens[i] === '{') ++depth;
        if ((tokens[i] === ')' || tokens[i] === '}') && --depth < 0) break;
        if (!depth && tokens[i] === ';') result.push(i);
      }
      return result;
    }
    function variable(name) {
      // x and y are shorthand for projections of the same complex input.
      // This also keeps f(1+i) correct when f was written using x or y.
      if (complex && (name === 'x' || name === 'y') && !locals.some(item => item.name === name)) {
        axes.add('z');
        return { op: name === 'x' ? builtins.re : builtins.im, arg: implicitAxis('z') };
      }
      if (coordinate(name)) {
        axes.add(name);
        return implicitAxis(name);
      }
      let level = 0;
      for (let i = locals.length - 1; i >= 0; --i) {
        const entry = locals[i];
        if (entry.name === name) return entry.op === local ? { op: local, value: level } : { op: bound, symbol: name };
        if (entry.op === local) ++level;
      }
      dependencies.add(name);
      return { name };
    }
    function calculus(token) {
      const integrate = token === 'int';
      const alias = token.startsWith('d/d');
      const aliasAxisAt = alias ? positions[index-1]+3 : undefined;
      const integral = integrate ? integralCount++ : undefined;
      index++;
      const separators = separatorsAtLevel(), end = separators[0];
      const candidate = separators.length ? tokens[end + 1] : undefined;
      // A lone second argument is a point unless it names a coordinate
      // or a parameter written in the body.
      const namedAxis = coordinate(candidate) || (equation?.timeAxis && candidate === equation.timeAxis) ||
        (parameter(candidate) && tokens.slice(index,end).includes(candidate));
      // Keep diff(expr; variable; point) backward compatible. diffn has
      // an order argument before the optional evaluation point.
      const ordered = token === 'diffn' || (token === 'diff' && separators.length === 3);
      const explicit = !alias && (integrate ? separators.length === 3 : ordered ?
        separators.length >= 3 || (separators.length === 2 && tokens[end+2] === ';' && namedAxis) :
        separators.length === 2 || (separators.length === 1 && tokens[end+2] === ')' && namedAxis));
      let binder = alias ? token.at(-1) : explicit ? candidate : undefined;
      if (complex && !integrate && (binder === 'x' || binder === 'y'))
        throw Error('Для комплексной функции укажите z или локальную переменную');
      if (explicit && (!(coordinate(binder) || parameter(binder)) || ![';', ')'].includes(tokens[end + 2])))
        throw Error('Укажите переменную вторым аргументом, например y');
      const outer = axes;
      axes = new Set();
      const named = binder && (!coordinate(binder) || (complex && binder !== 'z'));
      if (named) locals.push({ name: binder, op: bound });
      const body = expression();
      if (named) locals.pop();
      binder ??= complex ? 'z' : ['x','y','z'].find(name => axes.has(name)) ?? 'x';
      axes.delete(binder);
      const partial = axes.size > 0;
      for (const name of axes) outer.add(name);
      axes = outer;
      if (explicit) index += 2;
      const scope = { body, binder, alias, binderAt: explicit ? positions[end + 1] : aliasAxisAt };
      if (!integrate) {
        let arg, order;
        if (ordered) {
          if (tokens[index++] !== ';') throw Error('Укажите порядок производной, например diffn(x^3; x; 2)');
          order = expression();
        }
        const atPoint = tokens[index] !== ')';
        if (!atPoint) {
          index++;
          arg = binder === equation?.timeAxis ? implicitAxis('y') : variable(binder);
        } else {
          if (tokens[index++] !== ';') throw Error('Пример производной в точке — diff(y^2; y; 3)');
          arg = group();
        }
        const call = { ...scope, token: ordered ? token : 'diff', op: derivative, partial, arg, order };
        if (equation?.timeAxis && (body.op === stateOp || body.spatialOrder)) {
          if (atPoint) throw Error('Для второй производной в уравнении используйте diffn('+equation.symbol+'; x; 2)');
          const x = binder === 'x';
          if ((!x && binder !== equation.timeAxis) || (x ? body.value : body.spatialOrder))
            throw Error('В уравнении используйте производные по x или по '+equation.timeAxis+' без смешанных производных');
          const n = (body.spatialOrder ?? body.value) + (order ? order.value : 1);
          if ((order && (order.op !== 0 || !(order.value > 0))) || !Number.isInteger(n) || n < 1 || n > (x ? 4 : 2))
            throw Error('Для УЧП доступны порядки 1, 2 или 4 по x и до 2 по времени');
          // Nested calls such as diff(diff(u;x);x) add to the inner order.
          const key = x ? 'space' : 'order';
          equation[key] = Math.max(equation[key],n);
          const operand = x ? { spatialOrder:n } : { op:stateOp, value:n };
          return { ...operand, display:{ ...call, partial:true } };
        }
        return call;
      }
      const limit = () => {
        if (tokens[index++] !== ';') throw Error('Укажите оба предела, например int(x^2; 0; 1)');
        // Keep the sign in the typeset formula but emit a single literal.
        const sign = tokens[index] === '+' || tokens[index] === '-' ? tokens[index] : '';
        const pos = index + Number(!!sign);
        const token = tokens[pos];
        if (token === 'inf' || token === 'infinity') {
          const signAt = positions[index];
          index = pos + 1;
          return { op: 0, value: sign === '-' ? -Infinity : Infinity, token, at: positions[pos], sign, signAt };
        }
        return expression();
      };
      const left = limit(), arg = limit();
      if (tokens[index++] !== ')') throw Error('Проверьте пределы интегрирования и скобки');
      if (Math.abs(left.value) === Infinity && left.value === arg.value)
        throw Error('Укажите разные пределы интегрирования для бесконечного интервала');
      return { ...scope, integral, left, arg };
    }
    function summation() {
      index++;
      const [end] = separatorsAtLevel();
      const binder = tokens[end + 1];
      const hint = 'Пример суммы — sum(n^2; n; 1; 10)';
      if (tokens[end] !== ';' || tokens[end+2] !== ';') throw Error(hint);
      if (!parameter(binder) && !(draft && binder === '□'))
        throw Error('Укажите индекс суммы, например n или k');
      if (locals.filter(item => item.op === local).length >= 5) throw Error('Допустимо до пяти вложенных сумм');
      locals.push({ name: binder, op: local });
      const body = expression();
      locals.pop();
      if (index !== end) throw Error(hint);
      index += 3;
      const left = expression();
      if (tokens[index++] !== ';') throw Error(hint);
      const arg = group();
      return { op: sum, binder, binderAt: positions[end + 1], body, left, arg };
    }
    function argumentList(token) {
      const vector = token === '{';
      const solveHint = 'Укажите матрицу A и вектор b, например solve(A, b)';
      if (vector || linearCalls.includes(token)) algebra = true;
      if (complex) throw Error((vector ? 'Векторы доступны' : token + ' доступна') + ' только в 2D и обычном 3D');
      if (!vector) index++;
      const args = [], separators = [];
      const fitting = token === 'approx', outer = axes;
      const approximation = fitting ? approximationCount++ : undefined;
      let axis;
      if (fitting) axes = new Set();
      while (true) {
        if (!tokens[index] || [';', ')', '}'].includes(tokens[index])) {
          if (vector) throw Error('Укажите элемент вектора, например {f_1, f_2}');
          if (token === 'solve') throw Error(solveHint);
          throw Error('Укажите аргумент ' + token + ', например ' + token + (fitting ? '(x; -1; 1)' : '(x, 0)'));
        }
        args.push(expression());
        if (fitting && args.length === 1) {
          if (axes.size > 1 || axes.has('z') || (!spatial && axes.has('y')))
            throw Error('Для approx нужна функция одной переменной' + (spatial ? ' x или y' : ' x'));
          axis = axes.has('y') ? 'y' : 'x';
          outer.add(axis);
          axes.clear();
        }
        if (tokens[index] !== ';') break;
        separators.push(positions[index++]);
      }
      if (vector) {
        if (tokens[index++] !== '}') throw Error('Не хватает закрывающей скобки }');
        return { args, separators, close: positions[index-1] };
      }
      if (tokens[index++] !== ')') throw Error('Не хватает закрывающей скобки');
      if (!draft && token === 'solve' && args.length !== 2) throw Error(solveHint);
      if (fitting) {
        if (!draft && args.length !== 3) throw Error('Пример аппроксимации — approx(sin(x); -pi; pi)');
        if (axes.size) throw Error('Границы аппроксимации должны быть числами или параметрами');
        axes = outer;
        return { op: polynomial, args, separators, approximation, axis };
      }
      return { op: variadic[token], args, separators, linear: linearCalls.includes(token) };
    }
    function expression(min = 0) {
      const first = index, at = positions[index], token = tokens[index++];
      if (token === undefined) throw Error('Введите число, переменную или функцию');
      let node;
      if (equation && leibniz.test(token)) node = leibnizNode(token,equation);
      else if (equation && token === equation.symbol) {
        const prime = [];
        while (tokens[index] === "'") prime.push(positions[index++]);
        node = { op:stateOp, value:prime.length, prime:prime.length ? prime : undefined };
        const pde = equation.type === 'pde';
        const explicit = pde ? tokens[index+2] === ';' && tokens[index+3] === equation.timeAxis && tokens[index+4] === ')' :
          tokens[index+2] === ')';
        if (explicit && tokens[index] === '(' && tokens[index+1] === 'x') {
          node.argumentAt = positions[index+1];
          node.open = positions[index];
          if (pde) {
            node.separator = positions[index+2];
            node.timeAt = positions[index+3];
            node.timeAxis = equation.timeAxis;
          }
          index += pde ? 5 : 3;
          node.close = positions[index-1];
        }
      } else if (token === equation?.timeAxis || (fieldAxis && fieldAxis !== 'x' && token === fieldAxis)) {
        node = implicitAxis('y');
      } else if ((equation || fieldAxis) && (token === 'y' || token === 'z' && spatial)) {
        throw Error('Укажите '+(fieldAxis ?? (equation?.timeAxis ? 'x, '+equation.timeAxis : 'x'))+' как независимую переменную');
      } else if (numeric(token)) node = { op: 0, value: +token };
      else if (token === 'inf' || token === 'infinity')
        throw Error('∞ можно указать только как отдельный предел интегрирования');
      else if (draft && token.endsWith('□')) node = {};
      else if (complex && token === 'i') node = { op: imaginary, value: 1 };
      else if (coordinate(token)) node = variable(token);
      else if (Object.hasOwn(constants, token)) node = { op: 0, value: constants[token] };
      else if (token === '(') {
        node = group();
        (node.groups ??= []).push([at, positions[index-1]]);
      }
      else if (token === '|') {
        ++bars;
        node = { op: functions.abs, arg: expression() };
        if (tokens[index++] !== '|') throw Error('Не хватает закрывающего знака модуля');
        --bars;
      } else if (token === 'sum') node = summation();
      else if (token === '+' || token === '-') {
        const arg = expression(3);
        node = token === '-' ? { op: 7, arg } : { positive: true, arg };
      } else if (token === 'int' || token === 'diff' || token === 'diffn' || token.startsWith('d/d')) {
        node = calculus(token);
      } else if (isVariadic(token) || linearCalls.includes(token) || token === 'approx' || token === '{') {
        node = argumentList(token);
      } else if (Object.hasOwn(builtins, token)) {
        if (tokens[index] === undefined) throw Error('Нужен аргумент ' + token + (complex ? '(z)' : '(x)'));
        const arg = tokens[index] === '(' ? (index++, group()) : expression(3);
        node = { op: builtins[token], arg };
      } else if (locals.some(item => item.name === token)) {
        node = variable(token);
      } else if (parameter(token)) {
        if (complex && token === 'w' && !functionNames.has(token))
          throw Error('Для ссылки на результат задайте функцию, например f(z) = z^2');
        dependencies.add(token);
        node = { name: token };
        const signature = functionNames.get(token);
        if (tokens[index] === "'") {
          const primes = [];
          while (tokens[index] === "'") primes.push(positions[index++]);
          if (!signature) throw Error('Сначала задайте функцию ' + token + '(x)');
          if (signature.length > 1) throw Error('Укажите переменную, например diff(' + token + '; x)');
          if (tokens[index++] !== '(') throw Error("Нужен аргумент " + token + "'(x)");
          node = { op: derivative, binder: signature, prime: primes,
            body: { name: token, arg: implicitAxis(signature) }, arg: group() };
        } else if (signature) {
          if (tokens[index] === '(') {
            index++;
            if (signature === 'xy') {
              node.arg = expression();
              if (tokens[index] !== ';') throw Error('Укажите две координаты, например ' + token + '(2; 3)');
              node.separator = positions[index++];
              node.second = group();
            } else node.arg = group();
          } else {
            node.arg = variable(signature[0]);
            if (signature === 'xy') node.second = variable('y');
          }
        }
      } else throw Error('Ожидается число, переменная или функция');

      // Retain the written expression for typesetting before evaluation.
      // Implicit coordinates have no source tokens.
      node.token ??= token;
      node.at ??= at;
      if (token !== '(' && token !== '{' && token !== '-' && token !== '+' &&
          (token === '|' || tokens[first + 1] === '(' || node.prime) &&
          (node.body || node.display || node.args || node.arg?.token !== undefined)) {
        node.open = positions[first + (node.prime ? 1 + node.prime.length : token === '|' ? 0 : 1)];
        node.close = positions[index - 1];
      }
      // Postfix factorial binds more tightly than powers and unary signs.
      if (tokens[index] === '!') {
        node = { op: gamma, token: '!', at: positions[index++], arg: node };
        if (tokens[index] === '!') throw Error('Двойной факториал не поддерживается');
      }
      while (index < tokens.length && ![')', '}', ';'].includes(tokens[index])) {
        if (bars && tokens[index] === '|') break;
        const explicit = Object.hasOwn(binary, tokens[index]);
        const op = explicit ? tokens[index] : '*';
        const p = precedence[op];
        if (p < min) break;
        const operatorAt = positions[index];
        if (explicit) index++;
        node = { op: binary[op], at: operatorAt, token: explicit ? op : '', left: node, arg: expression(op === '^' ? p : p + 1) };
      }
      return node;
    }
    const root = expression();
    if (index !== tokens.length) throw Error(tokens[index] === ';' ? 'Лишний разделитель' : 'Лишняя закрывающая скобка');
    return root;
  }

  if (text.includes('≤')) {
    const limits = text.split(/\s*≤\s*/);
    if (sides.length !== 1 || limits.length !== 3 || limits[1] !== 'x')
      throw Error('Укажите интервал в виде a ≤ x ≤ b');
    const left = parse(limits[0]), arg = parse(limits[2], text.lastIndexOf(limits[2]));
    if (axes.size) throw Error('Границы интервала должны быть числами');
    return { kind: 'interval', dependencies, integralCount, algebra, root: { left, arg },
      formula: [left, '≤', { token: 'x', at: text.indexOf('x', text.indexOf('≤')) }, '≤', arg] };
  }
  const rhs = sides.at(-1);
  const root = parse(rhs, text.length - rhs.length);
  if (equation) {
    const left = parse(sides[0]);
    return { kind:equation.type, equation, dependencies, root:{ op:binary['-'],left,arg:root },
      integralCount:0, formula:[left,'=',root] };
  }
  const base = { dependencies, root, integralCount, approximationCount, algebra, formula: [root] };
  if (root.token === '{') {
    const name = sides.length === 2 ? sides[0] : undefined;
    if (name && !parameter(name)) throw Error('Задайте вектор в виде v_1 = {f_1, f_2}');
    if (axes.has(spatial ? 'z' : 'y')) throw Error('Для элементов вектора используйте ' + (spatial ? 'x и y' : 'x'));
    if (name) base.formula.unshift({ token: name, at: 0 }, '=');
    const signature = ['x', 'y'].filter(axis => axes.has(axis)).join('');
    return { ...base, kind: 'vector', name, signature };
  }
  if (sides.length === 1) {
    if (complex) return { ...base, kind: axes.size ? 'explicit' : 'value' };
    const kind = spatial && axes.size ? (axes.has('z') ? 'implicit' : 'explicit') :
      axes.has('y') ? 'implicit' : axes.has('x') ? 'explicit' : 'value';
    return { ...base, kind };
  }
  const lhs = sides[0];
  const fn = header(text, spatial);
  if (fn) {
    const { name, signature } = fn;
    const open = lhs.indexOf('(');
    const axis = token => ({ token, at: lhs.indexOf(token, open) });
    base.formula.unshift({ token: name, at: 0, open, close: lhs.indexOf(')'), arg: axis(signature[0]),
      second: signature === 'xy' ? axis('y') : undefined, separator: lhs.indexOf(';') }, '=');
    for (const key of axes) if (!signature.includes(key))
      throw Error('Координата ' + key + ' не указана в аргументах ' + name);
    return { ...base, kind: 'explicit', name, signature };
  }
  base.formula.unshift({ token: lhs, at: 0 }, '=');
  if (complex) {
    if (lhs === 'w' || lhs === 'z') return { ...base, kind: 'explicit' };
    if (!parameter(lhs)) throw Error('Задайте функцию в виде f(z) = z^2 + i');
    return axes.size ? { ...base, kind: 'explicit', name: lhs, signature: 'z' } :
      { ...base, kind: 'variable', name: lhs, literal: literal.test(rhs) };
  }
  const output = spatial ? 'z' : 'y';
  if (lhs === output && !axes.has(output)) return { ...base, kind: 'explicit' };
  if (parameter(lhs) && !axes.has(output)) {
    if (axes.size) {
      const signature = ['x', 'y'].filter(name => axes.has(name)).join('');
      return { ...base, kind: 'explicit', name: lhs, signature };
    }
    return { ...base, kind: 'variable', name: lhs, literal: literal.test(rhs) };
  }
  integralCount = 0;
  approximationCount = 0;
  const left = parse(lhs);
  base.algebra = algebra;
  base.formula[0] = left;
  integralCount = base.integralCount;
  if (!axes.size) throw Error(spatial ? 'Для уравнения нужна координата x, y или z' : 'Для уравнения нужна переменная x или y');
  // These outer operations preserve the zero set but can erase its sign
  // changes, e.g. (x^2 + y^2 - 1)^2 = 0 or abs(x) = 0.
  if (root.value === 0 || left.value === 0) {
    let field = root.value === 0 ? left : root;
    while (true) {
      if (field.op === functions.abs || field.op === functions.sqrt || field.op === 7) field = field.arg;
      else if (field.op === binary['^'] && field.arg.value > 0) field = field.left;
      else break;
    }
    return { ...base, kind: 'implicit', root: field };
  }
  return { ...base, kind: 'implicit', root: { op: binary['-'], left, arg: root } };
}

// Parse cells separately so a decimal comma never creates an extra column.
export function matrixEntry(source, spatial) {
  const value = source.trim() || '0';
  const text = normalize(value);
  if (text.includes('=') || parseRow(text, new Map(), spatial).kind !== 'value')
    throw Error('Введите число, параметр или числовое выражение');
  return value.includes(',') ? text : value;
}

// The surrounding expression may still be unfinished when a template is inserted.
export function checkExpressionSize(source) {
  const text = normalize(source);
  if (source.length > 512 || text.length > 512) throw Error('В одной строке может быть до 512 символов');
  for (const side of text.split('=')) tokenize(side);
}

// A draft is used only for display. Missing operands and brackets occupy
// zero characters in the input and never enter the executable program.
export function draftFormula(text, offsets, names, spatial) {
  let draft = '', previous = '';
  const map = [], stack = [];
  const expectsOperand = () => previous && '({;=+-*/^'.includes(previous);
  function insert(value, at) {
    draft += value;
    for (let j = 0; j < value.length; j++) map.push(offsets[at]);
  }
  function finish(at) {
    if (previous === '_') insert('□', at);
    else if (expectsOperand()) insert('□', at);
    const call = stack.pop();
    if (call) {
      const required = call.name === 'sum' ? 4 : ['int','approx'].includes(call.name) ? 3 :
        call.name === 'diffn' ? (call.count === 1 && /;\s*[xytz]\s*$/.test(draft) ? 3 : 2) :
        call.name === 'solve' ? 2 : 1;
      for (let j = call.count+1; j < required; ++j) insert(';□', at);
    }
    previous = ')';
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ('*/^'.includes(c) && expectsOperand()) insert('□', i);
    if (previous === '_' && !/[a-z\d)]/.test(c)) insert('□', i);
    if (c === '(') stack.push({ name: draft.match(/(sum|int|approx|solve|diffn)\s*$/)?.[1], count: 0 });
    if (c === '{') stack.push({ vector: true, count: 0 });
    if (c === ')' || c === '}') finish(i);
    if (c === ';' && stack.length) {
      if (expectsOperand()) insert('□', i);
      stack.at(-1).count++;
    }
    if (c.trim()) previous = c;
    insert(c, i);
  }
  const pending = draft.trimEnd();
  const builtins = spatial === 'complex' ? complexFunctions : functions;
  if (Object.keys(builtins).some(name => pending.endsWith(name))) insert('(□)', text.length);
  while (stack.length) {
    const close = stack.at(-1).vector ? '}' : ')';
    finish(text.length);
    insert(close, text.length);
  }
  finish(text.length);
  map.push(offsets[text.length]);
  try {
    const functions = names instanceof Set ? new Map([...names].map(n => [n, 'x'])) : names ?? new Map();
    const { formula } = parseRow(draft, functions, spatial, true, spatial !== 'complex' && equationInfo(draft,functions));
    return { formula, text: draft, offsets: map };
  } catch { return {}; }
}

function ruleSettings(settings, node) {
  const { method, intervals, tolerance } = { ...defaultIntegral, ...settings };
  if (!Object.hasOwn(rules, method)) throw Error('Выберите метод интегрирования');
  if (method === 'kronrod') {
    const eps = Number(String(tolerance).replace(',', '.'));
    if (!(eps >= 1e-12 && eps <= .1)) throw Error('Допуск ε должен быть от 10⁻¹² до 0,1');
    return [rules[method], eps];
  }
  const n = Number(intervals);
  if (gaussianRule(method)) {
    const rays = [node.left, node.arg].filter(limit => Math.abs(limit.value) === Infinity).length;
    if (method === 'hermite' && rays !== 2)
      throw Error('Для квадратуры Гаусса — Эрмита задайте пределы −∞ и +∞');
    if (method === 'laguerre' && rays !== 1)
      throw Error('Для квадратуры Гаусса — Лагерра нужен один бесконечный предел');
    if (!Number.isInteger(n) || n < 1 || n > 128)
      throw Error('Число узлов N должно быть целым от 1 до 128');
    return [rules[method], n];
  }
  if (!Number.isInteger(n) || n < 1 || n > 100000)
    throw Error('Число разбиений N должно быть целым от 1 до 100 000');
  if (method === 'simpson' && n % 2) throw Error('Для метода Симпсона задайте чётное N');
  return [rules[method], n];
}

// A block may be evaluated once only when all its local references resolve
// inside it and it has no free plot coordinates.
function dynamic(code, start = 0, end = code.length, sums = 0, scopes = 0) {
  for (let i = start; i < end; i += 2) {
    const op = code[i], arg = code[i+1];
    if (op === 1 || op === 28 || op === axisZ || op === stateOp || (op === local && arg >= sums) ||
        (op === bound && arg >= scopes)) return true;
    if (isBlock(op)) {
      if (dynamic(code, i+2, i+2+2*arg, sums + (op === sum), scopes + (op !== sum))) return true;
      i += 2*arg;
    }
  }
  return false;
}

export const finiteValue = value => Number.isFinite(value) ||
  (Number.isFinite(value?.re) && Number.isFinite(value?.im));

// A preview runs one integral in isolation. Expose references to enclosing
// sums and derivatives without changing the instructions of the graph.
function previewParameters(code, locals, scopes) {
  const parameters = new Map();
  function collect(start, end, sums, depth) {
    for (let i=start; i<end; i+=2) {
      const op = code[i], arg = code[i+1];
      if (isBlock(op)) {
        collect(i+2, i+2+2*arg, sums+(op === sum), depth+(op !== sum));
        i += 2*arg;
      } else if ((op === local && arg >= sums) || (op === bound && arg >= depth)) {
        const name = op === local ? locals.at(sums-arg-1) : scopes.at(depth-arg-1);
        if (!parameters.has(name)) parameters.set(name, []);
        parameters.get(name).push(i);
      }
    }
  }
  collect(0,code.length,0,0);
  return [...parameters];
}

function measure(code, evaluate, saved) {
  if (saved && saved.complex === evaluate.complex && code.length === saved.code.length &&
      code.every((v, i) => Object.is(v, saved.code[i])))
    return saved;
  // Batch fast calls across multiple browser clock ticks. Include evaluation
  // of the bounds and the Wasm call, but no parsing, layout or rendering.
  const start = performance.now();
  let count = 0, elapsed, value;
  do {
    const batch = Math.max(1, count);
    for (let k = 0; k < batch; ++k) value = evaluate(code);
    count += batch;
    elapsed = performance.now() - start;
  } while (finiteValue(value) && elapsed < .5 && count < 4096);
  return { code, value, count, ms: elapsed / count, complex: evaluate.complex };
}

// Only diagnose the entire integrand after inlining. A factor elsewhere
// in the expression could cancel the pole, e.g. (x+1)*x!.
function checkGammaInterval(body, args, split, node, bindings, evaluate) {
  if (body[0] !== bound || body[1] !== 0 || body.at(-2) !== gamma) return;
  const factorial = body.length === 8 && body[2] === 0 && body[3] === 1 && body[4] === binary['+'];
  if (!factorial && body.length !== 4) return;
  const a = evaluate(new Float64Array(args.slice(0, split)));
  const b = evaluate(new Float64Array(args.slice(split)));
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return;
  const pole = Math.min(factorial ? -1 : 0, Math.floor(Math.max(a,b)));
  if (pole < Math.min(a,b)) return;
  const x = node.binder;
  const fn = factorial ? x + '!' : 'Γ(' + x + ')';
  const error = Error('Интеграл расходится. У ' + fn + ' полюс при ' + x + ' = ' +
    String(pole).replace('-', '−') + '. Измените пределы интегрирования.');
  const lower = a < b ? node.left : node.arg;
  const upper = a < b ? node.arg : node.left;
  if (factorial && Math.max(a,b) > 0 && bindings.get(lower.name)?.literal &&
      (upper.op === 0 || bindings.get(upper.name)?.literal))
    error.zeroBound = lower.name;
  throw error;
}

// Substitute scalar values and inline named functions once, outside the
// sampling loop. Bound expanded programs even for nested function calls.
function encode(root, bindings, options = {}, evaluate, timings, { parameter, vector } = {}) {
  const { integrals = [], cache = [], approximations = [], fits = [] } = options;
  const locals = parameter ? [parameter] : [], scopes = [];
  function emit(code, op, value = 0) {
    if (code.length >= 512) throw Error('Выражение слишком длинное');
    code.push(op, value);
  }
  function constant(code, value) {
    if (typeof value === 'number') return emit(code, 0, value);
    if (value.re) emit(code, 0, value.re);
    emit(code, imaginary, value.im);
    if (value.re) emit(code, binary['+']);
  }
  function append(code, part) {
    if (code.length + part.length > 512) throw Error('Выражение слишком длинное');
    code.push(...part);
  }
  // Substituted arguments skip both sum and calculus bindings introduced
  // by the callee. Only free coordinate instructions are substituted.
  function inline(code, source, args, shift = 0, scopeShift = 0) {
    function copy(start, end, depth, scopeDepth) {
      for (let i = start; i < end; i += 2) {
        const op = source[i], arg = source[i+1];
        if (args?.[op]) inline(code, args[op], null, depth, scopeDepth);
        else if (op === local) emit(code, op, arg < depth ? arg : arg + shift);
        else if (op === bound) emit(code, op, arg < scopeDepth ? arg : arg + scopeShift);
        else if (isBlock(op)) {
          const offset = code.length;
          emit(code, op);
          copy(i+2, i+2+2*arg, depth + (op === sum), scopeDepth + (op !== sum));
          code[offset+1] = (code.length - offset - 2) / 2;
          i += 2*arg;
        } else emit(code, op, arg);
      }
    }
    copy(0, source.length, 0, 0);
  }
  // After inlining, f(x) may end in Γ too. Skip nested blocks so the
  // logarithm of a sum or derivative cannot change its last instruction.
  function endsInGamma(code, start) {
    if (code.at(-2) !== gamma) return false;
    for (let i = start; i < code.length; i += 2) {
      if (i === code.length - 2) return true;
      if (isBlock(code[i])) i += 2*code[i+1];
    }
    return false;
  }
  function inlineCall(node, code, signature, source) {
    const args = {};
    for (const axis of signature) {
      const part = [];
      visit(axis === 'y' && node.second ? node.second : node.arg, part);
      args[coordinates[axis]] = part;
    }
    inline(code, source, args);
  }
  // A vector stores consecutive scalar programs. Splice them into the
  // argument list before emitting the reduction, preserving order and repeats.
  function argumentsInto(args, code) {
    let count = 0;
    for (const arg of args) {
      const binding = arg.name && bindings.get(arg.name);
      if (arg.data) {
        if (matrix(arg.data)) throw Error('Укажите вектор вместо матрицы');
        for (const value of arg.data) emit(code,0,value);
        count += arg.data.length;
      } else if (arg.token === '{') count += argumentsInto(arg.args, code);
      else if (binding?.kind === 'vector') {
        inlineCall(arg, code, binding.signature, binding.elements);
        count += binding.size;
      } else {
        visit(arg, code);
        count++;
      }
    }
    return count;
  }
  function visit(node, code) {
    if (node.data || node.linear) throw Error('Здесь требуется число или скалярная функция');
    if (node.token === '{' || (node.name && bindings.get(node.name)?.kind === 'vector'))
      throw Error('Передайте вектор в max, min, avg или geom_mean');
    if (node.positive) return visit(node.arg, code);
    if (node.symbol) {
      const at = scopes.lastIndexOf(node.symbol);
      return at < 0 ? emit(code, node.op) : emit(code, bound, scopes.length - 1 - at);
    }
    if (node.op === polynomial) {
      const index = node.approximation;
      const settings = approximations[index] ?? defaultApproximation;
      const { method, degree, denominator, center: raw } = approximationSettings(settings.method,settings);
      const { op } = approximationMethods[method];
      const parameter = method === 'pade' ? 16*degree+denominator : degree;
      if (!evaluate?.approximate) throw Error('Для аппроксимации требуется вычислительное ядро');
      // The sampled expression has its own independent coordinate. Only the
      // resulting approximation is evaluated in the enclosing diff/int scope.
      const [body, lower, upper] = node.args.map(item => encode(item,bindings,options,evaluate,timings));
      if (dynamic(lower) || dynamic(upper)) throw Error('Укажите постоянные границы аппроксимации');
      const a = evaluate(lower), b = evaluate(upper);
      if (!(a < b && Number.isFinite(b-a))) throw Error('Для approx нужны конечные границы a < b');
      const step = (b-a)/256;
      if (a+step === a || b-step === b) throw Error('Отрезок слишком мал для 257 различных узлов. Увеличьте его длину.');
      const { axis } = node;
      const center = raw?.trim() ? Number(raw.trim().replace(',','.').replace('−','-')) : a+(b-a)/2;
      if (!(center >= a && center <= b)) throw Error('Укажите числовой центр разложения внутри отрезка или оставьте поле пустым');
      const key = 'approx' + index;
      let fit = cache[key];
      if (!fit || fit.method !== method || fit.parameter !== parameter || fit.center !== center ||
          fit.axis !== axis || fit.a !== a || fit.b !== b ||
          fit.body.length !== body.length || !body.every((v,i) => Object.is(v,fit.body[i]))) {
        fit = cache[key] = { body, a, b, method, degree, parameter, center, axis,
          ...evaluate.approximate(body,a,b,axis,op,parameter,center) };
      }
      fits[index] = fit;
      visit(implicitAxis(axis), code);
      emit(code,0,a);
      emit(code,0,b);
      for (const coefficient of fit.coefficients) emit(code,0,coefficient);
      return emit(code, op, parameter);
    }
    if (node.args) {
      const count = argumentsInto(node.args, code);
      if (count < 2) throw Error('Для ' + node.token + ' нужны хотя бы два аргумента');
      return emit(code, node.op, count);
    }
    if (node.op === sum) {
      const limits = [node.left, node.arg].map(limit => {
        const part = [];
        visit(limit, part);
        if (!evaluate || dynamic(part)) return part;
        const value = evaluate(new Float64Array(part));
        if (!Number.isSafeInteger(Math.trunc(value))) throw Error('Проверьте границы суммы');
        return [0, value];
      });
      if (limits.every(part => part.length === 2 && !part[0]) &&
          Math.floor(limits[1][1]) - Math.ceil(limits[0][1]) >= 100000)
        throw Error('Слишком много слагаемых. Максимум — 100 000');
      const body = [];
      locals.push(node.binder);
      visit(node.body, body);
      locals.pop();
      const block = [];
      for (const limit of limits) append(block, limit);
      emit(block, sum, body.length / 2);
      append(block, body);
      // Avoid repeating a constant sum at every sampled point. Keep any
      // quadrature in the block available for the integration timer.
      if (evaluate && !dynamic(block) && !block.some((op, i) => !(i % 2) && isIntegral(op))) {
        const value = evaluate(new Float64Array(block));
        if (finiteValue(value)) return constant(code, value);
      }
      return append(code, block);
    }
    if (node.body) {
      const body = [], args = [];
      scopes.push(node.binder);
      visit(node.body, body);
      scopes.pop();
      if (node.left) visit(node.left, args);
      const split = args.length;
      visit(node.arg, args);
      const index = node.integral;
      if (index === undefined) {
        const order = [];
        if (node.order) visit(node.order, order);
        else emit(order, 0, node.prime?.length ?? 1);
        // A derivative applied directly to the same local variable is
        // another Taylor coefficient. This also covers inlined g(x)=f'(x).
        if (body[0] === bound && body[1] === 0) {
          if (body[2] === derivative && body[3]*2 === body.length-4) {
            emit(order,0,1);
            emit(order,binary['+']);
            body.splice(0,4);
          } else if (body[2] === 0 && body[4] === higher && body[5]*2 === body.length-6) {
            emit(order,0,body[3]);
            emit(order,binary['+']);
            body.splice(0,6);
          }
        }
        if (body.some((op,i) => !(i%2) && isDerivative(op)))
          throw Error('Для повторной производной по одной переменной используйте diffn');
        let n = order.length === 2 && order[0] === 0 ? order[1] : undefined;
        if (n === undefined && evaluate && !dynamic(order)) n = evaluate(new Float64Array(order));
        if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 64))
          throw Error('Порядок производной должен быть целым числом от 1 до 64');
        if (n === 1) emit(args, derivative, body.length / 2);
        else {
          if (n === undefined) append(args, order);
          else emit(args, 0, n);
          emit(args, higher, body.length / 2);
        }
      } else {
        if (body.some((op, i) => !(i % 2) && isIntegral(op)))
          throw Error('Вложенный интеграл должен вычисляться независимо от внешних переменных');
        const [op, parameter] = ruleSettings(integrals[index], node);
        if (evaluate && !evaluate.complex && !dynamic(args))
          checkGammaInterval(body, args, split, node, bindings, evaluate);
        emit(args, 0, parameter);
        emit(args, op, body.length / 2);
      }
      append(args, body);
      if (index !== undefined && evaluate && !dynamic(args)) {
        const timing = measure(new Float64Array(args), evaluate, cache[index]);
        cache[index] = timings[index] = timing;
        if (!finiteValue(timing.value))
          throw Error('Интеграл не вычислен. Проверьте область определения, пределы и сходимость.');
        return constant(code, timing.value);
      }
      if (index !== undefined && timings)
        timings[index] = { variable: true, code: new Float64Array(args), complex: evaluate.complex,
          parameters: previewParameters(args, locals, scopes) };
      return append(code, args);
    }
    if (node.name) {
      if (parameter && node.name === parameter)
        return emit(code, local, locals.length - 1);
      const binding = bindings.get(node.name);
      if (!binding) throw Error('Не задано значение ' + node.name);
      if (binding.template) {
        const at = locals.lastIndexOf(binding.parameter);
        if (at < 0 && binding.value !== undefined) return constant(code, binding.value);
        if (at < 0) throw Error('Используйте ' + node.name + ' в сумме по ' + binding.parameter);
        return inline(code, binding.template, null, locals.length - 1 - at);
      }
      if (!node.arg) return constant(code, binding.value);
      return inlineCall(node, code, binding.signature, binding.code);
    }
    if (node.op.reciprocalOf || node.op.atReciprocal) {
      emit(code, 0, 1);
      visit(node.arg, code);
      if (node.op.reciprocalOf) emit(code, node.op.reciprocalOf);
      emit(code, binary['/']);
      if (node.op.atReciprocal) emit(code, node.op.atReciprocal);
      return;
    }
    if (node.left) visit(node.left, code);
    const start = code.length;
    if (node.arg) visit(node.arg, code);
    // Evaluate the logarithm directly even when the factorial exceeds f64.
    if ((node.op === functions.ln || node.op === functions.log || node.op === functions.log2) &&
        endsInGamma(code, start)) {
      code[code.length-2] = logGamma;
      if (node.op !== functions.ln) {
        emit(code, 0, node.op === functions.log ? Math.LOG10E : Math.LOG2E);
        emit(code, binary['*']);
      }
      return;
    }
    // Keep the written form for MathML, lower all factorial forms to Γ(u+1).
    if (node.op === gamma && node.token !== 'gamma') {
      emit(code, 0, 1);
      emit(code, binary['+']);
    }
    emit(code, node.op, node.value);
  }
  const code = [];
  if (vector) {
    const size = argumentsInto(root.args, code);
    return { elements: new Float64Array(code), size };
  }
  visit(root, code);
  return new Float64Array(code);
}

// Fold numeric arrays, keeping the original tree intact for MathML. Scalars
// and coordinate-dependent lists continue through the ordinary Wasm compiler.
function foldArrays(root, bindings, options, evaluate, timings) {
  function number(node) {
    if (node.data) return node.data;
    if (node.op === 0) return node.value;
    const code = encode(node, bindings, options, evaluate, timings);
    if (dynamic(code)) return undefined;
    if (!evaluate) {
      if (code.length === 4 && !code[0] && code[2] === 7) return -code[1];
      return undefined;
    }
    const value = evaluate(code);
    if (!Number.isFinite(value)) throw Error('Элемент не определён в действительных числах');
    return value;
  }
  function operation(op,args) {
    const values = args.map(number);
    if (values.includes(undefined)) throw Error('Для этой операции нужны числа или параметры без свободных координат');
    return linearOperation(op,...values);
  }
  function fold(original) {
    const data = original.name && bindings.get(original.name)?.data;
    if (data) return { data };
    const node = { ...original };
    for (const key of ['left','arg','second','body','order']) if (node[key]) node[key] = fold(node[key]);
    if (node.args) node.args = node.args.map(fold);
    if (node.linear) return operation(node.token,node.args);
    if (node.token === '{') {
      const nested = original.args.every(item => item.token === '{');
      if (nested) {
        if (node.args.some(item => !item.data || matrix(item.data))) throw Error('Для матрицы нужны строки из чисел или параметров');
        const rows = node.args.map(item => item.data);
        if (rows.some(row => row.length !== rows[0].length)) throw Error('В строках матрицы должно быть одинаковое число элементов');
        if (rows.length*rows[0].length > 4096) throw Error('Матрица слишком велика');
        return { data: rows };
      }
      if (node.args.some(item => item.data && matrix(item.data))) throw Error('Матрица не может быть элементом вектора');
      if (node.args.some(item => item.token === '{' || (item.name && bindings.get(item.name)?.kind === 'vector'))) return node;
      const values = node.args.map(number);
      if (!values.includes(undefined)) {
        const data = values.flat();
        if (data.length > 256) throw Error('Выражение слишком длинное');
        return { data };
      }
    }
    if (node.left && (node.left.data || node.arg?.data) && (node.token === '' || Object.hasOwn(binary,node.token)))
      return operation(node.token || '*',[node.left,node.arg]);
    if (node.arg?.data && !node.left) {
      if (node.positive) return node.arg;
      if (node.op === 7) return linearOperation('*',-1,node.arg.data);
      if (node.op === functions.exp) return linearOperation('exp',node.arg.data);
      if (node.op === functions.abs) return linearOperation('norm',node.arg.data);
    }
    return node;
  }
  return fold(root);
}

export function compile(source, integrals = [], evaluate) {
  const row = parseRow(normalize(source), new Map());
  if (row.kind === 'interval') throw Error('Интервал задаётся отдельной строкой графика');
  const bindings = new Map(), options = { integrals }, timings = evaluate ? [] : undefined;
  const root = row.algebra ? foldArrays(row.root,bindings,options,evaluate,timings) : row.root;
  return encode(root, bindings, options, evaluate, timings);
}

// Resolve the entire list independent of row order. No user text is ever
// executed as JavaScript. Errors stay local to a definition and its users.
export function solveRows(sources, evaluate, options = [], spatial = false) {
  const complex = spatial === 'complex';
  const undefinedValue = complex ? 'Комплексное значение не определено' :
    'Значение не определено в действительных числах';
  if (complex) {
    const calculate = evaluate;
    evaluate = code => {
      const value = calculate(code);
      return value.im === 0 ? value.re : value;
    };
    evaluate.complex = true;
  }
  const texts = sources.map(s => normalize(s));
  const declared = new Map();
  for (const text of texts) {
    const fn = header(text, spatial);
    if (fn) declared.set(fn.name, fn.signature);
  }
  let functionNames = declared;
  function readRow(text, index) {
    if (!text) return { kind: 'empty' };
    let equation;
    try {
      if (!complex) equation = equationInfo(text,functionNames);
      const row = parseRow(text, functionNames, spatial, false, equation);
      if (equation) row.equation = settingsFor(equation, options[index]);
      row.options = options[index];
      return row;
    } catch (err) { return { kind: 'error', error: err.message, functionNames, spatial,
      equation: equation && settingsFor(equation,options[index]) }; }
  }
  // Propagate the full signature through forward references. An alias can
  // gain a second axis without changing the number of named functions.
  let rows;
  for (let pass = 0; pass <= texts.length; ++pass) {
    rows = texts.map(readRow);
    const next = new Map(declared);
    for (const row of rows) if (row.signature && row.name) next.set(row.name, row.signature);
    if (next.size === functionNames.size && [...next].every(([key, sig]) => functionNames.get(key) === sig)) break;
    functionNames = next;
  }
  const definitions = new Map(), duplicates = new Set();
  for (const row of rows) {
    if (!row.name) continue;
    if (definitions.has(row.name)) duplicates.add(row.name);
    definitions.set(row.name, row);
  }
  const visiting = new Set(), solved = new Map();
  function resolve(row) {
    if (!row.root) return row;
    if (solved.has(row)) return solved.get(row);
    if (visiting.has(row)) return { error: 'Циклическая зависимость' };
    visiting.add(row);
    let result;
    const timings = Array(row.integralCount);
    const fits = Array(row.approximationCount ?? 0);
    if (fits.length) row.options = { ...row.options, fits };
    try {
      const { name, kind, literal, dependencies } = row;
      let root = row.root;
      if (duplicates.has(name)) throw Error('Имя ' + name + ' задано несколько раз');
      const bindings = new Map(), missing = [];
      const subscript = kind === 'variable' ? name.match(/_([a-z])$/)?.[1] : undefined;
      let parameter = subscript && dependencies.has(subscript) && !functionNames.has(subscript)
        ? subscript : undefined;
      for (const key of dependencies) {
        if (key === parameter) continue;
        if (!definitions.has(key)) { missing.push(key); continue; }
        const binding = resolve(definitions.get(key));
        if (binding.missing) {
          missing.push(...binding.missing);
          continue;
        }
        if (binding.error) throw Error(binding.error);
        if (binding.template && binding.parameter === subscript) parameter = subscript;
        bindings.set(key, binding);
      }
      if (!row.equation && !missing.length && (row.algebra || [...bindings.values()].some(binding => binding.data)))
        root = foldArrays(root,bindings,row.options,evaluate,timings);
      if (missing.length) {
        result = { kind: 'error', error: 'Не заданы параметры', missing: [...new Set(missing)] };
      } else if (row.equation) {
        const checkBinding = binding => {
          if (binding.data || binding.kind === 'vector') throw Error('Для уравнения нужны скалярные параметры и функции');
        };
        for (const binding of bindings.values()) checkBinding(binding);
        const field = (source, axis, factor = 1) => {
          const text = normalize(source);
          if (!text || /[=≤]/.test(text)) throw Error('Введите значение условия справа от знака равенства');
          const part = parseRow(text,functionNames,spatial,false,undefined,axis);
          if (part.algebra) throw Error('Для условия нужно скалярное выражение');
          for (const key of part.dependencies) {
            if (!definitions.has(key)) throw Error('В условии не задан параметр '+key);
            const binding = resolve(definitions.get(key));
            if (binding.error) throw Error(binding.error);
            checkBinding(binding);
            bindings.set(key,binding);
          }
          if (factor === 1 || conditionNumber(source) !== undefined) return part.root;
          return { op:binary['*'], left:{ op:0, value:factor }, arg:part.root };
        };
        const compile = node => {
          const code = encode(node,bindings);
          if (code.some((op,i) => !(i%2) && isBlock(op)))
            throw Error('В условиях и уравнениях используйте функции без вложенных численных операций');
          return code;
        };
        const code = solveEquation(root,row.equation,compile,field,evaluate,spatial,row.options?.cache);
        result = { kind, code };
      } else if (root.data) {
        if (!['vector','variable','value'].includes(kind)) throw Error('Задайте вектор или матрицу отдельной строкой');
        const { data } = root;
        result = { kind: matrix(data) ? 'matrix' : 'vector', name, data, size: data.length };
      } else if (kind === 'interval') {
        const interval = [root.left, root.arg].map(node =>
          evaluate(encode(node, bindings, row.options, evaluate, timings)));
        if (!interval.every(Number.isFinite)) throw Error('Проверьте границы интервала');
        result = { kind, interval };
      } else if (kind === 'vector') {
        const vector = encode(root, bindings, row.options, evaluate, timings, { vector: true });
        result = { kind, name, signature: row.signature, ...vector };
      } else if (parameter) {
        const template = encode(root, bindings, row.options, evaluate, timings, { parameter });
        result = { kind: 'sequence', name, parameter, template };
        // Keep ordinary scalar uses of a_n working when a global n exists.
        // Within a sum, the local index always takes precedence.
        const global = definitions.get(parameter);
        if (!dynamic(template)) {
          result = { kind, name, literal, value: evaluate(template) };
          if (!finiteValue(result.value)) throw Error(undefinedValue);
        } else if (global && !visiting.has(global)) {
          solved.set(row, result);
          const index = resolve(global);
          if (finiteValue(index.value)) {
            bindings.set(parameter, index);
            const scalar = encode(root, bindings, row.options);
            const value = evaluate(scalar);
            if (finiteValue(value)) result.value = value;
          }
        }
      } else {
        const code = encode(root, bindings, row.options, evaluate, timings);
        const variableIntegral = code.some((op, i) => !(i % 2) && isIntegral(op));
        const hasSum = code.some((op, i) => !(i % 2) && op === sum);
        if (kind === 'variable' || kind === 'value') {
          // A call such as g(2) can still contain an integral if g(x) has
          // a variable limit. Time the entire scalar expression in this case.
          const cache = row.options?.cache;
          const total = variableIntegral ? measure(code, evaluate, cache?.total) : undefined;
          if (total && cache) cache.total = total;
          const value = total ? total.value : evaluate(code);
          if (!finiteValue(value)) throw Error(undefinedValue);
          result = { kind, name, literal, value };
          if (total) result.total = total;
        } else result = { kind, name, signature: row.signature, code, variableIntegral, hasSum };
      }
    } catch (err) {
      result = { kind: 'error', error: err.message };
      if (err.zeroBound) result.zeroBound = err.zeroBound;
    }
    if (timings.length) result.timings = timings;
    if (fits.length) result.fits = fits;
    result.formula = row.formula;
    if (row.equation) result.equation = row.equation;
    result.spatial = spatial;
    result.calls = [...row.dependencies].filter(name => functionNames.has(name))
      .map(name => name + '(' + functionNames.get(name) + ')').join(',');
    visiting.delete(row);
    solved.set(row, result);
    return result;
  }
  return rows.map(resolve);
}
