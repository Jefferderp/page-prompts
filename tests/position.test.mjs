import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright-core';

const ext = resolve(process.env.EXT || 'extension');
const launch = profile => chromium.launchPersistentContext(profile, {
  executablePath:process.env.CHROME || '/usr/bin/chromium',
  args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`],
  viewport:{width:1400,height:900}
});
async function open(ctx,url) {
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  await page.route('https://**/*',route=>route.fulfill({contentType:'text/html',body:'<article>Test</article>'}));
  await page.goto(url);
  await worker.evaluate(async url=>{
    const tab = (await chrome.tabs.query({})).find(t=>t.url===url);
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['overlay.js']});
  },url);
  const popup = page.locator('html > [popover]:popover-open');
  await popup.waitFor();
  return {page,box:()=>popup.boundingBox()};
}
async function drag({page,box},dx,dy,resize=false) {
  const {x,y,width,height} = await box();
  const left=x+(resize ? width-8 : 50), top=y+(resize ? height-8 : 18);
  await page.mouse.move(left,top);
  await page.mouse.down();
  await page.mouse.move(left+dx,top+dy,{steps:5});
  await page.mouse.up();
}

test('only deliberate adjustments write geometry, even on a narrow tab',async t=>{
  const ctx = await launch('');
  t.after(()=>ctx.close());
  const first = await open(ctx,'https://x.com/home?private=yes#anchor');
  const storage = ()=>ctx.serviceWorkers()[0].evaluate(()=>chrome.storage.local.get(null));
  await first.page.setViewportSize({width:340,height:800});
  await first.page.waitForFunction(()=>document.querySelector('[popover]').getBoundingClientRect().width===308);
  await drag(first,0,0);
  assert.deepEqual(await storage(),{});
  await drag(first,0,-200,true);
  await drag(first,0,100);
  const next = await open(ctx,'https://x.com/home');
  assert.equal((await next.box()).y,116);
  assert.deepEqual(await storage(),{'popupBounds:x.com':{x:16,y:116,width:320,height:568}});
});

test('manual popup placement follows the host across tabs and a full browser restart',async t=>{
  const profile = await mkdtemp(join(tmpdir(),'pp-'));
  let ctx;
  t.after(async()=>{
    await ctx?.close();
    await rm(profile,{recursive:true,force:true});
  });
  ctx = await launch(profile);
  const first = await open(ctx,'https://mail.google.com/mail/u/0/#inbox');
  const initial = await first.box();
  await drag(first,-60,-170,true);
  await drag(first,230,95);
  const saved = await first.box();
  assert.deepEqual(saved,{x:initial.x+230,y:initial.y+95,width:initial.width-60,height:initial.height-170});
  const second = await open(ctx,'https://mail.google.com/mail/u/1/?view=1#sent');
  assert.deepEqual(await second.box(),saved,'another tab on the same host');
  const other = await open(ctx,'https://x.com/home');
  assert.deepEqual(await other.box(),initial,'unrelated site starts at the default');
  // A resize against the lower edge has no effect. It must not pin the
  // current auto size when a subsequent move saves the coordinates.
  await drag(other,0,10,true);
  await drag(other,-120,0);
  await second.page.bringToFront();
  await drag(second,-45,30);
  const latest = await second.box();
  assert.equal(latest.x,saved.x-45);
  assert.deepEqual(await first.box(),saved,'open popups stay put');
  await ctx.close();
  ctx = await launch(profile);
  const restored = await open(ctx,'https://mail.google.com/');
  assert.deepEqual(await restored.box(),latest,'most recent move wins after restart');
  await restored.page.setViewportSize({width:360,height:480});
  await restored.page.waitForFunction(()=>document.querySelector('[popover]').getBoundingClientRect().right<=innerWidth-16);
  assert.deepEqual(await restored.box(),{x:16,y:16,width:328,height:448});
  assert.deepEqual(await (await open(ctx,'https://mail.google.com/again')).box(),latest,'clamping is temporary');
  const movedOnly = await open(ctx,'https://x.com/another');
  assert.deepEqual(await movedOnly.box(),{...initial,x:initial.x-120});
  await movedOnly.page.setViewportSize({width:1800,height:1200});
  await movedOnly.page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert.equal((await movedOnly.box()).height,1080,'an ineffective resize must not lock the height');
});
