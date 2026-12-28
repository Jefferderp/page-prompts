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
async function embed(page) {
  await page.addScriptTag({path:'extension/embed.js'});
  await page.evaluate(() => globalThis.mountPagePromptsButton(new AbortController().signal));
}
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
test('Gmail uses frame text for image themes and respects a solid toolbar over them', async () => {
  const page = await fixture('https://mail.google.com/mail/u/0/#inbox/thread', `
    <body style="background:white linear-gradient(#232323, #282828);color:#202124">
    <div role="navigation"><div class="aio" style="color:#eee">Inbox</div></div>
    <div class="G-atb"><div class="G-Ni"><button>Back</button></div>
    <div class="G-Ni"><button>Labels</button></div></div>
    <div role="main" style="background:white"><div class="a3s">Agenda</div></div>`);
  await embed(page);
  const button = page.locator('.G-Ni:last-child [title="Page Prompts"]');
  await button.waitFor();
  assert.equal(await button.evaluate(el => getComputedStyle(el).color), 'rgb(227, 227, 227)');
  await page.locator('.G-atb').evaluate(el => el.style.background = 'white');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[title="Page Prompts"]')).color === 'rgb(68, 71, 70)');
});
test('Gmail keeps Back in place and follows More through toolbar rebuilds', async () => {
  const page = await fixture('https://mail.google.com/mail/u/0/#inbox/thread', `
    <style>.G-Ni, [gh=mtb] {display:flex; align-items:center} [role=button] {width:40px;height:40px}</style>
    <div class="G-atb"><div gh="mtb" role="toolbar">
      <div class="G-Ni"><div id="back" role="button"></div></div>
      <div class="G-Ni"><div class="nf" role="button" aria-label="Más" tabindex="0"></div></div>
      <button id="next">Next</button>
    </div></div><div role="main"><div class="a3s">Agenda</div></div>`);
  const back = page.locator('#back');
  const initial = await back.boundingBox();
  await embed(page);
  const button = page.getByRole('button', {name:'Page Prompts'});
  await button.waitFor();
  assert.deepEqual(await back.boundingBox(), initial);
  const check = async () => {
    const more = await page.locator('.nf').boundingBox();
    const box = await button.boundingBox();
    assert.equal(box.y, more.y);
    assert.equal(box.height, more.height);
    assert.ok(box.x > more.x + more.width && box.x + box.width <= (await page.locator('#next').boundingBox()).x);
  };
  await check();
  await page.locator('.nf').evaluate(el => el.parentElement.replaceChildren(el.cloneNode(true)));
  await button.waitFor();
  await check();
  await page.locator('.nf').focus();
  await page.keyboard.press('Tab');
  assert.ok(await button.evaluate(b => b === document.activeElement && getComputedStyle(b).outlineStyle !== 'none'));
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
