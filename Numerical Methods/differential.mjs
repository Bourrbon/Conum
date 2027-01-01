import { linearOperation } from './linear.mjs';

// A Leibniz derivative is one operand, including in 2.5df/dx. Recognise
// both keyboard powers (d2f/dx2, d^2f/dx^2) and normalized superscripts.
export const leibniz = /[d∂]\s*(?:\^?\s*(\d+)\s*)?([a-z])\s*(?:\(\s*x\s*;\s*([yt])\s*\)\s*)?\/\s*[d∂]\s*([xyt])(?:\s*\^?\s*(\d+))?/;
// Only calls on a single unknown, without an evaluation point, can be
// derivatives of the solution. Keep ordinary definitions such as z=diff(f;y).
const derivativeCall = /(diffn?|d\/d[xyt])\s*\(\s*([a-z])\s*(?:\(\s*x\s*;\s*[yt]\s*\)\s*)?(?:;\s*([xyt])\s*)?(?:;\s*(\d+)\s*)?\)/g;
export const stateOp = 61;
export function equationInfo(text, names) {
  if (!text.includes('=')) return;
  let symbol, timeAxis, order = 0, space = 0;
  function unknown(name) {
    if (symbol && name !== symbol) throw Error('В строке можно задать одну неизвестную функцию');
    if (['x','e'].includes(name)) throw Error('Для неизвестной функции используйте y, f или u');
    symbol = name;
  }
  function derivative(name,axis,n) {
    unknown(name);
    if (axis === 'x') space = Math.max(space,n);
    else {
      if (timeAxis && timeAxis !== axis) throw Error('Выберите одну переменную времени — y или t');
      timeAxis = axis;
      order = Math.max(order,n);
    }
  }
  for (const [,top,name,,axis,bottom] of text.matchAll(new RegExp(leibniz,'g'))) {
    if ((top ?? '1') !== (bottom ?? '1') || Number(top) === 0) throw Error('Проверьте порядок производной в числителе и знаменателе');
    derivative(name,axis,Number(top ?? 1));
  }
  if (symbol || !functionHeadOrAssignment(text)) {
    const calls = [];
    for (const [,fn,name,variable,n] of text.matchAll(derivativeCall)) {
      if (names.has(name) || 'xet'.includes(name)) continue;
      if (fn === 'diffn' ? !n : n || (fn !== 'diff' && variable)) continue;
      const axis = variable ?? (fn === 'diffn' || fn === 'diff' ? 'x' : fn.at(-1));
      if (name === 'y' && axis === 'y') continue;
      calls.push({ name, axis, order:Number(n ?? 1) });
    }
    if (timeAxis || calls.some(call => call.axis !== 'x')) {
      for (const call of calls) {
        if (!call.order) throw Error('Укажите положительный порядок производной');
        derivative(call.name,call.axis,call.order);
      }
    }
  }
  const pde = order > 0;
  if (!pde) { order = space; space = 0; }
  for (const match of text.matchAll(/([a-z])((?:\s*')+)/g)) {
    const [, name, primes] = match;
    // f'(x) of a previously defined function remains an ordinary call.
    const tail = text.slice(match.index+match[0].length).trimStart();
    if (name !== 'y' && tail.startsWith('(') && (names.has(name) || !/^\(\s*x\s*\)/.test(tail))) continue;
    if (pde) throw Error('В частных производных укажите переменную, например df/dx');
    unknown(name);
    order = Math.max(order,primes.trim().replaceAll(/\s/g,'').length);
  }
  if (!symbol) return;
  if (pde && (symbol === 't' || symbol === timeAxis || order > 2 || ![0,1,2,4].includes(space)))
    throw Error('Используйте f(x, '+timeAxis+'), порядки 1, 2 или 4 по x и до 2 по '+timeAxis);
  if (!pde && !(order >= 1 && order <= 8)) throw Error('Для ОДУ доступны порядки от 1 до 8');
  return { type: pde ? 'pde' : 'ode', symbol, order, space, timeAxis };
}

function functionHeadOrAssignment(text) {
  return /^[a-z](?:_\w+)?\s*(?:\([^()]*\)\s*)?=/.test(text);
}

export function leibnizNode(token, equation) {
  const match = token.match(leibniz);
  if (!match) return;
  const [, top, symbol, time, axis] = match;
  if (time && time !== equation.timeAxis) throw Error('Проверьте переменную времени в аргументах функции');
  const value = Number(top ?? 1);
  const notation = { symbol, time, axis, order: value, partial: equation.type === 'pde' };
  return equation.type === 'pde' && axis === 'x' ? { spatialOrder: value, notation } :
    { op: stateOp, value, notation };
}

const zero = { op: 0, value: 0 }, one = { op: 0, value: 1 };
const minus = arg => arg === zero ? zero : { op: 7, arg };
const plus = (left,arg) => left === zero ? arg : arg === zero ? left : { op: 2, left, arg };
const times = (left,arg) => left === one ? arg : arg === one ? left : { op: 4, left, arg };
const divide = (left,arg) => arg === one ? left : { op: 5, left, arg };

// Split the residual into the leading time/ODE derivative, spatial
// derivatives and a remainder. Keep arbitrary
// expressions in the lower derivatives, e.g. y'' + sin(y) = 0.
function split(root, order) {
  const nonlinear = 'Старшая и пространственные производные должны входить линейно';
  function visit(node) {
    const key = node.spatialOrder || (node.op === stateOp && node.value === order ? 0 : undefined);
    if (key !== undefined) {
      if (key === 3) throw Error('Третья производная по x в УЧП пока не поддерживается');
      const coeff = [zero,zero,zero,zero,zero];
      coeff[key] = one;
      return { rest: zero, coeff };
    }
    if (node.body || node.linear || node.approximation !== undefined || node.token === '{')
      throw Error('В уравнении используйте скалярные функции без вложенных численных операций');
    const left = node.left && visit(node.left), right = node.arg && visit(node.arg);
    if (node.args?.some(item => visit(item).coeff) || node.second && visit(node.second).coeff)
      throw Error(nonlinear);
    if (!left?.coeff && !right?.coeff) return { rest: node };
    const map = (part, fn) => ({ rest: part.rest === zero ? zero : fn(part.rest),
      coeff: part.coeff.map(item => item === zero ? zero : fn(item)) });
    if (node.positive) return right;
    if (node.op === 7) return map(right,minus);
    if (node.op === 2 || node.op === 3) {
      const combine = (x,y) => plus(x,node.op === 2 ? y : minus(y));
      return { rest: combine(left.rest,right.rest),
        coeff: [0,1,2,3,4].map(i => combine(left.coeff?.[i] ?? zero,right.coeff?.[i] ?? zero)) };
    }
    if (node.op === 4 && !(left.coeff && right.coeff))
      return left.coeff ? map(left,v => times(v,right.rest)) : map(right,v => times(left.rest,v));
    if (node.op === 5 && !right.coeff) return map(left,v => divide(v,right.rest));
    throw Error(nonlinear);
  }
  const { rest, coeff } = visit(root);
  if (!coeff || coeff[0] === zero) throw Error('Не найдена старшая производная');
  return { rest, coeff };
}

// Values are the method numbers in the Wasm interface, in declaration order.
const methods = ['dopri','rk4','midpoint','characteristics','upwind','crank','implicit','verlet','waveRK','rannacher','spectral'];
const spectral = { spectral:'Псевдоспектральный · Чебышёв' };
export const schemes = {
  ode: { dopri: 'Дорман — Принс 5(4)', rk4: 'Рунге — Кутта 4', midpoint: 'Средняя точка', ...spectral },
  transport: { characteristics: 'Характеристики', upwind: 'Против потока', ...spectral },
  heat: { rannacher: 'Раннахер → Кранк — Николсон', crank: 'Кранк — Николсон', implicit: 'Неявный Эйлер', ...spectral },
  wave: { verlet: 'Верле', waveRK: 'Рунге — Кутта 4', ...spectral },
  fourth: spectral,
};
export const spectralNodes = [17,33,49,65];
const list = (n, fn) => Array.from({length:n},(_,i) => fn(i));
export function settingsFor(info, options) {
  const { type, order, space } = info;
  const pde = type === 'pde', raw = options?.[type] ?? {};
  const family = !pde ? 'ode' : order === 2 ? 'wave' : space >= 2 ? 'heat' : 'transport';
  const choices = space === 4 ? schemes.fourth : schemes[family];
  const method = Object.hasOwn(choices,raw.method) ? raw.method : Object.keys(choices)[0];
  const boundary = !pde && order > 1 && raw.problem === 'boundary';
  const values = { a: pde ? '-2' : boundary ? '0' : '-10', b: pde ? '2' : boundary ? '1' : '10',
    x0: '0', end: '1', profile: '0', velocity: '0', left: '0', right: '0', ...raw,
    method, problem: boundary ? 'boundary' : 'initial' };
  if (!pde) for (let i=0; i<order; ++i) {
    values['initial'+i] ??= i === 0 ? '1' : '0';
    values['boundary'+i] ??= i === order-1 ? '1' : '0';
    const target = values['target'+i];
    if (!/^[ab][0-7]$/.test(target) || +target[1] >= order)
      values['target'+i] = i === order-1 ? 'b0' : 'a'+i;
  }
  if (pde) values.time ??= values.end;
  if (space === 4) {
    values.left2 ??= '0';
    values.right2 ??= '0';
  }
  if (pde && !spectralNodes.includes(Number(values.nodes))) values.nodes = '33';
  return { ...info, family, values, inflow: 'left' };
}

// Shoot from a with unknown initial derivatives. The residual contains
// exactly the prescribed components at b. No shooting is needed for an IVP.
function shoot(run, problem, targets, values) {
  const { order, a, b } = problem;
  const indices = list(order,i => i);
  const right = indices.filter(i => targets[i][0] === 'b');
  const missing = indices.filter(i => !targets.includes('a'+i));
  const initial = indices.map(i => values[targets.indexOf('a'+i)] ?? 0);
  if (right.length === order)
    return run({ ...problem, x0:b, initial:indices.map(i => values[targets.indexOf('b'+i)]) });
  const trial = { ...problem, x0:a, initial };
  const residual = () => {
    const last = run({ ...trial, endpointOnly:true });
    return right.map(i => last[+targets[i][1]]-values[i]);
  };
  const failure = 'Метод стрельбы не сошёлся. Проверьте независимость условий и длину интервала.';
  for (let pass=0; pass<10; ++pass) {
    const r = residual();
    if (r.every((v,i) => Math.abs(v) <= 1e-8*(1+Math.abs(values[right[i]])))) return run(trial);
    const columns = missing.map(j => {
      const saved = initial[j], h = 1e-6*(1+Math.abs(saved));
      initial[j] += h;
      const next = residual();
      initial[j] = saved;
      return next.map((v,i) => (v-r[i])/h);
    });
    const matrix = r.map((_,i) => columns.map(col => col[i]));
    let delta;
    try { delta = linearOperation('solve',matrix,r).data; }
    catch { throw Error(failure); }
    missing.forEach((j,i) => { initial[j] -= delta[i]; });
  }
  throw Error(failure);
}

export function solveEquation(root, config, compile, field, evaluate, spatial, cache = {}) {
  const { order, type, family, values } = config;
  const pde = type === 'pde';
  const { rest, coeff: [leading,first,second,,fourth] } = split(root,order);
  function scalar(node, message) {
    const code = compile(node);
    if (code.some((op,i) => !(i%2) && [1,28,36,stateOp].includes(op))) throw Error(message);
    const value = evaluate(code);
    if (!Number.isFinite(value)) throw Error(message);
    return value;
  }
  const condition = (name,axis) => field(values[name],axis,values.sliders?.[name]?.factor);
  const number = name => scalar(condition(name),'В качестве значения условия или границы укажите число или параметр');
  const a = number('a'), b = number('b');
  if (!(b > a && Number.isFinite(b-a) && a+(b-a)/2048 > a && b-(b-a)/2048 < b))
    throw Error('Укажите разные границы отрезка a < b');
  const spectral = values.method === 'spectral';
  const method = spectral && pde ? 11 : methods.indexOf(values.method);
  const problem = { order, method, a, b };
  const coefficient = node => scalar(node,'Коэффициенты при производных должны быть числами или параметрами');
  let denominator = leading;
  if (pde) {
    const k = coefficient(leading);
    if (!k) throw Error('Коэффициент старшей производной по времени равен нулю');
    denominator = { op:0, value:k };
    const speed = coefficient(first)/k, diffusion = -coefficient(second)/k, bending = coefficient(fourth)/k;
    if (![speed,diffusion,bending].every(Number.isFinite)) throw Error('Проверьте коэффициенты уравнения');
    if (config.space === 4 && !(bending > 0))
      throw Error('Коэффициент при четвёртой производной по x в правой части должен быть отрицательным');
    if (family === 'wave' && speed)
      throw Error('Для волнового уравнения укажите вторую производную по x без первой');
    if (config.space === 2 && !(diffusion > 0))
      throw Error('Коэффициент при второй производной по x в правой части должен быть положительным');
    config.inflow = speed > 0 ? 'left' : speed < 0 ? 'right' : null;
    const end = number('end');
    if (!(end/128 > 0)) throw Error('Время T должно быть положительным');
    Object.assign(config,{ a,b,end });
    const profile = (name,axis) => {
      const code = compile(condition(name,axis));
      if (code.some((op,i) => !(i%2) && [1,28,36].includes(op) && op !== (axis === 'x' ? 1 : 28)))
        throw Error('В этом условии используйте только переменную '+axis);
      return code;
    };
    const edge = name => config.space >= 2 || config.inflow === name ? profile(name,config.timeAxis) : null;
    Object.assign(problem,{ end, speed, diffusion, profiles:[profile('profile','x'),
      order === 2 ? profile('velocity','x') : null,edge('left'),edge('right')] });
    if (spectral) problem.nodes = Number(values.nodes);
    if (config.space === 4) {
      problem.bending = bending;
      problem.profiles.push(edge('left2'),edge('right2'));
    }
  } else if (values.problem === 'boundary') {
    problem.targets = list(order,i => values['target'+i]);
    if (new Set(problem.targets).size !== order) throw Error('Укажите разные граничные условия');
    problem.boundary = list(order,i => number('boundary'+i));
  } else {
    problem.x0 = number('x0');
    if (!(a <= problem.x0 && problem.x0 <= b)) throw Error('Начальная точка x₀ должна лежать на отрезке [a, b]');
    problem.initial = list(order,i => number('initial'+i));
  }
  problem.rhs = compile(divide(minus(rest),denominator));
  const key = JSON.stringify(problem);
  if (cache.equation?.key !== key) {
    const run = evaluate.equation;
    if (!run) throw Error('Для решения уравнения требуется вычислительное ядро');
    const code = problem.targets && !spectral ? shoot(run,problem,problem.targets,problem.boundary) : run(problem);
    cache.equation = { key, code };
  }
  const { code } = cache.equation;
  config.zeroSolution = code.zeroSolution;
  config.cornerMismatch = code.cornerMismatch;
  if (!pde || spatial) return code;
  const time = number('time');
  if (!(0 <= time && time <= problem.end)) throw Error('Для графика выберите время '+config.timeAxis+' от 0 до T');
  if (cache.equation.slice?.time !== time) cache.equation.slice = { ...code, time };
  return cache.equation.slice;
}
