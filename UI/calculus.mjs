import { defaultIntegral, finiteValue, gaussianRule } from 'expression';
import { icon } from 'icons';
import { setupPreview } from 'preview';

const duration = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 2 });
function timeText(ms) {
  if (!ms) return 'Меньше шага таймера';
  return '≈ ' + (ms < 1 ? duration.format(ms * 1000) + ' мкс' : duration.format(ms) + ' мс');
}

export function setupCalculus(remember, refresh, kernel, plot) {
  const preview = setupPreview(document.querySelector('#quadrature'), kernel, plot);
  const caches = new WeakMap();
  function options(row) {
    if (!caches.has(row)) caches.set(row, []);
    return { integrals: row.integrals, cache: caches.get(row) };
  }
  function control(row, index) {
    const el = document.querySelector('#integral').content.firstElementChild.cloneNode(true);
    el.preview = preview.bind(el.querySelector('.show-quadrature'));
    const select = el.querySelector('select'), input = el.querySelector('input');
    function change(key, value) {
      remember(key === 'method' ? undefined : input);
      row.integrals ??= [];
      row.integrals[index] = { ...defaultIntegral, ...row.integrals[index], [key]: value };
      refresh();
    }
    select.onchange = () => change('method', select.value);
    input.oninput = () => change(select.value === 'kronrod' ? 'tolerance' : 'intervals', input.value);
    input.onkeydown = event => {
      if (event.key === 'Enter' || event.key === 'Escape') input.blur();
    };
    return el;
  }
  function sync(row, el, result) {
    const host = el.querySelector('.integrals'), times = el.querySelector('.timings');
    const count = result.timings?.length ?? 0;
    const graph = (result.variableIntegral || result.hasSum) && row.visible;
    host.hidden = !count;
    el.classList.toggle('calculus', !!count || !!graph || !!result.total);
    if (host.children.length !== count) {
      host.replaceChildren(...Array.from({ length: count }, (_, i) => control(row, i)));
    }
    times.replaceChildren();
    for (let i = 0; i < count; ++i) {
      const { method, intervals, tolerance } = row.integrals?.[i] ?? defaultIntegral;
      const adaptive = method === 'kronrod', gaussian = gaussianRule(method);
      const panel = host.children[i];
      const select = panel.querySelector('select'), input = panel.querySelector('input');
      select.value = method;
      select.title = select.selectedOptions[0].textContent;
      select.setAttribute('aria-label', 'Метод интегрирования' + (count > 1 ? ' №' + (i+1) : ''));
      panel.querySelector('span').textContent = adaptive ? 'ε' : 'N';
      input.setAttribute('aria-label', adaptive ? 'Допуск' : gaussian ? 'Число узлов' : 'Число разбиений');
      input.inputMode = adaptive ? 'text' : 'numeric';
      input.parentElement.title = adaptive ? 'Допуск от 1e-12 до 0,1' :
        gaussian ? 'Число узлов от 1 до 128' : 'Число разбиений от 1 до 100 000' + (method === 'simpson' ? ', только чётные' : '');
      const value = adaptive ? tolerance : intervals;
      if (input.value !== value) input.value = value;
      panel.preview(result.timings[i], method);
    }
    function showTime(timing, index, prefix) {
      if (!finiteValue(timing?.value)) return;
      const button = document.createElement('button');
      const label = prefix + timeText(timing.ms);
      button.title = (timing.count === 1 ? 'Один расчёт' : 'Среднее время. Число запусков — ' + timing.count) +
        '. Нажмите, чтобы повторить замер';
      button.setAttribute('aria-label', 'Время интегрирования ' + label + '. Повторить замер');
      button.innerHTML = icon('repeat');
      button.append(label);
      const position = times.childElementCount;
      button.onclick = () => {
        delete caches.get(row)[index];
        refresh();
        times.children[position]?.focus({ preventScroll: true });
      };
      times.append(button);
    }
    result.timings?.forEach((t, i) => showTime(t, i, count > 1 ? '∫' + (i + 1) + ' ' : ''));
    if (result.total) showTime(result.total, 'total', 'Вся строка ');
    if (graph) {
      const graphTime = document.createElement('span');
      times.append(graphTime);
      const error = el.querySelector(':scope > .error');
      result.report = (ms, message, count) => {
        const average = result.hasSum ? (count ? ' · Интегралов ' + count : '') :
          count && ms ? ' · ' + timeText(ms / count) + ' за интеграл' : '';
        graphTime.textContent = message ? '' : 'Расчёт графика ' + timeText(ms) + average;
        graphTime.title = 'Время расчёта всех точек без отрисовки. Число интегралов — ' + count;
        error.hidden = !message;
        if (message) error.textContent = message;
      };
    }
    times.hidden = !times.childElementCount;
  }
  return { options, sync, preview };
}
