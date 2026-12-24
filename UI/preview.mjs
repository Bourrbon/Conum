import { gaussianRule } from 'expression';

const number = n => String(+n.toPrecision(5)).replaceAll('-', '−');
const methods = {
  midpoint: 'Средние прямоугольники',
  trapezoid: 'Трапеции',
  simpson: 'Параболы Симпсона',
  hermite: 'Гаусс — Эрмит',
  laguerre: 'Гаусс — Лагерр',
  kronrod: 'Узлы Гаусса (●) и дополнительные узлы Кронрода (○)',
};

// Keep geometry in quadrature coordinates. The plot supplies the same
// projection for the grid, curves, pointer and PNG.
export function diagram(data, method) {
  const { coordinates, curve, pieces, first, last } = data;
  const gaussian = gaussianRule(method), adaptive = method === 'kronrod';
  const size = adaptive ? 15 : method === 'simpson' ? 3 : method === 'trapezoid' ? 2 : 1;
  const count = (last-first)/(method === 'simpson' ? 2 : 1);
  const panels = [], nodes = [];
  let low = 0, high = 0;
  function include(y) {
    if (Number.isFinite(y)) { low = Math.min(low,y); high = Math.max(high,y); }
  }
  curve.forEach(include);
  for (let i=0; i<count*32; i+=32) {
    const points = [];
    for (let j=0; j<size; ++j) {
      const x = pieces[i+2+2*j], y = pieces[i+3+2*j];
      include(y);
      const point = { x, y, hollow: adaptive && !(j%2) };
      if (gaussian) point.weight = pieces[i+4];
      points.push(point);
      nodes.push(point);
    }
    if (!gaussian) panels.push({ left: pieces[i], right: pieces[i+1], points });
  }
  let lo = coordinates[0], hi = coordinates.at(-1);
  // A high-order Laguerre rule can extend hundreds of units past the
  // visible part of exp(-x). Start near the signal, keep all nodes zoomable.
  if (gaussian && high > low) {
    const threshold = Math.max(high,-low)*.001;
    let left = Infinity, right = -Infinity;
    function significant(x,y) {
      if (Number.isFinite(y) && Math.abs(y) >= threshold) {
        left = Math.min(left,x);
        right = Math.max(right,x);
      }
    }
    curve.forEach((y,i) => significant(coordinates[i],y));
    nodes.forEach(p => significant(p.x,p.y));
    if (right > left) {
      const pad = (right-left)*.1;
      lo = Math.max(lo,left-pad);
      hi = Math.min(hi,right+pad);
    }
  }
  return { coordinates, curve, nodes, panels, gaussian, adaptive, lo, hi, low, high };
}

export function drawNode(ctx, px, py, radius = 3.2) {
  ctx.beginPath();
  ctx.arc(px,py,radius,0,2*Math.PI);
  ctx.fill();
  ctx.stroke();
}

export function drawDiagram(ctx, v, graph, colors) {
  const { coordinates, curve, nodes, panels, adaptive, gaussian } = graph;
  const x = t => v.ox + v.sx*t, y = t => v.oy - v.sy*t;
  const zero = y(0);
  ctx.save();
  ctx.setTransform(v.dpr,0,0,v.dpr,0,0);
  ctx.fillStyle = ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (const {left,right,points} of panels) {
    if (x(right)<0 || x(left)>v.width) continue;
    ctx.moveTo(x(left),zero);
    if (adaptive) {
      for (const p of points) ctx.lineTo(x(p.x),y(p.y));
      ctx.lineTo(x(right),zero);
    } else {
      const [a,b,c] = points;
      ctx.lineTo(x(left),y(a.y));
      if (c) ctx.quadraticCurveTo(x(b.x),y(2*b.y-(a.y+c.y)/2),x(right),y(c.y));
      else ctx.lineTo(x(right),y((b ?? a).y));
      ctx.lineTo(x(right),zero);
    }
    ctx.closePath();
  }
  ctx.globalAlpha = .17;
  ctx.fill();
  if (adaptive || gaussian) {
    ctx.beginPath();
    if (adaptive) {
      ctx.setLineDash([4,4]);
      for (const panel of panels) for (const t of [panel.left,panel.right]) {
        ctx.moveTo(x(t),0);
        ctx.lineTo(x(t),v.height);
      }
    } else for (const p of nodes) {
      ctx.moveTo(x(p.x),zero);
      ctx.lineTo(x(p.x),y(p.y));
    }
  }
  ctx.globalAlpha = .68;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = colors.label;
  ctx.beginPath();
  let connected = false;
  curve.forEach((value,i) => {
    const px = x(coordinates[i]), py = y(value);
    if (!Number.isFinite(py) || !Number.isFinite(px)) { connected = false; return; }
    if (connected) ctx.lineTo(px,py);
    else ctx.moveTo(px,py);
    connected = true;
  });
  ctx.stroke();
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 1.6;
  for (const p of nodes) {
    const px = x(p.x), py = y(p.y);
    if (!(px>=-5 && px<=v.width+5 && py>=-5 && py<=v.height+5)) continue;
    ctx.fillStyle = p.hollow ? colors.background : colors.accent;
    drawNode(ctx,px,py,adaptive || panels.length > 48 ? 2 : 3.2);
  }
  ctx.restore();
}

export function setupPreview(host, kernel, plot) {
  const slice = host.querySelector('.slice'), caption = host.querySelector('.caption');
  const range = host.querySelector('input[type=range]');
  let active, fields;
  function toggle(button, shown) {
    button.setAttribute('aria-pressed', shown);
    button.textContent = shown ? 'Скрыть разбиение' : 'Показать разбиение';
  }
  function close() {
    if (!active) return;
    toggle(active.button,false);
    active = fields = undefined;
    host.hidden = true;
    plot.setPreview();
  }
  host.querySelector('button').onclick = close;
  function draw() {
    const { timing, method } = active;
    const { code, complex, parameters = [] } = timing;
    const options = { complex, offset: +range.value };
    for (const input of slice.querySelectorAll('input,select'))
      options[input.name] = input.value.trim() ? Number(input.value.replace(',', '.').replace('−','-')) : NaN;
    range.hidden = true;
    let data;
    try {
      const sample = parameters.length ? code.slice() : code;
      parameters.forEach(([,positions],i) => {
        for (const pos of positions) {
          sample[pos] = 0;
          sample[pos+1] = options['p'+i];
        }
      });
      if (Object.values(options).every(v => typeof v !== 'number' || Number.isFinite(v)))
        data = kernel.preview(sample, options);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      plot.setPreview();
      caption.textContent = 'Не удалось построить разбиение для этой формулы.';
      return;
    }
    if (!data) {
      plot.setPreview();
      caption.textContent = 'Нет разбиения. Проверьте точку, пределы и сходимость интеграла.';
      return;
    }
    const { count,first,last,direction,origin,shifted } = data;
    const graph = diagram(data,method);
    graph.mapped = !!direction || (complex && !gaussianRule(method));
    plot.setPreview(graph);
    const notes = [methods[method]];
    if (last-first < count) {
      range.hidden = false;
      range.step = method === 'simpson' ? 2 : 1;
      range.max = count-(last-first);
      range.value = first;
      notes.push('Участок '+(first+1)+'–'+last+' из '+count);
    } else notes.push((graph.gaussian ? 'Узлов ' : 'Интервалов ')+count);
    if (graph.gaussian) notes.push('Коэффициент при наведении на узел');
    if (direction) notes.push('После замены '+number(origin)+(direction > 0 ? ' + ' : ' − ')+'((1−u)/u)² с весом');
    else if (complex && !graph.gaussian) notes.push('Параметр u вдоль отрезка, с учётом его направления и длины');
    if (shifted) notes.push('После двукратного интегрирования по частям');
    caption.textContent = notes.join(' · ');
  }
  host.oninput = draw;
  function sync() {
    const { timing, method } = active;
    const { complex, code, parameters = [] } = timing;
    const ops = new Set(code.filter((_,i) => i%2 === 0));
    const axes = complex ? (ops.has(36) || ops.has(1) || ops.has(28) ? ['Re z','Im z'] : []) :
      [1,28,36].map((op,i) => ops.has(op) ? 'xyz'[i] : '');
    const whole = !gaussianRule(method) && code.includes(Infinity) && code.includes(-Infinity);
    const key = [complex,whole,...axes,...parameters.map(([name]) => name)].join();
    if (key !== fields) {
      fields = key;
      slice.replaceChildren();
      function field(name,id,value) {
        if (!name) return;
        const label = document.createElement('label'), input = document.createElement('input');
        input.name = id;
        input.value = value;
        input.inputMode = 'decimal';
        label.append(name, input);
        slice.append(label);
      }
      axes.forEach((name,i) => field(name,'xyz'[i],complex && i === 1 ? '0' : '1'));
      parameters.forEach(([name],i) => field(name,'p'+i,'1'));
      function choice(name,title,labels) {
        const select = document.createElement('select');
        select.name = name;
        select.setAttribute('aria-label', title);
        labels.forEach((label,i) => select.add(new Option(label,i)));
        slice.append(select);
      }
      if (complex) choice('imaginary','Компонента интеграла',['Re','Im']);
      if (whole) choice('second','Луч',['−∞ … 0','0 … +∞']);
    }
    draw();
  }
  return {
    close,
    prune() { if (active && !active.button.isConnected) close(); },
    bind(button) {
      const item = { button };
      button.onclick = () => {
        if (active === item) return close();
        close();
        active = item;
        toggle(button,true);
        host.hidden = false;
        range.value = 0;
        sync();
      };
      return (timing,method) => {
        button.hidden = !timing?.code;
        if (active === item && button.hidden) close();
        if (active === item && item.method !== method) range.value = 0;
        Object.assign(item,{ timing, method });
        if (active === item) sync();
      };
    },
  };
}
