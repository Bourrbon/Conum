import { tr } from '../i18n.mjs';
import { icon } from 'icons';
import { isVariadic, normalize, trigNames } from 'expression';
import { linearCalls } from 'linear';

// Buttons change the same text selection as the physical keyboard.
export function setupKeyboard(resolveField, nextRow, addOperation, isVector) {
  const keys = document.querySelector('#keys');
  const toggle = document.querySelector('#toggle-keys');
  const higher = document.querySelector('#add-higher');
  higher.onmousedown = e => e.preventDefault();
  higher.onclick = () => addOperation(higher.id);
  const switchLayout = document.querySelector('#toggle-trig');
  let axis = 'x';
  const labels = {
    backspace: 'key.erase', left: 'key.left', right: 'key.right', enter: 'key.enter', 'aₙ': 'key.subscript',
    'x²': 'key.square', 'xⁿ': 'key.power', '√': 'key.sqrt',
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
    const condition = document.querySelector('.conditions input[type=text]:focus');
    const input = condition ?? resolveField();
    if (!input) return;
    input.focus();
    if (condition && key === 'enter') { input.blur(); return; }
    let a = input.selectionStart, b = input.selectionEnd;
    if (key === 'enter') { nextRow(input); return; }
    if (key === 'left' || key === 'right') {
      const i = key === 'left' ? (a === b ? Math.max(0, a-1) : a) : (a === b ? b+1 : b);
      input.setSelectionRange(i, i);
      return;
    }
    const selected = input.value.slice(a, b);
    let insert = ({ 'x²': '^2', 'xⁿ': '^', 'aₙ': '_', '×': '*', '−': '-', '÷': '/' })[key] ?? key;
    let jump = 0, select = 0;
    if (key === 'backspace') {
      if (a === b) {
        if (['()', '{}'].includes(input.value.slice(a-1,a+1))) b++;
        a = Math.max(0, a-1);
      }
      insert = '';
    } else if (key === '{}') {
      insert = '{' + selected + '}';
      jump = selected ? 0 : 1;
    } else if (key === '2×2' || key === '3×3') {
      insert = key === '2×2' ? '{{1, 0}, {0, 1}}' : '{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}';
      jump = insert.length - 2;
      select = 1;
    } else if (['dot','cross','solve'].includes(key)) {
      insert = key + '(' + selected + '; )';
      jump = selected ? 1 : 3;
    } else if (isVariadic(key)) {
      const vector = isVector(normalize(selected)) || /^\s*\{.*\}\s*$/.test(selected);
      insert = key + '(' + selected + (selected && !vector ? '; ' : '') + ')';
      jump = vector ? 0 : 1;
    } else if (wrap || ['sin','cos','tan','ln','gamma','√','(','conj','re','im','arg','abs'].includes(key)) {
      const prefix = key === '(' ? '' : key === '√' ? 'sqrt' : key;
      insert = prefix + '(' + selected + ')';
      jump = selected ? 0 : 1;
    } else if (key === ')' && input.value[a] === ')' && a === b) {
      input.setSelectionRange(a + 1, a + 1);
      return;
    } else if (key === 'x²' || key === 'xⁿ' || key === '!') {
      if (selected) insert = '(' + selected + ')' + insert;
      else if (/(^|[=+*/^({;,-])\s*$/.test(input.value.slice(0,a))) insert = axis + insert;
    }
    if (input.value.length + insert.length - b + a > input.maxLength) return;
    input.setRangeText(insert, a, b, 'end');
    input.setSelectionRange(a + insert.length - jump, a + insert.length - jump + select);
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
  const linear = document.createElement('div');
  linear.id = 'linear-keys';
  linear.hidden = true;
  for (const key of ['2×2','3×3','m×n','{}','A','B','v','u',...linearCalls,'exp',';','key.back']) {
    const button = document.createElement('button');
    button.textContent = key;
    if (key === 'm×n') {
      button.id = 'create-matrix';
      button.title = 'key.matrix';
      button.setAttribute('aria-haspopup', 'dialog');
    }
    if (key === 'solve') button.title = 'key.solve';
    if (key === 'exp') button.title = 'key.exp';
    button.onmousedown = e => e.preventDefault();
    button.onclick = () => {
      linear.hidden = true;
      if (key === 'm×n') addOperation(button.id);
      else if (key !== 'key.back') press(key, key === 'exp' || linearCalls.includes(key));
    };
    linear.append(button);
  }
  keys.append(linear);
  document.querySelector('#toggle-linear').onclick = () => {
    linear.hidden = false;
    keys.scrollTop = 0;
  };
  function updateLayoutLabel() {
    switchLayout.textContent = trig.hidden ? tr('ui.trig') : tr('key.basic');
  }
  function setTrig(show) {
    linear.hidden = true;
    trig.hidden = !show;
    updateLayoutLabel();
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
    for (const input of document.querySelectorAll('.conditions input[type=text]')) input.inputMode = template.inputMode;
    const active = document.querySelector('.rhs input:focus, .conditions input[type=text]:focus');
    active?.scrollIntoView({ block: 'nearest' });
  }
  toggle.onmousedown = e => e.preventDefault();
  toggle.onclick = () => toggleKeys(keys.hidden);
  function setMode(mode) {
    updateLayoutLabel();
    linear.hidden = true;
    const complex = mode === 'complex';
    keys.querySelector('#real-keys').hidden = complex;
    keys.querySelector('#equation-keys').hidden = complex;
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
