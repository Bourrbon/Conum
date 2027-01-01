// Produce one offline HTML file. The import map keeps modules isolated,
// and data URLs avoid cross-origin module and WASM fetches on file://.
import { readFileSync, writeFileSync } from 'node:fs';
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
  linear: 'Numerical Methods/linear.mjs',
  differential: 'Numerical Methods/differential.mjs',
  expression: 'Numerical Methods/expression.mjs',
  wasm: 'Engine/wasm.mjs',
  renderer: 'Engine/renderer.mjs',
  grid: 'Engine/grid.mjs',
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
const base64 = path => readFileSync(path).toString('base64');
const imports = {};
for (const [name, path] of Object.entries(modules)) {
  // Data URLs have no relative base. Resolve sibling modules via the import map.
  const source = readFileSync(path,'utf8').replace(/from '\.\/(\w+)\.mjs'/g, "from '$1'");
  imports[name] = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
}

const html = readFileSync('UI/page.html', 'utf8')
  .replaceAll('LOGO_URL', 'data:image/svg+xml;base64,' + base64('UI/logo.svg'))
  .replace('/* styles */', () => readFileSync('UI/style.css', 'utf8'))
  .replace('WASM_BYTES', () => base64('Engine/kernel.wasm'))
  .replace('MODULE_MAP', () => JSON.stringify({ imports }))
  .replace('/* application */', () => readFileSync('UI/app.mjs', 'utf8'));
writeFileSync('index.html', html);
console.log('Built index.html (' + Buffer.byteLength(html) + ' bytes)');
