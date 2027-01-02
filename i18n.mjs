// The browser loads a single catalog. Node consumers of the numerical modules
// keep the original Russian diagnostics without depending on the DOM.
export let language = 'ru';
let messages = {};
if (typeof document === 'undefined') {
  const { readFileSync } = await import('node:fs');
  messages = JSON.parse(readFileSync(new URL('./locales/ru/messages.json', import.meta.url), 'utf8'));
}

export function setLanguage(code, catalog) {
  language = code;
  messages = catalog;
}

export function hasMessage(key) {
  return Object.hasOwn(messages, key);
}

export function tr(key) {
  return hasMessage(key) ? messages[key] : key;
}
