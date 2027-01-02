import { language, tr } from '../i18n.mjs';
import { approximationMethods, approximationSettings, defaultApproximation, defaultIntegral, finiteValue, gaussianRule } from 'expression';
import { icon } from 'icons';
import { setupPreview } from 'preview';
import { syncEquation } from 'equations';

const durations = new Map();
function timeText(ms) {
  if (!durations.has(language))
    durations.set(language, new Intl.NumberFormat(language, { maximumSignificantDigits: 2 }));
  const duration = durations.get(language);
  if (!ms) return tr('calc.belowResolution');
  return '≈ ' + (ms < 1 ? duration.format(ms * 1000) + tr('calc.microseconds') : duration.format(ms) + tr('calc.milliseconds'));
}

export function setupCalculus(remember, refresh, kernel, plot, sliders) {
  const preview = setupPreview(document.querySelector('#quadrature'), kernel, plot);
  const caches = new WeakMap();
  function options(row) {
    if (!caches.has(row)) caches.set(row, []);
    return { integrals: row.integrals, approximations: row.approximations,
      ode: row.ode, pde: row.pde, cache: caches.get(row) };
  }
  function approximationControl(row, index) {
    const el = document.querySelector('#approximation').content.firstElementChild.cloneNode(true);
    const field = name => el.querySelector('[name="'+name+'"]');
    const method = field('method'), degree = field('degree'), center = field('center'), denominator = field('denominator');
    for (const [id,spec] of Object.entries(approximationMethods)) method.add(new Option(tr(spec.name),id));
    for (let i=1; i<=8; ++i) denominator.add(new Option(String(i),String(i)));
    function change(next, edit) {
      remember(edit);
      row.approximations ??= [];
      row.approximations[index] = next;
      refresh();
    }
    const current = () => row.approximations?.[index] ?? defaultApproximation;
    method.onchange = () => change(approximationSettings(method.value));
    degree.onchange = () => change({ ...current(), degree: Number(degree.value) });
    denominator.onchange = () => change({ ...current(), denominator: Number(denominator.value) });
    center.oninput = () => change({ ...current(), center: center.value }, center);
    center.onkeydown = event => {
      if (event.key === 'Enter' || event.key === 'Escape') center.blur();
    };
    el.sync = (fit, multiple) => {
      const settings = current(), spec = approximationMethods[settings.method];
      const suffix = multiple ? ' №' + (index+1) : '';
      method.value = settings.method;
      method.title = tr(spec.name);
      method.setAttribute('aria-label',tr('ui.approxMethod')+suffix);
      if (degree.dataset.method !== settings.method) {
        degree.dataset.method = settings.method;
        degree.replaceChildren();
        for (let i=spec.min; i<=spec.max; ++i) degree.add(new Option(String(i),String(i)));
        el.querySelector('b').textContent = tr(spec.label);
      }
      degree.value = String(settings.degree);
      const label = settings.method === 'pade' ? tr('calc.numeratorDegree') :
        settings.method === 'spline' ? tr('calc.segments') : settings.method === 'fourier' ? tr('calc.harmonics') : tr('calc.polynomialDegree');
      degree.setAttribute('aria-label',label+suffix);
      denominator.parentElement.hidden = settings.method !== 'pade';
      denominator.setAttribute('aria-label',tr('ui.denominatorDegree')+suffix);
      denominator.value = String(settings.denominator ?? 4);
      center.parentElement.hidden = !spec.centered;
      center.setAttribute('aria-label',tr('ui.expansionCenter')+suffix);
      if (center.value !== (settings.center ?? '')) center.value = settings.center ?? '';
      center.placeholder = fit ? String(Number(fit.center.toPrecision(8))) : tr('ui.midpoint');
      const info = el.querySelector('small');
      info.hidden = !fit;
      info.textContent = !fit ? '' : Number.isFinite(fit.rms) ? tr('calc.rmse') + Number(fit.rms.toPrecision(4)) :
        tr('calc.invalidRmse');
    };
    return el;
  }
  function syncApproximations(row, host, fits = []) {
    host.hidden = !fits.length;
    if (host.children.length !== fits.length)
      host.replaceChildren(...Array.from({ length: fits.length }, (_,i) => approximationControl(row,i)));
    for (let i = 0; i < fits.length; ++i) host.children[i].sync(fits[i], fits.length > 1);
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
    syncEquation(row,el.querySelector('.conditions'),result,remember,refresh,sliders);
    syncApproximations(row, el.querySelector('.approximations'), result.fits);
    const host = el.querySelector('.integrals'), times = el.querySelector('.timings');
    const count = result.timings?.length ?? 0;
    const graph = (result.variableIntegral || result.hasSum) && row.visible;
    host.hidden = !count;
    el.classList.toggle('calculus', !!count || !!result.fits || !!graph || !!result.total);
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
      select.setAttribute('aria-label', tr('ui.integrationMethod') + (count > 1 ? ' №' + (i+1) : ''));
      panel.querySelector('span').textContent = adaptive ? 'ε' : 'N';
      input.setAttribute('aria-label', adaptive ? tr('calc.tolerance') : gaussian ? tr('calc.nodes') : tr('calc.intervals'));
      input.inputMode = adaptive ? 'text' : 'numeric';
      input.parentElement.title = adaptive ? tr('calc.toleranceRange') :
        gaussian ? tr('calc.nodeRange') : tr('calc.intervalRange') + (method === 'simpson' ? tr('calc.evenOnly') : '');
      const value = adaptive ? tolerance : intervals;
      if (input.value !== value) input.value = value;
      panel.preview(result.timings[i], method);
    }
    function showTime(timing, index, prefix) {
      if (!finiteValue(timing?.value)) return;
      const button = document.createElement('button');
      const label = prefix + timeText(timing.ms);
      button.title = (timing.count === 1 ? tr('calc.singleRun') : tr('calc.averageTime') + timing.count) +
        tr('calc.repeatHint');
      button.setAttribute('aria-label', tr('calc.integrationTime') + label + tr('calc.repeat'));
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
    if (result.total) showTime(result.total, 'total', tr('calc.total'));
    if (graph) {
      const graphTime = document.createElement('span');
      times.append(graphTime);
      const error = el.querySelector(':scope > .error');
      result.report = (ms, message, count) => {
        const average = result.hasSum ? (count ? tr('calc.integralCount') + count : '') :
          count && ms ? ' · ' + timeText(ms / count) + tr('calc.perIntegral') : '';
        graphTime.textContent = message ? '' : tr('calc.graphTime') + timeText(ms) + average;
        graphTime.title = tr('calc.graphTimeHint') + count;
        error.hidden = !message;
        if (message) error.textContent = message;
      };
    }
    times.hidden = !times.childElementCount;
  }
  return { options, sync, preview };
}
