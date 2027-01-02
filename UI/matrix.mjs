import { tr } from '../i18n.mjs';
import { matrixEntry, checkExpressionSize, tokenLimit } from 'expression';

export function openMatrix(dialog, input, spatial, insert) {
  const form = document.querySelector('#matrix-form');
  const grid = form.querySelector('#matrix-grid');
  const rows = form.querySelector('#matrix-rows');
  const columns = form.querySelector('#matrix-columns');
  const error = form.querySelector('#matrix-error');
  const size = document.createElement('sub');
  const cells = [];
  const start = input?.selectionStart ?? 0, end = input?.selectionEnd ?? 0;
  const before = input?.value.slice(0, start) ?? '';
  const after = input?.value.slice(end) ?? '';

  function options(select, count, value) {
    select.replaceChildren(...Array.from({ length: count }, (_, i) => new Option(i+1, i+1)));
    select.value = value;
  }
  function cell(i, j) {
    cells[i] ??= [];
    if (cells[i][j]) return cells[i][j];
    const field = document.createElement('input');
    field.placeholder = '0';
    field.spellcheck = false;
    field.autocapitalize = 'off';
    field.setAttribute('aria-label', tr('matrix.row') + (i+1) + tr('matrix.column') + (j+1));
    field.onkeydown = e => {
      if (e.isComposing || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      let next;
      if (e.key === 'ArrowUp') next = cells[i-1]?.[j];
      if (e.key === 'ArrowDown') next = cells[i+1]?.[j];
      if (e.key === 'ArrowLeft' && !field.selectionEnd) next = cells[i][j-1];
      if (e.key === 'ArrowRight' && field.selectionStart === field.value.length) next = cells[i][j+1];
      if (next?.isConnected) {
        e.preventDefault();
        next.focus();
        next.select();
      }
    };
    cells[i][j] = field;
    return field;
  }
  function resize(m, n) {
    // A literal with one token per cell takes 2m(n+1)+1 tokens including braces.
    const budget = Math.floor((tokenLimit-1)/2);
    options(rows, Math.floor(budget/(n+1)), m);
    options(columns, Math.floor(budget/m)-1, n);
    size.textContent = m + '×' + n;
    grid.style.setProperty('--columns', n);
    grid.replaceChildren(...Array.from({ length: m*n }, (_, k) => cell(Math.floor(k/n), k%n)));
    error.textContent = '';
  }
  rows.onchange = columns.onchange = () => resize(+rows.value, +columns.value);
  form.oninput = () => { error.textContent = ''; };
  form.onsubmit = e => {
    e.preventDefault();
    const lines = [];
    for (let i=0; i<+rows.value; i++) {
      const values = [];
      for (let j=0; j<+columns.value; j++) {
        const field = cells[i][j];
        try {
          values.push(matrixEntry(field.value, spatial));
        } catch (err) {
          error.textContent = field.getAttribute('aria-label') + '. ' + err.message;
          field.focus();
          return;
        }
      }
      lines.push('{' + values.join(',') + '}');
    }
    const text = '{' + lines.join(',') + '}';
    try {
      checkExpressionSize(before + text + after);
    } catch (err) {
      error.textContent = err.message + tr('matrix.sizeHint');
      return;
    }
    insert(text, start, end);
  };
  resize(3, 5);
  const name = before.match(/^\s*([a-z])\s*=\s*$/i)?.[1] ?? 'A';
  dialog(tr('matrix.title') + name, form.id);
  document.querySelector('#modal-heading').append(size);
  grid.parentElement.scrollTo(0, 0);
  cells[0][0].focus();
}
