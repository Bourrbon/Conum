import { icon } from 'icons';
import { isVariadic, trigNames } from 'expression';

// Buttons change the same text selection as the physical keyboard.
export function setupKeyboard(resolveField, nextRow, addOperation) {
  const keys = document.querySelector('#keys');
  const toggle = document.querySelector('#toggle-keys');
  const higher = document.querySelector('#add-higher');
  higher.onmousedown = e => e.preventDefault();
  higher.onclick = () => addOperation(higher.id);
  const switchLayout = document.querySelector('#toggle-trig');
  let axis = 'x';
  const labels = {
    backspace: 'Стереть', left: 'Влево', right: 'Вправо', enter: 'Новая строка', 'aₙ': 'Нижний индекс',
    'x²': 'Квадрат', 'xⁿ': 'Степень', '√': 'Квадратный корень',
  };
  const names = [
    'a', 'b', 'c', 'aₙ', 'y', '=',
    'x', 'x²', 'xⁿ', '√', 'π', 'backspace',
    'sin', 'cos', '7', '8', '9', '÷',
    'tan', 'ln', '4', '5', '6', '×',
    '(', ')', '1', '2', '3', '−',
    'left', 'right', '0', '.', '+', 'enter',
  ];
  function press(key, wrap = false) {
    const input = resolveField();
    if (!input) return;
    input.focus();
    let a = input.selectionStart, b = input.selectionEnd;
    if (key === 'enter') { nextRow(input); return; }
    if (key === 'left' || key === 'right') {
      const i = key === 'left' ? (a === b ? Math.max(0, a-1) : a) : (a === b ? b+1 : b);
      input.setSelectionRange(i, i);
      return;
    }
    const selected = input.value.slice(a, b);
    let insert = ({ 'x²': '^2', 'xⁿ': '^', 'aₙ': '_', '×': '*', '−': '-', '÷': '/' })[key] ?? key;
    let jump = 0;
    if (key === 'backspace') {
      if (a === b) {
        if (input.value[a-1] === '(' && input.value[a] === ')') b++;
        a = Math.max(0, a-1);
      }
      insert = '';
    } else if (isVariadic(key)) {
      insert = key + '(' + selected + (selected ? '; ' : '') + ')';
      jump = 1;
    } else if (wrap || ['sin','cos','tan','ln','gamma','√','(','conj','re','im','arg','abs'].includes(key)) {
      const prefix = key === '(' ? '' : key === '√' ? 'sqrt' : key;
      insert = prefix + '(' + selected + ')';
      jump = selected ? 0 : 1;
    } else if (key === ')' && input.value[a] === ')' && a === b) {
      input.setSelectionRange(a + 1, a + 1);
      return;
    } else if (key === 'x²' || key === 'xⁿ' || key === '!') {
      if (selected) insert = '(' + selected + ')' + insert;
      else if (/(^|[=+*/^(;,-])\s*$/.test(input.value.slice(0,a))) insert = axis + insert;
    }
    if (input.value.length + insert.length - b + a > input.maxLength) return;
    input.setRangeText(insert, a, b, 'end');
    input.setSelectionRange(a + insert.length - jump, a + insert.length - jump);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  for (const button of keys.querySelectorAll('button')) {
    button.className = 'fn math';
    button.onmousedown = e => e.preventDefault();
    button.onclick = () => button.dataset.key ? press(button.dataset.key) : addOperation(button.id);
  }
  const symbols = new Map();
  for (const [i, key] of names.entries()) {
    const button = document.createElement('button');
    if (['left','right','enter','backspace'].includes(key)) button.innerHTML = icon(key);
    else if (key.startsWith('x') || i < 5) button.innerHTML = '<i>' + key + '</i>';
    else button.textContent = key;
    if (labels[key]) button.setAttribute('aria-label', labels[key]);
    if (i < 12 || (i % 6 < 2)) button.className = 'fn';
    if (i < 12 || key === '(' || key === ')') button.classList.add('math');
    if ('÷×−+='.includes(key)) button.className = 'op';
    if (key === 'enter') button.className = 'enter-key';
    button.onmousedown = e => e.preventDefault();
    if (key === 'c') button.id = 'key-c';
    if (button.firstElementChild?.localName === 'i') symbols.set(key, button.firstElementChild);
    button.onclick = () => press(['b','c','x','y'].includes(key) ? button.textContent : key);
    keys.append(button);
  }
  const trig = document.createElement('div');
  trig.id = 'trig-keys';
  trig.hidden = true;
  for (const base of trigNames) {
    for (const name of [base, 'a'+base, base+'h', 'a'+base+'h']) {
      const button = document.createElement('button');
      button.textContent = name;
      button.onmousedown = e => e.preventDefault();
      button.onclick = () => {
        setTrig(false);
        press(name, true);
      };
      trig.append(button);
    }
  }
  keys.append(trig);
  function setTrig(show) {
    trig.hidden = !show;
    switchLayout.textContent = show ? '123 · Основная' : 'Тригонометрия';
    keys.scrollTop = 0;
  }
  switchLayout.onmousedown = e => e.preventDefault();
  switchLayout.onclick = () => setTrig(trig.hidden);
  function toggleKeys(show) {
    keys.hidden = !show;
    higher.hidden = switchLayout.hidden = !show;
    setTrig(false);
    toggle.setAttribute('aria-expanded', show);
    // Keep the system keyboard out of the way, including for newly added rows.
    const template = document.querySelector('#row').content.querySelector('.rhs input');
    template.inputMode = show ? 'none' : 'text';
    for (const input of document.querySelectorAll('.rhs input')) input.inputMode = template.inputMode;
    const active = document.querySelector('.rhs input:focus');
    active?.scrollIntoView({ block: 'nearest' });
  }
  toggle.onmousedown = e => e.preventDefault();
  toggle.onclick = () => toggleKeys(keys.hidden);
  function setMode(mode) {
    const complex = mode === 'complex';
    keys.querySelector('#real-keys').hidden = complex;
    keys.querySelector('#complex-keys').hidden = !complex;
    axis = complex ? 'z' : 'x';
    const labels = { b: complex ? 'i' : 'b', c: complex ? 'f' : mode === '3d' ? 'z' : 'c',
      y: complex ? 'w' : 'y', x: axis, 'x²': axis+'²', 'xⁿ': axis+'ⁿ' };
    for (const [key,label] of Object.entries(labels)) symbols.get(key).textContent = label;
    higher.textContent = 'dⁿ/d' + axis + 'ⁿ';
    keys.querySelector('#add-derivative').textContent = 'd/d' + axis;
  }
  return { setMode, hide: () => toggleKeys(false) };
}
