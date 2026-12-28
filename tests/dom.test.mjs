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
  await page.route('**/*', route => route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
  await page.goto(url);
  return page;
}
const extract = page => page.evaluate(readFileSync('extension/source.js','utf8'));
const embed = page => page.addScriptTag({path:'extension/embed.js'});
test('X launches only the clicked post, even after the timeline recycles a row', async () => {
  const post = (user,id,text) => `<article data-testid="tweet">
    <div data-testid="User-Name">${user} @${user}<a role="link" href="/${user}/status/${id}"><time>1h</time></a></div>
    <div data-testid="tweetText">${text}</div>
    <div role="link"><div data-testid="tweetText">Quoted post</div></div>
    <div role="group"><button data-testid="reply">Reply</button><button data-testid="like">42</button></div></article>`;
  const page = await fixture('https://x.com/home',post('Other',1,'Not this')+post('Sam',2,'Second<br>line <img alt="🚀"><span hidden>secret</span>'));
  await page.evaluate(() => {
    window.sent = [];
    window.chrome.runtime = {sendMessage:m=>{sent.push(m);return true;}};
    document.onclick = () => window.navigated = true;
  });
  await embed(page);
  const buttons = page.locator('[role=group] button[title="Page Prompts"]');
  await buttons.nth(1).waitFor();
  await buttons.first().evaluate(el => el.click());
  assert.deepEqual(await page.evaluate(()=>sent),[]);
  await buttons.nth(1).click();
  assert.deepEqual(await page.evaluate(()=>sent),[{tweet:{id:'2',title:'@Sam',text:'Second\nline 🚀'}}]);
  assert.ok(!await page.evaluate(()=>window.navigated));
  await page.locator('article').last().evaluate(el=>{
    el.querySelector('a').href='/Sam/status/3';
    el.querySelector('[data-testid=tweetText]').textContent='Recycled';
    el.querySelector('[role=group]').replaceChildren(el.querySelector('[data-testid=reply]'));
  });
  await buttons.nth(1).press('Enter');
  assert.deepEqual(await page.evaluate(()=>sent.at(-1)),{tweet:{id:'3',title:'@Sam',text:'Recycled'}});
  assert.equal(await buttons.count(),2);
});
test('X semantic posts and zero-count replies work without test IDs, time elements or labeled groups', async () => {
  const row = `<div><div><button class="x-engagement-button">Reply</button></div>
    <div><button class="x-engagement-button">Like</button></div></div>`;
  const page = await fixture('https://x.com/A/status/31', `
    <article><div dir="auto" lang="en" class="whitespace-pre-wrap">Main <a href="/B/status/42">link</a></div>
      <div role="link"><article><div dir="auto" lang="fr">Quoted</div>${row}</article></div>
      <a href="/A/status/31">Today</a><div role="group">${row}</div></article>
    <div role="article"><a href="/B/status/42"></a><article role="none">
      <div dir="auto" lang="es" class="whitespace-pre-wrap">Respuesta</div><a href="/B/status/42">1h</a>${row}
    </article></div>`);
  await page.evaluate(()=>{window.sent=[]; chrome.runtime={sendMessage:m=>{sent.push(m);return true;}}});
  await embed(page);
  const buttons = page.locator('button[title="Page Prompts"]');
  assert.equal(await buttons.count(),2);
  await buttons.first().click();
  await buttons.last().click();
  assert.deepEqual(await page.evaluate(()=>sent),[
    {tweet:{id:'31',title:'@A',text:'Main link'}},
    {tweet:{id:'42',title:'@B',text:'Respuesta'}}
  ]);
});
test('X photos belong to the clicked post, including image-only posts; overlap is sent once', async () => {
  const url = n => `https://pbs.twimg.com/media/photo${n}?format=jpg&name=large`;
  const html = [1,2,5,8,11].map(n=>`<article data-testid="tweet">
    <img src="https://pbs.twimg.com/profile_images/avatar.jpg">
    ${n === 1 ? '' : '<div data-testid="tweetText">Body</div>'}
    <div data-testid="tweetPhoto"><img src="${url(1).replace('large','small')}"></div>
    ${Array.from({length:n},(_,i)=>`<a role="link" href="/A/status/${n}/photo/${i+1}"><img src="${url(i+1)}"></a>`).join('')}
    <div role="link"><article><img src="${url(20)}"></article></div>
    <div data-testid="quoteTweet"><img src="${url(21)}"></div>
    <div hidden><img src="${url(22)}"></div>
    <img src="https://pbs.twimg.com.invalid/media/notX"><img src="https://pbs.twimg.com/card_img/preview.jpg">
    <a href="/A/status/${n}"><time>1h</time></a>
    <div role="group"><button data-testid="reply">Reply</button></div></article>`).join('');
  const page = await fixture('https://x.com/home',html);
  await page.evaluate(()=>{window.sent=[]; chrome.runtime={sendMessage:m=>{sent.push(m);return true;}}});
  await embed(page);
  const buttons = page.locator('button[title="Page Prompts"]');
  assert.equal(await buttons.count(),5);
  for (const button of await buttons.all()) await button.click();
  assert.deepEqual(await page.evaluate(()=>sent.map(m=>m.tweet.images)),[
    [1],[1,2],[1,2,3,4,5],[1,2,3,4,5,6,7,8],[1,2,3,4,8,9,10,11]
  ].map(ids=>ids.map(url)));
});
test('X icon follows late-loading theme colors without a timeline mutation', async () => {
  const page = await fixture('https://x.com/home', `<article><div data-testid="tweetText">Body</div>
    <div role="group"><button class="x-engagement-button" style="color:var(--x-fg-secondary)">Reply</button></div></article>`);
  await embed(page);
  const icon = page.locator('button[title="Page Prompts"] path');
  for (const color of ['rgb(153, 153, 153)','rgb(83, 100, 113)']) {
    await page.evaluate(value=>document.documentElement.style.setProperty('--x-fg-secondary',value), color);
    assert.equal(await icon.evaluate(el=>getComputedStyle(el).fill),color);
  }
});
test('X photo-only posts: responsive media and engagement wrappers without CSS hooks', async () => {
  const page = await fixture('https://x.com/home', `<article>
    <a href="/A/status/17/photo/1" data-engagement-action="media"><img srcset="https://pbs.twimg.com/media/abc?format=png&name=small 1x"></a>
    <a href="/A/status/17">1h</a>
    <div><div data-engagement-action="reply"><button>Reply</button></div>
    <div data-engagement-action="like"><button>Like</button></div>
    <button data-engagement-action="share">Share</button></div></article>`);
  await page.evaluate(()=>{window.sent=[]; chrome.runtime={sendMessage:m=>{sent.push(m);return true;}}});
  await embed(page);
  const control = page.locator('[data-engagement-action="share"] + button[title="Page Prompts"]');
  assert.equal(await control.count(),1);
  await control.click();
  assert.deepEqual(await page.evaluate(()=>sent[0].tweet),{id:'17',title:'@A',text:'',
    images:['https://pbs.twimg.com/media/abc?format=png&name=large']});
});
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
