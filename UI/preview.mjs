// Only numeric coordinates from the kernel enter the SVG. The preview
// works in the quadrature coordinate (u on a segment or a mapped ray).
const number = n => String(+n.toPrecision(5)).replaceAll('-', '−');
const methods = {
  midpoint: 'Средние прямоугольники',
  trapezoid: 'Трапеции',
  simpson: 'Параболы Симпсона',
  kronrod: 'Узлы Гаусса (●) и дополнительные узлы Кронрода (○)',
};

export function diagram(data, method) {
  const { a,b,count,first,last,curve,pieces } = data;
  const adaptive = method === 'kronrod', simpson = method === 'simpson';
  const size = adaptive ? 15 : simpson ? 3 : method === 'midpoint' ? 1 : 2;
  const length = (last-first)/(simpson ? 2 : 1);
  const lo = adaptive ? a : pieces[0], hi = adaptive ? b : pieces[(length-1)*32+1];
  if (!(hi > lo)) return '';
  let low = 0, high = 0;
  function include(y) {
    if (Number.isFinite(y)) { low = Math.min(low,y); high = Math.max(high,y); }
  }
  curve.forEach(include);
  for (let i=0; i<length*32; i+=32)
    for (let j=0; j<size; j++) include(pieces[i+3+2*j]);
  const norm = Math.max(-low,high) || 1;
  const x = t => +(12+276*((t-lo)/(hi-lo))).toFixed(2);
  const y = v => +(122-104*((v/norm-low/norm)/((high/norm-low/norm)||1))).toFixed(2);
  const zero = y(0);
  let line = '', area = '', dots = '', edges = '', connected = false;
  for (let i=0; i<curve.length; ++i) {
    const v = curve[i];
    if (!Number.isFinite(v)) { connected = false; continue; }
    line += (connected ? 'L' : 'M') + (12+276*i/(curve.length-1)).toFixed(2) + ' ' + y(v);
    connected = true;
  }
  for (let i=0; i<length*32; i+=32) {
    const left = x(pieces[i]), right = x(pieces[i+1]);
    const points = [];
    for (let j=0; j<size; ++j) {
      const px = x(pieces[i+2+2*j]), py = y(pieces[i+3+2*j]);
      points.push([px,py]);
      if (length <= 48 || adaptive) {
        const hollow = adaptive && !(j%2);
        dots += '<circle cx="'+px+'" cy="'+py+'" r="'+(adaptive ? 1.65 : 2.2)+'" fill="'+
          (hollow ? 'var(--surface)' : 'var(--accent)')+'"/>';
      }
    }
    area += 'M'+left+' '+zero;
    if (adaptive) {
      edges += 'M'+left+' 13V126M'+right+' 13V126';
      for (const [px,py] of points) area += 'L'+px+' '+py;
    } else {
      area += 'V'+points[0][1];
      if (size === 1) area += 'H'+right;
      if (size === 2) area += 'L'+right+' '+points[1][1];
      if (simpson) {
        // A quadratic Bézier through the actual midpoint, not just
        // controlled by it.
        const cy = 2*points[1][1]-(points[0][1]+points[2][1])/2;
        area += 'Q'+points[1][0]+' '+cy+' '+right+' '+points[2][1];
      }
    }
    area += 'V'+zero+'Z';
  }
  const weight = adaptive ? 0 : length > 48 ? .45 : 1;
  return '<svg viewBox="0 0 300 148" role="img" aria-label="'+methods[method]+'">'+
    '<path d="M12 '+zero+'H288" stroke="var(--subtle)"/>'+
    '<path d="'+edges+'" stroke="var(--subtle)" stroke-dasharray="3 3"/>'+
    '<g stroke="var(--accent)"><path d="'+area+'" fill="var(--accent)" fill-opacity=".16" stroke-width="'+weight+'"/>'+
    '<path d="'+line+'" fill="none" stroke="currentColor" stroke-width="1.7"/>'+dots+'</g>'+
    '<g font-size="12" fill="currentColor"><text x="12" y="142">'+number(lo)+'</text>'+
    '<text x="288" y="142" text-anchor="end">'+number(hi)+'</text>'+
    '<text x="12" y="11">'+number(high)+'</text>'+
    (low < 0 ? '<text x="150" y="142" text-anchor="middle">min '+number(low)+'</text>' : '')+
    '</g></svg>';
}

export function setupPreview(host, kernel) {
  const summary = host.querySelector('summary'), slice = host.querySelector('.slice');
  const graph = host.querySelector('.diagram'), caption = host.querySelector('.caption');
  const range = host.querySelector('input[type=range]');
  let timing, method, fields;
  function draw() {
    summary.textContent = host.open ? 'Скрыть разбиение' : 'Показать разбиение';
    if (!host.open || !timing?.code) return;
    const { code, complex, parameters = [] } = timing;
    const options = { complex, offset: +range.value };
    for (const input of slice.querySelectorAll('input,select'))
      options[input.name] = Number(input.value.replace(',', '.'));
    graph.replaceChildren();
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
      caption.textContent = 'Не удалось построить разбиение для этой формулы.';
      return;
    }
    if (!data) {
      caption.textContent = 'Нет разбиения. Проверьте точку, пределы и сходимость интеграла.';
      return;
    }
    const { count,first,last,direction,origin,shifted } = data;
    graph.innerHTML = diagram(data,method);
    const notes = [methods[method]];
    if (last-first < count) {
      range.hidden = false;
      range.step = method === 'simpson' ? 2 : 1;
      range.max = count-(last-first);
      range.value = first;
      notes.push('Участок '+(first+1)+'–'+last+' из '+count);
    } else notes.push('Интервалов '+count);
    if (direction) notes.push('После замены '+number(origin)+(direction > 0 ? ' + ' : ' − ')+'((1−u)/u)² с весом');
    else if (complex) notes.push('Параметр u вдоль отрезка, с учётом его направления и длины');
    if (shifted) notes.push('После двукратного интегрирования по частям');
    caption.textContent = notes.join(' · ');
  }
  host.ontoggle = draw;
  host.oninput = draw;
  return (next, rule) => {
    timing = next;
    if (method !== rule) range.value = 0;
    method = rule;
    host.hidden = !timing?.code;
    if (host.hidden) return;
    const { complex, code, parameters = [] } = timing;
    const ops = new Set(code.filter((_,i) => i%2 === 0));
    const axes = complex ? (ops.has(36) ? ['Re z','Im z'] : []) :
      [1,28,36].map((op,i) => ops.has(op) ? 'xyz'[i] : '');
    const whole = code.includes(Infinity) && code.includes(-Infinity);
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
  };
}
