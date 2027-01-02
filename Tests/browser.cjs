// Optional integration checks. Install playwright and pngjs for this script.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const url = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const errors = [];
let coverage;

async function closePage(page) {
  if (coverage) await coverage.collect(page);
  await page.close();
}

async function open(browser, fallback = false, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU', colorScheme: 'dark', ...options });
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 300));
  });
  page.setDefaultTimeout(5000);
  if (fallback) await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
  });
  if (coverage) await page.coverage.startJSCoverage({resetOnNavigation:false});
  await page.goto(url);
  await page.waitForSelector('.row');
  return page;
}

async function checkLanguage(browser) {
  const page = await open(browser, true, { locale: 'en-US' });
  async function toggle(target, touch = false) {
    const next = await target.getAttribute('html','lang') === 'en' ? 'ru' : 'en';
    if (await target.isVisible('#language-picker')) await target.selectOption('#language-picker', next);
    else {
      assert.equal(await target.textContent('#language'), next.toUpperCase());
      if (touch) await target.tap('#language');
      else await target.click('#language');
    }
    await target.waitForSelector('html[lang="' + next + '"]');
  }
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  assert.equal(await page.title(), 'New graph — Conum');
  assert.equal(await page.evaluate(() => localStorage.getItem('conum.language')), null);
  assert.equal(await page.getAttribute('.rhs input', 'aria-label'), 'Expression');
  await page.locator('#panel-resizer').press('Home');
  assert.ok((await page.locator('#title').boundingBox()).width > 30);
  await page.locator('#panel-resizer').dblclick();
  await showKeyboard(page);
  await page.click('#toggle-trig');
  await toggle(page);
  assert.equal(await page.textContent('#toggle-trig'), '123 · Основная');
  await toggle(page);
  assert.equal(await page.textContent('#toggle-trig'), '123 · Basic');
  await page.click('#toggle-keys');
  await page.click('#help');
  assert.match(await page.innerText('#guide'), /Getting started/);
  assert.doesNotMatch(await page.innerText('#guide'), /[а-яё]/i);
  await page.click('#close');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="equations"]');
  await page.click('#heat-demo');
  await page.waitForSelector('.scheme');
  assert.equal(await page.textContent('#title'), 'Heat equation in 3D');
  assert.match(await page.innerText('.scheme'), /Diffusion/);
  assert.match(await page.textContent('.scheme select'), /Crank–Nicolson/);
  const equation = await page.inputValue('.rhs input');
  await toggle(page);
  assert.equal(await page.textContent('#title'), 'Теплопроводность в 3D');
  assert.equal(await page.inputValue('.rhs input'), equation);
  await page.click('#undo');
  assert.equal(await page.inputValue('.rhs input'), '2sin(x)');
  await page.click('#redo');
  assert.equal(await page.inputValue('.rhs input'), equation);
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal(await page.getAttribute('html', 'lang'), 'ru');
  await page.click('.brand');
  await page.click('#document');
  await page.click('#rename');
  await page.fill('#name', 'Сетка');
  await page.press('#name', 'Enter');
  await page.fill('.rhs input', 'x)');
  await toggle(page);
  assert.equal(await page.title(), 'Сетка — Conum');
  assert.equal(await page.innerText('.row > .error'), 'Unexpected closing parenthesis');
  await page.fill('.rhs input', 'a = 3');
  await toggle(page);
  await toggle(page);
  assert.equal(await page.getAttribute('.slider input[type=range]', 'aria-label'), 'Slider a');
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal(await page.title(), 'Сетка — Conum');
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  await closePage(page);

  const phone = await open(browser, true, { locale: 'ru-RU', hasTouch: true, viewport: { width: 320, height: 540 } });
  assert.equal(await phone.getAttribute('html', 'lang'), 'ru');
  await toggle(phone, true);
  await phone.reload();
  await phone.waitForSelector('.row');
  assert.equal(await phone.getAttribute('html', 'lang'), 'en');
  const rect = await phone.locator('#export').boundingBox();
  assert.ok(rect.x + rect.width <= 320);
  await phone.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } });
  });
  await phone.reload();
  await phone.waitForSelector('.row');
  assert.equal(await phone.getAttribute('html', 'lang'), 'ru');
  await toggle(phone, true);
  assert.equal(await phone.getAttribute('html', 'lang'), 'en');
  await closePage(phone);
}

async function showKeyboard(page) {
  if (await page.isHidden('#keys')) await page.click('#toggle-keys');
  assert.equal(await page.getAttribute('#toggle-keys', 'aria-expanded'), 'true');
}

async function checkExamples(browser) {
  const page = await open(browser);
  const topic = id => '#doc-main [aria-controls="' + id + '"]';
  const press = key => page.keyboard.press(key);
  await page.click('#document');
  assert.deepEqual(await page.locator('#doc-main button:not([aria-controls])').allTextContents(),
    ['Пример графиков','Новый график','Переименовать']);
  await page.hover(topic('graphs'));
  await page.waitForSelector('#graphs');
  const root = await page.locator('#doc-menu').boundingBox();
  const panel = await page.locator('#graphs').boundingBox();
  assert.ok(panel.x >= root.x + root.width - 3);
  await page.hover('#section-demo');
  await page.click('#section-demo');
  await page.waitForSelector('#section-controls');
  await press('Control+z');
  assert.equal(await page.inputValue('.rhs input'), '2sin(x)');
  await page.focus('#document');
  await press('ArrowUp');
  await press('ArrowRight');
  assert.ok(await page.isVisible('#fourier:focus'));
  await press('ArrowLeft');
  assert.ok(await page.isVisible(topic('series') + ':focus'));
  await press('ArrowUp');
  await press('Enter');
  assert.ok(await page.isVisible('#matrices-demo:focus'));
  await press('Escape');
  assert.ok(await page.isVisible(topic('algebra') + ':focus'));
  await press('Escape');
  assert.ok(await page.isHidden('#doc-menu'));
  assert.ok(await page.isVisible('#document:focus'));

  const items = await page.locator('.submenu button[id]').evaluateAll(buttons =>
    buttons.map(button => [button.parentElement.id, button.id, button.textContent]));
  assert.equal(items.length, 21);
  for (const [group, id, label] of items) {
    await page.click('#document');
    await page.click(topic(group));
    await page.click('#' + id);
    assert.ok(await page.isHidden('#doc-menu'));
    assert.equal(await page.textContent('#title'), label);
    assert.deepEqual(await page.locator('.error:visible,.suggestions:visible').allTextContents(), [], label);
    if (id === 'integral-demo') assert.equal(await page.textContent('.result:visible'), '2');
    if (id === 'gauss-demo') assert.deepEqual(await page.locator('.result:visible').allTextContents(),
      ['1.77245385091', '1.77245385091']);
  }
  await page.setViewportSize({ width: 840, height: 320 });
  await page.click('#document');
  await page.click(topic('series'));
  await page.click('#fourier');
  assert.equal(await page.textContent('#title'), 'Ряд Фурье');
  await page.click('#export');
  const chooser = page.waitForEvent('filechooser');
  await page.click('#open');
  assert.equal(await (await chooser).element().getAttribute('id'), 'file');
  assert.ok(await page.isHidden('#modal'));
  await closePage(page);

  const phone = await open(browser, true, { hasTouch: true, viewport: { width: 320, height: 540 } });
  await phone.tap('#document');
  await phone.tap(topic('equations'));
  assert.ok(await phone.isHidden('#doc-main'));
  const compact = await phone.locator('#equations').boundingBox();
  assert.ok(compact.x >= 0 && compact.x + compact.width <= 320);
  await phone.tap('#equations .back');
  await phone.tap(topic('algebra'));
  await phone.tap('#vectors-demo');
  assert.equal(await phone.textContent('#title'), 'Операции над векторами');
  assert.ok(await phone.isHidden('#doc-menu'));
  await closePage(phone);
}

async function checkStart(page) {
  const operations = page.locator('#keys > :is(#add-integral, #add-sum, #add-derivative, [data-key])');
  const realKeys = page.locator('#real-keys button:visible');
  assert.ok(await page.isHidden('#keys'));
  assert.equal(await page.getAttribute('#toggle-keys', 'aria-expanded'), 'false');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="graphs"]');
  await page.click('#re-im-demo');
  await page.waitForSelector('[data-mode="complex"][aria-pressed=true]');
  await showKeyboard(page);
  assert.deepEqual(await operations.allTextContents(), ['∫', 'Σ', 'd/dz', 'Γ', '!', '∞']);
  assert.equal(await realKeys.count(), 0);
  await page.click('.brand');
  assert.ok(await page.isHidden('#keys'));
  assert.equal(await page.title(), 'Новый график — Conum');
  assert.ok(await page.isVisible('[data-mode="2d"][aria-pressed=true]'));
  assert.equal(await page.locator('.row').count(), 1);
  assert.equal(await page.inputValue('.rhs input'), '');
  await page.keyboard.press('Control+z');
  assert.ok(await page.isVisible('[data-view="cartesian"][aria-pressed=true]'));
  assert.equal(await page.inputValue('.rhs input'), 'f(z) = z^2');
  await page.click('#redo');
  await showKeyboard(page);
  assert.deepEqual(await operations.allTextContents(), ['∫', 'Σ', 'd/dx', 'Γ', '!', '∞']);
  assert.deepEqual(await realKeys.allTextContents(), ['max', 'min', 'avg', 'geom_mean', '≈', '{ }', '[A]', ';']);
  await page.reload();
  await page.waitForSelector('.row');
  assert.ok(await page.isHidden('#keys'));
  assert.equal(await page.inputValue('.rhs input'), '');
}

// Exercise the fallback renderer without replaying scheme settings, JSON
// imports and editor history, which are independent of the canvas backend.
async function checkCanvasEquations(page) {
  await page.click('.brand');
  const field = page.locator('.rhs input');
  await field.fill("y''=-y");
  assert.ok(await bluePixels(page) > 800);
  await field.fill('diff(u;t)=0.1diffn(u;x;2)');
  await page.fill('.conditions [name=profile]','cos(pi*x/4)');
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('#surfaces canvas:visible');
  assert.ok(await bluePixels(page) > 500);
  await page.click('#section-toggle');
  await page.locator('#section-slider input').press('End');
  assert.ok(await bluePixels(page) > 500);
}

async function checkEquations(page) {
  await page.click('.brand');
  const field = page.locator('.rhs input');
  const values = page.locator('.condition-value:visible');
  const setting = name => page.locator('.conditions [name="'+name+'"]');
  const control = name => page.locator('[data-condition="'+name+'"]');
  const range = name => control(name).getByRole('slider');
  const ranges = page.locator('.condition-control input[type=range]:visible');
  const error = page.locator('.row > .error');
  await field.fill('diff(z; y) = 0.1diffn(z; x; 2)');
  assert.equal(await setting('method').inputValue(),'rannacher');
  assert.deepEqual(await page.locator('.pretty mfrac').allTextContents(),['∂∂y','∂2∂x2']);
  assert.ok(await page.locator('.zero-solution').isVisible());
  assert.ok(await page.locator('.time-slice').getByText('y =').isVisible());
  await field.fill('∂u(x, t)/∂t = 0.1∂²u(x, t)/∂x²');
  assert.deepEqual(await page.locator('.pretty mfrac').allTextContents(),['∂u(x,t)∂t','∂2u(x,t)∂x2']);
  await field.fill('diff(u; t) = 0.1diffn(u; x; 2)');
  await field.evaluate(el => el.setSelectionRange(9,9));
  await page.locator('#argument-hint mark').getByText('переменная',{exact:true}).waitFor();
  await setting('profile').fill('cos(pi*x/4)');
  assert.ok(await page.locator('.zero-solution').isHidden());
  assert.ok(await error.isHidden());
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  assert.ok(await bluePixels(page) > 500);
  assert.ok(await setting('time').isHidden());
  await page.click('[data-mode="2d"]');
  await field.fill('diff(u;t)=diffn(u;x;2)');
  await setting('profile').fill('10');
  await setting('end').fill('100');
  await setting('time').fill('79.9213');
  const scheme = setting('method');
  assert.deepEqual(await scheme.locator('option').evaluateAll(options => options.map(o => o.value)),
    ['rannacher','crank','implicit','spectral']);
  assert.equal(await scheme.inputValue(),'rannacher');
  assert.ok(await error.isHidden());
  assert.ok(await page.locator('.corner-mismatch').isVisible());
  for (const method of ['crank','implicit','spectral','rannacher']) {
    await scheme.selectOption(method);
    assert.ok(await error.isHidden());
    assert.equal(await setting('time').inputValue(),'79.9213');
    assert.equal(await setting('profile').inputValue(),'10');
  }
  const heat = await download(page,'#json');
  assert.equal(JSON.parse(readFileSync(heat,'utf8')).rows[0].pde.method,'rannacher');
  await scheme.selectOption('crank');
  await page.reload();
  await scheme.waitFor();
  assert.equal(await scheme.inputValue(),'crank');
  await page.setInputFiles('#file',heat);
  await page.waitForFunction(() => document.querySelector('.conditions [name=method]')?.value === 'rannacher');
  assert.equal(await setting('end').inputValue(),'100');
  await page.click('.brand');
  await field.fill("y'' + 3y' - yx + x^2 = 4");
  assert.equal(await values.count(),2);
  assert.equal(await setting('method').inputValue(),'dopri');
  assert.equal(await page.locator('.pretty math msup').count(),3);
  assert.ok(await bluePixels(page) > 800);
  assert.equal(await ranges.count(),2);
  await range('initial0').press('ArrowRight');
  assert.equal(await setting('initial0').inputValue(),'1.1');
  await page.click('#undo');
  assert.equal(await range('initial0').inputValue(),'1');
  await setting('initial1').fill('−0,25');
  assert.equal(await range('initial1').inputValue(),'-0.25');
  const initial = control('initial0');
  await initial.locator('.min').click();
  await initial.locator('[name=min]').fill('-2');
  await initial.locator('[name=max]').fill('2');
  await initial.locator('[name=step]').fill('0.25');
  await initial.locator('.done').click();
  await range('initial0').press('ArrowLeft');
  assert.equal(await setting('initial0').inputValue(),'0.75');
  await setting('initial0').fill('2');
  await setting('initial1').fill('0.5');
  await setting('method').selectOption('rk4');
  await field.fill("y'''=-y");
  assert.equal(await values.count(),3);
  assert.equal(await ranges.count(),3);
  await field.fill("y''=-y");
  assert.equal(await setting('initial1').inputValue(),'0.5');
  await setting('problem').selectOption('boundary');
  await range('boundary1').press('ArrowLeft');
  assert.equal(await setting('boundary1').inputValue(),'0.9');
  await setting('b').fill('pi/2');
  assert.equal(await setting('target1').inputValue(),'b0');
  await setting('target1').selectOption('a0');
  assert.ok(await error.isVisible());
  await page.click('#undo');
  assert.ok(await error.isHidden());
  await field.fill('x^2');
  assert.equal(await values.count(),0);
  await showKeyboard(page);
  await field.fill('y');
  await page.click('#equation-keys button:first-child');
  await field.press('End');
  await field.pressSequentially('=y');
  assert.equal(await field.inputValue(),"y'=y");
  assert.equal(await values.count(),1);
  await setting('initial0').fill('');
  await page.locator('#keys button').getByText('3',{exact:true}).click();
  assert.equal(await setting('initial0').inputValue(),'3');
  assert.equal(await field.inputValue(),"y'=y");
  await page.click('#toggle-keys');
  await field.fill('df/dt = -2.5df/dx + x^5');
  assert.equal(await page.locator('.pretty mfrac').count(),2);
  assert.equal(await values.count(),2);
  assert.ok(await setting('left').isVisible());
  assert.ok(await setting('right').isHidden());
  assert.equal(await ranges.count(),2);
  await setting('profile').fill('x+2');
  await setting('left').fill('sin(t)');
  await range('left').press('ArrowRight');
  assert.equal(await setting('left').inputValue(),'sin(t)');
  assert.equal(await control('left').locator('.condition-factor').textContent(),'× 1.1');
  await control('left').locator('.condition-factor').click();
  assert.equal(await range('left').inputValue(),'1');
  await range('profile').press('ArrowLeft');
  await setting('end').fill('1.5');
  assert.equal(await setting('time').inputValue(),'1.5');
  await page.locator('.time-slice input[type=range]').press('Home');
  assert.equal(await setting('time').inputValue(),'0');
  await setting('time').fill('0.5');
  await setting('method').selectOption('upwind');
  const saved = await download(page,'#json');
  const project = JSON.parse(readFileSync(saved,'utf8'));
  assert.equal(project.rows[0].pde.method,'upwind');
  assert.equal(project.rows[0].pde.left,'sin(t)');
  assert.equal(project.rows[0].pde.sliders.profile.factor,0.9);
  assert.deepEqual(project.rows[0].ode.sliders.initial0,{min:-2,max:2,step:0.25});
  assert.ok(!JSON.stringify(project).includes('samples'));
  await field.fill('df/dt = df/dx');
  assert.ok(await setting('right').isVisible());
  assert.ok(await setting('left').isHidden());
  await field.fill('du/dt = 0.1d2u/dx2');
  assert.equal(await values.count(),3);
  assert.equal(await ranges.count(),3);
  assert.equal(await setting('method').inputValue(),'rannacher');
  await field.fill('∂²u/∂t² = ∂²u/∂x²');
  assert.equal(await values.count(),4);
  assert.equal(await ranges.count(),4);
  assert.ok(await error.isHidden());
  await page.setViewportSize({width:320,height:690});
  assert.ok(await page.locator('.scroll').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({width:1366,height:768});
  await page.setInputFiles('#file',saved);
  await page.waitForFunction(() => document.querySelector('.conditions [name=method]')?.value === 'upwind');
  assert.equal(await setting('time').inputValue(),'0.5');
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  assert.ok(await setting('time').isHidden());
  assert.equal(await range('profile').inputValue(),'0.9');
  await range('profile').press('ArrowRight');
  assert.equal(await setting('profile').inputValue(),'x+2');
  assert.ok(await bluePixels(page) > 500);
  await page.click('#section-toggle');
  assert.ok(await error.isHidden());
  await page.click('#section-close');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="equations"]');
  await page.click('#pde-demo');
  const image = PNG.sync.read(readFileSync(await download(page,'#png')));
  let blue = 0;
  for (let i=0; i<image.data.length; i+=4)
    if (image.data[i+2]>180 && image.data[i]<120) blue++;
  assert.ok(blue > 1000,'PDE surface exported to PNG');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="equations"]');
  await page.click('#ode-demo');
  assert.equal(await values.count(),2);
  assert.ok(await error.isHidden());
  await scheme.selectOption('spectral');
  await field.fill("y''''=0");
  await setting('problem').selectOption('boundary');
  assert.equal(await values.count(),4);
  assert.ok(await error.isHidden());
  await field.fill('∂²u/∂t²=-∂⁴u/∂x⁴');
  assert.equal(await scheme.inputValue(),'spectral');
  assert.equal(await values.count(),6);
  assert.equal(await setting('nodes').inputValue(),'33');
  await setting('nodes').selectOption('49');
  await setting('profile').fill('cos(pi*x/4)');
  await setting('left2').fill('t');
  await setting('right2').fill('-t');
  assert.ok(await error.isHidden());
  const beam = await download(page,'#json');
  await page.click('.brand');
  await page.setInputFiles('#file',beam);
  await setting('right2').waitFor();
  assert.equal(await setting('nodes').inputValue(),'49');
  assert.equal(await setting('left2').inputValue(),'t');
  assert.equal(await setting('right2').inputValue(),'-t');
  assert.ok(await error.isHidden());
  await page.click('#document');
  await page.click('#doc-main [aria-controls="equations"]');
  await page.click('#beam-demo');
  assert.equal(await scheme.inputValue(),'spectral');
  assert.equal(await setting('end').inputValue(),'4');
  assert.ok(await setting('time').isHidden());
  assert.ok(await bluePixels(page) > 500);
}

async function checkEquationPlayback(page) {
  const field = page.locator('.rhs input');
  const condition = name => '[data-condition="'+name+'"]';
  const setting = name => page.locator('.conditions [name="'+name+'"]');
  const section = page.locator('#section-slider input');
  const axis = page.locator('#section-axis');
  async function play(selector) {
    const button = page.locator(selector+' button.play');
    const range = selector+' input[type=range]';
    const before = await page.inputValue(range);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    await page.waitForFunction(([selector,value]) => document.querySelector(selector).value !== value,[range,before]);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'),'false');
  }
  await page.click('.brand');
  await field.fill("y''=-y");
  await play(condition('initial0'));
  await page.click('#undo');
  assert.equal(await setting('initial0').inputValue(),'1');
  await setting('problem').selectOption('boundary');
  await play(condition('boundary1'));
  await field.fill('du/dt=0.1d2u/dx2');
  await setting('profile').fill('cos(pi*x/4)');
  await play(condition('profile'));
  assert.equal(await setting('profile').inputValue(),'cos(pi*x/4)');
  assert.notEqual(await page.textContent(condition('profile')+' .condition-factor'),'× 1');
  await play(condition('left'));
  await setting('end').fill('0.0001');
  assert.equal(await page.getAttribute('.duration-control input[type=range]','min'),'1e-7');
  await setting('end').fill('1');
  await play(condition('end'));
  const end = await setting('end').inputValue();
  assert.ok(+end > 0 && +end < 1);
  assert.equal(await setting('time').inputValue(),end);
  assert.equal(await page.getAttribute('.time-slice input[type=range]','max'),end);
  await play('.time-slice');
  assert.ok(+(await setting('time').inputValue()) < +end);
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  await page.click('#section-toggle');
  assert.deepEqual(await axis.locator('option').allTextContents(),['x','t','z']);
  assert.equal(await page.getAttribute('#plot','aria-label'),'Срез поверхности по t');
  assert.equal(await section.getAttribute('min'),'0');
  assert.equal(await section.getAttribute('max'),end);
  await play('#section-slider');
  await page.click('#undo');
  assert.equal(await page.inputValue('#section-value'),'0');
  await setting('end').fill('2.5');
  await section.press('End');
  assert.equal(await page.inputValue('#section-value'),'2.5');
  await setting('end').fill('0.25');
  assert.equal(await page.inputValue('#section-value'),'0.25');
  assert.equal(await section.getAttribute('max'),'0.25');
  await axis.selectOption('0');
  assert.equal(await section.getAttribute('min'),'-2');
  assert.equal(await section.getAttribute('max'),'2');
  assert.equal(await page.textContent('#axis-settings label:nth-of-type(2) span'),'Ось t');
  await axis.selectOption('1');
  await field.fill('du/dy=0.1d2u/dx2');
  assert.equal(await axis.locator('option:checked').textContent(),'y');
  assert.equal(await section.getAttribute('max'),'0.25');
  await field.fill('z=x+y');
  assert.equal(await section.getAttribute('min'),'-10');
  await play('#section-slider');
  await page.click('#section-close');
  await page.click('[data-mode=complex]');
  await page.waitForSelector('[data-mode="complex"][aria-pressed=true]');
  await field.fill('f(z)=z^2');
  await page.click('#section-toggle');
  assert.equal(await axis.locator('option:checked').textContent(),'Im z');
  await play('#section-slider');
}

async function checkVectors(page) {
  const field = i => page.locator('.rhs input').nth(i);
  const row = i => page.locator('.row').nth(i);
  for (const [i, source] of ['f_1=x^2','f_2=x+1'].entries()) {
    await field(i).fill(source);
    await field(i).press('Enter');
  }
  await showKeyboard(page);
  await field(2).fill('v_1=f_1, f_2');
  await field(2).evaluate(input => input.setSelectionRange(4,input.value.length));
  await page.click('[data-key="{}"]');
  assert.equal(await field(2).inputValue(),'v_1={f_1, f_2}');
  assert.equal(await row(2).locator('msub').count(),3);
  assert.deepEqual(await row(2).locator('mo').allTextContents(),['=','{',',','}']);
  assert.ok(await row(2).locator('.color').isHidden());
  await field(2).press('Enter');
  await field(3).fill('g=v_1');
  await field(3).evaluate(input => input.setSelectionRange(2,5));
  await page.click('[data-key="avg"]');
  assert.equal(await field(3).inputValue(),'g=avg(v_1)');
  assert.ok(await row(3).locator('.color').isVisible());
  await field(3).press('Enter');
  await field(4).fill('g(3)');
  assert.equal(await row(4).locator('.result').textContent(),'6.5');
  await field(1).fill('f_2=x+2');
  assert.equal(await row(4).locator('.result').textContent(),'7');
  await page.setViewportSize({width:320,height:750});
  assert.ok(await page.locator('#keys').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.reload();
  assert.equal(await field(2).inputValue(),'v_1={f_1, f_2}');
  assert.equal(await row(4).locator('.result').textContent(),'7');
  assert.equal(await page.locator('.rhs input[aria-invalid=true]').count(),0);
}

async function checkAlgebra(page) {
  const row = i => page.locator('.row').nth(i);
  const field = i => row(i).locator('.rhs input');
  const result = i => row(i).locator('.result').textContent();
  const colors = async () => {
    const {data} = PNG.sync.read(await page.locator('#labels').screenshot());
    let blue = 0, red = 0, green = 0;
    for (let i=0; i<data.length; i+=4) {
      const r = data[i], g = data[i+1], b = data[i+2];
      if (b-r > 80 && b-g > 55) blue++;
      if (r-b > 80 && r-g > 80) red++;
      if (g-r > 80 && g-b > 10) green++;
    }
    return {blue,red,green};
  };
  await page.click('#document');
  await page.click('#doc-main [aria-controls="algebra"]');
  await page.click('#rotation-demo');
  assert.equal(await row(1).locator('.pretty mtd').count(),4);
  const length = String(+Math.sqrt(13).toPrecision(12));
  assert.equal(await result(4),length);
  assert.equal(await result(5),length);
  const w = await result(3);
  await row(0).getByRole('slider').press('ArrowLeft');
  assert.notEqual(await result(3),w);
  assert.equal(await result(5),length);
  const before = await colors();
  assert.ok(before.blue > 1000 && before.red > 200 && before.green > 200);
  await row(1).locator('.style').click();
  await page.uncheck('#arrow-visible');
  await page.keyboard.press('Escape');
  const after = await colors();
  assert.ok(after.blue < before.blue/3 && after.green > 200 && after.red > 200);
  await row(2).locator('.style').click();
  await page.uncheck('#arrow-visible');
  await page.keyboard.press('Escape');
  await page.reload();
  await row(3).waitFor();
  assert.equal(await row(1).locator('.color').getAttribute('aria-pressed'),'false');
  assert.equal(await row(2).locator('.color').getAttribute('aria-pressed'),'false');
  const hidden = await colors();
  assert.ok(hidden.red < 50 && hidden.green > 200);
  const saved = JSON.parse(readFileSync(await download(page,'#json'),'utf8'));
  assert.deepEqual(saved.rows.slice(1,4).map(r => r.visible), [false,false,true]);
  const png = PNG.sync.read(readFileSync(await download(page,'#png')));
  assert.ok(png.data.some((c,i) => i%4 === 1 && c === 164 && png.data[i-1] === 0));
  await page.click('.brand');
  await showKeyboard(page);
  await page.click('#toggle-linear');
  await page.getByRole('button',{name:'3×3',exact:true}).click();
  assert.equal(await row(0).locator('.pretty mtd').count(),9);
  await page.click('#toggle-keys');
  await row(0).locator('.suggestions button').click();
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  await field(0).press('End');
  await field(0).press('Enter');
  await field(1).fill('v={2,1,3}');
  const space = await colors();
  assert.ok(space.blue > 500 && space.red > 150);
  const png3d = PNG.sync.read(readFileSync(await download(page,'#png')));
  assert.ok(png3d.data.some((c,i) => i%4 === 0 && c === 238 && png3d.data[i+1] === 80));
  await row(0).locator('.color').click();
  assert.ok((await colors()).blue < space.blue/3);
  await row(1).locator('.color').click();
  await page.locator('#labels').waitFor({state:'hidden'});
}

async function checkMatrixBuilder(page) {
  await page.click('.brand');
  await showKeyboard(page);
  const input = page.locator('.rhs input').first();
  const fields = page.locator('#matrix-grid input');
  const openBuilder = async () => {
    await page.click('#toggle-linear');
    await page.click('#create-matrix');
    await page.waitForSelector('#matrix-form');
  };
  await input.fill('B = 7');
  await input.press('Shift+ArrowLeft');
  await openBuilder();
  assert.equal(await page.textContent('#modal-heading'), 'Матрица B3×5');
  assert.equal(await fields.count(), 15);
  await fields.first().fill('0,5');
  await fields.first().press('ArrowDown');
  assert.ok(await fields.nth(5).evaluate(el => el === document.activeElement));
  await fields.nth(5).fill('-2');
  await fields.last().fill('9');
  await page.selectOption('#matrix-columns','2');
  await page.selectOption('#matrix-rows','2');
  assert.equal(await fields.nth(2).inputValue(), '-2');
  await page.selectOption('#matrix-rows','3');
  await page.selectOption('#matrix-columns','5');
  assert.equal(await fields.last().inputValue(), '9');
  await fields.nth(1).fill('1+');
  await page.click('#matrix-form button');
  assert.match(await page.textContent('#matrix-error'), /Строка 1, столбец 2/);
  assert.equal(await input.inputValue(), 'B = 7');
  await fields.nth(1).fill('sqrt(4)');
  await page.click('#matrix-form button');
  assert.equal(await input.inputValue(), 'B = {{0.5,sqrt(4),0,0,0},{-2,0,0,0,0},{0,0,0,0,9}}');
  assert.equal(await page.locator('.pretty mtd').count(), 15);
  assert.equal(await input.getAttribute('aria-invalid'), 'false');
  await page.click('#undo');
  assert.equal(await input.inputValue(), 'B = 7');
  await page.setViewportSize({width:360,height:740});
  await input.fill('det()');
  await input.press('ArrowLeft');
  await openBuilder();
  await page.selectOption('#matrix-rows','10');
  await page.selectOption('#matrix-columns','10');
  assert.ok(await page.locator('.matrix-scroll').evaluate(el => el.scrollWidth > el.clientWidth));
  await fields.first().fill('1+'.repeat(10)+'1');
  await page.click('#matrix-form button');
  assert.match(await page.textContent('#matrix-error'), /слишком длинное/);
  await page.selectOption('#matrix-rows','1');
  await page.selectOption('#matrix-columns','1');
  await fields.first().fill('3');
  await fields.first().press('Enter');
  assert.equal(await input.inputValue(), 'det({{3}})');
  assert.equal(await page.textContent('.result'), '3');
  await openBuilder();
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(), 'det({{3}})');
}

async function checkMatrixExponential(page) {
  await page.click('.brand');
  await showKeyboard(page);
  const field = i => page.locator('.rhs input').nth(i);
  const result = i => page.locator('.result').nth(i).getAttribute('data-value');
  await field(0).fill('A = {{0,1},{0,0}}');
  await field(0).press('Enter');
  await field(1).fill('A');
  await field(1).selectText();
  await page.click('#toggle-linear');
  await page.locator('#linear-keys').getByText('exp',{exact:true}).click();
  assert.equal(await field(1).inputValue(),'exp(A)');
  assert.equal(await result(1),'{{1, 1}, {0, 1}}');
  await field(1).fill('2^A');
  assert.equal(await result(1),'{{1, 0.69314718056}, {0, 1}}');
  await field(0).fill('A = {{0,2},{0,0}}');
  assert.equal(await result(1),'{{1, 1.38629436112}, {0, 1}}');
  await field(1).fill('0^A');
  await page.getByText(/основание должно быть положительным/).waitFor();
}

async function checkRotation3D(page) {
  const rows = page.locator('.row');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="algebra"]');
  await page.click('#rotation-3d-demo');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  assert.equal(await rows.count(),6);
  assert.equal(await rows.locator('.pretty mtable.matrix').count(),3);
  assert.equal(await rows.locator('.color[aria-pressed=true]:visible').count(),5);
  const slider = rows.first().getByRole('slider');
  assert.equal(await slider.inputValue(),'1');
  const result = rows.last().locator('.result');
  assert.equal(await result.textContent(),'{1.64942428797, 0.994576505535, 3.64557500168}');
  await slider.press('ArrowLeft');
  assert.equal(await slider.inputValue(),'0.99');
  const coordinates = (await result.innerText()).slice(1,-1).replaceAll('−','-').split(',').map(Number);
  assert.equal(coordinates.length,3);
  assert.ok(Math.abs(Math.hypot(...coordinates)-Math.sqrt(17)) < 1e-10);
  assert.ok(Math.abs(coordinates[0]-1.64942428797) > 1e-4);
  await page.click('#document');
  await page.click('#demo');
  assert.equal(await page.getAttribute('[data-mode="2d"]','aria-pressed'),'true');
  assert.equal(await rows.count(),3);
  await page.click('.brand');
  await showKeyboard(page);
  await page.click('#toggle-linear');
  await page.locator('#linear-keys').getByText('solve',{exact:true}).click();
  const hint = page.locator('#argument-hint');
  await hint.waitFor();
  assert.equal(await hint.locator('.signature').textContent(),'solve(A; b)');
  assert.equal(await hint.locator('mark').textContent(),'A');
  assert.match(await rows.locator(':scope > .error').textContent(),/solve\(A, b\)/);
  assert.equal(await rows.locator('.pretty').textContent(),'solve(A;b)');
  const input = rows.locator('.rhs input');
  await input.fill('solve({{2,3},{4,-1}}; )');
  await input.press('ArrowLeft');
  await hint.locator('mark').getByText('b',{exact:true}).waitFor();
  await input.fill('solve({{2,3},{4,-1}}; {8,2})');
  assert.equal(await rows.locator('.result').textContent(),'{1, 2}');
}

async function checkVectorProjections(page) {
  const rows = page.locator('.row'), row = i => rows.nth(i);
  const field = i => row(i).locator('.rhs input');
  const style = i => row(i).locator('.style').click();
  const buttons = page.locator('[data-projection]:visible');
  const selected = () => buttons.evaluateAll(items =>
    items.filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.projection));
  const close = () => page.keyboard.press('Escape');
  await page.click('.brand');
  await field(0).fill('v={-3,2}');
  await field(0).press('Enter');
  await field(1).fill('u={1,3}');
  await style(0);
  assert.deepEqual(await buttons.allTextContents(),['X','Y']);
  assert.deepEqual(await selected(),[]);
  await buttons.first().click();
  await close();
  await style(1);
  assert.deepEqual(await selected(),[]);
  await close();
  await page.click('#undo');
  await style(0);
  assert.deepEqual(await selected(),[]);
  await close();
  await page.click('#redo');
  await style(0);
  assert.deepEqual(await selected(),['x']);
  await page.click('#all-projections');
  assert.deepEqual(await selected(),['x','y']);
  await close();
  const png = PNG.sync.read(readFileSync(await download(page,'#png')));
  const scale = Math.min(png.width/15,png.height/10.5);
  for (const [x,y] of [[-1.5,0],[0,1]]) {
    const offset = (Math.floor(png.height/2-y*scale)*png.width + Math.floor(png.width/2+x*scale))*4;
    assert.ok(png.data[offset+2]-png.data[offset]>100,'projected arrow in PNG');
  }
  await page.click('.brand');
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  await field(0).fill('v={3,-2,3}');
  await style(0);
  assert.deepEqual(await buttons.allTextContents(),['X','Y','Z','XY','XZ','YZ']);
  await page.click('#all-projections');
  await close();
  const saved = JSON.parse(readFileSync(await download(page,'#json'),'utf8'));
  const targets = ['x','y','z','xy','xz','yz'];
  assert.deepEqual(saved.rows[0].projections,targets);
  // Use an asymmetric camera so dropping a screen coordinate would fail.
  const orbit = { yaw:1.04,pitch:.45,zoom:.9,zoomY:1.4,zoomZ:.75,focus:[.5,-1,.3] };
  saved.orbit = orbit;
  await page.setInputFiles('#file',{name:'projections.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('conum.graph.v1')).orbit.yaw === 1.04);
  await page.reload();
  await page.waitForSelector('#labels:visible');
  async function checkPlacement(fixedAxes) {
    const samples = await page.locator('#labels').evaluate(async (canvas,{orbit,fixedAxes}) => {
      const {projection} = await import('surfaces');
      const {sceneAxes} = await import('space');
      const v = projection({width:canvas.width,height:canvas.height,dpr:1,fixedAxes},orbit);
      const {axes,floor} = sceneAxes(v);
      const ctx = canvas.getContext('2d');
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return [.5,1].flatMap(fraction => {
        const [x,y,z] = [3,-2,3].map((n,i) => (fraction*n-v.centers[i])/v.radii[i]);
        // For this yaw the automatic Y scale sits on the opposite edge.
        return [axes[0].point(x),axes[1].point(y),axes[2].point(z),
          v.xy(x,y,floor),v.xy(x,-1,z),v.xy(fixedAxes ? -1 : 1,y,z)].map(([px,py]) => {
          const hit = ctx.getImageData(px-3,py-3,6,6).data.some((n,i) => i%4===3 && n>100);
          return {px,py,hit};
        });
      });
    },{orbit,fixedAxes});
    assert.deepEqual(samples.map(p => p.hit),samples.map(() => true));
    return samples;
  }
  const fixed = await checkPlacement(true);
  const exported = PNG.sync.read(readFileSync(await download(page,'#png')));
  for (const {px,py} of fixed.slice(0,3)) {
    const offset = (Math.floor(py*2)*exported.width + Math.floor(px*2))*4;
    assert.ok(exported.data[offset+2]-exported.data[offset]>100,'3D projection on the scale in PNG');
  }
  await page.click('#settings');
  await page.uncheck('[data-setting="fixedAxes"]');
  await close();
  await checkPlacement(false);
  await style(0);
  assert.deepEqual(await selected(),targets);
  await page.click('#all-projections');
  assert.deepEqual(await selected(),[]);
  await buttons.nth(4).click();
  assert.deepEqual(await selected(),['xz']);
  await close();
  await field(0).fill('A={{1,0,0},{0,1,0},{0,0,1}}');
  await style(0);
  assert.ok(await page.isHidden('#projections'));
  await close();
}

async function checkMigration(browser) {
  const page = await open(browser);
  await page.addInitScript(() => {
    if (localStorage.getItem('axiom.graph.v1')) return;
    const graph = JSON.parse(localStorage.getItem('conum.graph.v1'));
    graph.title = 'График';
    localStorage.clear();
    localStorage.setItem('axiom.theme', 'dark');
    localStorage.setItem('axiom.panelWidth', '420');
    localStorage.setItem('axiom.graph.v1', JSON.stringify(graph));
    localStorage.setItem('conum.theme', 'light');
  });
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal(await page.title(), 'График — Conum');
  assert.ok(await page.getByRole('button',{name:/^Conum/}).isVisible());
  assert.equal(await page.evaluate(() => localStorage.getItem('conum.theme')), 'light');
  assert.equal(await page.locator('#panel').evaluate(el => el.offsetWidth), 420);
  await page.locator('#panel-resizer').dblclick();
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal(await page.evaluate(() => localStorage.getItem('conum.panelWidth')), null);
  await closePage(page);
}

async function download(page, id) {
  await page.click('#export');
  const pending = page.waitForEvent('download', { timeout: 15000 });
  await page.click(id);
  return (await pending).path();
}

async function bluePixels(page) {
  const png = PNG.sync.read(await page.locator('#plot').screenshot());
  let count = 0;
  const { data } = png;
  for (let i=0; i<data.length; i+=4)
    if (data[i] < 140 && data[i+1] < 185 && data[i+2] > 200) count++;
  return count;
}

async function checkPanelWidth(page) {
  const viewport = page.viewportSize();
  const panel = page.locator('#panel'), plot = page.locator('#plot');
  const handle = page.getByRole('separator', { name: 'Ширина панели выражений' });
  const width = async () => (await panel.boundingBox()).width;
  const initial = await width();
  const edge = await handle.boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 200, edge.height / 2, { steps: 4 });
  await page.mouse.up();
  const wider = Math.round(initial) + 200;
  assert.equal(await width(), wider);
  assert.equal((await page.locator('#topbar').boundingBox()).width, wider);
  assert.equal((await plot.boundingBox()).width, viewport.width - wider);
  await page.waitForFunction(() => document.querySelector('#grid').width ===
    document.querySelector('#plot').clientWidth * devicePixelRatio);
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal(await width(), wider);
  await page.click('#collapse');
  assert.ok(await handle.isHidden());
  await page.click('#expand-panel');
  assert.equal(await width(), wider);
  await page.setViewportSize({ width: 800, height: 768 });
  await page.waitForFunction(() => document.querySelector('#panel').offsetWidth === 480);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await handle.isHidden());
  assert.equal(await width(), 390);
  await page.setViewportSize(viewport);
  await page.waitForFunction(w => document.querySelector('#panel').offsetWidth === w, wider);
  await handle.press('ArrowLeft');
  assert.equal(await width(), wider - 10);
  await handle.press('Home');
  assert.equal(await width(), 300);
  await showKeyboard(page);
  for (const selector of ['.panel-top', '.scroll', '#keys', '#topbar'])
    assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth), selector);
  await page.click('#toggle-keys');
  await handle.press('End');
  assert.equal((await plot.boundingBox()).width, 320);
  await handle.dblclick();
  assert.equal(await width(), initial);
  assert.equal(await page.evaluate(() => localStorage.getItem('conum.panelWidth')), null);
}

async function checkIntersections(page) {
  await page.click('.brand');
  const field = i => page.locator('.rhs input').nth(i);
  await field(0).fill('y=x');
  await page.click('#add');
  await field(1).fill('y=2-x');
  await page.click('#settings');
  await page.uncheck('[data-setting="axes"]');
  await page.keyboard.press('Escape');
  const box = await page.locator('#plot').boundingBox();
  const scale = Math.min(box.width/15,box.height/10.5);
  const x = box.width/2+scale, y = box.height/2-scale;
  const probe = async (x,y,text) => {
    await page.mouse.move(box.x+x+4,box.y+y-2);
    await page.waitForSelector('#probe output');
    assert.equal(await page.textContent('#probe output'),text);
  };
  const pixel = async (x,y) => page.locator('#labels').evaluate(async (canvas,[x,y]) => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return canvas.getContext('2d').getImageData(x,y,1,1).data[3];
  },[x,y]);
  const checkPNG = async (x,y) => {
    const png = PNG.sync.read(readFileSync(await download(page,'#png')));
    const pos = (Math.floor(y*2)*png.width+Math.floor(x*2))*4;
    const color = await page.locator('#labels').evaluate((canvas,[x,y]) =>
      [...canvas.getContext('2d').getImageData(x,y,1,1).data],[x,y]);
    assert.deepEqual([...png.data.slice(pos,pos+4)],color);
  };
  assert.equal(await pixel(x,y),255);
  await probe(x,y,'(1, 1)');
  await checkPNG(x,y);
  await page.locator('.color').nth(1).click();
  assert.equal(await pixel(x,y),0);
  await page.locator('.color').nth(1).click();
  await page.click('[data-mode="3d"]');
  await field(0).fill('z=0');
  await field(1).fill('z=-x^2-y^2');
  await pixel(0,0);
  await page.waitForSelector('#labels:visible');
  const center = async () => page.locator('#labels').evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    const pixels = [];
    for (let i=3; i<data.length; i+=4) if (data[i]>200) pixels.push((i-3)/4);
    return [pixels.length,pixels.reduce((sum,n) => sum+Math.floor(n/canvas.width),0)/pixels.length+.5];
  });
  const [size,cy] = await center();
  assert.ok(size>50 && size<110,'contact area '+size);
  await probe(box.width/2,cy,'(0, 0, 0)');
  await checkPNG(box.width/2,cy);
  await field(1).fill('z=x^2+y^2-4');
  await pixel(0,0);
  assert.ok((await center())[0]>500);
  await page.locator('.color').first().click();
  await page.waitForSelector('#labels:visible',{state:'hidden'});
}

async function checkDrawing(page, fallback = false) {
  if (!fallback && await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()))) {
    await page.waitForSelector('#curves canvas:nth-child(2)');
  }
  await page.click('#help');
  const runtime = await page.textContent('#runtime');
  console.log(runtime);
  assert.match(runtime, /WebAssembly/);
  if (fallback) assert.match(runtime, /Canvas 2D/);
  if (!fallback && process.env.REQUIRE_WEBGPU) assert.match(runtime, /WebGPU/);
  await page.click('#close');
  assert.equal(await page.locator('.row').count(), 3);
  assert.ok(await bluePixels(page) > 800, 'visible blue curve');
  await page.locator('.color').first().click();
  assert.ok(await bluePixels(page) < 100, 'blue curve hidden');
  await page.click('#undo');
  assert.ok(await bluePixels(page) > 800, 'undo restores curve');

  const box = await page.locator('#plot').boundingBox();
  const toolbar = await page.locator('#topbar').boundingBox();
  assert.equal(box.y, 0);
  assert.equal(box.height, page.viewportSize().height);
  assert.equal(toolbar.width, box.x);
  assert.ok(toolbar.height <= 44);
  const plotCursor = () => page.locator('#plot').evaluate(el => getComputedStyle(el).cursor);
  const x = box.x + box.width/2, y = box.y + box.height/2;
  await page.mouse.move(x, y);
  await page.waitForSelector('#probe output');
  assert.equal(await plotCursor(), 'default');
  await page.mouse.down();
  await page.mouse.move(x + 75, y + 34, { steps: 4 });
  assert.equal(await plotCursor(), 'default');
  await page.mouse.up();
  await page.mouse.wheel(0, -180);
  await page.waitForFunction(() => {
    const camera = JSON.parse(localStorage.getItem('conum.graph.v1'))?.camera;
    return camera?.x < 0 && camera.y > 0 && camera.zoom > 1;
  });
  await page.click('#home');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('conum.graph.v1')).camera.zoom === 1);
  await page.click('#settings');
  await page.locator('[data-setting="grid"]').click();
  assert.equal(await page.locator('[data-setting="minor"]').isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.click('#collapse');
  assert.deepEqual(await page.locator('#plot').boundingBox(), {x: 0, y: 0, ...page.viewportSize()});
  await page.click('#expand-panel');
  assert.equal(await page.isVisible('#panel'), true);
}

async function checkAntialiasing(page) {
  await page.setViewportSize({ width: 1400, height: 768 });
  await page.click('#document');
  await page.click('#new');
  await page.click('#settings');
  await page.locator('#dark-theme').uncheck();
  for (const key of ['grid', 'axes']) await page.locator('[data-setting="' + key + '"]').uncheck();
  await page.keyboard.press('Escape');
  await page.locator('.rhs input').first().fill('y=0.038x');

  // On white, the red channel of #3365f6 measures the fractional coverage.
  // A shallow slope sweeps through many subpixel positions across the screen.
  function check(image, scale) {
    const shades = new Set();
    const { width, height, data } = image;
    for (let x = width / 4; x < 3 * width / 4; ++x) {
      let sum = 0;
      for (let y = height / 2 - 20 * scale; y < height / 2 + 20 * scale; ++y) {
        const red = data[4 * (y * width + x)];
        if (red > 51 && red < 255) shades.add(red);
        sum += (255 - red) / (255 - 51);
      }
      const thickness = sum / (scale * Math.hypot(1, 0.038));
      assert.ok(Math.abs(thickness - 2.8) < 0.25, 'line thickness ' + thickness + ' at x=' + x);
    }
    assert.ok(shades.size >= 8, 'intermediate edge shades: ' + shades.size);
  }
  check(PNG.sync.read(await page.locator('#plot').screenshot()), 1);
  check(PNG.sync.read(readFileSync(await download(page, '#png'))), 2);
}

async function checkLineStyles(page) {
  // Continue with the white background and hidden axes from checkAntialiasing.
  await page.locator('.rhs input').first().fill('y=0');
  await page.locator('.style').first().click();
  assert.ok(await page.locator('#transparency').isHidden());
  await page.locator('#custom-color').fill('#bf168b');
  await page.locator('#weights button').last().click();
  function checkPattern({ width, height, data }, scale, dotted) {
    let runs = 0, ink = 0, previous = false;
    for (let x = 100 * scale; x < width - 100 * scale; x++) {
      const i = (Math.floor(height/2) * width + x) * 4;
      const colored = data[i] > 170 && data[i] < 225 && data[i+1] < 90 && data[i+2] > 120;
      // Include fractional coverage of the round caps in the measured width.
      ink += (255 - data[i+1]) / (255 - 22);
      if (colored && !previous) runs++;
      previous = colored;
    }
    const length = width / scale - 200;
    assert.ok(Math.abs(runs - length / (dotted ? 8.52 : 20.5)) < 3, 'pattern count ' + runs);
    assert.ok(Math.abs(ink / runs / scale - (dotted ? 4.5 : 14.5)) < 1, 'ink per stroke ' + ink / runs);
  }
  for (const dotted of [false, true]) {
    if (dotted) await page.locator('.style').first().click();
    await page.getByRole('button', { name: dotted ? 'Точечная' : 'Штриховая' }).click();
    await page.keyboard.press('Escape');
    checkPattern(PNG.sync.read(await page.locator('#plot').screenshot()), 1, dotted);
    checkPattern(PNG.sync.read(readFileSync(await download(page, '#png'))), 2, dotted);
  }
}

async function checkReorder(page) {
  const row = i => page.locator('.row').nth(i);
  const field = i => row(i).locator('.rhs input');
  const grip = i => row(i).locator('.grip');
  const sources = () => page.locator('.rhs input').evaluateAll(inputs => inputs.map(input => input.value));
  await page.click('#add');
  await field(1).fill('a=3');
  await page.click('#add');
  await field(2).fill('x^2+y^2=a^2');
  await grip(0).dragTo(grip(2));
  const ordered = ['a=3', 'x^2+y^2=a^2', 'y=0'];
  assert.deepEqual(await sources(), ordered);
  assert.ok(await page.locator('#move-menu').isHidden());
  assert.ok(await row(0).getByRole('slider').isVisible());
  await page.click('#undo');
  assert.equal(await field(0).inputValue(), 'y=0');
  await page.click('#redo');
  assert.deepEqual(await sources(), ordered);
  await field(0).press('Alt+ArrowDown');
  assert.equal(await field(1).inputValue(), 'a=3');
  assert.ok(await row(0).locator('.color').isVisible());
  await grip(1).click();
  await page.click('#move-up');
  assert.deepEqual(await sources(), ordered);
  const saved = await download(page, '#json');
  const project = JSON.parse(readFileSync(saved, 'utf8'));
  assert.deepEqual(project.rows[2], { source: 'y=0', visible: true, color: '#bf168b', width: 4.5, lineType: 'dotted' });
  await page.reload();
  await page.waitForSelector('.row');
  assert.deepEqual(await sources(), ordered);
  await row(2).locator('.style').click();
  assert.equal(await page.inputValue('#custom-color'), '#bf168b');
  assert.equal(await page.locator('#line-types [aria-pressed=true]').getAttribute('title'), 'Точечная');
  await page.keyboard.press('Escape');
  await page.click('#document');
  await page.click('#new');
  await page.setInputFiles('#file', saved);
  await row(2).waitFor();
  assert.deepEqual(await sources(), ordered);
  for (const item of project.rows) delete item.lineType;
  await page.setInputFiles('#file', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await row(2).locator('.style').click();
  assert.equal(await page.locator('#line-types [aria-pressed=true]').getAttribute('title'), 'Сплошная');
}

async function checkTheme(page) {
  const toggle = page.getByRole('switch', { name: 'Тёмная тема' });
  const project = JSON.parse(readFileSync(await download(page, '#json'), 'utf8'));
  await page.click('#settings');
  assert.equal(await toggle.isChecked(), false, 'light by default even on a dark system');
  await toggle.check();
  await page.keyboard.press('Escape');
  await page.emulateMedia({ colorScheme: 'light' });
  assert.ok(await bluePixels(page) > 800, 'blue curve on dark background');
  const pixel = await page.locator('#grid').evaluate(el =>
    [...el.getContext('2d').getImageData(0, 0, 1, 1).data]);
  assert.ok(pixel[0] < 60 && pixel[3] === 255, 'canvas repainted without moving the camera');
  const png = PNG.sync.read(readFileSync(await download(page, '#png')));
  assert.deepEqual([...png.data.subarray(0, 4)], pixel);
  assert.deepEqual(JSON.parse(readFileSync(await download(page, '#json'), 'utf8')), project);
  await page.reload();
  await page.waitForSelector('.row');
  await page.click('#settings');
  assert.equal(await toggle.isChecked(), true, 'manual choice survives reload');
  await toggle.press('Space');
  await page.waitForFunction(() =>
    document.querySelector('#grid').getContext('2d').getImageData(0, 0, 1, 1).data[0] === 255);
  await page.keyboard.press('Escape');
}

async function checkTrig(page) {
  await page.click('.brand');
  const field = page.locator('.rhs input').first();
  await field.fill('2x');
  await field.selectText();
  await showKeyboard(page);
  const toggle = page.locator('#toggle-trig');
  await toggle.click();
  const buttons = page.locator('#trig-keys button');
  assert.equal(await buttons.count(), 24);
  await buttons.getByText('asinh', { exact: true }).click();
  assert.equal(await field.inputValue(), 'asinh(2x)');
  assert.ok(await page.locator('#trig-keys').isHidden());
  assert.equal(await page.locator('.pretty math').first().textContent(), 'asinh(2x)');
  await page.setViewportSize({width:320,height:690});
  await field.fill('');
  await toggle.click();
  for (const selector of ['.keyboard-header', '#keys', '#trig-keys button'])
    assert.ok(await page.locator(selector).evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth)));
  await buttons.getByText('acsch', { exact: true }).click();
  await page.locator('#keys').getByRole('button', {name:'x',exact:true}).click();
  assert.equal(await field.inputValue(), 'acsch(x)');
  await toggle.click();
  await page.click('#toggle-keys');
  await showKeyboard(page);
  assert.ok(await page.locator('#trig-keys').isHidden());
}

async function checkEditing(page) {
  await page.click('#add');
  const input = page.locator('.rhs input').last();
  await input.fill('sin(');
  await page.waitForSelector('.error:visible');
  await input.fill('1/x');
  assert.equal(await page.locator('.error:visible').count(), 0);
  await input.press('Enter');
  assert.equal(await page.locator('.row').count(), 5);
  await showKeyboard(page);
  for (const key of ['cos','x',')','+','1'])
    await page.locator('#keys').getByRole('button', { name: key, exact: true }).click();
  assert.equal(await input.inputValue(), 'cos(x)+1');
  await page.locator('.style').last().click();
  await page.locator('#palette button').last().click();
  await page.locator('.remove').last().click();
  await page.click('#undo');
  assert.equal(await input.inputValue(), 'cos(x)+1');
  await page.click('#redo');
  assert.equal(await input.inputValue(), '1/x');
  await page.click('#document');
  await page.click('#rename');
  await page.fill('#name', 'Тест');
  await page.press('#name','Enter');
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal(await page.textContent('#title'), 'Тест');
  assert.equal(await input.inputValue(), '1/x');

  const image = PNG.sync.read(readFileSync(await download(page, '#png')));
  assert.ok(image.width > 1400 && image.height > 1000);
  const saved = await download(page, '#json');
  await page.click('#document');
  await page.click('#new');
  assert.equal(await input.inputValue(), '');
  await page.setInputFiles('#file', saved);
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 4);
  assert.equal(await input.inputValue(), '1/x');
  assert.equal(await page.textContent('#title'), 'Тест');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#settings');
  await page.getByRole('switch', { name: 'Тёмная тема' }).check();
  await page.keyboard.press('Escape');
  await page.click('#add');
  await input.fill('f(x) = sqrt(x)');
  assert.equal(await page.locator('.error:visible').count(), 0);
  const panel = await page.locator('#panel').boundingBox();
  const plot = await page.locator('#plot').boundingBox();
  assert.ok(plot.y <= 44 && plot.y > 0);
  assert.ok(panel.y >= plot.y + plot.height - 1 && plot.height > 300);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
}

async function checkWorksheet(page, fallback = false) {
  const rows = page.locator('.row'), fields = page.locator('.rhs input');
  const row = i => rows.nth(i);
  const result = i => row(i).locator('.result').innerText();
  await page.click('.brand');
  await fields.first().evaluate(input => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain','x^2 + y^2 = r^2\nr = 3\na_0 = 6*0.154\ny = a_0x + b\nb = 1\nπr^2');
    input.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  });
  assert.equal(await fields.nth(2).inputValue(), 'a_0 = 6*0.154');
  assert.equal(await result(2), '0.924');
  assert.equal(await page.locator('.row .color:visible').count(), 2);
  assert.equal(await page.getByRole('slider').count(), 2);
  assert.ok(await bluePixels(page) > 2000, 'circle is drawn');
  const box = await page.locator('#plot').boundingBox();
  const scale = Math.min(box.width/15, box.height/10.5);
  await page.mouse.move(box.x + box.width/2 + 3*scale, box.height/2);
  await page.waitForSelector('#probe output');
  assert.match(await page.textContent('#probe output'), /^\(3, 0\)$/);
  const radius = row(1).getByRole('slider');
  await radius.press('ArrowRight');
  assert.equal(await fields.nth(1).inputValue(), 'r = 3.1');
  assert.equal(await result(5), String(Number((Math.PI*3.1**2).toPrecision(12))));
  await page.click('#undo');
  assert.equal(await radius.inputValue(), '3');
  await row(0).locator('.color').click();
  assert.ok(await bluePixels(page) < 100);
  await row(0).locator('.color').click();
  if (fallback) return;

  if (await page.isVisible('#keys')) await page.click('#toggle-keys');
  await row(1).locator('.configure').click();
  const form = row(1).locator('.bounds');
  await form.locator('[name=min]').fill('5');
  await form.locator('[name=max]').fill('4');
  await form.locator('.done').click();
  assert.ok(await form.locator('.error').isVisible());
  await form.locator('[name=min]').fill('0');
  await form.locator('[name=step]').fill('0.25');
  await form.locator('.done').click();
  await radius.press('ArrowLeft');
  assert.equal(await radius.inputValue(), '2.75');
  const saved = await download(page, '#json');
  const data = JSON.parse(readFileSync(saved, 'utf8'));
  assert.deepEqual(data.rows[1].slider, { min: 0, max: 4, step: 0.25 });
  const png = PNG.sync.read(readFileSync(await download(page, '#png')));
  const px = Math.round(png.width/2 + 2.75*scale*2);
  const at = (Math.floor(png.height/2) * png.width + px) * 4;
  assert.ok(png.data[at] < 100 && png.data[at+2] > 200, 'PNG contains the moved circle');
  await row(1).locator('button.play').click();
  await page.waitForFunction(() => document.querySelector('input[type=range]').value !== '2.75');
  await row(1).locator('button.play').click();
  await page.click('#undo');
  assert.equal(await radius.inputValue(), '2.75');
  await row(1).locator('.min').click();
  await row(1).locator('.hide-slider').click();
  assert.equal(await radius.count(), 0);
  await row(1).locator('.suggestions button').click();
  assert.equal(await radius.count(), 1);
  assert.equal(await radius.getAttribute('step'), '0.25');
  await radius.press('ArrowRight');
  assert.equal(await radius.inputValue(), '3');
  await page.setInputFiles('#file', saved);
  await page.waitForFunction(() => document.querySelector('input[type=range]').value === '2.75');
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal(await radius.getAttribute('step'), '0.25');
  assert.equal(await result(2), '0.924');

  await fields.nth(0).fill('y = kx + c');
  await row(0).getByText('Все', { exact: true }).click();
  assert.equal(await fields.nth(1).inputValue(), 'k = 1');
  assert.equal(await fields.nth(2).inputValue(), 'c = 1');
  assert.equal(await row(0).locator('.color').isVisible(), true);
  await row(1).locator('.remove').click();
  assert.equal(await row(0).locator('.suggestions button').innerText(), 'k');
  await page.click('#undo');
  assert.equal(await row(0).locator('.suggestions').isVisible(), false);
  await page.click('#document');
  await page.click('#new');
  await fields.first().evaluate(input => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'f(x)=ax+b\na_0 = 6*0.154\na = 2\nb = a_0\nf(3)');
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  assert.equal(await result(4), '6.924');
  await fields.nth(2).fill('a=b');
  await fields.nth(3).fill('b=a');
  assert.equal(await page.locator('.error:visible').count(), 4);
  await fields.nth(2).fill('a=5');
  assert.equal(await result(4), '20');
  await page.setViewportSize({ width: 320, height: 675 });
  assert.equal(await page.locator('.scroll').evaluate(el => el.scrollWidth <= el.clientWidth), true);
  assert.equal(await row(1).locator('.pretty').evaluate(el => el.scrollWidth <= el.clientWidth), true);
  data.version = 1;
  for (const key of ['logX','logY','logZ']) delete data.settings[key];
  delete data.camera.zoomY;
  data.rows = [{ ...data.rows[0], source: '6*0.154' }];
  await page.setInputFiles('#file', { name: 'v1.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await page.waitForFunction(() => document.querySelector('.rhs input').value === 'y=6*0.154');
  assert.ok(await row(0).locator('.color').isVisible());
}

async function checkQuadrature(page) {
  await page.click('.brand');
  await page.fill('.rhs input','int(x^2*exp(-x);0;inf)');
  await page.selectOption('.integral select','laguerre');
  const count = page.locator('.integral input');
  await count.fill('1');
  assert.equal(await page.innerText('.result'),'1');
  await count.fill('8');
  assert.equal(await page.innerText('.result'),'2');
  const toggle = page.locator('.show-quadrature');
  const caption = page.locator('#quadrature .caption');
  await toggle.click();
  assert.match(await caption.innerText(),/Лагерр.*Узлов 8/);
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  await count.fill('129');
  assert.match(await page.innerText('.row > .error'),/от 1 до 128/);
  assert.ok(await page.isHidden('#quadrature'));
  await page.selectOption('.integral select','trapezoid');
  await page.fill('.rhs input','int(x^2;0;1)');
  await count.fill('256');
  await toggle.click();
  assert.match(await caption.innerText(),/1–128/);
  await page.press('#quadrature input[type=range]','End');
  assert.match(await caption.innerText(),/129–256/);
  await page.click('#quadrature button');
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  assert.ok(await page.isHidden('#quadrature'));
  await page.click('[data-mode="complex"]');
  await page.waitForSelector('#surfaces canvas:visible');
  await page.fill('.rhs input','int((1+2i)*t;t;0;1)');
  await count.fill('4');
  await toggle.click();
  assert.ok(await page.isHidden('#surfaces'));
  await page.selectOption('#quadrature [name=imaginary]','1');
  assert.match(await caption.innerText(),/Параметр u/);
  await toggle.click();
  await page.waitForSelector('#surfaces canvas:visible');
  assert.equal(await page.getAttribute('[data-mode="complex"]','aria-pressed'),'true');
}

async function checkApproximation(page) {
  await page.click('.brand');
  await showKeyboard(page);
  await page.click('#add-approx');
  const field = page.locator('.rhs input').first();
  assert.equal(await field.inputValue(),'approx(sin(x); -pi; pi)');
  await field.fill('p=approx(x^2;0;2)');
  const setting = name => page.locator('.approximation [name="'+name+'"]');
  assert.equal(await setting('method').inputValue(),'leastSquares');
  await setting('method').selectOption('taylor');
  await setting('degree').selectOption('1');
  await setting('center').fill('0');
  await page.click('#add');
  await page.locator('.rhs input').last().fill('p(2)');
  const result = page.locator('.result:visible');
  assert.equal(await result.innerText(),'0');
  await setting('center').fill('1');
  assert.equal(await result.innerText(),'3');
  await page.click('#undo');
  assert.equal(await result.innerText(),'0');
  await page.click('#redo');
  await page.reload();
  assert.equal(await setting('method').inputValue(),'taylor');
  assert.equal(await setting('degree').inputValue(),'1');
  assert.equal(await setting('center').inputValue(),'1');
  assert.equal(await result.innerText(),'3');
}

async function checkInvalidProject(page) {
  await page.click('.brand');
  await page.fill('.rhs input','x^2+1');
  const original = JSON.parse(readFileSync(await download(page,'#json'),'utf8'));
  const invalid = { ...original, title:'Bad import', rows:[...original.rows,
    {...original.rows[0],slider:{min:1,max:1,step:1}}] };
  for (const text of ['{', JSON.stringify(invalid), JSON.stringify({...original,version:99})]) {
    await page.setInputFiles('#file',{name:'broken.json',mimeType:'application/json',buffer:Buffer.from(text)});
    assert.match(await page.innerText('#toast:visible'),/Не удалось открыть файл/);
    assert.deepEqual(JSON.parse(readFileSync(await download(page,'#json'),'utf8')),original);
    await page.reload();
    assert.equal(await page.inputValue('.rhs input'),'x^2+1');
  }
}

async function checkCalculus(page) {
  const rows = page.locator('.row'), row = i => rows.nth(i);
  const field = i => row(i).locator('.rhs input');
  const output = i => row(i).locator('.result').innerText();
  const method = row(0).locator('select'), setting = row(0).locator('.integral input');
  const time = row(0).locator('.timings button');
  await page.click('#document');
  await page.click('#new');
  await showKeyboard(page);
  await page.click('#add-integral');
  assert.equal(await field(0).inputValue(), 'int(x^2; 0; 1)');
  assert.equal(await method.inputValue(), 'kronrod');
  assert.equal(await setting.inputValue(), '1e-11');
  assert.equal(await output(0), '0.333333333333');
  assert.match(await time.innerText(), /≈ .*мк?с|шага таймера/);
  await time.click();
  assert.ok(await row(0).locator('.limits').isVisible());
  await field(0).fill('int(exp(-x^2);-inf;+0)');
  await field(0).evaluate(input => input.setSelectionRange(input.value.length-2, input.value.length-1));
  await page.click('[data-key="∞"]');
  assert.equal(await field(0).inputValue(), 'int(exp(-x^2);-inf;+∞)');
  assert.equal(await row(0).locator('.limits').textContent(), '∫−∞+∞');
  assert.equal(await output(0), '1.77245385091');
  await field(0).fill('int(tanh(x+1)exp(-x^2);-inf;inf)');
  assert.equal(await output(0), '1.12040451873');
  await setting.fill('1e-8');
  await field(0).fill('int(x^2; 0; 1)');
  await method.selectOption('midpoint');
  await setting.fill('2');
  assert.equal(await output(0), '0.3125');
  await method.selectOption('trapezoid');
  assert.equal(await output(0), '0.375');
  await method.selectOption('simpson');
  assert.equal(await output(0), '0.333333333333');
  await setting.fill('3');
  assert.match(await row(0).locator('.error').innerText(), /чётное/);
  assert.ok(await row(0).locator('.result').isHidden());
  await setting.fill('4');
  await field(0).fill('int(y^2;y;0;3)');
  assert.equal(await output(0), '9');
  assert.match(await row(0).locator('math').textContent(), /dy$/);
  await field(0).fill('diff(y^3;y;2)');
  assert.equal(await output(0), '12');
  assert.match(await row(0).locator('math').textContent(), /ddy.*y=2/);
  await field(0).fill('a = int(f(x);0;b)');
  await page.click('#add');
  await field(1).fill('b=2');
  await page.click('#add');
  await field(2).fill('f(x)=x^3');
  assert.equal(await output(0), '4');
  await row(1).getByRole('slider').press('ArrowRight');
  assert.equal(await output(0), '4.862025');
  await page.click('#undo');
  assert.equal(await output(0), '4');
  await field(2).click();
  await page.click('#add-derivative');
  assert.equal(await field(3).inputValue(), 'diff(f(x))');
  assert.ok(await row(3).locator('.color').isVisible());
  await field(3).fill("f'(b)");
  assert.equal(await output(3), '12');
  await page.click('#add');
  await field(4).fill('int(sin(x);0;x)');
  await row(4).locator('.timings').getByText(/Расчёт графика/).waitFor();
  assert.ok(await row(4).locator('.color').isVisible());
  await row(4).locator('select').selectOption('midpoint');
  await row(4).locator('.integral input').fill('100000');
  await row(4).getByText(/Слишком много вычислений/).waitFor();
  await row(4).locator('select').selectOption('kronrod');
  await row(4).locator('.timings').getByText(/за интеграл/).waitFor();
  assert.ok(await row(4).locator('.error').isHidden());
  await method.selectOption('trapezoid');
  await page.click('#undo');
  assert.equal(await method.inputValue(), 'simpson');
  await page.click('#redo');
  assert.equal(await method.inputValue(), 'trapezoid');
  const saved = await download(page, '#json');
  const data = JSON.parse(readFileSync(saved, 'utf8'));
  assert.deepEqual(data.rows[0].integrals, [{method:'trapezoid',intervals:'4',tolerance:'1e-8'}]);
  assert.ok(!JSON.stringify(data).includes('timings'));
  await method.selectOption('kronrod');
  await setting.fill('0');
  assert.match(await row(0).locator('.error').innerText(), /Допуск/);
  await page.setInputFiles('#file', saved);
  await page.waitForFunction(() => document.querySelector('.integral select').value === 'trapezoid');
  await method.selectOption('kronrod');
  assert.equal(await setting.inputValue(), '1e-8');
  await method.selectOption('trapezoid');
  assert.equal(await setting.inputValue(), '4');
  assert.equal(await output(0), '4.25');
  await page.reload();
  assert.equal(await method.inputValue(), 'trapezoid');
  assert.equal(await output(0), '4.25');
  await field(0).fill('int(x^2;0;1)+int(x^2;0;1)');
  await row(0).locator('select').nth(1).selectOption('midpoint');
  await row(0).locator('.integral input').nth(1).fill('2');
  assert.equal(await output(0), '0.65625');
  assert.equal(await time.count(), 2);
  await field(0).fill('int(x^2;0;1)');
  await method.selectOption('midpoint');
  await page.setViewportSize({ width: 320, height: 675 });
  await page.click('#settings');
  await page.getByRole('switch', { name: 'Тёмная тема' }).check();
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('.scroll').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await row(0).locator('.reading').evaluate(el => el.scrollWidth <= el.clientWidth));
  await field(0).fill('1+x^2');
  await field(0).evaluate(input => input.setSelectionRange(2, 5));
  await showKeyboard(page);
  const home = await page.locator('#home').boundingBox();
  const fullscreen = await page.locator('#fullscreen').boundingBox();
  assert.ok(home.y + home.height <= fullscreen.y);
  await page.click('#add-integral');
  assert.equal(await field(0).inputValue(), '1+int(x^2; 0; 1)');
  assert.equal(await output(0), '1.328125');
  await page.click('#toggle-keys');
}

async function checkTypesetting(page) {
  await page.setViewportSize({width:1366,height:768});
  await page.click('#document');
  await page.click('#new');
  const field = page.locator('.rhs input').first();
  const preview = page.locator('.pretty').first();
  async function checkCaret(token, edge) {
    const delta = await token.evaluate(async (el, edge) => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const box = el.getBoundingClientRect();
      const caret = el.closest('.rhs').querySelector('.caret').getBoundingClientRect();
      return Math.hypot(caret.left+caret.width/2-box[edge], caret.top+caret.height/2-box.top-box.height/2);
    },edge);
    assert.ok(delta < 2, (await field.inputValue())+' — caret off by '+delta+'px');
  }
  for (const prefix of ['sum(', 'int(', 'diffn(']) {
    await field.fill('y='+prefix);
    const body = preview.locator('mi[data-start="'+(2+prefix.length)+'"]').last();
    assert.equal(await body.textContent(),'□');
    await checkCaret(body,'left');
    await field.pressSequentially('x');
    assert.equal(await body.textContent(),'x');
    await checkCaret(body,'right');
  }
  await field.fill('y=sum(x;n;1;10)');
  await field.press('ArrowLeft');
  await checkCaret(preview.locator('munderover > mn'),'right');
  await field.press('ArrowRight');
  await checkCaret(preview.locator('mrow:has(> munderover)'),'right');
  await field.fill('y=diffn(x;x;2)');
  const lowerOrder = preview.locator('mfrac mn').last();
  const lowerBox = await lowerOrder.boundingBox();
  await page.mouse.click(lowerBox.x+lowerBox.width*.9,lowerBox.y+lowerBox.height/2);
  await checkCaret(lowerOrder,'right');
  await field.press('Backspace');
  await page.keyboard.type('3');
  assert.equal(await field.inputValue(),'y=diffn(x;x;3)');
  await field.fill('y=1/(x+1)+x');
  await field.evaluate(el => el.setSelectionRange(9,9));
  await checkCaret(preview.locator('mfrac'),'right');
  const source = 'f_{12}(x) = sqrt((1+x**2)/(1+1/(2x)))';
  await field.fill(source);
  assert.ok(await preview.locator('math msqrt').isVisible());
  await page.locator('.caret').waitFor();
  await field.press('Escape');
  assert.ok(await preview.locator('math msqrt').isVisible());
  assert.equal(await preview.locator('msub').textContent(), 'f12');
  assert.equal(await preview.locator('mfrac mfrac').count(), 1);
  assert.equal(await preview.locator('msup').textContent(), 'x2');
  assert.doesNotMatch(await preview.textContent(), /sqrt|[_*/^]/);
  const box = await preview.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.ok(await field.evaluate(el => document.activeElement === el));
  assert.equal(await field.inputValue(), source);
  const power = await preview.locator('msup mn').boundingBox();
  await page.mouse.click(power.x+power.width*.8, power.y+power.height/2);
  assert.equal(await field.evaluate(e => e.selectionStart), source.indexOf('**2')+3);
  await page.keyboard.press('Backspace');
  await preview.locator('msup .placeholder').waitFor();
  await page.keyboard.type('3');
  assert.equal(await field.inputValue(), source.replace('**2','**3'));
  assert.equal(await preview.locator('msup').textContent(), 'x3');
  await field.fill('y=1/(x^2+2)');
  const denom = await preview.locator('mfrac mn').last().boundingBox();
  await page.mouse.dblclick(denom.x+denom.width*.6,denom.y+denom.height/2);
  await page.locator('.highlight').first().waitFor();
  await page.keyboard.type('5');
  assert.equal(await field.inputValue(), 'y=1/(x^2+5)');
  assert.ok(await preview.locator('mfrac').isVisible());
  await field.fill('y=sum(x/n;n;1;10)');
  const limit = await preview.locator('munderover > mn').boundingBox();
  await page.mouse.click(limit.x+limit.width*.95,limit.y+limit.height*.5);
  await page.keyboard.type('2');
  assert.equal(await field.inputValue(), 'y=sum(x/n;n;1;102)');
  await field.fill('y=x^2+sqrt(1/');
  assert.ok(await preview.locator('msqrt mfrac .placeholder').isVisible());
  assert.ok(await preview.locator('msup').isVisible());
  await field.fill('y=diff(sin(2x);x/2)+log2(1.50e-3)');
  await field.press('Escape');
  assert.match(await preview.textContent(), /ddx.*sin\(2x\).*x=.?x2.*log2.*1\.50⋅10−3/);
  await field.fill('y=(x^2 +');
  await field.press('Escape');
  assert.equal(await preview.textContent(), 'y=(x^2 +');
  await field.fill('y=1/f(x)');
  await field.press('Enter');
  const denominator = preview.locator('mfrac > :last-child');
  assert.equal(await denominator.textContent(), 'f');
  await page.locator('.rhs input').nth(1).fill('f=x^2');
  assert.equal(await denominator.textContent(), 'f(x)');
}

async function checkTransparency(page, fallback) {
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  await page.click('#document');
  await page.click('#new');
  await page.locator('.rhs input').first().fill('z=1');
  await page.click('#add');
  await page.locator('.rhs input').last().fill('z=-1');
  if (!fallback && process.env.REQUIRE_WEBGPU) await page.waitForSelector('#surfaces canvas:nth-child(2)');
  const menu = page.locator('.style').first();
  const slider = page.getByRole('slider', { name: 'Прозрачность' });
  const center = ({ width, height, data }) => {
    const i = 4*(Math.floor(height/2)*width+Math.floor(width/2));
    return [...data.subarray(i,i+3)];
  };
  async function samples() {
    const screen = PNG.sync.read(await page.locator('#plot').screenshot());
    const png = PNG.sync.read(readFileSync(await download(page,'#png')));
    return [center(screen),center(png)];
  }
  const front = await samples();
  await menu.click();
  assert.equal(await slider.inputValue(), '0');
  await slider.fill('50');
  assert.equal(await page.textContent('#surface-style output'), '50%');
  await page.keyboard.press('Escape');
  const mix = await samples();
  const file = await download(page,'#json');
  const saved = JSON.parse(readFileSync(file,'utf8'));
  assert.equal(saved.rows[0].transparency, 50);
  assert.equal(saved.rows[1].transparency, undefined);
  await menu.click();
  await slider.press('End');
  await page.keyboard.press('Escape');
  const back = await samples();
  for (const i of [0,1]) {
    assert.ok(front[i][2] > front[i][0]+50 && back[i][0] > back[i][2]+50);
    for (let c=0;c<3;c++) assert.ok(Math.abs(mix[i][c]-(front[i][c]+back[i][c])/2)<4,
      'half-transparent front plane blends with back plane');
  }
  await page.click('#undo');
  await menu.click();
  assert.equal(await slider.inputValue(), '50');
  await page.click('#redo');
  await menu.click();
  assert.equal(await slider.inputValue(), '100');
  await page.setInputFiles('#file',file);
  await menu.click();
  assert.equal(await slider.inputValue(), '50');
  await page.reload();
  await menu.click();
  assert.equal(await slider.inputValue(), '50');
}

async function checkAxes(page) {
  await page.setViewportSize({width:1180,height:760});
  const box = await page.locator('#plot').boundingBox();
  const x = box.x+box.width/2, y = box.y+box.height/2;
  const graph = () => page.evaluate(() => JSON.parse(localStorage.getItem('conum.graph.v1')));
  const drag = async (a,b,dx,dy,name) => {
    await page.mouse.move(a,b);
    await page.keyboard.down('Shift');
    await page.locator('#axis-hint').waitFor();
    assert.equal(await page.textContent('#axis-hint'),'Масштаб · '+name);
    await page.mouse.down();
    await page.mouse.move(a+dx,b+dy,{steps:5});
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.locator('#axis-hint').waitFor({ state:'hidden' });
  };
  await page.click('#document');
  await page.click('#new');
  const field = page.locator('.rhs input').first();
  await field.fill('y=x^2');
  await drag(x+90,y,75,3,'X');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('conum.graph.v1'))?.camera.zoom>1);
  const a = (await graph()).camera;
  assert.equal(a.zoomY,1);
  assert.equal(a.x,0);
  assert.equal(a.y,0);
  await page.mouse.move(x,y-90);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0,-120);
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('conum.graph.v1')).camera.zoomY>1);
  await page.keyboard.up('Shift');
  const b = (await graph()).camera;
  assert.equal(b.zoom,a.zoom);
  assert.equal(b.x,0);
  await page.click('#settings');
  assert.ok(await page.locator('[data-setting=logZ]').isHidden());
  await page.check('[data-setting=logX]');
  await page.check('[data-setting=logY]');
  await page.keyboard.press('Escape');
  const saved = await download(page,'#json');
  await page.click('#home');
  await page.mouse.move(x,y);
  await page.locator('#probe output').waitFor();
  assert.equal(await page.textContent('#probe output'),'(1, 1)');
  const png = PNG.sync.read(readFileSync(await download(page,'#png')));
  const p = 4*((png.height/2-100)*png.width+png.width/2+50);
  assert.ok(png.data[p+2]>png.data[p]+80,'log-log parabola exported as a line');
  await field.fill('xy=1');
  await page.mouse.move(x+55,y+55);
  await page.locator('#probe output').waitFor();
  const [u,v] = (await page.textContent('#probe output')).slice(1,-1).split(',').map(Number);
  assert.ok(u>1 && Math.abs(u*v-1)<.001);
  await page.setInputFiles('#file',saved);
  await page.waitForFunction(()=>document.querySelector('.rhs input').value==='y=x^2');
  await page.reload();
  await page.waitForSelector('.row');
  assert.equal((await graph()).camera.zoomY,b.zoomY);
  assert.equal((await graph()).settings.logX,true);
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  await field.fill('z=x*y');
  await page.click('#settings');
  await page.check('[data-setting=logZ]');
  await page.keyboard.press('Escape');
  const scale = Math.min(box.width/3.42,box.height/3.55);
  await drag(x-scale*(Math.cos(.65)+Math.sin(.65)),y,0,-55,'z');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('conum.graph.v1')).orbit.zoomZ>1);
  const { orbit } = await graph();
  assert.equal(orbit.zoom,1);
  assert.equal(orbit.zoomY,1);
  assert.equal(orbit.yaw,.65);
  assert.equal(orbit.pitch,.78);
  await page.mouse.move(x,y);
  await page.locator('#probe output').waitFor();
  // The camera fits the surface vertically, so the viewport centre need not be (1,1,1).
  const [a3,b3,c3] = (await page.textContent('#probe output')).slice(1,-1).split(',').map(Number);
  assert.ok(a3 > 0 && b3 > 0 && c3 > 0 && Math.abs(a3*b3-c3) < 1e-4);
  await page.click('[data-mode=complex]');
  await page.waitForSelector('[data-mode="complex"][aria-pressed=true]');
  await page.click('[data-view=polar]');
  await page.click('#settings');
  assert.ok(await page.getByText('Ось |f(z)|',{exact:true}).isVisible());
  assert.ok(await page.isChecked('[data-setting=logZ]'));
  await page.keyboard.press('Escape');
  await page.click('[data-view=cartesian]');
  await page.click('#settings');
  assert.ok(await page.getByText('Ось Re f(z)',{exact:true}).isVisible());
}

async function checkGestures(page) {
  await page.setViewportSize({width:390,height:844});
  const session = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const camera = () => page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    window.dispatchEvent(new Event('pagehide'));
    const graph = JSON.parse(localStorage.getItem('conum.graph.v1'));
    return graph.mode === '2d' ? graph.camera :
      graph.mode === 'complex' && graph.realImag ? graph.reOrbit : graph.orbit;
  });
  const home = async () => {
    await page.click('#home');
    // Wait for the mesh and its projected scale before dispatching synthetic gestures.
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  for (const mode of ['2d','3d','complex','polar']) {
    if (mode === 'polar') await page.click('[data-view=polar]');
    else await page.click('[data-mode="'+mode+'"]');
    await home();
    const box = await page.locator('#plot').boundingBox();
    const x = Math.round(box.x+box.width/2), y = Math.round(box.y+box.height/2);
    const pair = (dx,dy,r) => [{x:x+dx-r,y:y+dy,id:1},{x:x+dx+r,y:y+dy,id:2}];
    const wheel = init => page.locator('#plot').evaluate((plot, options) => {
      plot.dispatchEvent(new WheelEvent('wheel', options));
    }, {clientX:x,clientY:y,...init});
    const start = await camera();
    await page.mouse.move(x,y);
    await page.mouse.down({button:'middle'});
    await page.mouse.move(x+24,y+18);
    await page.mouse.up({button:'middle'});
    const moved = await camera();
    assert.notDeepEqual(moved,start);
    if (mode !== '2d') {
      assert.equal(moved.focus[2],0);
      assert.equal(moved.yaw,start.yaw);
      assert.equal(moved.pitch,start.pitch);
    }
    await home();
    await touch('touchStart',...pair(0,0,50));
    await touch('touchMove',...pair(24,18,50));
    await touch('touchEnd');
    assert.deepEqual(await camera(),moved,mode+' two-finger pan');
    await home();
    await touch('touchStart',...pair(0,0,50));
    await touch('touchMove',...pair(24,18,51));
    await touch('touchEnd');
    assert.deepEqual(await camera(),moved,mode+' pan with finger jitter');
    await home();
    await wheel({deltaX:-24,deltaY:-18});
    assert.deepEqual(await camera(),moved,mode+' trackpad pan');
    await home();
    await touch('touchStart',...pair(0,0,50));
    await touch('touchMove',...pair(0,0,65));
    assert.ok(Math.abs((await camera()).zoom - 1.3**1.2) < 1e-6);
    await touch('touchMove',...pair(0,0,50));
    await touch('touchEnd');
    assert.ok(Math.abs((await camera()).zoom - 1) < 1e-6);
    await wheel({ctrlKey:true,deltaY:-10});
    assert.ok(Math.abs((await camera()).zoom - Math.exp(.0216)) < 1e-6);
    await wheel({deltaY:100});
    assert.ok(Math.abs((await camera()).zoom - Math.exp(.0216-.18)) < 1e-6);
    await home();
    await page.locator('#plot').evaluate(plot => {
      for (const deltaY of [5,80]) plot.dispatchEvent(new WheelEvent('wheel',{deltaY}));
    });
    const fast = await camera();
    assert.equal(fast.zoom,1);
    assert.notDeepEqual(fast,start);
    await page.locator('#plot').evaluate(plot => {
      for (const [type,scale] of [['gesturestart',1],['gesturechange',1.3],['gestureend',1.3]])
        plot.dispatchEvent(Object.assign(new Event(type),{scale}));
    });
    assert.ok(Math.abs((await camera()).zoom - 1.3**1.2) < 1e-6);
  }
}

async function checkSpace(page, fallback = false) {
  const change = mode => page.click('[data-mode="'+mode+'"]');
  const field = page.locator('.rhs input').first();
  const plot = page.locator('#plot'), box = await plot.boundingBox();
  const x = box.x+box.width/2, y = box.y+box.height/2;
  await page.click('#zoom-in');
  await change('3d');
  await page.waitForSelector('#surfaces canvas:visible');
  if (!fallback && process.env.REQUIRE_WEBGPU) await page.waitForSelector('#surfaces canvas:nth-child(2)');
  assert.ok(await page.locator('#curves').isHidden());
  assert.equal(await field.inputValue(), '2sin(x)');
  await page.click('#undo');
  assert.ok(await page.locator('#curves').isVisible());
  await page.click('#redo');
  assert.ok(await page.locator('#surfaces').isVisible());
  await page.click('#document');
  await page.click('#new');
  await field.fill('z=diff(sin(x))+diff(cos(y^2))');
  assert.deepEqual(await page.locator('.pretty mfrac').allTextContents(), ['ddx','ddy']);
  assert.equal(await page.locator('.error:visible,.suggestions:visible').count(),0);
  assert.ok(await bluePixels(page) > 10000);
  await field.fill('z=diff(x*y^2;y)');
  assert.equal(await page.locator('.pretty mfrac').first().textContent(), '∂∂y');
  await field.fill('z=diff(z_1;x)+diff(z_1;y)');
  await page.click('#add');
  const definition = page.locator('.row').nth(1);
  const source = definition.locator('.rhs input');
  await source.fill('z_1=x^2');
  assert.equal(await page.locator('.pretty mfrac').first().textContent(), 'ddx');
  await source.fill('z_1=e^(-x^2-y^2)');
  assert.equal(await page.locator('.error:visible,.suggestions:visible').count(),0);
  assert.deepEqual(await page.locator('.pretty mfrac').allTextContents(), ['∂∂x','∂∂y']);
  await definition.locator('.color').click();
  assert.ok(await bluePixels(page) > 10000);
  await field.fill('z=diff(z_1;y)+diff(z_1;x)+int(z_1;y;-10;10)');
  await page.locator('.timings span[title$="Число интегралов — 129"]').waitFor();
  assert.equal(await page.locator('.error:visible').count(),0);
  assert.ok(await bluePixels(page) > 10000);
  await field.fill('z_1(0;0)');
  assert.equal(await page.locator('.row').first().locator('.result').innerText(), '1');
  assert.equal(await page.locator('.pretty math').first().textContent(), 'z1(0;0)');
  await source.click();
  await showKeyboard(page);
  await page.click('#add-derivative');
  const generated = page.locator('.row').nth(2);
  assert.equal(await generated.locator('.rhs input').inputValue(), 'diff(z_1)');
  assert.equal(await generated.locator('mfrac').textContent(), '∂∂x');
  await generated.locator('.remove').click();
  await definition.locator('.remove').click();
  await field.fill('z=int(x*y;y;0;y)');
  await page.getByText(/Расчёт графика/).waitFor();
  assert.match(await page.locator('.pretty math').first().textContent(), /dy$/);
  assert.ok(await bluePixels(page) > 10000);
  await field.fill('z=sin(x)cos(y)');
  await field.press('Escape');
  assert.equal(await page.locator('.error:visible,.suggestions:visible').count(),0);
  assert.ok(await bluePixels(page) > 25000);
  await page.mouse.move(x+1,y+1);
  await page.locator('#probe output').waitFor();
  assert.equal((await page.textContent('#probe output')).split(',').length,3);
  await page.mouse.down();
  await page.mouse.move(x+76,y+42,{steps:4});
  await page.mouse.up();
  await page.click('#zoom-in');
  await change('2d');
  const plane = JSON.parse(readFileSync(await download(page,'#json'),'utf8'));
  assert.equal(plane.camera.zoom,1);
  assert.equal(plane.mode,'2d');
  assert.equal(plane.orbit.zoom,1.35);
  assert.notEqual(plane.orbit.yaw,.65);
  assert.notEqual(plane.orbit.pitch,.78);
  await change('3d');
  const save = await download(page,'#json');
  await page.click('#home');
  await field.fill('x^2+y^2+z^2=9');
  assert.ok(await bluePixels(page) > 15000);
  await page.mouse.move(x,y);
  await page.locator('#probe output').waitFor();
  const coords = (await page.textContent('#probe output')).replaceAll('−','-').slice(1,-1).split(',').map(Number);
  assert.ok(Math.abs(Math.hypot(...coords)-3)<.03, 'probe on a sphere');
  await page.locator('.color').first().click();
  assert.ok(await bluePixels(page)<1000);
  await page.setInputFiles('#file',save);
  await page.waitForFunction(()=>document.querySelector('.rhs input').value==='z=sin(x)cos(y)');
  await page.reload();
  await page.waitForSelector('#surfaces canvas:visible');
  const restored = JSON.parse(readFileSync(await download(page,'#json'),'utf8'));
  assert.deepEqual(restored.orbit,plane.orbit);
  assert.equal(restored.mode,'3d');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="graphs"]');
  await page.click('#waves');
  await page.getByRole('slider').press('ArrowRight');
  assert.equal(await page.locator('.rhs input').nth(1).inputValue(),'a = 1.6');
  const png = PNG.sync.read(readFileSync(await download(page, '#png')));
  const mid = 4*(Math.floor(png.height/2)*png.width+Math.floor(png.width/2));
  assert.ok(png.data[mid+2] > png.data[mid]+55,'surface exported to PNG');
  await page.click('#settings');
  await page.click('#dark-theme');
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:320,height:690});
  assert.ok(await page.locator('#surfaces canvas:visible').isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  await change('2d');
  assert.ok(await page.locator('#grid').isVisible());
  assert.ok(await page.locator('#surfaces').isHidden());
}

async function checkFactorial(page) {
  await page.click('#document');
  await page.click('#new');
  const field = page.locator('.rhs input').first();
  const formula = page.locator('.rhs math').first();
  const factorial = page.getByRole('button', { name: 'Факториал', exact: true });
  await field.fill('x+1');
  await field.selectText();
  await showKeyboard(page);
  await factorial.click();
  assert.equal(await field.inputValue(), '(x+1)!');
  assert.equal(await formula.textContent(), '(x+1)!');
  await field.press('Escape');
  assert.ok(await bluePixels(page) > 400);
  await field.fill('5');
  await field.press('End');
  await factorial.click();
  assert.equal(await page.locator('.row .result').first().textContent(), '120');
  await field.fill('x!');
  await field.selectText();
  await page.getByRole('button', { name: 'Гамма-функция' }).click();
  assert.equal(await field.inputValue(), 'gamma(x!)');
  assert.equal(await formula.textContent(), 'Γ(x!)');
  await field.fill('Γ(x+1)');
  assert.equal(await formula.locator('mi').first().getAttribute('data-end'), '1');
  await field.fill('diff(ln(x!))');
  assert.equal(await formula.locator('mfrac').count(), 1);
  assert.equal(await page.locator('.error:visible').count(), 0);
}

async function checkComplex(page, fallback) {
  const field = page.locator('.rhs input').first();
  const mode = page.locator('[data-mode="complex"]');
  const plot = page.locator('#plot'), box = await plot.boundingBox();
  const x = box.x+box.width/2, y = box.y+box.height/2;
  await mode.click();
  assert.equal(await field.inputValue(), '2sin(x)');
  await page.click('[data-view=polar]');
  if (!fallback && process.env.REQUIRE_WEBGPU) await page.waitForSelector('#surfaces canvas:nth-child(2)');
  await page.click('#document');
  await page.click('#new');
  await showKeyboard(page);
  await page.getByRole('button',{name:'z',exact:true}).click();
  await page.getByRole('button',{name:'Квадрат',exact:true}).click();
  assert.equal(await field.inputValue(), 'z^2');
  await field.fill('');
  await page.click('[data-key="!"]');
  assert.equal(await field.inputValue(), 'z!');
  assert.equal(await page.locator('.rhs math').first().textContent(), 'z!');
  assert.equal(await page.locator('.error:visible').count(), 0);
  await field.fill('f(z)=5i');
  await field.press('Escape');
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await page.mouse.move(x+2, y+1);
  const probe = page.locator('#probe output');
  await probe.waitFor();
  assert.match(await probe.textContent(), /f\(z\) = 5i\n\|f\(z\)\| = 5\narg f\(z\) = 1.5708 рад/);
  await page.mouse.move(10,10);
  const menu = page.locator('.style').first();
  const screen = async () => PNG.sync.read(await plot.screenshot());
  const png = async () => PNG.sync.read(readFileSync(await download(page,'#png')));
  const center = ({ width, height, data }) => {
    const i = 4*(Math.floor(height/2)*width+Math.floor(width/2));
    return [...data.subarray(i,i+3)];
  };
  for (const image of [await screen(),await png()]) {
    const [r,g,b] = center(image);
    assert.ok(r > b+75 && g > b+75,'π/2 is yellow on screen and in PNG');
  }
  await menu.click();
  assert.ok(await page.isChecked('#phase'));
  await page.click('#phase');
  await page.keyboard.press('Escape');
  const plain = center(await screen());
  assert.ok(plain[2] > plain[0]+75, 'single color restored');
  const file = await download(page,'#json');
  const saved = JSON.parse(readFileSync(file,'utf8'));
  assert.equal(saved.mode,'complex');
  assert.equal(saved.rows[0].phase,false);
  await page.click('#undo');
  await menu.click();
  assert.ok(await page.isChecked('#phase'));
  await page.locator('#transparency').fill('40');
  await page.keyboard.press('Escape');
  await field.fill('f(z)=5*exp(i*z)');
  await field.press('Escape');
  for (const image of [await screen(), await png()]) {
    const [r,g,b] = center(image);
    assert.ok(r > b+45 && r > g+45,'zero phase is red through a translucent material');
  }
  await field.fill('f(z)=0');
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await page.mouse.move(x, y+box.height*.22);
  await probe.waitFor();
  assert.match(await probe.textContent(), /arg f\(z\) не определён/);
  await page.click('#document');
  await page.click('#doc-main [aria-controls="graphs"]');
  await page.click('#complex-demo');
  assert.equal(await page.locator('.result:visible').textContent(), '1.4 + 0.8i');
  await page.locator('.slider input[type=range]').press('ArrowRight');
  assert.equal(await page.locator('.rhs input').nth(1).inputValue(),'a = 1.1');
  assert.equal(await page.locator('.error:visible,.suggestions:visible').count(),0);
  await page.click('[data-mode="3d"]');
  await page.waitForSelector('[data-mode="3d"][aria-pressed=true]');
  await page.setInputFiles('#file',file);
  await page.waitForFunction(()=>document.querySelector('.rhs input').value==='f(z)=5i');
  await page.reload();
  await page.waitForSelector('[data-mode="complex"][aria-pressed=true]');
  await menu.click();
  assert.ok(!await page.isChecked('#phase'));
  await page.keyboard.press('Escape');
  await page.click('[data-view="cartesian"]');
  assert.equal(await field.inputValue(), 'f(z)=5i');
  await menu.click();
  assert.ok(await page.isChecked('#phase'), 'Re–Im coloring is independent of phase coloring');
  assert.ok(await page.locator('#line-types').isVisible());
  assert.ok(await page.locator('#weights').isVisible());
  await page.keyboard.press('Escape');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="graphs"]');
  await page.click('#re-im-demo');
  await page.waitForSelector('[data-mode="complex"][aria-pressed=true]');
  assert.equal(await field.inputValue(),'f(z) = z^2');
  for (const {data,width,height} of [await screen(),await png()]) {
    const pixel = (dx,dy) => {
      const i = 4*(Math.floor(height*dy)*width + Math.floor(width/2+height*dx));
      return [...data.subarray(i,i+3)];
    };
    assert.deepEqual(pixel(-.4,.5),[255,255,255]);
    const [r,g,b] = pixel(-.25,.58);
    assert.ok(r>b+75 && g>b+55,'positive imaginary values are yellow');
    const [red,green,blue] = pixel(.15,.56);
    assert.ok(blue>red && blue>green && red<100,'negative imaginary values are dark violet');
  }
  await page.click('#settings');
  await page.check('#dark-theme');
  await page.keyboard.press('Escape');
  for (const image of [await screen(),await png()])
    assert.deepEqual([...image.data.subarray(0,3)],[18,24,35],'Re–Im follows the plot theme');
  await page.mouse.move(x-.05*box.height,.8*box.height);
  await probe.waitFor();
  assert.match(await probe.textContent(), /Re f\(z\) = −.*\nIm f\(z\) = −\d/);
  await page.click('#zoom-in');
  const cartesian = JSON.parse(readFileSync(await download(page,'#json'),'utf8'));
  assert.equal(cartesian.realImag,true);
  assert.equal(cartesian.orbit.zoom,1);
  assert.equal(cartesian.reOrbit.zoom,5*1.35);
  await page.click('[data-view="polar"]');
  await page.click('#undo');
  await page.waitForSelector('[data-view="cartesian"][aria-pressed=true]');
  await page.reload();
  await page.waitForSelector('[data-view="cartesian"][aria-pressed=true]');
  assert.equal(await field.inputValue(),'f(z) = z^2');
  await page.setViewportSize({width:320,height:690});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  await page.click('[data-mode="2d"]');
  assert.ok(await page.locator('#complex-views').isHidden());
  await field.fill('i = 2');
  assert.ok(await page.locator('.slider').isVisible());
}

async function checkSums(page) {
  const row = i => page.locator('.row').nth(i);
  const field = i => row(i).locator('.rhs input');
  await page.click('#document');
  await page.click('#new');
  await showKeyboard(page);
  await page.click('#add-sum');
  assert.equal(await field(0).inputValue(), 'sum(n^2; n; 1; 10)');
  assert.equal(await row(0).locator('.result').innerText(), '385');
  await field(0).fill('1+n');
  await field(0).evaluate(input => input.setSelectionRange(2, 3));
  await page.click('#add-sum');
  assert.equal(await field(0).inputValue(), '1+sum(n; n; 1; 10)');
  assert.equal(await row(0).locator('.result').innerText(), '56');
  await page.click('#document');
  await page.click('#doc-main [aria-controls="series"]');
  await page.click('#fourier');
  await row(6).getByText(/Интегралов 20/).waitFor();
  assert.equal(await row(3).locator('.result').innerText(), '3.41614683655');
  assert.equal(await page.locator('.error:visible,.suggestions:visible').count(), 0);
  assert.equal(await page.getByRole('slider').count(), 3);
  assert.ok(await row(6).locator('.sum-symbol').isVisible());
  assert.equal(await page.locator('.pretty math').count(), 9);
  assert.equal(await row(6).locator('munderover').textContent(), '∑n=1c');
  assert.equal(await row(6).locator('mfrac').count(), 3);
  assert.equal(await row(4).locator('msubsup.limits').textContent(), '∫ab');
  assert.equal(await row(4).locator('mfrac').last().textContent(), '2πnxb−a');
  assert.equal(await row(8).locator('math').textContent(), 'a≤x≤b');
  await page.waitForFunction(() => [...document.querySelectorAll('.pretty')].every(el => el.scrollWidth <= el.clientWidth));
  const count = row(7).getByRole('slider');
  await count.press('ArrowLeft');
  assert.equal(await field(7).inputValue(), 'c = 9');
  await row(6).getByText(/Интегралов 18/).waitFor();
  await page.click('#undo');
  assert.equal(await count.inputValue(), '10');
  await row(6).getByText(/Интегралов 20/).waitFor();
  const saved = await download(page, '#json');
  const png = PNG.sync.read(readFileSync(await download(page, '#png')));
  await row(8).locator('.color').click();
  const hidden = PNG.sync.read(readFileSync(await download(page, '#png')));
  const pixel = (image,x,y) => [...image.data.subarray(4*(y*image.width+x),4*(y*image.width+x)+3)];
  const center = Math.floor(png.width/2);
  assert.notDeepEqual(pixel(png,center+23,23), pixel(hidden,center+23,23), 'interval shading in PNG');
  assert.deepEqual(pixel(png,center+300,23), pixel(hidden,center+300,23), 'outside the interval');
  await count.press('Home');
  assert.equal(await field(7).inputValue(), 'c = 0');
  await page.setInputFiles('#file', saved);
  await row(6).getByText(/Интегралов 20/).waitFor();
  await page.reload();
  await row(6).getByText(/Интегралов 20/).waitFor();
  await page.setViewportSize({width:320,height:690});
  await page.waitForFunction(() => [...document.querySelectorAll('.pretty')].every(el => el.scrollWidth <= el.clientWidth));
  assert.equal(await row(6).locator('mfrac').count(), 3);
  assert.match(await row(6).locator('math').textContent(), /cos.*sin/);
  assert.ok(await page.locator('.scroll').evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok(await page.locator('.panel-top').evaluate(el => el.scrollWidth <= el.clientWidth));
  await field(6).fill('y=sum(x*n;n;1;100000)');
  await row(6).getByText(/Слишком много вычислений/).waitFor();
  await field(6).fill('y=sum(x*n;n;1;10)');
  await row(6).getByText(/Расчёт графика/).waitFor();
  assert.ok(await row(6).locator('.error').isHidden());
}

// Each task owns its pages and storage. Keep steps that intentionally share a
// worksheet together (e.g. checkReorder uses the line from checkLineStyles).
function onPage(...checks) {
  return async (browser, canvas) => {
    const page = await open(browser,canvas);
    try {
      for (const check of checks) await check(page,canvas);
    } finally { await closePage(page); }
  };
}

const bothRenderers = check => [onPage(check),onPage(check)];
const groups = {
  equations: [onPage(checkEquations,checkEquationPlayback), onPage(checkCanvasEquations)],
  drawing: [
    onPage(checkPanelWidth,checkDrawing,checkTheme,checkEditing,checkAntialiasing,checkLineStyles,checkReorder),
    onPage(checkDrawing,checkTheme,checkAntialiasing,checkLineStyles),
  ],
  complex: bothRenderers(checkComplex),
  intersections: bothRenderers(checkIntersections),
  space: bothRenderers(checkSpace),
  axes: bothRenderers(checkAxes),
  transparency: bothRenderers(checkTransparency),
  algebra: [onPage(checkAlgebra,checkRotation3D,checkVectorProjections)],
  calculus: [onPage(checkCalculus,checkTypesetting,checkSums)],
  quadrature: [onPage(checkQuadrature)],
  approximation: [onPage(checkApproximation)],
  import: [onPage(checkInvalidProject)],
  examples: [checkExamples],
  language: [checkLanguage],
  worksheet: bothRenderers(checkWorksheet),
  gestures: [onPage(checkGestures)],
  migration: [checkMigration],
  keyboard: [onPage(checkStart,checkTrig)],
  vectors: [onPage(checkVectors)],
  matrix: [onPage(checkMatrixExponential,checkMatrixBuilder)],
  factorial: [onPage(checkFactorial)],
};

(async () => {
  const options = Object.fromEntries(Object.keys(groups).map(key => [key,{type:'boolean'}]));
  options.jobs = {type:'string', default:'2'};
  options.coverage = {type:'boolean'};
  options.list = {type:'boolean'};
  const { values } = require('node:util').parseArgs({options});
  if (values.list) return console.log(Object.keys(groups).map(key => '--'+key).join(' '));
  if (values.coverage) coverage = require('./coverage.cjs')();
  const jobs = Number(values.jobs);
  assert.ok(Number.isInteger(jobs) && jobs >= 1 && jobs <= 4, 'Use --jobs=1 to --jobs=4');
  const selected = Object.keys(groups).filter(key => values[key]);
  const queue = [];
  for (const key of selected.length ? selected : Object.keys(groups)) {
    const [normal, fallback] = groups[key];
    queue.push({name:key, run:normal, canvas:false});
    if (fallback) queue.push({name:key+' (Canvas)',run:fallback,canvas:true});
  }
  const start = performance.now();
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  async function worker() {
    while (queue.length) {
      const { name,run,canvas } = queue.shift();
      const before = performance.now();
      try {
        await run(browser,canvas);
        console.log(name, ((performance.now()-before)/1000).toFixed(1)+'s');
      } catch (error) {
        throw new Error('Failed: '+name,{cause:error});
      }
    }
  }
  try {
    await Promise.all(Array.from({length:jobs},worker));
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
  coverage?.report();
  console.log('Browser checks passed in', ((performance.now()-start)/1000).toFixed(1)+'s');
})().catch(err => { console.error(err, errors); process.exitCode = 1; });
