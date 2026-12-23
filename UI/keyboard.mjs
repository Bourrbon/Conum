import { icon } from 'icons';

// Buttons change the same text selection as the physical keyboard.
export function setupKeyboard(resolveField, nextRow) {
  const keys = document.querySelector('#keys');
  const toggle = document.querySelector('#toggle-keys');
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
  function press(key) {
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
    } else if (['sin','cos','tan','ln','gamma','√','('].includes(key)) {
      const prefix = key === '(' ? '' : key === '√' ? 'sqrt' : key;
      insert = prefix + '(' + selected + ')';
      jump = selected ? 0 : 1;
    } else if (key === ')' && input.value[a] === ')' && a === b) {
      input.setSelectionRange(a + 1, a + 1);
      return;
    } else if (key === 'x²' || key === 'xⁿ' || key === '!') {
      if (selected) insert = '(' + selected + ')' + insert;
      else if (/(^|[=+*/^(;-])\s*$/.test(input.value.slice(0,a))) insert = axis + insert;
    }
    if (input.value.length + insert.length - b + a > input.maxLength) return;
    input.setRangeText(insert, a, b, 'end');
    input.setSelectionRange(a + insert.length - jump, a + insert.length - jump);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  for (const button of document.querySelectorAll('.keyboard-bar [data-key]')) {
    button.onmousedown = e => e.preventDefault();
    button.onclick = () => press(button.dataset.key);
  }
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
    button.onclick = () => press(['b','c','x','y'].includes(key) ? button.textContent : key);
    keys.append(button);
  }
  function toggleKeys(show) {
    keys.hidden = !show;
    toggle.setAttribute('aria-expanded', show);
    const active = document.querySelector('.rhs input:focus');
    active?.scrollIntoView({ block: 'nearest' });
  }
  toggle.onclick = () => toggleKeys(keys.hidden);
  toggleKeys(window.innerHeight >= 640);
  return mode => {
    const complex = mode === 'complex';
    axis = complex ? 'z' : 'x';
    const symbols = { b: complex ? 'i' : 'b', c: complex ? 'f' : mode === '3d' ? 'z' : 'c',
      y: complex ? 'w' : 'y', x: axis, 'x²': axis+'²', 'xⁿ': axis+'ⁿ' };
    for (const [key,label] of Object.entries(symbols))
      keys.children[names.indexOf(key)].querySelector('i').textContent = label;
  };
}
