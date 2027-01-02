import { hasMessage, language, setLanguage, tr } from '../i18n.mjs';

const locales = JSON.parse(document.querySelector('#locales').textContent);
const codes = Object.keys(locales);
const catalogs = new Map(), guides = new Map();

async function resource(code, type) {
  const inline = document.getElementById(type + '-' + code);
  if (inline) return JSON.parse(inline.textContent);
  const response = await fetch(locales[code][type]);
  if (!response.ok) throw Error(response.statusText);
  return type === 'messages' ? response.json() : response.text();
}

async function activate(code) {
  if (!catalogs.has(code)) {
    const catalog = await resource(code, 'messages');
    if (!catalog?.['ui.newGraph'] || !catalog['app.guide']) throw Error('Invalid language file');
    catalogs.set(code, catalog);
  }
  setLanguage(code, catalogs.get(code));
  document.documentElement.lang = code;
}

export async function initialLanguage() {
  let preferred = navigator.language.toLowerCase().split('-')[0];
  try {
    const saved = localStorage.getItem('conum.language');
    if (codes.includes(saved)) preferred = saved;
  }
  catch { /* Storage is optional. */ }
  const code = codes.includes(preferred) ? preferred : 'en';
  try { await activate(code); }
  catch { await activate(code === 'en' ? 'ru' : 'en'); }
}

export async function loadGuide() {
  const code = language;
  const host = document.querySelector('#guide-content');
  if (host.lang === code) return;
  host.lang = '';
  host.textContent = '…';
  try {
    if (!guides.has(code)) guides.set(code, resource(code, 'guide'));
    const content = await guides.get(code);
    if (language !== code) return;
    // Only the static guide shipped with the application is inserted as HTML.
    host.innerHTML = content;
    host.lang = code;
  } catch {
    guides.delete(code);
    if (language === code) host.textContent = tr('app.guideError');
  }
}

// Bind keys before any user content is mounted. Templates are separate DOM trees.
export function setupLanguage(onChange, toast) {
  const button = document.querySelector('#language');
  const labels = [];
  function collect(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.id === 'guide' || node.localName === 'script' || node === button
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        const original = node.data, key = original.trim();
        if (hasMessage(key))
          labels.push(() => { node.data = original.replace(key, () => tr(key)); });
        continue;
      }
      if (node.localName === 'template') collect(node.content);
      for (const attr of ['title', 'aria-label', 'placeholder']) {
        const key = node.getAttribute(attr);
        if (key && hasMessage(key)) labels.push(() => node.setAttribute(attr, tr(key)));
      }
    }
  }
  collect(document.body);

  // With two languages keep the one-click switch. For larger sets, show
  // a native picker with each language written in its own script.
  const picker = document.querySelector('#language-picker');
  if (codes.length > 2) {
    button.setAttribute('aria-hidden', 'true');
    button.tabIndex = -1;
    picker.hidden = false;
    for (const code of codes) {
      const option = new Option(locales[code].name, code);
      option.lang = code;
      picker.add(option);
    }
    picker.onchange = () => change(picker.value);
  } else button.onclick = () => change(button.lang);

  function apply() {
    const target = codes.length > 2 ? language : codes.find(code => code !== language);
    button.lang = target;
    button.textContent = target.toUpperCase();
    button.title = locales[target].label;
    button.setAttribute('aria-label', button.title);
    if (!picker.hidden) {
      picker.value = language;
      picker.title = tr('ui.language');
      picker.setAttribute('aria-label', picker.title);
    }
    for (const update of labels) update();
  }
  async function change(code) {
    if (code === language) return;
    button.disabled = picker.disabled = true;
    try { await activate(code); }
    catch {
      picker.value = language;
      toast(tr('app.languageError'));
      return;
    } finally { button.disabled = picker.disabled = false; }
    apply();
    try { localStorage.setItem('conum.language', language); }
    catch { /* The switch still works for the current page. */ }
    onChange();
  }
  apply();
  document.documentElement.classList.remove('translating');
}
