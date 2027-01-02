// Collect the union across isolated pages, reloads and both renderers.
// Only data URLs from the application import map count, never Playwright
// scripts, injected test code or the top-level module wrappers.
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

module.exports = function browserCoverage() {
  const html = readFileSync(resolve(__dirname,'../conum-offline.html'),'utf8');
  const { imports } = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]);
  const modules = new Map(Object.entries(imports).map(([name,url]) => [url,{name, functions:new Map()}]));
  return {
    async collect(page) {
      for (const script of await page.coverage.stopJSCoverage()) {
        const module = modules.get(script.url);
        if (!module) continue;
        for (const fn of script.functions) {
          const { startOffset,endOffset,count } = fn.ranges[0];
          if (!startOffset && endOffset === script.source.length) continue;
          const id = startOffset+'-'+endOffset;
          if (count || !module.functions.has(id)) module.functions.set(id,count > 0);
        }
      }
    },
    report() {
      let total = 0, called = 0;
      console.log('Chrome V8 · JS functions called / reported');
      for (const {name,functions} of modules.values()) {
        const hits = [...functions.values()].filter(Boolean).length;
        console.log(name, functions.size ? hits+'/'+functions.size : 'no data');
        total += functions.size;
        called += hits;
      }
      if (!total) throw Error('No matching application scripts in Chrome coverage');
      console.log('Total',called+'/'+total,(100*called/total).toFixed(2)+'%');
    },
  };
};
