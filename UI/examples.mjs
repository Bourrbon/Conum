import { project, makeRow, palette } from 'project';

// Each selection creates fresh rows, cameras and controls, including after edits.
function example(id, title, sources, configure, mode = '2d') {
  return { id, title, create() {
    const next = project();
    next.title = title;
    next.mode = mode;
    next.rows = sources.map((source, i) => makeRow(i, source));
    configure?.(next);
    return next;
  } };
}

function rotation(next) {
  next.rows[0].slider = { min: -3.14, max: 3.14, step: .01 };
}

export const examples = {
  graphs: [
    example('curves-demo', 'Окружность и прямая в 2D', ['x^2 + y^2 = 9', 'y = x + a', 'a = 1'], next => {
      next.rows[2].slider = { min: -5, max: 5, step: .1 };
    }),
    example('waves', 'Волны в 3D', ['z = a cos(sqrt(x^2 + y^2))', 'a = 1.5', 'x^2 + y^2 + z^2 = 9'], next => {
      next.rows[1].slider = { min: -3, max: 3, step: .1 };
      next.rows[2].visible = false;
    }, '3d'),
    example('re-im-demo', 'Квадрат z² в 3D ℂ · Re–Im', ['f(z) = z^2'], next => {
      next.reOrbit = { ...next.orbit, yaw: .375, zoom: 5 };
    }, 'complex'),
    example('complex-demo', 'Нули и полюса в 3D ℂ', ['f(z) = (z^3 - a)/(z^3 + a)', 'a = 1', 'f(1 + i)'], next => {
      next.realImag = false;
      next.orbit.zoom = 2.5;
      next.rows[1].slider = { min: .1, max: 4, step: .1 };
    }, 'complex'),
    example('section-demo', 'Срез поверхности', ['z = 2sin(x)cos(y)'], next => {
      next.section = { axis: 1, fixed: 0, component: 0, camera: { ...next.camera } };
    }, '3d'),
  ],
  integration: [
    example('integral-demo', 'Определённый интеграл', ['f = sin(x)', '0 ≤ x ≤ pi', 'int(f; x; 0; pi)'], next => {
      next.camera = { x: 1.57, y: .5, zoom: 2 };
    }),
    example('limit-demo', 'Переменный верхний предел', ['f = cos(x)', 'y = int(cos(t); t; 0; x)']),
    example('gauss-demo', 'Интеграл Гаусса', ['f = exp(-x^2)', 'int(f; x; -inf; inf)', 'sqrt(pi)'], next => {
      next.camera.zoom = 2;
    }),
  ],
  derivatives: [
    example('derivative-demo', 'Функция и её производная', ['f = sin(x)', 'y = diff(f; x)']),
    example('higher-demo', 'Вторая производная', ['f = x^3/6', 'y = diffn(f; x; 2)']),
    example('partial-demo', 'Частная производная в 3D', ['z_1 = exp(-x^2-y^2)', 'z = diff(z_1; x)'], next => {
      next.rows[0].visible = false;
      next.orbit.zoom = 3;
    }, '3d'),
  ],
  equations: [
    example('ode-demo', 'ОДУ второго порядка', ["y'' + 3y' - yx + x^2 = 4"], next => {
      next.camera = { x: 1, y: 3, zoom: 1.55 };
    }),
    example('pde-demo', 'Перенос в 3D', ['df/dt = -2.5df/dx + x^5'], next => {
      next.rows[0].pde = { profile: 'cos(pi*x/4)', end: '1.5' };
      Object.assign(next.orbit, { zoom: 2.3, focus: [0,.75,-1], zoomZ: 1.25 });
    }, '3d'),
    example('heat-demo', 'Теплопроводность в 3D', ['du/dt = 0.5d2u/dx2'], next => {
      next.rows[0].pde = { profile: '2cos(pi*x/4)', end: '4' };
      Object.assign(next.orbit, { zoom: 2.1, focus: [0,2,.8] });
    }, '3d'),
    example('beam-demo', 'Колебания балки в 3D', ['d2u/dt2 = -4d4u/dx4'], next => {
      next.rows[0].pde = { method: 'spectral', profile: 'cos(pi*x/4)+0.25sin(pi*x/2)', end: '4' };
      Object.assign(next.orbit, { zoom: 2.1, focus: [0,2,0] });
    }, '3d'),
  ],
  algebra: [
    example('matrices-demo', 'Операции над матрицами', [
      'A = {{2, 1}, {0, 1}}', 'B = {{0, -1}, {1, 0}}', 'A+B', 'A*B', 'B*A', 'det(A)', 'transpose(A)',
    ], next => {
      next.rows.forEach((row, i) => { row.visible = i === 3; });
    }),
    example('vectors-demo', 'Операции над векторами', [
      'u = {3, 1}', 'v = {-1, 2}', 'u+v', 'u-v', 'dot(u, v)', 'norm(u)',
    ]),
    example('rotation-demo', 'Поворот вектора в 2D', [
      't = 1.5', 'A = {{cos(t), -sin(t)}, {sin(t), cos(t)}}', 'v = {3, 2}', 'w = A*v', 'norm(v)', 'norm(w)',
    ], next => {
      rotation(next);
      next.rows.forEach((row, i) => { if (i) row.color = palette[i-1]; });
    }),
    example('rotation-3d-demo', 'Поворот вектора в 3D', [
      't = 1', 'v = {3, 2, 2}',
      'A = {{1, 0, 0}, {0, cos(t), -sin(t)}, {0, sin(t), cos(t)}}',
      'B = {{cos(t), 0, sin(t)}, {0, 1, 0}, {-sin(t), 0, cos(t)}}',
      'C = {{cos(t), -sin(t), 0}, {sin(t), cos(t), 0}, {0, 0, 1}}', 'w = A*B*C*v',
    ], next => {
      rotation(next);
      Object.assign(next.orbit, { yaw: 1.15, pitch: .32, zoom: .7 });
      [0,1,5,0,1,2].forEach((color, i) => { next.rows[i].color = palette[color]; });
    }, '3d'),
  ],
  series: [
    example('fourier', 'Ряд Фурье', [
      'f_1 = 2|x + sin(x)cos(x)|', 'a = -1', 'b = 1',
      'a_0 = 2/(b-a) int(f_1; a; b)',
      'a_n = 2/(b-a) int(f_1 cos(2πnx/(b-a)); a; b)',
      'b_n = 2/(b-a) int(f_1 sin(2πnx/(b-a)); a; b)',
      'y = a_0/2 + sum(a_n cos(2πnx/(b-a)) + b_n sin(2πnx/(b-a)); n; 1; c)',
      'c = 10', 'a ≤ x ≤ b',
    ], next => {
      next.camera = { x: 0, y: 1.7, zoom: 1.6 };
      next.rows[6].color = palette[2];
      next.rows[7].slider = { min: 0, max: 50, step: 1 };
      next.rows[8].color = palette[3];
    }),
    example('approx-demo', 'Аппроксимация синуса', ['f = sin(x)', 'p = approx(f; -pi; pi)', '-pi ≤ x ≤ pi'], next => {
      next.camera.zoom = 1.6;
      next.rows[1].lineType = 'dashed';
    }),
  ],
};
