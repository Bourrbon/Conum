import { schemes, spectralNodes } from 'differential';
import { conditionNumber } from 'expression';
import { createRange, createSliceRange } from 'sliders';

const prime = (symbol,i) => symbol+(i > 3 ? '⁽'+'⁰¹²³⁴⁵⁶⁷'[i]+'⁾' : '′'.repeat(i));
const titles = { ode:'ОДУ', transport:'Перенос', heat:'Диффузия', wave:'Волновое уравнение' };

// Rebuild only when the number or meaning of fields changes. Incomplete
// edits and errors must leave the input and its caret in place.
export function syncEquation(row, host, result, remember, refresh, sliders) {
  const info = result.equation;
  host.hidden = !info;
  if (!info) {
    host.replaceChildren();
    delete host.dataset.layout;
    return;
  }
  const { type, family, symbol, order, space, values, inflow, timeAxis:t } = info;
  const boundary = values.problem === 'boundary';
  const spectral = values.method === 'spectral';
  const layout = [type,family,symbol,order,space,boundary,result.spatial,t,spectral].join();
  function change(input, key, value) {
    remember(input.tagName === 'SELECT' ? undefined : input);
    const saved = row[type] ??= {};
    saved[key] = value;
    if (saved.sliders?.[key]) delete saved.sliders[key].factor;
    if (key === 'end') {
      delete saved.time;
    }
    refresh();
  }
  function line(className = '') {
    const el = document.createElement('div');
    el.className = 'integral '+className;
    host.append(el);
    return el;
  }
  function dropdown(parent, name, label, options) {
    const select = document.createElement('select');
    select.name = name;
    select.setAttribute('aria-label',label);
    for (const [value,text] of Object.entries(options)) select.add(new Option(text,value));
    select.onchange = () => change(select,name,select.value);
    parent.append(select);
    return select;
  }
  function conditionSlider(parent, field, title) {
    const name = field.name;
    const duration = name === 'end';
    const wrapper = document.createElement('div');
    wrapper.className = duration ? 'duration-control' : 'condition-control';
    wrapper.dataset.condition = name;
    const head = document.createElement('div');
    head.className = 'condition-head';
    const play = document.createElement('button');
    play.className = 'play';
    const factor = document.createElement('button');
    factor.className = 'condition-factor';
    factor.title = 'Множитель выражения. Нажмите, чтобы вернуть 1';
    factor.onclick = () => {
      control.stop();
      if (row[type]?.sliders?.[name]?.factor === undefined) return;
      remember();
      delete row[type].sliders[name].factor;
      refresh();
    };
    const track = document.createElement('div');
    parent.before(wrapper);
    wrapper.append(head,track);
    head.append(play,parent,factor);
    function set(value,{ min,max,step }) {
      const saved = row[type] ??= {};
      const settings = saved.sliders ??= {};
      const bounds = settings[name] = { min,max,step };
      if (factor.hidden) saved[name] = String(value);
      else bounds.factor = value;
      if (duration) delete saved.time;
      return true;
    }
    const control = createRange(track,{
      positive:duration, beforeEdit:() => control.stop(),
      change(value,bounds,edit) {
        remember(edit);
        set(value,bounds);
        refresh();
      },
    });
    Object.assign(control,{ row,play,name:title });
    sliders.bind(control,value => set(value,control.bounds));
    sliders.label(control);
    wrapper.control = control;
    field.onfocus = control.stop;
    wrapper.sync = (current,end) => {
      const bounds = current.sliders?.[name];
      const value = duration ? end : conditionNumber(current[name]);
      const empty = duration ? !end : !current[name].trim();
      factor.hidden = duration || empty || value !== undefined;
      const multiplier = bounds?.factor ?? 1;
      factor.textContent = '× '+String(multiplier).replace('-','−');
      play.disabled = control.range.disabled = empty;
      if (empty || wrapper.hidden) control.stop();
      control.sync((factor.hidden ? 'Слайдер · ' : 'Множитель · ')+title,
        empty ? (duration ? 1 : 0) : value ?? multiplier,bounds);
    };
  }
  function input(parent, name, label, title, condition = false) {
    const el = document.createElement('label');
    const caption = document.createElement('span');
    caption.textContent = label;
    const field = document.createElement('input');
    field.name = name;
    field.type = 'text';
    field.inputMode = document.querySelector('#keys').hidden ? 'text' : 'none';
    field.autocomplete = 'off';
    field.maxLength = 160;
    field.spellcheck = false;
    field.setAttribute('aria-label',title);
    if (condition) field.className = 'condition-value';
    el.title = title;
    field.oninput = () => change(field,field.name,field.value);
    field.onkeydown = e => {
      if (e.key === 'Enter' || e.key === 'Escape') field.blur();
    };
    el.append(caption,field);
    parent.append(el);
    if (condition || name === 'end') conditionSlider(parent,field,title);
    return field;
  }
  if (host.dataset.layout !== layout) {
    host.dataset.layout = layout;
    host.replaceChildren();
    const heading = line('scheme');
    const label = document.createElement('strong');
    label.textContent = type === 'ode' ? 'ОДУ · '+order+'-й порядок' :
      space === 4 ? 'УЧП · 4-й порядок по x' : space ? titles[family] : 'По '+t+' · '+order+'-й порядок';
    heading.append(label);
    dropdown(heading,'method','Схема решения',space === 4 ? schemes.fourth : schemes[family]);
    if (spectral && type === 'pde') {
      dropdown(line(),'nodes','Узлы Чебышёва по x',Object.fromEntries(spectralNodes.map(n => [n,'Узлов по x — '+n])));
    }
    if (type === 'ode' && order > 1)
      dropdown(line(),'problem','Тип условий',{ initial:'Начальные условия', boundary:spectral ? 'Краевые условия · коллокация' : 'Краевые условия · стрельба' });
    const domain = line('domain');
    input(domain,'a','a =','Левая граница отрезка');
    input(domain,'b','b =','Правая граница отрезка');
    if (type === 'ode') {
      if (!boundary) input(domain,'x0','x₀ =','Начальная точка');
      const targets = {};
      for (const edge of ['a','b']) for (let i=0; i<order; ++i)
        targets[edge+i] = prime(symbol,i)+'('+edge+')';
      for (let i=0; i<order; ++i) {
        const parent = line(boundary ? 'boundary' : '');
        if (boundary) {
          dropdown(parent,'target'+i,'Граничное условие '+(i+1),targets);
          input(parent,'boundary'+i,'=','Значение на границе '+(i+1),true);
        } else {
          const label = prime(symbol,i)+'(x₀)';
          input(parent,'initial'+i,label+' =','Начальное условие '+label,true);
        }
      }
    } else {
      input(line(),'end','T =','Конечное время');
      input(line(),'profile',symbol+'(x, 0) =','Начальный профиль по x',true);
      if (order === 2) input(line(),'velocity','∂'+symbol+'/∂'+t+' (x, 0) =','Начальная скорость по x',true);
      for (const side of space ? ['left','right'] : []) {
        const left = side === 'left';
        const edge = line('edge');
        edge.dataset.side = side;
        input(edge,side,symbol+'('+(left?'a':'b')+', '+t+') =',(left?'Левая':'Правая')+' граница по времени '+t,true);
        if (space === 4)
          input(line(),side+'2','∂²'+symbol+'/∂x² ('+(left?'a':'b')+', '+t+') =',
            'Вторая производная по x '+(left?'слева':'справа'),true);
      }
      if (!result.spatial) {
        const frame = line('time-slice');
        const field = input(frame,'time',t+' =','Время среза');
        frame.control = createSliceRange(frame,sliders,row,(value,edit) => {
          if (edit) remember(edit);
          (row.pde ??= {}).time = String(value);
          if (edit) refresh();
          return true;
        });
        field.onfocus = frame.control.stop;
        // Changing T resets t to the last frame. Only one can drive the 2D view.
        const duration = host.querySelector('.duration-control');
        frame.addEventListener('focusin',duration.control.stop);
        duration.addEventListener('focusin',frame.control.stop);
      }
      const help = document.createElement('small');
      help.textContent = result.spatial ? 'По второй оси — время '+t+', высота — '+symbol+'(x, '+t+')' :
        'Срез при 0 ≤ '+t+' ≤ T. В 3D видна вся поверхность.';
      host.append(help);
      if (family === 'heat' || space === 4) {
        const zero = document.createElement('small');
        zero.className = 'zero-solution';
        zero.textContent = 'Решение равно нулю. Попробуйте задать начальный профиль cos(pi*x/4) на отрезке [−2, 2].';
        host.append(zero);
      }
      const notice = document.createElement('small');
      notice.className = 'corner-mismatch';
      notice.textContent = 'При '+t+' = 0 условия на границе расходятся. В угловых точках взяты граничные значения.';
      host.append(notice);
      if (spectral) {
        const hint = document.createElement('small');
        hint.textContent = 'Для гладких профилей. При скачках возможны колебания. Сравните решение при разном числе узлов.';
        host.append(hint);
      }
    }
  }
  for (const el of host.querySelectorAll('.integral [name]')) {
    if (el.value !== values[el.name]) el.value = values[el.name];
    if (el.tagName === 'SELECT') el.title = el.selectedOptions[0]?.textContent ?? '';
  }
  for (const control of host.querySelectorAll('[data-condition]')) {
    const edge = control.querySelector('.edge');
    control.hidden = !!edge && family === 'transport' && edge.dataset.side !== inflow;
    control.sync(values,info.end);
  }
  const notice = host.querySelector('.corner-mismatch');
  if (notice) notice.hidden = !info.cornerMismatch;
  const zero = host.querySelector('.zero-solution');
  if (zero) zero.hidden = !info.zeroSolution;
  const frame = host.querySelector('.time-slice');
  frame?.control.sync('Время среза '+t,result.code?.time ?? 0,0,info.end ?? 1,!info.end);
}
