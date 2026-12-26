// Real arrays are evaluated once per worksheet update, outside the sampling loop.
export const linearCalls = ['dot','cross','norm','unit','transpose','det','trace','inv','rank','solve'];
export const matrix = a => Array.isArray(a[0]);
const vector = a => Array.isArray(a) && !matrix(a);
const generate = (n, f) => Array.from({length:n}, (_,i) => f(i));
const transpose = a => a[0].map((_,j) => a.map(row => row[j]));
const identity = n => generate(n,i => generate(n,j => Number(i === j)));
const mismatch = 'Несовместимые размеры векторов или матриц';
function requireShape(ok, message = mismatch) {
  if (!ok) throw Error(message);
}
function dot(a,b) {
  requireShape(a.length === b.length);
  return a.reduce((s,x,i) => s + x*b[i],0);
}
function map(a,f) {
  return matrix(a) ? a.map((row,i) => row.map((x,j) => f(x,i,j))) : a.map((x,i) => f(x,i));
}
function multiply(a,b) {
  if (!Array.isArray(a)) return map(b,x => a*x);
  if (!Array.isArray(b)) return map(a,x => x*b);
  if (vector(b)) return vector(a) ? dot(a,b) : a.map(row => dot(row,b));
  const columns = transpose(b);
  if (matrix(a)) requireShape(a.length*columns.length <= 4096,'Матрица результата слишком велика');
  const product = row => columns.map(col => dot(row,col));
  return vector(a) ? product(a) : a.map(product);
}

// Gaussian elimination with partial pivoting. Keep all right-hand sides
// together for the inverse, and skip dependent columns for rectangular rank.
function eliminate(a, op, rhs) {
  const n = a.length, m = a[0].length;
  const rows = a.map((row,i) => row.concat(rhs?.[i] ?? []));
  let pivots = 0, determinant = 1;
  const epsilon = Number.EPSILON*Math.max(n,m);
  const rankScale = op === 'rank' ? Math.max(...a.flat().map(Math.abs)) : undefined;
  for (let j=0; j<m && pivots<n; j++) {
    let best = pivots;
    for (let i=pivots+1; i<n; i++)
      if (Math.abs(rows[i][j]) > Math.abs(rows[best][j])) best = i;
    // Compare with the original column so cancellation in a dependent
    // column cannot produce a spurious inverse. Preserve small diagonal units.
    const scale = rankScale ?? Math.max(...a.map(row => Math.abs(row[j])));
    if (Math.abs(rows[best][j]) <= epsilon*scale) {
      if (op === 'rank') continue;
      if (op === 'det') return 0;
      throw Error('Матрица вырождена или близка к вырожденной');
    }
    if (best !== pivots) {
      [rows[best], rows[pivots]] = [rows[pivots], rows[best]];
      determinant *= -1;
    }
    const pivot = rows[pivots++];
    determinant *= pivot[j];
    for (let i=pivots; i<n; i++) {
      const ratio = rows[i][j]/pivot[j];
      for (let k=j+1; k<pivot.length; k++) rows[i][k] -= ratio*pivot[k];
    }
  }
  if (op === 'rank') return pivots;
  if (op === 'det') return determinant;
  for (let i=n-1; i>=0; i--) {
    for (let k=n; k<rows[i].length; k++) {
      for (let j=i+1; j<n; j++) rows[i][k] -= rows[i][j]*rows[j][k];
      rows[i][k] /= rows[i][i];
    }
  }
  return rows.map(row => row.slice(n));
}

function calculate(op,a,b) {
  if (op === '+' || op === '-') {
    requireShape(Array.isArray(a) && Array.isArray(b) && matrix(a) === matrix(b) &&
      a.length === b.length && (!matrix(a) || a[0].length === b[0].length));
    return map(a,(x,i,j) => x + (op === '+' ? 1 : -1)*(j === undefined ? b[i] : b[i][j]));
  }
  if (op === '*') return multiply(a,b);
  if (op === '/') {
    requireShape(typeof b === 'number' && b !== 0,'Делить вектор или матрицу можно на ненулевое число');
    return map(a,x => x/b);
  }
  if (op === 'norm' || op === 'unit') {
    requireShape(Array.isArray(a),'Укажите вектор или матрицу');
    const length = Math.hypot(...a.flat());
    if (op === 'norm') return length;
    requireShape(vector(a) && length > 0,'Для unit нужен ненулевой вектор');
    return a.map(x => x/length);
  }
  if (op === 'dot' || op === 'cross') {
    requireShape(vector(a) && vector(b), 'Укажите два вектора');
    if (op === 'dot') return dot(a,b);
    requireShape(a.length === 3 && b.length === 3,'Для cross нужны два трёхмерных вектора');
    return a.map((_,i) => a[(i+1)%3]*b[(i+2)%3] - a[(i+2)%3]*b[(i+1)%3]);
  }
  requireShape(matrix(a),'Укажите матрицу');
  if (op === 'transpose') return transpose(a);
  if (op === 'rank') return eliminate(a,op);
  requireShape(a.length === a[0].length,'Для этой операции нужна квадратная матрица');
  if (op === 'trace') return a.reduce((s,row,i) => s+row[i],0);
  if (op === 'det') return eliminate(a,op);
  if (op === 'inv') return eliminate(a,op,identity(a.length));
  if (op === 'solve') {
    requireShape(vector(b) && b.length === a.length,'Для solve(A,b) нужен вектор b длины, равной числу строк A');
    return eliminate(a,op,b).flat();
  }
  if (op === '^') {
    requireShape(Number.isSafeInteger(b),'Степень матрицы должна быть целой');
    let power = b < 0 ? calculate('inv',a) : a, result = identity(a.length);
    for (let k=Math.abs(b); k; k=Math.floor(k/2)) {
      if (k%2) result = multiply(result,power);
      if (k>1) power = multiply(power,power);
    }
    return result;
  }
  throw Error('Операция недоступна для векторов и матриц');
}

export function linearOperation(op,...args) {
  const expected = ['norm','unit','transpose','rank','trace','det','inv'].includes(op) ? 1 : 2;
  if (args.length !== expected) throw Error('Для ' + op + (expected === 1 ? ' нужен один аргумент' : ' нужны два аргумента'));
  const result = calculate(op,...args);
  if (Array.isArray(result)) {
    if (!result.flat().every(Number.isFinite)) throw Error('Результат выходит за пределы числового диапазона');
    return { data: result };
  }
  if (!Number.isFinite(result)) throw Error('Результат выходит за пределы числового диапазона');
  return { op: 0, value: result };
}
