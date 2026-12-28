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
// Hold a live stream between chunks so tests cannot pass on final rendering alone.
let stream;
const markdown = [
  '## Findings\n\n**Quarterly',
  ' results** are *up*; ~~draft~~.\n\n3. First\n   - Nested `item`\n4. Next\n\n> Check the [report](https://example.org/a).\n\n',
  '| Team | Score |\n| --- | ---: |\n| A | **42** |\n\n---\n\n```js\nconst x = "<b>";',
  '\n```\n\n- [x] Done\n\n![diagram](https://example.org/pixel) [unsafe](javascript:alert(1)) <img src=x onerror=alert(1)>'
];
server.on('request', async (req,res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  requests.push({path:req.url, auth:req.headers.authorization, body:JSON.parse(body)});
  res.writeHead(200, {'Content-Type':'text/event-stream'});
  const data = v => res.write(`data: ${JSON.stringify(v)}\n\n`);
  if (stream) {
    const answers = req.url.endsWith('responses');
    stream.push = delta => data(answers ? {type:'response.output_text.delta',delta} : {choices:[{delta:{content:delta}}]});
    stream.end = () => res.end(answers ? 'data: {"type":"response.completed"}\n\n' : 'data: [DONE]\n\n');
    stream.fail = () => res.end(); // EOF without a completion marker
    if (!stream.holdFirst) stream.push(markdown[0]);
    return;
  }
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
  args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`, '--no-first-run']
});
ctx.setDefaultTimeout(6500);
const errors = [];
ctx.on('weberror', e => errors.push(e.error().message));
const keys = (...args) => execFileSync('xdotool',['key',...args]);
try {
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  console.log('Testing',ext,await worker.evaluate(()=>chrome.runtime.getManifest().version));
  const root = new URL(worker.url()).origin === 'null' ? worker.url().split('/').slice(0,3).join('/') : new URL(worker.url()).origin;
  const options = await ctx.newPage();
  await options.goto(root+'/options.html');
  await options.evaluate(async () => chrome.windows.update((await chrome.windows.getCurrent()).id, {width:1200,height:900}));
  assert.equal(await options.locator('.name').inputValue(), 'Summarize');
  const latte = 'rgb(239, 241, 245)', mocha = 'rgb(30, 30, 46)';
  const expectTheme = (view, bg) => view.waitForFunction(color => getComputedStyle(document.body).backgroundColor === color, bg);
  assert.equal(await options.locator('#theme').count(),1);
  assert.equal(await options.inputValue('#theme'),'auto');
  await options.emulateMedia({colorScheme:'dark'});
  await expectTheme(options,mocha);
  await options.emulateMedia({colorScheme:'light'});
  await expectTheme(options,latte);
  await options.selectOption('#theme','dark');
  await expectTheme(options,mocha);
  await options.reload();
  await options.locator('.name').waitFor();
  await expectTheme(options,mocha);
  assert.equal(await options.inputValue('#theme'),'dark');
  const summary = await options.inputValue('.prompt');
  assert.match(summary, /^Summarize the /);
  await options.fill('#base',base);
  await options.fill('#model','local/model:7b');
  await options.fill('#key','test-only');
  assert.equal(await options.locator('#parameters').count(),1);
  await options.click('#parameters summary');
  await options.fill('#temperature','2.5');
  await options.click('#save');
  assert.equal(await options.evaluate(() => document.activeElement.id),'temperature');
  await options.fill('#temperature','0');
  await options.fill('#top_p','0.85');
  await options.fill('#maxTokens','720');
  await options.selectOption('#effort','medium');
  const provider = {sort:'latency', preferred_min_throughput:60, preferred_max_latency:0.5};
  assert.equal(await options.locator('#providerSort').count(),1);
  assert.deepEqual(await options.locator('#providerSort option').evaluateAll(items=>items.map(o=>o.value)),
    ['', 'latency', 'throughput', 'price']);
  await options.selectOption('#providerSort','latency');
  await options.fill('#preferred_min_throughput','60');
  await options.fill('#preferred_max_latency','-1');
  await options.click('#save');
  assert.equal(await options.evaluate(()=>document.activeElement.id),'preferred_max_latency');
  await options.fill('#preferred_max_latency','0.5');
  await options.fill('#seed','0');
  await options.fill('#stop',' END\n###');
  assert.equal(await options.locator('#stop').evaluate(el => getComputedStyle(el).position),'static','stop sequences stays in the settings form');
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
  assert.equal(await options.inputValue('#temperature'),'0');
  assert.equal(await options.inputValue('#providerSort'),'latency');
  assert.equal(await options.inputValue('#preferred_min_throughput'),'60');
  assert.equal(await options.inputValue('#preferred_max_latency'),'0.5');
  await options.fill('#base','https://api.openai.com/v1');
  for (const id of ['providerSort','preferred_min_throughput','preferred_max_latency']) {
    assert.equal(await options.inputValue('#'+id),'','routing should not follow a change of origin');
  }
  await options.fill('#base',base);
  assert.equal(await options.inputValue('#providerSort'),'latency');
  assert.equal(await options.inputValue('#stop'),' END\n###');
  console.log('PASS options + host permission + parameter validation and persistence');
  const page = await ctx.newPage();
  await page.route('https://mail.google.com/**',route => route.fulfill({contentType:'text/html',body:`
    <style>.G-atb {margin-left:65vw} [role=toolbar],.G-Ni {display:flex;align-items:center} .nf {height:40px;width:40px}</style>
    <div class="G-atb"><div role="toolbar" gh="mtb">
      <div class="G-Ni"><button>Back</button><button>Archive</button></div>
      <div class="G-Ni"><div role="button" class="nf" aria-label="More">⋮</div></div>
    </div></div>
    <div role="main"><h2 class="hP">Trip</h2><div class="a3s">Bring boots.</div>
    <div hidden><div class="a3s">Hidden</div></div></div>`}));
  await page.goto('https://mail.google.com/mail/u/0/#inbox/abc');
  const icon = page.locator('[title="Page Prompts"]');
  await icon.waitFor();
  await icon.evaluate(button => button.click());
  await delay(400);
  assert.equal(page.frames().length,1,'a synthetic click must not open the popup');
  assert.equal(requests.length,0,'idle Gmail must not send a prompt');
  const tabCount = ctx.pages().length;
  await icon.click();
  // Change just the toolbar surface, leaving the inherited text color dark.
  const toolbar = page.locator('[role=toolbar]');
  await icon.waitFor();
  const popups = () => worker.evaluate(() => chrome.windows.getAll({windowTypes:['popup']}));
  const frameIn = async tab => {
    const isPopup = frame => frame.url().startsWith(root+'/panel.html#');
    return tab.frames().find(isPopup) || tab.waitForEvent('framenavigated',isPopup);
  };
  const first = await frameIn(page);
  await first.waitForFunction(()=>document.querySelector('.output')?.textContent==='First answer');
  assert.equal(await first.isVisible('#question[aria-label="Follow-up"]'),true,'composer available during first stream');
  await page.keyboard.press('Escape');
  assert.equal(await first.locator('#stop').getAttribute('aria-keyshortcuts'),null);
  await first.waitForSelector('#send:visible');
  assert.equal(requests.length,1);
  for (const [background, ink] of [['#303134','rgb(227, 227, 227)'], ['#f6f8fc','rgb(68, 71, 70)']]) {
    await toolbar.evaluate((row, bg) => {
      row.style.cssText = `background:${bg};color:#202124`;
    }, background);
    assert.equal(await icon.evaluate(b => getComputedStyle(b).borderWidth),'0px');
    await page.waitForFunction(color => getComputedStyle(document.querySelector('[title="Page Prompts"] path')).fill === color, ink);
    for (const hover of [false, true]) {
      if (hover) await icon.hover();
      else await page.mouse.move(0, 0);
      const transparent = await icon.evaluate(b => getComputedStyle(b).backgroundColor === 'rgba(0, 0, 0, 0)');
      assert.equal(transparent, !hover);
      // Measure actual rendered pixels, including any translucent hover layer.
      // A clipped screenshot can trigger mouseleave in headed Chromium.
      // Capture the viewport and crop afterwards instead.
      const box = await icon.boundingBox();
      const ratio = await page.evaluate(async ({png,box,hover}) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image,-Math.round(box.x),-Math.round(box.y));
        const luminance = (x,y) => {
          const [r,g,b] = Array.from(ctx.getImageData(x,y,1,1).data, n => n / 255)
            .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
          return 0.2126*r + 0.7152*g + 0.0722*b;
        };
        const b = luminance(4,20);
        if ((b !== luminance(1,1)) !== hover) throw new Error('Unexpected painted hover state');
        const contrast = [];
        for (let x=10; x<30; x++) for (let y=10; y<30; y++) {
          const a = luminance(x,y);
          contrast.push((Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05));
        }
        return contrast.sort((a,b)=>b-a)[24]; // Require at least 25 legible pixels.
      }, {png:(await page.screenshot({scale:'css'})).toString('base64'),box,hover});
      assert.ok(ratio >= 4.5, `Gmail ${background} hover=${hover} contrast ${ratio.toFixed(2)}:1`);
      console.log(`PASS Gmail ${background} hover=${hover} contrast ${ratio.toFixed(2)}:1`);
    }
  }
  await icon.evaluate(button => button.click());
  assert.equal((await worker.evaluate(() => chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']}))).length,0);
  await delay(200);
  assert.equal(requests.length,1);
  assert.equal((await popups()).length,0);
  await icon.click();
  await delay(300);
  assert.equal(requests.length,1,'clicking the site button must not regenerate a completed response');

  let popup = await frameIn(page);
  assert.equal(popup,first);
  assert.equal((await popups()).length,0,'no OS popup');
  assert.equal(ctx.pages().length,tabCount,'no new tab');
  const bounds = async frame => (await frame.frameElement()).boundingBox();
  const firstPopup = await bounds(popup);
  const width = await page.evaluate(()=>innerWidth);
  assert.equal(firstPopup.width,Math.min(780,Math.max(400,Math.floor(width/3)-24)));
  assert.equal(firstPopup.x,Math.round(width/4),'left edge starts a quarter of the way across the viewport');
  assert.equal(firstPopup.height,await page.evaluate(()=>innerHeight-32),'height capped to viewport');

  const checkStop = d => {
    const button = d.querySelector('#stop');
    const box = button.getBoundingClientRect();
    const icon = button.querySelector('svg rect')?.getBoundingClientRect();
    return button.textContent.trim() === 'Stop generating' && icon?.width >= 10 && icon.width === icon.height &&
      /px, /.test(d.defaultView.getComputedStyle(button).boxShadow) &&
      parseFloat(d.defaultView.getComputedStyle(button).fontSize) >= 15.6 && box.height >= 38 &&
      Math.abs(d.documentElement.clientWidth - box.right - 16) <= 1 &&
      box.bottom <= d.querySelector('#follow').getBoundingClientRect().top &&
      d.querySelector('#follow').getBoundingClientRect().bottom <= d.defaultView.innerHeight;
  };

  await popup.waitForSelector('#follow:visible');
  assert.equal(requests.length,1,'exactly one automatic request');
  assert.equal(await popup.isVisible('#preset'),false);
  assert.equal(await popup.isVisible('#run'),false);
  assert.equal(await popup.isVisible('#question'),true);
  assert.ok((await popup.locator('section').boundingBox()).height <= 50);
  const layout = await popup.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const close = rect('#close');
    return {top:close.top,right:innerWidth-close.right,hit:close.width,bar:rect('header').height,gutter:rect('section').left};
  });
  assert.ok(layout.top<=4 && layout.right<=4 && layout.hit>=32 && layout.bar<=38 && layout.gutter<=8,JSON.stringify(layout));
  const expectOpacity = value => page.waitForFunction(expected => {
    const host = document.querySelector('html > [popover]:popover-open');
    return host && Number(getComputedStyle(host).opacity) === expected;
  },value);
  // Playwright's frame.hover skips the outer document for cross-process frames.
  const moveMouse = (x,y) => execFileSync('xdotool',['mousemove',String(x),String(y)]);
  const origin = await page.evaluate(()=>({x:screenX,y:screenY+outerHeight-innerHeight}));
  const away = () => moveMouse(origin.x+width-40,origin.y+50);
  const clickOutside = () => page.mouse.click(width-40,100);
  away();
  await clickOutside();
  await delay(300);
  const host = page.locator('html > [popover]:popover-open');
  assert.equal(await host.evaluate(el=>getComputedStyle(el).opacity),'1','untouched popup stays opaque');
  moveMouse(origin.x+firstPopup.x+100,origin.y+firstPopup.y+150);
  await page.waitForSelector('html > [popover]:hover');
  await expectOpacity(1);
  away();
  await expectOpacity(.3);
  await popup.click('#question');
  away();
  await page.keyboard.type('draft');
  await delay(300);
  await expectOpacity(1);
  assert.equal(await popup.inputValue('#question'),'draft');
  await clickOutside();
  await expectOpacity(.3);
  const setOpacity = value => options.locator('#inactiveOpacity').evaluate((slider,v)=>{
    slider.value = v;
    slider.dispatchEvent(new Event('change'));
  },value);
  await setOpacity(60);
  await expectOpacity(.6);
  await setOpacity(100);
  await expectOpacity(1);
  await setOpacity(30);
  await expectOpacity(.3);
  keys('alt+p');
  await expectOpacity(1);
  assert.equal(await popup.inputValue('#question'),'draft');
  await popup.fill('#question','');
  console.log('PASS compact header and inactive opacity, hover, typing and live preference changes');
  await popup.click('#preview summary');
  assert.equal(await popup.innerText('#text'),'Bring boots.');
  await popup.click('#preview summary');
  await popup.press('#preview summary','Control+Enter');
  assert.equal(await popup.isVisible('#stop'),false);
  const panel = fn => popup ? popup.evaluate(`(${fn})(document)`) :
    options.evaluate(`(${fn})(chrome.extension.getViews().find(v => v.location.pathname==='/panel.html')?.document)`);
  const waitPanel = async fn => {
    for (let i=0; i<60; i++) {
      if (await panel(fn)) return;
      await delay(80);
    }
    throw new Error(`Panel timed out: ${fn}\n${await panel(d=>d?.body?.innerText ?? 'No panel open')}`);
  };
  assert.equal(await panel(d=>d?.querySelector('#text').textContent),'Bring boots.');
  const secure = await worker.evaluate(async () => {
    const [t] = await chrome.tabs.query({active:true, windowType:'normal'});
    const [f] = await chrome.scripting.executeScript({target:{tabId:t.id},func:async()=>{
      try {return !!(await chrome.storage.local.get('settings')).settings;} catch {return false;}
    }});
    return f.result === false;
  });
  assert.equal(secure,true);
  console.log('PASS isolated script cannot read API key');
  assert.equal(await panel(d=>d.querySelector('.output')?.innerText),'First answer complete');
  assert.equal(requests[0].path,'/v1/chat/completions');
  assert.equal(requests[0].auth,'Bearer test-only');
  assert.equal(requests[0].body.model,'local/model:7b');
  assert.ok(requests[0].body.messages[0].content.startsWith(summary));
  assert.equal(requests[0].body.max_completion_tokens,720);
  assert.equal(requests[0].body.reasoning_effort,'medium');
  assert.deepEqual(requests[0].body.provider,provider);
  assert.deepEqual(requests[0].body.stop,[' END','###']);
  assert.equal(requests[0].body.temperature,0);
  assert.equal(requests[0].body.seed,0);
  assert.doesNotMatch(JSON.stringify(requests),/Hidden/);
  console.log('PASS trusted Gmail launch, scoped capture, preview and Chat stream');
  assert.equal((await worker.evaluate(() => chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']}))).length,0);
  await panel(d => {d.querySelector('#question').value='What else?'; d.querySelector('#follow').requestSubmit()});
  await waitPanel(d => d.querySelectorAll('.output').length === 2 && d.querySelector('#stop').hidden);
  assert.deepEqual(requests[1].body.messages.slice(-2),[{role:'assistant',content:'First answer **complete**'},{role:'user',content:'What else?'}]);
  assert.equal(requests[1].body.top_p,0.85);
  assert.deepEqual(requests[1].body.provider,provider);
  stream = {};
  assert.ok(!await popup.isVisible('#run') && !await popup.isVisible('#preset'));
  await popup.click('#refresh');
  await popup.waitForSelector('#preset:visible');
  await popup.click('#run');
  await waitPanel(d=>d.querySelector('.output h2')?.textContent==='Findings');
  assert.ok(await panel(checkStop),'lower-right stop chip in popup');
  const originalStream = stream.push;
  await icon.click();
  keys('alt+p');
  await delay(300);
  assert.equal(requests.length,3,'repeated activation must leave the original stream running');
  assert.equal(stream.push,originalStream);
  await page.emulateMedia({colorScheme:'light'});
  await expectTheme(popup,mocha);
  const shadow = () => popup.locator('#stop').evaluate(el=>getComputedStyle(el).boxShadow);
  const darkShadow = await shadow();
  await page.emulateMedia({colorScheme:'dark'});
  await options.selectOption('#theme','light');
  await expectTheme(popup,latte);
  assert.notEqual(await shadow(),darkShadow);
  await options.selectOption('#theme','auto');
  await expectTheme(popup,mocha);
  await page.emulateMedia({colorScheme:'light'});
  await expectTheme(popup,latte);
  await options.selectOption('#theme','dark');
  for (const [name,bg] of [['dusk','rgb(24, 24, 37)'],['amoled','rgb(0, 0, 0)']]) {
    await options.selectOption('#darkTheme',name);
    await expectTheme(popup,bg);
  }
  await options.selectOption('#lightTheme','white');
  await options.selectOption('#theme','match');
  await page.evaluate(()=>document.body.style.background='#fff');
  await expectTheme(popup,'rgb(255, 255, 255)');
  await page.evaluate(()=>document.body.style.background='#121212');
  await expectTheme(popup,'rgb(0, 0, 0)');
  // Keep the message clear of the popup so sampling the shell would fail.
  await page.evaluate(()=>{
    const pane = document.querySelector('[role=main]');
    pane.style.cssText = 'position:fixed;inset:120px 0 0 65vw;background:white';
    pane.querySelector('.a3s').style.height = '200vh';
    const offscreen = pane.appendChild(document.createElement('div'));
    offscreen.className = 'a3s';
    offscreen.style.cssText = 'height:400vh;background:black';
  });
  await expectTheme(popup,'rgb(255, 255, 255)');
  await page.evaluate(()=>{
    document.body.style.background = 'white';
    document.querySelector('.a3s').style.background = '#141414';
  });
  await expectTheme(popup,'rgb(0, 0, 0)');
  await page.evaluate(()=>{
    const pane = document.querySelector('[role=main]');
    pane.lastElementChild.remove();
    pane.removeAttribute('style');
    pane.querySelector('.a3s').removeAttribute('style');
    document.body.style.background = '#121212';
  });
  console.log('PASS Match prioritizes the visible Gmail message over the opposite-colored shell');
  await page.evaluate(()=>{
    const sheet = document.body.appendChild(document.createElement('div'));
    sheet.style.cssText='position:fixed;inset:0;background:white';
  });
  await expectTheme(popup,'rgb(255, 255, 255)');
  await options.selectOption('#darkTheme','dark');
  await options.selectOption('#lightTheme','light');
  await expectTheme(popup,latte);
  assert.ok(await panel(checkStop),'theme switch keeps the stream running');
  console.log('PASS Auto follows the system, explicit themes persist and update mid-stream');
  stream.push(markdown[1]);
  await waitPanel(d=>d.querySelector('.output strong')?.textContent==='Quarterly results');
  assert.equal(await popup.innerText('.output ol[start="3"] ul code'),'item');
  assert.equal(await popup.innerText('.output em'),'up');
  assert.equal(await popup.innerText('.output del'),'draft');
  stream.push('A paragraph in a long reply.\n\n'.repeat(55)+markdown[2]);
  await waitPanel(d=>d.querySelector('.output pre code')?.textContent.includes('<b>'));
  assert.equal(await popup.innerText('.output td strong'),'42');
  assert.equal(await popup.locator('.output hr').count(),1);
  const scrollReply = async () => {
    const metrics = await popup.evaluate(() => {
      const answers = document.querySelector('#answers');
      const anchors = () => [...document.querySelectorAll('header,section,footer,#stop')].map(el=>el.getBoundingClientRect().top);
      answers.scrollTop = 0;
      const before = anchors();
      answers.scrollTop = answers.scrollHeight;
      return {before,after:anchors(),offset:answers.scrollTop,overflow:document.scrollingElement.scrollHeight-innerHeight};
    });
    assert.ok(metrics.offset>500 && metrics.overflow===0,JSON.stringify(metrics));
    assert.deepEqual(metrics.after,metrics.before);
  };
  await scrollReply();
  assert.ok(await panel(checkStop));
  assert.ok(await popup.evaluate(()=>document.querySelector('pre').getBoundingClientRect().bottom < document.querySelector('#stop').getBoundingClientRect().top));
  await popup.fill('#question','Not before the answer finishes');
  await popup.press('#question','Enter');
  await popup.fill('#question','my draft');
  await popup.getByRole('button',{name:'Stop generating'}).click();
  stream = null;
  await waitPanel(d=>d.querySelector('#notice').textContent.includes('Stopped'));
  assert.equal(await popup.isVisible('#retryQueue'),true,'Stop pauses the queue until retry');
  assert.equal(requests.length,3);
  await popup.click('#clearQueue');
  assert.equal(await popup.inputValue('#question'),'my draft');
  assert.equal(await popup.isVisible('#retryQueue'),false);
  await scrollReply();
  assert.equal(await popup.innerText('.output pre code'),'const x = "<b>";');
  console.log('PASS follow-up context and mid-stream cancellation');
  await options.bringToFront();
  await options.click('#parameters summary');
  await options.fill('#seed','1');
  await options.selectOption('#api','responses');
  assert.equal(await options.isVisible('#seed'),false);
  await options.fill('#key','');
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await options.selectOption('#api','chat');
  assert.equal(await options.inputValue('#seed'),'0');
  await page.bringToFront();
  await page.route('https://www.youtube.com/**',route => route.fulfill({contentType:'text/html',body:`<ytd-watch-flexy video-id="q123"><ytd-watch-metadata><h1>Solar panels</h1><div id="actions"><div id="top-level-buttons-computed"><button>Share</button></div></div></ytd-watch-metadata><ytd-transcript-segment-renderer><span class="segment-text">Test transcript</span></ytd-transcript-segment-renderer></ytd-watch-flexy>`}));
  await page.goto('https://www.youtube.com/watch?v=q123');
  stream = {};
  await icon.click();
  popup = await frameIn(page);
  await icon.waitFor();
  await waitPanel(d => d.querySelector('#text')?.textContent==='Test transcript');
  await waitPanel(d=>d.querySelector('.output h2')?.textContent==='Findings');
  stream.push(markdown.slice(1).join(''));
  await waitPanel(d=>d.querySelector('.output')?.textContent.includes('unsafe'));
  assert.equal(await popup.locator('.output img, .output script, .output b, .output [onerror]').count(),0);
  assert.equal(await popup.locator('.output a').count(),1);
  assert.equal(await popup.getAttribute('.output blockquote a','href'),'https://example.org/a');
  assert.match(await popup.getAttribute('.output a','rel'),/noreferrer/);
  assert.equal(await popup.isVisible('#stop'),true);
  stream.end();
  stream = null;
  await waitPanel(d => !d.querySelector('#send').hidden);
  assert.equal(await popup.innerText('.output th:first-child'),'Team');
  await popup.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:text=>window.copied=text}}));
  await popup.getByRole('button',{name:'Copy',exact:true}).click();
  assert.equal(await popup.evaluate(()=>window.copied),markdown.join(''));
  console.log('PASS live Markdown for both APIs, safe links, inert HTML/media and raw copy');
  assert.equal((await popups()).length,0);
  assert.equal(requests.length,4);
  assert.match(requests.at(-1).body.input[0].content,/^Summarize/);
  assert.match(requests.at(-1).body.input[1].content,/Test transcript/);
  await popup.click('#refresh');
  await popup.waitForSelector('#preset:visible');
  await popup.selectOption('#preset',{index:1});
  await popup.click('#run');
  await waitPanel(d => !d.querySelector('#send').hidden);
  const last = requests.at(-1);
  assert.equal(last.path,'/v1/responses');
  assert.equal(last.auth,undefined);
  assert.equal(last.body.max_output_tokens,720);
  assert.equal(last.body.temperature,0);
  assert.deepEqual(last.body.reasoning,{effort:'medium'});
  assert.deepEqual(last.body.provider,provider);
  assert.equal(last.body.seed,undefined);
  assert.equal(last.body.stop,undefined);
  assert.match(last.body.input[0].content,/Make an outline/);
  assert.match(last.body.input[1].content,/Test transcript/);
  assert.doesNotMatch(JSON.stringify(last),/boots/);
  console.log('PASS YouTube launch, custom preset, Responses, no key');
  await options.bringToFront();
  assert.equal(await options.inputValue('#mode'),'popup');
  assert.equal(await options.inputValue('#activation'),'run');
  await options.selectOption('#api','responses');
  await options.selectOption('#mode','sidebar');
  await options.selectOption('#theme','dark');
  await expectTheme(options,mocha);
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  if (!popup.isDetached()) await page.waitForEvent('framedetached',f=>f===popup);
  assert.equal(await icon.count(),1,'switching to the side panel keeps the YouTube launcher');
  popup = null;
  await page.bringToFront();
  await page.route('https://article.test/**',route=>route.fulfill({contentType:'text/html',body:'<article>The ducks have arrived.</article><aside>Ads</aside>'}));
  await page.goto('https://article.test/news');
  await page.mouse.click(200,180,{button:'right'});
  await delay(450);
  // Chromium 151, English: Page Prompts precedes View page source and Inspect.
  keys('End','Up','Up','Return');
  await waitPanel(d => d?.querySelector('#text')?.textContent==='The ducks have arrived.');
  await waitPanel(d => !d.querySelector('#send').hidden);
  assert.match(requests.at(-1).body.input[1].content,/The ducks have arrived/);
  assert.equal(requests.length,6);
  await waitPanel(d=>d.defaultView.getComputedStyle(d.body).backgroundColor==='rgb(30, 30, 46)');
  await options.selectOption('#theme','match');
  await page.evaluate(()=>document.body.style.background='#121212');
  await waitPanel(d=>d.defaultView.getComputedStyle(d.body).backgroundColor==='rgb(30, 30, 46)');
  await page.evaluate(()=>document.body.style.background='#fff');
  await waitPanel(d=>d.defaultView.getComputedStyle(d.body).backgroundColor==='rgb(239, 241, 245)');
  await options.selectOption('#theme','light');
  await waitPanel(d=>d.defaultView.getComputedStyle(d.body).backgroundColor==='rgb(239, 241, 245)');
  assert.ok(await panel(d=>!!d.querySelector('.output')),'changing themes keeps the side panel answer');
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
  await waitPanel(d => !d.querySelector('#send').hidden);
  assert.equal(requests.length,7);
  assert.equal(await panel(d=>d.querySelector('#kind').textContent),'Selection');
  console.log('PASS native Chrome selection menu');
  await options.bringToFront();
  await options.selectOption('#activation','preview');
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await page.bringToFront();
  const count = requests.length;
  await page.route('https://shortcuts.test/**',route=>route.fulfill({contentType:'text/html',body:'<article>A fresh page.</article>'}));
  await page.goto('https://shortcuts.test/');
  keys('alt+p');
  await waitPanel(d=>d.querySelector('#text').textContent==='A fresh page.');
  assert.equal(requests.length,count);
  // If already open Chrome may keep focus in the web page. Cycle panes natively.
  const focusPanel = async () => {
    for (let i=0; i<8; i++) {
      if (await panel(d=>d.hasFocus())) return;
      keys('F6');
      await delay(100);
    }
    throw new Error('Could not focus side panel');
  };
  assert.match(await panel(d=>d.body.innerText),/F6/);
  await focusPanel();
  // Some keyboard layouts need Shift to produce a digit or slash.
  await panel(d=>d.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'1',shiftKey:true,bubbles:true})));
  assert.equal(await panel(d=>d.querySelector('#preset').selectedIndex),0);
  keys('1');
  await waitPanel(d=>d.querySelector('#preset').selectedIndex===0);
  keys('2');
  await waitPanel(d=>d.querySelector('#preset').selectedIndex===1);
  assert.equal(requests.length,count);
  keys('ctrl+Return');
  await waitPanel(d=>d.querySelector('.output')?.textContent==='Second answer');
  assert.match(requests.at(-1).body.input[0].content,/Make an outline/);
  await panel(d=>d.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'/',shiftKey:true,bubbles:true})));
  assert.equal(await panel(d=>d.activeElement.id),'question');
  await panel(d=>d.querySelector('#settings').focus());
  keys('slash','1','shift+Return','2');
  await waitPanel(d=>d.querySelector('#question').value==='1\n2');
  assert.equal(await panel(d=>d.querySelector('#preset').selectedIndex),1);
  keys('Return');
  await waitPanel(d=>d.querySelectorAll('.output').length===2 && d.querySelector('#stop').hidden);
  assert.deepEqual(requests.at(-1).body.input.at(-1),{role:'user',content:'1\n2'});
  console.log('PASS native capture, preset, run and multi-line follow-up shortcuts');
  const previous = requests.at(-1);
  await panel(d=>d.querySelector('article:last-child .regenerate')?.click());
  await waitPanel(d=>d.querySelector('#stop').hidden);
  assert.notEqual(requests.at(-1),previous,'Regenerate must submit a new request');
  assert.deepEqual(requests.at(-1),previous,'Responses must replay exactly the same context');
  assert.deepEqual(requests.at(-1).body.provider,provider);
  assert.equal(await panel(d=>d.querySelectorAll('article').length),2);
  console.log('PASS side panel follow-up regeneration with Responses');
  stream = {};
  const sideStart = requests.length;
  await panel(d=>d.querySelector('article:last-child .regenerate').click());
  await waitPanel(d=>!!d.querySelector('article:last-child h2'));
  await panel(d=>{d.querySelector('#question').value='After the retry'; d.querySelector('#follow').requestSubmit()});
  stream.fail();
  await waitPanel(d=>d.querySelector('#stop').hidden);
  assert.equal(requests.length,sideStart+1);
  assert.ok(await panel(d=>!d.querySelector('#retryQueue').hidden));
  await panel(d=>d.querySelector('#retryQueue').click());
  await waitPanel(d=>!!d.querySelector('article:last-child h2'));
  assert.deepEqual(requests.at(-1),previous);
  stream.end();
  stream = null;
  await waitPanel(d=>d.querySelectorAll('.regenerate').length===3 && d.querySelector('#stop').hidden);
  assert.equal(requests.length,sideStart+3);
  assert.deepEqual(requests.at(-1).body.input.slice(-2),[{role:'assistant',content:markdown[0]},{role:'user',content:'After the retry'}]);
  console.log('PASS side panel queue paused on failed regeneration and resumed after retry');
  stream = {};
  await panel(d=>d.querySelector('article:last-child .regenerate').click());
  await waitPanel(d=>!!d.querySelector('article:last-child h2'));
  await panel(d=>{
    d.querySelector('#question').value='Last in queue';
    d.querySelector('#follow').requestSubmit();
    d.querySelector('#question').value='Keep this draft';
  });
  stream.holdFirst = true;
  stream.end();
  await waitPanel(d=>d.querySelectorAll('article').length===4);
  for (let i=0; i<60 && requests.length<sideStart+5; i++) await delay(50);
  const interrupted = requests.at(-1);
  assert.equal(interrupted.body.input.at(-1).content,'Last in queue');
  stream.fail();
  stream = null;
  await waitPanel(d=>d.querySelector('#stop').hidden);
  assert.ok(await panel(d=>!d.querySelector('#retryQueue').hidden),'last question recoverable despite newer draft');
  await panel(d=>d.querySelector('#retryQueue').click());
  await waitPanel(d=>d.querySelectorAll('.regenerate').length===4 && d.querySelector('#stop').hidden);
  assert.equal(requests.length,sideStart+6);
  assert.deepEqual(requests.at(-1),interrupted);
  assert.equal(await panel(d=>d.querySelector('#question').value),'Keep this draft');
  console.log('PASS retry of last queued question after failure before first token, newer draft preserved');
  keys('alt+shift+m');
  await options.waitForFunction(async ()=>(await chrome.tabs.getCurrent()).active);
  await options.click('#shortcuts summary');
  await options.waitForFunction(()=>document.querySelector('#captureKeys').textContent==='Alt+P');
  assert.equal(await options.innerText('#settingsKeys'),'Alt+Shift+M');
  await options.reload();
  await options.selectOption('#api','chat');
  await options.click('#parameters summary');
  assert.equal(await options.inputValue('#seed'),'0');
  await options.click('#clearParams');
  await options.keyboard.press('Control+s');
  await options.locator('#status').getByText('Saved').waitFor();
  assert.deepEqual(await options.evaluate(async ()=>(await chrome.storage.local.get('settings')).settings.parameters),{});
  await page.bringToFront();
  await page.evaluate(()=>getSelection().selectAllChildren(document.querySelector('article')));
  keys('alt+p');
  await waitPanel(d=>d.querySelector('#kind').textContent==='Selection');
  await focusPanel();
  keys('ctrl+Return');
  await waitPanel(d=>d.querySelector('.output')?.textContent==='First answer');
  assert.ok(await panel(checkStop),'lower-right stop chip in side panel');
  assert.equal(await panel(d=>d.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))),true);
  keys('Escape');
  await waitPanel(d=>!d.querySelector('#follow').hidden && d.querySelector('.output strong')?.textContent==='complete');
  assert.deepEqual(Object.keys(requests.at(-1).body).sort(),['messages','model','stream']);
  console.log('PASS settings, reset, save, selection and Escape leaves generation alone');
  const timeline = ['First post','Second post'].map((text,i)=>`
    <article data-testid="tweet" style="padding:20px">
      <a href="/user${i}/status/${i+1}"><time>1h</time></a>
      <div data-testid="tweetText">${text}</div>
      ${i ? '<div role="link"><div data-testid="User-Name">Ada @ada</div><div data-testid="tweetText">Original claim</div></div>' : ''}
      <div role="group" style="display:flex"><button data-testid="reply">Reply</button></div>
    </article>`).join('');
  await page.route('https://x.com/**',route=>route.fulfill({contentType:'text/html',body:timeline}));
  const idle = requests.length;
  await page.goto('https://x.com/user0/status/1');
  await icon.last().click();
  await waitPanel(d=>d.querySelector('#kind').textContent==='Post' && d.querySelector('#text').textContent==='Second post\n\nQuoted post by @ada:\nOriginal claim');
  assert.equal(requests.length,idle,'X respects preview mode');
  console.log('PASS X side panel previews the clicked reply with its quote');
  const before = requests.length;
  await options.bringToFront();
  await options.selectOption('#activation','run');
  await options.locator('.up').last().click();
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await page.bringToFront();
  await page.goto('https://mail.google.com/mail/u/0/#inbox/def');
  // Compare like for like: the launcher's inline background changes on hover.
  await icon.hover();
  await page.waitForSelector('[title="Page Prompts"]:hover');
  const mailHTML = await page.content();
  await icon.click();
  await waitPanel(d => d.querySelector('#kind').textContent==='Email' && !d.querySelector('#send').hidden && !d.querySelector('#follow').hidden);
  assert.equal(await page.content(),mailHTML);
  assert.equal(await icon.count(),1);
  assert.equal(requests.length,before+1);
  assert.match(requests.at(-1).body.messages[0].content,/^Make an outline/);
  await page.locator('.a3s').first().evaluate(el=>el.remove());
  await icon.waitFor({state:'detached'});
  keys('alt+p');
  await waitPanel(d=>d.querySelector('#title').textContent.includes('Open a message'));
  assert.equal(requests.length,before+1);
  console.log('PASS sidebar Gmail activation, reordered default and no send on unreadable source');
  await options.bringToFront();
  await options.selectOption('#mode','popup');
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await options.waitForFunction(async () => !(await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})).length);
  await page.bringToFront();
  await page.goto('https://article.test/news');
  const parentHeight = await page.evaluate(async () => Math.min(1200, screen.availHeight));
  await options.evaluate(async height => chrome.windows.update((await chrome.windows.getCurrent()).id, {height}), parentHeight);
  await page.waitForFunction(()=>document.hasFocus());
  away();
  keys('alt+p');
  const floating = await frameIn(page);
  await floating.waitForSelector('#send:visible');
  await expectOpacity(1);
  keys('Tab');
  await floating.waitForFunction(()=>document.hasFocus() && document.activeElement.matches(':focus-visible'));
  await expectOpacity(1);
  await clickOutside();
  await expectOpacity(.3);
  console.log('PASS keyboard-only first focus and blur');
  const initial = await bounds(floating);
  assert.equal(initial.x,Math.round(width/4));
  assert.equal(initial.height,Math.min(await page.evaluate(()=>innerHeight-32),1080));
  assert.equal((await popups()).length,0);
  assert.equal(requests.length,before+2);
  assert.match(requests.at(-1).body.messages[1].content,/The ducks have arrived/);
  assert.ok(!await floating.isVisible('#run'));
  const drag = async (locator,dx,dy) => {
    const box = await locator.boundingBox();
    const x = box.x+box.width/2, y = box.y+box.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:6});
    await page.mouse.up();
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  };
  await drag(floating.locator('header h1'),90,0);
  const moved = await bounds(floating);
  assert.equal(moved.x,initial.x+90);
  await drag(floating.locator('#resize'),-110,-140);
  const resized = await bounds(floating);
  assert.equal(resized.height,moved.height-140);
  assert.equal(resized.width,Math.max(320,moved.width-110));
  // Let the cross-process frame finish resizing before clicking its controls.
  await floating.waitForFunction(width=>innerWidth===width,resized.width);
  await floating.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await floating.click('#refresh');
  await floating.waitForSelector('#preset:visible');
  assert.ok(await floating.evaluate(()=>{
    const form = document.querySelector('#follow');
    return ['preset','run','question'].every(id=>form.contains(document.getElementById(id))) &&
      innerHeight-form.getBoundingClientRect().bottom < 40 && document.documentElement.scrollWidth<=innerWidth;
  }),'first-turn preset and text share the bottom composer at minimum width');
  assert.equal(await floating.textContent('#text'),'The ducks have arrived.');
  assert.equal(requests.length,before+2,'manual preview must not replay a launch');
  away();
  await clickOutside();
  await expectOpacity(.3);
  await page.evaluate(()=>getSelection().selectAllChildren(document.querySelector('article')));
  keys('alt+p');
  await expectOpacity(1);
  assert.deepEqual(await bounds(floating),resized);
  assert.ok(await floating.isVisible('#preset'));
  assert.equal(requests.length,before+2,'reactivation preserves manual preview');
  await floating.click('#refresh');
  await floating.waitForFunction(()=>document.querySelector('#kind').textContent==='Selection');
  await floating.click('#run');
  await floating.waitForSelector('#send:visible');
  assert.equal(requests.length,before+3);
  console.log('PASS in-tab launch, drag, resize, manual preview and reuse');
  const setPosition = async value => {
    await options.locator('#popupPosition').fill(String(value));
    await options.waitForFunction(async n=>(await chrome.storage.local.get('popupPosition')).popupPosition===n,value);
  };
  await setPosition(37);
  assert.deepEqual(await bounds(floating),resized,'changing the default leaves open popups alone');
  const other = await ctx.newPage();
  await other.route('http://news.test/**',route=>route.fulfill({contentType:'text/html',
    headers:{'Content-Security-Policy':"default-src 'none'; frame-src 'none'"},body:'<article>Other article</article>'}));
  await other.goto('http://news.test/');
  keys('alt+p');
  const another = await frameIn(other);
  await another.waitForSelector('#follow:visible');
  assert.equal((await bounds(another)).x,Math.round(width*0.37));
  assert.equal(await another.textContent('#text'),'Other article');
  assert.equal(await floating.textContent('#text'),'The ducks have arrived.');
  assert.equal((await popups()).length,0);
  const detached = other.waitForEvent('framedetached',f=>f===another);
  await another.click('#close');
  await detached;
  assert.equal(await options.isChecked('#autoClose'),true);
  // Exercise each same-document navigation independently, including insecure HTTP.
  await options.selectOption('#activation','preview');
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await other.bringToFront();
  for (const [position,change] of [
    [0,()=>location.hash='next'],
    [100,()=>history.pushState({},'', '?view=2#next')],
    [25,()=>history.replaceState({},'', '/read?view=2#next')]
  ]) {
    await setPosition(position);
    keys('alt+p');
    const frame = await frameIn(other);
    await frame.waitForSelector('#preset:visible');
    const rect = await bounds(frame);
    const expectedX = {0:16, 100:width-rect.width-16, 25:Math.round(width/4)};
    assert.equal(rect.x,expectedX[position]);
    await other.evaluate(()=>history.replaceState({foo:1},'',location.href));
    await delay(120);
    assert.equal(frame.isDetached(),false);
    const closed = other.waitForEvent('framedetached',f=>f===frame);
    await other.evaluate(change);
    await closed;
  }
  await options.uncheck('#autoClose');
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await options.reload();
  await options.locator('.name').first().waitFor();
  assert.equal(await options.isChecked('#autoClose'),false);
  await other.bringToFront();
  keys('alt+p');
  const kept = await frameIn(other);
  await kept.waitForSelector('#preset:visible');
  await other.evaluate(()=>{location.hash='kept';history.pushState({},'', '?test=1'); history.back()});
  await delay(500);
  assert.equal(await kept.textContent('#text'),'Other article');
  await kept.fill('#question','Which article?');
  await kept.press('#question','Enter');
  await kept.waitForSelector('#send:visible');
  assert.match(requests.at(-1).body.messages[0].content,/^Which article/);
  assert.match(requests.at(-1).body.messages[1].content,/Other article/);
  console.log('PASS auto-close defaults on, ignores same URL, detects hash, params, path and respects opt-out');
  await other.close();
  await page.bringToFront();
  assert.equal(await floating.textContent('#text'),'The ducks have arrived.');
  await page.reload();
  await delay(250);
  assert.equal(page.frames().length,1);
  assert.equal(requests.length,before+5,'reload does not replay the prompt');
  console.log('PASS tab isolation, close, navigation and no replay');
  keys('alt+p');
  const chat = await frameIn(page);
  await chat.waitForSelector('#preset:visible');
  await chat.click('#run');
  await chat.waitForSelector('#send:visible');
  const original = requests.at(-1);
  const ask = async question => {
    await chat.fill('#question',question);
    await chat.click('#send');
    await chat.waitForSelector('#send:visible');
  };
  await ask('What else?');
  const followUp = requests.at(-1);
  const retry = chat.getByRole('button',{name:'Regenerate',exact:true});
  assert.equal(await retry.count(),2);
  await chat.fill('#question','draft');
  const start = requests.length;
  stream = {};
  await retry.last().click();
  await chat.waitForSelector('article:last-child .output h2');
  assert.equal(await retry.first().isDisabled(),true);
  assert.equal(requests.length,start+1);
  assert.deepEqual(requests.at(-1),followUp);
  stream.push(' revision**');
  stream.end();
  stream = null;
  await chat.waitForSelector('#send:visible');
  assert.equal(await chat.inputValue('#question'),'draft');
  assert.equal(await chat.locator('article').count(),2);
  assert.equal(await chat.innerText('article:last-child strong'),'Quarterly revision');
  await ask('And then?');
  assert.deepEqual(requests.at(-1).body.messages,[...followUp.body.messages,
    {role:'assistant',content:markdown[0]+' revision**'}, {role:'user',content:'And then?'}]);
  const saved = await chat.innerText('#answers');
  await retry.nth(1).click();
  await chat.getByRole('button',{name:'Cancel'}).click();
  assert.equal(requests.length,start+2);
  stream = {};
  await retry.nth(1).click();
  await chat.locator('dialog .primary').click();
  await chat.waitForSelector('article:last-child h2');
  assert.deepEqual(requests.at(-1),followUp);
  await chat.click('#stop');
  await chat.waitForSelector('#send:visible');
  assert.equal(await chat.innerText('#answers'),saved,'Stop restores the original thread');
  stream = {};
  await retry.last().click();
  await chat.waitForSelector('article:last-child h2');
  stream.fail();
  await chat.waitForSelector('#send:visible');
  assert.match(await chat.innerText('#notice'),/Original answer kept/);
  assert.equal(await chat.innerText('#answers'),saved,'Failed replacement restores the original thread');
  stream = null;
  await retry.first().click();
  await chat.locator('dialog .primary').click();
  await chat.waitForSelector('#send:visible');
  assert.deepEqual(requests.at(-1),original);
  assert.equal(await chat.locator('article').count(),1);
  assert.equal(requests.length,start+5);
  console.log('PASS popup regeneration, draft, updated context, cancellation and earlier turns');
  await options.bringToFront();
  await options.selectOption('#activation','run');
  await options.click('#save');
  await options.locator('#status').getByText('Saved').waitFor();
  await page.bringToFront();
  await page.goto('https://x.com/home');
  const initialPosts = requests.length;
  await icon.nth(1).waitFor();
  await icon.first().evaluate(b=>b.click());
  await delay(250);
  assert.equal(page.frames().length,1);
  stream = {};
  await icon.last().click();
  const postPanel = await frameIn(page);
  await postPanel.waitForSelector('.output h2');
  assert.equal(requests.at(-1).body.messages[1].content,'Post: @user1\n\nSecond post\n\nQuoted post by @ada:\nOriginal claim');
  await icon.last().click();
  await delay(250);
  stream.end();
  stream = null;
  await postPanel.waitForSelector('#send:visible');
  await postPanel.fill('#question','draft');
  await icon.last().click();
  await delay(250);
  assert.equal(await postPanel.inputValue('#question'),'draft');
  assert.equal(requests.length,initialPosts+1);
  await icon.first().click();
  await postPanel.waitForFunction(()=>document.querySelector('#text').textContent==='First post');
  await postPanel.waitForSelector('#send:visible');
  assert.equal(requests.at(-1).body.messages[1].content,'Post: @user0\n\nFirst post');
  assert.equal(requests.length,initialPosts+2);
  assert.equal(await postPanel.locator('article').count(),1);
  stream = {};
  await postPanel.fill('#question','Still on the first post');
  await postPanel.press('#question','Enter');
  await postPanel.waitForSelector('.output h2');
  await postPanel.fill('#question','Private to first post');
  await postPanel.press('#question','Enter');
  stream = null;
  await icon.last().click();
  await postPanel.waitForFunction(()=>document.querySelector('#text').textContent.startsWith('Second post'));
  await postPanel.waitForSelector('#send:visible');
  assert.equal(requests.length,initialPosts+4);
  assert.equal(await postPanel.innerText('#queueCount'),'');
  assert.equal(requests.at(-1).body.messages.length,2);
  console.log('PASS X popup, exact post requests, repeat suppression and switching posts');
  // Real extension frame + loopback endpoint. Use distinct bytes to check
  // order and ensure regeneration reuses the captured attachments.
  const photo = n => `https://pbs.twimg.com/media/Test${n}?format=jpg&name=large`;
  const bytes = n => Buffer.from([255,216,255,n,255,217]);
  const fetched = [];
  await ctx.route('https://pbs.twimg.com/**',route=>{
    const req = route.request();
    if (req.resourceType() !== 'fetch') return route.abort();
    assert.ok(!req.headers().authorization);
    const n = Number(req.url().match(/Test(\d+)/)[1]);
    fetched.push(n);
    return route.fulfill({contentType:'image/jpeg',body:bytes(n),headers:{'Access-Control-Allow-Origin':'*'}});
  });
  for (const api of ['chat','responses']) {
    await worker.evaluate(async api=>{
      const {settings}=await chrome.storage.local.get('settings');
      await chrome.storage.local.set({settings:{...settings,api}});
    },api);
    await page.goto('https://x.com/home');
    await page.locator('article').first().evaluate((el,urls)=>{
      const card = document.createElement('div');
      card.dataset.testid = 'quoteTweet';
      card.innerHTML = '<a href="/ada/status/3">1h</a><div data-testid="tweetText">Evidence</div>';
      for (const [i,src] of urls.entries()) {
        const img = new Image();
        img.src = src;
        (i < 7 ? el : card).append(img);
      }
      el.append(card);
    }, Array.from({length:10},(_,i)=>photo(i+1)));
    fetched.length=0;
    stream = {};
    const baseline = requests.length;
    await icon.first().click();
    const panel = await frameIn(page);
    await panel.waitForSelector('.output h2');
    assert.equal(await panel.isVisible('#question'),true);
    await panel.fill('#question','What is in the first image?');
    await panel.press('#question','Enter');
    assert.equal(await panel.inputValue('#question'),'');
    await panel.fill('#question','Compare it with the last one.');
    await panel.getByRole('button',{name:'Queue',exact:true}).click();
    await panel.press('#question','Enter'); // blank submission
    await panel.getByText('2 queued',{exact:true}).waitFor();
    await panel.fill('#question','unsent draft');
    assert.equal(requests.length,baseline+1);
    const ids = [1,2,3,4,7,8,9,10];
    const expected = [{type:api==='chat'?'text':'input_text',text:'Post: @user0\n\nFirst post\n\nQuoted post by @ada (images 6, 7, 8):\nEvidence'},...ids.map(n=>{
      const url=`data:image/jpeg;base64,${bytes(n).toString('base64')}`;
      return api==='chat'?{type:'image_url',image_url:{url}}:{type:'input_image',image_url:url};
    })];
    const sent = () => requests.at(-1).body[api==='chat'?'messages':'input'];
    assert.deepEqual(sent()[1].content,expected);
    assert.match(await panel.textContent('#count'),/8 images/);
    const context = sent().slice();
    for (const [i,question] of ['What is in the first image?','Compare it with the last one.','Any caveats?'].entries()) {
      const suffix = ` response ${i}**`;
      stream.push(suffix);
      stream.end();
      await panel.locator('.output h2').nth(i+1).waitFor();
      assert.equal(requests.length,baseline+i+2);
      context.push({role:'assistant',content:markdown[0]+suffix},{role:'user',content:question});
      assert.deepEqual(sent(),context);
      if (!i) {
        assert.equal(await panel.inputValue('#question'),'unsent draft');
        await panel.fill('#question','Any caveats?');
        await panel.press('#question','Enter');
        await panel.fill('#question','keep typing');
      }
    }
    stream.end();
    stream = null;
    await panel.waitForSelector('#send:visible');
    assert.equal(await panel.inputValue('#question'),'keep typing');
    assert.equal(requests.length,baseline+4);
    console.log('PASS',api,'three follow-ups released one at a time with completed context and draft preserved');
    await panel.locator('.regenerate').last().click();
    await panel.waitForSelector('#send:visible');
    assert.deepEqual(sent()[1].content,expected);
    assert.deepEqual(fetched.sort((a,b)=>a-b),ids);
    console.log('PASS',api,'ordered inline X images, follow-up and regeneration');
  }
  assert.deepEqual(errors,[]);
} finally {
  await ctx.close();
  server.closeAllConnections();
  server.close();
}
