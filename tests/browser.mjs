// Run headed in a disposable profile. No credentials or live pages used.
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const ext = resolve(process.env.EXT || 'extension');
const server = createServer();
const requests = [];
server.on('request', async (req,res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  requests.push({path:req.url, auth:req.headers.authorization, body:JSON.parse(body)});
  res.writeHead(200, {'Content-Type':'text/event-stream'});
  const data = v => res.write(`data: ${JSON.stringify(v)}\n\n`);
  if (req.url.endsWith('responses')) {
    data({type:'response.output_text.delta', delta:'Second answer'});
    data({type:'response.completed', response:{status:'completed'}});
  } else {
    data({choices:[{delta:{content:'First answer'}}]});
    await delay(500);
    data({choices:[{delta:{content:' **complete**'},finish_reason:'stop'}]});
    res.write('data: [DONE]\n\n');
  }
  res.end();
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/v1`;
const ctx = await chromium.launchPersistentContext('', {
  executablePath:process.env.CHROME || '/usr/bin/chromium', headless:false, viewport:null,
  args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`, '--no-first-run','--window-size=1200,900']
});
ctx.setDefaultTimeout(6500);
const errors = [];
ctx.on('weberror', e => errors.push(e.error().message));
const keys = (...args) => execFileSync('xdotool',['key',...args]);
try {
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const root = new URL(worker.url()).origin === 'null' ? worker.url().split('/').slice(0,3).join('/') : new URL(worker.url()).origin;
  const options = await ctx.newPage();
  await options.goto(root+'/options.html');
  assert.equal(await options.locator('.name').inputValue(), 'Summarize');
  await options.fill('#base',base);
  await options.fill('#model','local/model:7b');
  await options.fill('#key','test-only');
  await options.click('#add');
  await options.locator('.name').last().fill('Outline');
  await options.locator('.prompt').last().fill('Make an outline.');
  await options.click('#save');
  await delay(550);
  if (!(await options.locator('#status').innerText()).includes('Saved')) keys('Left','Return');
  await options.getByText('Saved', {exact:false}).first().waitFor();
  await options.reload();
  await options.locator('.name').nth(1).waitFor();
  assert.equal(await options.locator('.name').last().inputValue(),'Outline');
  console.log('PASS options + host permission + persistence');
  const page = await ctx.newPage();
  await page.route('**/*',route => route.fulfill({contentType:'text/html',body:`<div role="main"><div role="toolbar"><button>Archive</button></div><h2 class="hP">Trip</h2><div class="a3s">Bring boots.</div><div hidden><div class="a3s">Hidden</div></div></div>`}));
  await page.goto('https://mail.google.com/mail/u/0/#inbox/abc');
  const icon = page.locator('[title="Page Prompts"]');
  await icon.evaluate(button => button.click());
  assert.equal((await worker.evaluate(() => chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']}))).length,0);
  await icon.click();
  await delay(750);
  const panel = fn => options.evaluate(`(${fn})(chrome.extension.getViews().find(v => v.location.pathname==='/panel.html')?.document)`);
  const waitPanel = async fn => {
    for (let i=0; i<60; i++) {
      if (await panel(fn)) return;
      await delay(80);
    }
    throw new Error(`Panel timed out: ${fn}\n${await panel(d=>d.body.innerText)}`);
  };
  assert.equal(await panel(d=>d?.querySelector('#text').textContent),'Bring boots.');
  assert.equal(requests.length,0);
  const secure = await worker.evaluate(async () => {
    const [t] = await chrome.tabs.query({active:true, currentWindow:true});
    const [f] = await chrome.scripting.executeScript({target:{tabId:t.id},func:async()=>{
      try {return !!(await chrome.storage.local.get('settings')).settings;} catch {return false;}
    }});
    return f.result === false;
  });
  assert.equal(secure,true);
  console.log('PASS isolated script cannot read API key');
  await panel(d => d.querySelector('#run').click());
  await delay(250);
  assert.equal(await panel(d=>d.querySelector('.output')?.textContent),'First answer');
  await delay(550);
  assert.equal(await panel(d=>d.querySelector('.output')?.innerText),'First answer complete');
  assert.equal(requests[0].path,'/v1/chat/completions');
  assert.equal(requests[0].auth,'Bearer test-only');
  assert.equal(requests[0].body.model,'local/model:7b');
  assert.doesNotMatch(JSON.stringify(requests),/Hidden/);
  console.log('PASS trusted Gmail launch, scoped capture, preview and Chat stream');
  assert.equal((await worker.evaluate(() => chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']}))).length,1);
  await panel(d => {d.querySelector('#question').value='What else?'; d.querySelector('#follow').requestSubmit()});
  await waitPanel(d => d.querySelectorAll('.output').length === 2 && !d.querySelector('#follow').hidden);
  assert.deepEqual(requests[1].body.messages.slice(-2),[{role:'assistant',content:'First answer **complete**'},{role:'user',content:'What else?'}]);
  await panel(d => d.querySelector('#run').click());
  await waitPanel(d=>d.querySelector('.output')?.textContent==='First answer');
  await panel(d=>d.querySelector('#stop').click());
  await waitPanel(d=>d.querySelector('#notice').textContent.includes('Stopped'));
  console.log('PASS follow-up context and mid-stream cancellation');
  await options.bringToFront();
  await options.selectOption('#api','responses');
  await options.fill('#key','');
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await page.bringToFront();
  await page.route('https://www.youtube.com/**',route => route.fulfill({contentType:'text/html',body:`<ytd-watch-flexy video-id="q123"><ytd-watch-metadata><h1>Solar panels</h1><div id="actions"><div id="top-level-buttons-computed"><button>Share</button></div></div></ytd-watch-metadata><ytd-transcript-segment-renderer><span class="segment-text">Test transcript</span></ytd-transcript-segment-renderer></ytd-watch-flexy>`}));
  await page.goto('https://www.youtube.com/watch?v=q123');
  await icon.click();
  await waitPanel(d => d.querySelector('#text').textContent==='Test transcript');
  await panel(d => {d.querySelector('#preset').selectedIndex=1; d.querySelector('#run').click()});
  await waitPanel(d => d.querySelector('.output')?.textContent==='Second answer');
  const last = requests.at(-1);
  assert.equal(last.path,'/v1/responses');
  assert.equal(last.auth,undefined);
  assert.match(last.body.input[0].content,/Make an outline/);
  assert.match(last.body.input[1].content,/Test transcript/);
  assert.doesNotMatch(JSON.stringify(last),/boots/);
  console.log('PASS YouTube launch, custom preset, Responses, no key');
  await page.route('https://article.test/**',route=>route.fulfill({contentType:'text/html',body:'<article>The ducks have arrived.</article><aside>Ads</aside>'}));
  await page.goto('https://article.test/news');
  await page.mouse.click(200,180,{button:'right'});
  await delay(450);
  // Chromium 151, English: Page Prompts precedes View page source and Inspect.
  keys('End','Up','Up','Return');
  await waitPanel(d => d.querySelector('#text').textContent==='The ducks have arrived.');
  console.log('PASS native Chrome context menu and article capture');
  await page.evaluate(() => {
    const range = document.createRange();
    const text = document.querySelector('article').firstChild;
    range.setStart(text,4); range.setEnd(text,9);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  await page.mouse.click(48,16,{button:'right'});
  await delay(400);
  keys('End','Up','Return');
  await waitPanel(d=>d.querySelector('#text').textContent==='ducks');
  assert.equal(await panel(d=>d.querySelector('#kind').textContent),'Selection');
  console.log('PASS native Chrome selection menu');
  assert.deepEqual(errors,[]);
} finally {
  await ctx.close();
  server.close();
}
