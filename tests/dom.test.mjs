import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';
let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/chromium'}); });
after(() => browser.close());
async function fixture(url,html) {
  const page = await browser.newPage();
  page.setDefaultTimeout(2000);
  await page.route('**/*', route => route.fulfill({contentType:'text/html',body:html}));
  await page.goto(url);
  return page;
}
const extract = page => page.evaluate(readFileSync('extension/source.js','utf8'));
const embed = page => page.addScriptTag({path:'extension/embed.js'});
test('reads article without sidebar, controls or invisible text; selection wins', async () => {
  const page = await fixture('https://example.org/', '<nav>Ad</nav><article><p>Article contents</p><div hidden>private</div><button>share</button><aside>sidebar</aside></article>');
  assert.equal((await extract(page)).text, 'Article contents');
  await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('nav')));
  assert.equal((await extract(page)).text,'Ad');
});
test('Gmail only reads expanded message bodies; toolbar disappears in inbox', async () => {
  const page = await fixture('https://mail.google.com/mail/u/0/#inbox/abc',`<div role="main"><div role="toolbar"><button>Archive</button></div><h2 class="hP">Plan</h2><div class="a3s">Agenda</div><div hidden><div class="a3s">Collapsed</div></div><div contenteditable>Draft</div></div>`);
  await embed(page);
  await page.waitForSelector('[role=toolbar] [title="Page Prompts"]');
  const result = await extract(page);
  assert.equal(result.title,'Plan');
  assert.equal(result.text,'Agenda');
  await page.evaluate(() => document.querySelectorAll('.a3s').forEach(e => e.remove()));
  await page.waitForSelector('[title="Page Prompts"]',{state:'detached'});
  assert.ok((await extract(page)).error);
});
test('YouTube watch SPA navigation and controls re-render do not duplicate button', async () => {
  const page = await fixture('https://www.youtube.com/', '<ytd-watch-metadata><div id="actions"><div id="top-level-buttons-computed"><button>Share</button></div></div></ytd-watch-metadata>');
  await embed(page);
  await page.evaluate(() => {history.pushState({},'', '/watch?v=abc'); document.dispatchEvent(new Event('yt-navigate-finish'));});
  const button = '#top-level-buttons-computed [title="Page Prompts"]';
  await page.waitForSelector(button);
  await page.evaluate(() => document.querySelector('#top-level-buttons-computed').replaceChildren('Share'));
  await page.waitForSelector(button);
  assert.equal(await page.locator(button).count(),1);
  await page.evaluate(() => {history.back()});
  await page.waitForSelector(button,{state:'detached'});
});
