import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
if (process.argv.includes('--wasm')) {
  execFileSync('clang++', ['--target=wasm32', '-std=c++26', '-O3', '-ffreestanding',
    '-nostdlib', '-fno-exceptions', '-fno-rtti', '-Wall', '-Wextra', '-Wconversion', '-pedantic-errors',
    '-mbulk-memory', '-Wl,-z,stack-size=524288', '-Wl,--no-entry', '-Wl,--strip-all', 'Engine/kernel.cpp', '-o', 'Engine/kernel.wasm'],
    { stdio: 'inherit' });
}

const modules = {
  app: 'UI/app.mjs',
  i18n: 'i18n.mjs',
  language: 'UI/language.mjs',
  linear: 'Numerical Methods/linear.mjs',
  differential: 'Numerical Methods/differential.mjs',
  expression: 'Numerical Methods/expression.mjs',
  wasm: 'Engine/wasm.mjs',
  renderer: 'Engine/renderer.mjs',
  grid: 'Engine/grid.mjs',
  crossings: 'Engine/crossings.mjs',
  seams: 'Engine/seams.mjs',
  scale: 'Engine/scale.mjs',
  surfaces: 'Engine/surfaces.mjs',
  project: 'UI/project.mjs',
  examples: 'UI/examples.mjs',
  documentMenu: 'UI/document-menu.mjs',
  icons: 'UI/icons.mjs',
  keyboard: 'UI/keyboard.mjs',
  matrix: 'UI/matrix.mjs',
  panel: 'UI/panel.mjs',
  reorder: 'UI/reorder.mjs',
  sliders: 'UI/sliders.mjs',
  formula: 'UI/formula.mjs',
  editor: 'UI/editor.mjs',
  calculus: 'UI/calculus.mjs',
  equations: 'UI/equations.mjs',
  preview: 'UI/preview.mjs',
  plot: 'UI/plot.mjs',
  arrows: 'UI/arrows.mjs',
  space: 'UI/space.mjs',
};
const read = path => readFileSync(path, 'utf8');
const base64 = path => readFileSync(path).toString('base64');
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const template = read('UI/page.html');
const site = process.argv.includes('--site');
const languages = {};
const embedded = [];
const reference = JSON.parse(read('locales/en/messages.json'));
const placeholders = text => text.match(/\{[a-z]+\}/gi)?.sort().join() ?? '';

for (const entry of readdirSync('locales', { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const code = entry.name;
  if (!/^[a-z]{2,3}$/.test(code)) throw Error('Invalid language code: ' + code);
  const messages = 'locales/' + code + '/messages.json';
  const guide = 'locales/' + code + '/guide.html';
  const catalog = JSON.parse(read(messages));
  const help = read(guide);
  if (!help.trim()) throw Error('Empty guide: ' + code);
  for (const [key, text] of Object.entries(reference)) {
    const value = catalog[key];
    if (typeof value !== 'string' || !value.trim() || placeholders(text) !== placeholders(value))
      throw Error('Missing or invalid translation in ' + messages + ' for ' + key);
  }
  for (const key of Object.keys(catalog)) {
    // Some languages distinguish polynomial degree from the power key.
    if (key === 'expr.degree' && typeof catalog[key] === 'string' && catalog[key].trim() && !placeholders(catalog[key])) continue;
    if (!Object.hasOwn(reference, key)) throw Error('Unknown translation in ' + messages + ' for ' + key);
  }
  languages[code] = { name: catalog.nativeName, label: catalog.switchLabel, messages, guide };
  if (site) {
    mkdirSync('_site/locales/' + code, { recursive: true });
    writeFileSync('_site/' + messages, JSON.stringify(catalog));
    copyFileSync(guide, '_site/' + guide);
  } else {
    embedded.push('<script type="application/json" id="messages-' + code + '">' + json(catalog) + '</script>',
      '<script type="application/json" id="guide-' + code + '">' + json(help) + '</script>');
  }
}
if (!languages.ru || !languages.en) throw Error('The default catalogs are required');

const registry = '<script type="application/json" id="locales">' + json(languages) + '</script>';
const webImports = {}, offlineImports = {};
if (site) {
  for (const dir of ['UI', 'Engine', 'modules']) mkdirSync('_site/' + dir, { recursive: true });
  for (const path of ['UI/style.css', 'UI/logo.svg', 'Engine/kernel.wasm']) copyFileSync(path, '_site/' + path);
}
for (const [name, path] of Object.entries(modules)) {
  // File URLs and the flat Pages output use bare module names in the import map.
  const source = read(path).replace(/from '\.\.?\/(\w+)\.mjs'/g, "from '$1'");
  if (site) {
    const target = 'modules/' + name + '.js';
    writeFileSync('_site/' + target, source);
    webImports[name] = './' + target;
  } else {
    webImports[name] = './' + path;
    offlineImports[name] = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  }
}

function page(offline) {
  const imports = offline ? offlineImports : webImports;
  const resources = offline ? [registry, ...embedded,
    '<script type="application/wasm" id="wasm">' + base64('Engine/kernel.wasm') + '</script>'].join('\n') : registry;
  return template
    .replace('/* startup */', offline || site ? '' :
      "if (location.protocol === 'file:') location.replace('./conum-offline.html');")
    .replaceAll('LOGO_URL', offline ? 'data:image/svg+xml;base64,' + base64('UI/logo.svg') : 'UI/logo.svg')
    .replace('<style>/* styles */</style>', () => offline ? '<style>' + read('UI/style.css') + '</style>' :
      '<link rel="stylesheet" href="UI/style.css">' + (site ?
        '\n  <link rel="preload" href="Engine/kernel.wasm" as="fetch" crossorigin>' : ''))
    .replace('<!-- resources -->', () => resources)
    .replace('MODULE_MAP', () => json({ imports }))
    .replace('/* application */', () => (offline || site ? '' : "if (location.protocol !== 'file:') ") + `import('app').catch(error => {
    document.body.textContent = 'Conum · ' + error.message;
    document.documentElement.classList.remove('translating');
    console.error(error);
  });`);
}
function output(path, html) {
  writeFileSync(path, html);
  console.log('Built ' + path + ' (' + Buffer.byteLength(html) + ' bytes)');
}
output(site ? '_site/index.html' : 'index.html', page(false));
if (!site) output('conum-offline.html', page(true));
