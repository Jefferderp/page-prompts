import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {resolve} from 'node:path';

let browser, page;
before(async () => {
  browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/chromium'});
  page = await browser.newPage({viewport:{width:320,height:500}});
  const dir = resolve(process.env.EXT || 'extension');
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="style.css"><body class="panel"><main><div class="output"></div></main>'});
    if (!['/style.css','/markdown.js','/marked.esm.js'].includes(path)) return route.abort();
    return route.fulfill({path:dir+path});
  });
  await page.goto('https://fixture.test/');
  await page.evaluate(async () => {window.format = (await import('./markdown.js')).format;});
});
after(() => browser.close());
const draw = text => page.evaluate(text => window.format(document.querySelector('.output'),text),text);

test('wide code and tables scroll independently and keep their position across deltas', async () => {
  const long = 'content'.repeat(30);
  const text = `| Field | Value |\n| --- | --- |\n| id | ${long} |\n\n~~~txt\n${long}`;
  await draw(text);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  const blocks = page.locator('.table-scroll, pre');
  await blocks.evaluateAll(nodes=>nodes.forEach(node=>node.scrollLeft = 40));
  const offsets = () => blocks.evaluateAll(nodes=>nodes.map(node=>node.scrollLeft));
  assert.deepEqual(await offsets(),[40,40]);
  await draw(text+'\nnext line\n~~~\n\nEnd');
  assert.deepEqual(await offsets(),[40,40]);
  assert.equal(await page.innerText('.output p'),'End');
});

test('references resolve across deltas while model HTML and non-web links stay inert', async () => {
  const text = '[source][ref] [data](data:text/html,x) [file](file:///tmp) [relative](/x) [scheme](javascript:alert)\n\n<script>alert(1)</script>';
  await draw(text);
  assert.equal(await page.locator('.output a, .output script').count(),0);
  await draw(text+'\n\n[ref]: https://example.org/doc');
  assert.equal(await page.locator('.output a').count(),1);
  assert.equal(await page.getAttribute('.output a','target'),'_blank');
  assert.equal(await page.getAttribute('.output a','href'),'https://example.org/doc');
});

test('task list, line breaks, and escaped Markdown stay readable', async () => {
  await draw('- [x] Ready\n- [ ] Next\n\nLine one\nLine two \\*literal\\*');
  assert.deepEqual(await page.locator('.output li').allTextContents(),['☑ Ready','☐ Next']);
  assert.equal(await page.innerText('.output p'),'Line one\nLine two *literal*');
});
