// Run after node build.mjs --site. Serve the result under a Pages-style subpath.
const assert = require('node:assert/strict');
const { readFileSync, statSync, readdirSync } = require('node:fs');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { resolve, extname, sep } = require('node:path');
const { chromium } = require('playwright');

const root = resolve(__dirname, '../_site');
const mime = { '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml',
  '.html':'text/html', '.json':'application/json', '.wasm':'application/wasm' };
const server = createServer((req, res) => {
  const relative = new URL(req.url, 'http://localhost').pathname.slice('/Conum/'.length);
  const path = resolve(root, relative || 'index.html');
  if (req.url.startsWith('/Conum/') && path.startsWith(root + sep)) {
    try {
      const file = readFileSync(path);
      res.writeHead(200, { 'Content-Type': mime[extname(path)], 'Cache-Control': 'no-store' });
      return res.end(file);
    } catch { /* Report missing assets as a 404. */ }
  }
  res.writeHead(404).end();
});

const address = () => 'http://127.0.0.1:' + server.address().port + '/Conum/';

async function switchTo(page, code) {
  if (await page.isVisible('#language-picker')) await page.selectOption('#language-picker', code);
  else await page.click('#language');
  await page.waitForSelector('html[lang="' + code + '"]');
}

async function check(browser, locale, expected) {
  const page = await browser.newPage({ locale });
  page.setDefaultTimeout(6000);
  const files = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', r => {
    if (!r.ok()) errors.push(r.url());
    files.push(new URL(r.url()).pathname.slice('/Conum/'.length) || 'index.html');
  });
  const catalogs = () => files.filter(path => path.startsWith('locales/'));
  await page.goto(address());
  await page.waitForSelector('.row');
  assert.equal(await page.getAttribute('html','lang'), expected);
  const messages = JSON.parse(readFileSync(resolve(root, 'locales', expected, 'messages.json'), 'utf8'));
  assert.equal(await page.title(), messages['ui.newGraph'] + ' — Conum');
  assert.equal(await page.inputValue('#language-picker'), expected);
  assert.equal(await page.textContent('#language-picker option:checked'), messages.nativeName);
  assert.equal(await page.getAttribute('#language-picker option:checked', 'lang'), expected);
  assert.equal(await page.getAttribute('#language-picker', 'aria-label'), messages['ui.language']);
  assert.deepEqual(catalogs(), ['locales/' + expected + '/messages.json']);
  assert.equal(files.filter(path => path.endsWith('.wasm')).length, 1);
  assert.ok(!files.some(path => /offline|guide|space\.js|surfaces\.js|examples\.js|matrix\.js/.test(path)));
  const bytes = files.reduce((total, file) => total + statSync(resolve(root, file)).size, 0);
  console.log(locale, bytes, 'bytes before compression in', files.length, 'responses');

  const other = expected === 'ru' ? 'en' : 'ru';
  await switchTo(page,other);
  assert.equal(catalogs().at(-1), 'locales/' + other + '/messages.json');
  await page.click('#help');
  await page.waitForSelector('#guide-content[lang="' + other + '"] p');
  await page.click('#close');
  await switchTo(page,expected);
  await page.click('#help');
  await page.waitForSelector('#guide-content[lang="' + expected + '"] p');
  const guide = readFileSync(resolve(root, 'locales', expected, 'guide.html'), 'utf8');
  const expectedText = await page.evaluate(html => new DOMParser().parseFromString(html, 'text/html').body.textContent, guide);
  assert.equal((await page.textContent('#guide-content')).trim(), expectedText.trim());
  await page.click('#close');
  // Reopen the same argument after switching languages to exercise the hint cache.
  const field = page.locator('.rhs input').first();
  await field.fill('diff(u; t) = -diffn(u; x; 4)');
  async function checkHint(catalog) {
    await field.press('End');
    await field.press('ArrowLeft');
    const hint = page.locator('#argument-hint .argument');
    await hint.waitFor({state:'visible'});
    assert.ok((await hint.innerText()).endsWith(catalog['hint.equationOrder']));
    assert.equal(await page.getAttribute('.conditions [name=left]', 'aria-label'),
      catalog['eq.left'].replace('{t}', 't'));
  }
  await checkHint(messages);
  await switchTo(page,other);
  await checkHint(JSON.parse(readFileSync(resolve(root, 'locales', other, 'messages.json'), 'utf8')));
  await page.click('#help');
  await page.waitForSelector('#guide-content p');
  await page.click('#close');
  assert.deepEqual(catalogs(), ['locales/' + expected + '/messages.json',
    'locales/' + other + '/messages.json', 'locales/' + other + '/guide.html',
    'locales/' + expected + '/guide.html']);
  await page.click('#document');
  await page.click('[aria-controls="graphs"]');
  await page.click('#waves');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  for (const file of ['examples','space','surfaces'])
    assert.equal(files.filter(path => path === 'modules/'+file+'.js').length,1,file);
  assert.ok(!files.includes('modules/matrix.js'));
  if (locale === 'ru') {
    files.length = 0;
    await page.reload();
    await page.waitForSelector('#surfaces canvas:visible');
    assert.equal(await page.getAttribute('html','lang'),other);
    assert.deepEqual(catalogs(),['locales/'+other+'/messages.json']);
    assert.ok(files.includes('modules/space.js') && files.includes('modules/surfaces.js'));
    assert.ok(!files.some(path => /examples\.js|matrix\.js/.test(path)));
    await page.click('#toggle-keys');
    await page.click('#toggle-linear');
    await page.click('#create-matrix');
    await page.waitForSelector('#matrix-form');
    assert.equal(files.filter(path => path === 'modules/matrix.js').length,1);
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function checkRecovery(browser) {
  const page = await browser.newPage({locale:'ru-RU'});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  const unavailable = route => route.fulfill({status:503,body:'Unavailable'});
  await page.route('**/locales/ru/messages.json',unavailable,{times:1});
  await page.route('**/locales/en/guide.html',unavailable,{times:1});
  await page.goto(address());
  await page.waitForSelector('.row');
  assert.equal(await page.getAttribute('html','lang'),'en');
  assert.equal(await page.evaluate(() => localStorage.getItem('conum.language')),null);
  await page.click('#help');
  await page.getByText('Could not load help. Please try again.',{exact:true}).waitFor();
  await page.click('#close');
  await page.click('#help');
  await page.waitForSelector('#guide-content[lang="en"] p');
  await page.click('#close');
  await switchTo(page,'ru');
  assert.equal(await page.evaluate(() => localStorage.getItem('conum.language')),'ru');
  assert.deepEqual(errors,[]);
  await page.close();
}

(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const codes = readdirSync(resolve(__dirname,'../locales'), { withFileTypes: true })
      .filter(entry => entry.isDirectory()).map(entry => entry.name);
    const variants = {
      de:'de-AT', pl:'pl-PL', it:'it-IT', ja:'ja-JP', zh:'zh-Hans-CN', es:'es-MX', fi:'fi-FI', fr:'fr-CA'
    };
    for (const code of Object.keys(variants)) assert.ok(codes.includes(code), code);
    for (const code of codes) await check(browser, variants[code] ?? code, code);
    await check(browser, 'und', 'en');
    await checkRecovery(browser);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => server.close());
