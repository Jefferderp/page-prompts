// Run in a disposable headed Chromium with the actual extension installed.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const ext = resolve(process.env.EXT || 'extension');
const ctx = await chromium.launchPersistentContext('', {
  executablePath:process.env.CHROME || '/usr/bin/chromium', headless:false, viewport:null,
  args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`, '--no-first-run']
});
ctx.setDefaultTimeout(6500);
try {
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  const id = new URL(worker.url()).hostname;
  console.log('Privacy checks',manifest.version);
  for (const [url,body] of [
    ['https://x.com/home','<article data-testid="tweet"><div data-testid="tweetText">Post</div><div role="group"><button data-testid="reply">Reply</button></div></article>'],
    ['https://x.com.example.test/home','<article data-testid="tweet"><div data-testid="tweetText">Post</div><div role="group"><button data-testid="reply">Reply</button></div></article>'],
    ['https://mail.google.com/mail/u/0/#inbox/test','<div role="main"><div role="toolbar"><button>Archive</button></div><h2 class="hP">Plan</h2><div class="a3s">Agenda</div></div>'],
    ['https://www.youtube.com/watch?v=q123','<ytd-watch-flexy video-id="q123"><ytd-watch-metadata><h1>Trip</h1><div id="actions"><button>Share</button></div></ytd-watch-metadata><ytd-transcript-segment-renderer><span class="segment-text">Captions</span></ytd-transcript-segment-renderer></ytd-watch-flexy>'],
    ['https://article.test/story','<article>Morning news</article>'],
    ['https://mail.google.com.example.test/mail/','<div role="main"><div role="toolbar"><button>Archive</button></div><div class="a3s">Agenda</div></div>']
  ]) {
    const page = await ctx.newPage();
    const html = `<!DOCTYPE html><html><head><title>Fixture</title></head><body>${body}</body></html>`;
    await page.route(new URL(url).origin+'/**',route => route.fulfill({contentType:'text/html',body:html}));
    await page.goto(url);
    const cdp = await ctx.newCDPSession(page);
    const supported = ['mail.google.com','www.youtube.com','x.com'].includes(new URL(url).hostname);
    const button = page.locator('button[title="Page Prompts"]');
    const checkIdle = async () => {
      // Allow deferred toolbar mounts, then exercise SPA and resize observers.
      await page.evaluate(() => {
        document.body.appendChild(document.createElement('i')).remove();
        dispatchEvent(new Event('resize'));
        document.dispatchEvent(new Event('yt-navigate-finish'));
      });
      await delay(450);
      assert.equal(await button.count(),supported ? 1 : 0,`idle button on ${url}`);
      if (supported) assert.ok(await button.isVisible());
      else assert.equal(await page.content(),html);
      assert.equal(page.frames().length,1);
      assert.equal(await page.locator('html > [popover]').count(),0);
      assert.equal(await page.evaluate(() => document.styleSheets.length + document.adoptedStyleSheets.length),0);
      const {data} = await cdp.send('Page.captureSnapshot',{format:'mhtml'});
      const archive = data.replace(/=\r?\n/g,'').replace(/=([\da-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
      assert.ok(archive.includes('Fixture'));
      if (!supported) assert.doesNotMatch(archive,/Page Prompts|page-prompts/i);
      assert.doesNotMatch(archive,/chrome-extension:|panel\.html/i);
      assert.ok(!archive.includes(id));
    };
    await checkIdle();
    const activate = async () => {
      const shown = page.waitForEvent('framenavigated',f=>f.url().startsWith(`chrome-extension://${id}/panel.html#`));
      if (supported) await button.click();
      else execFileSync('xdotool',['key','alt+p']);
      const popup = await shown;
      await popup.waitForSelector('#close:visible');
      assert.equal(await button.count(),supported ? 1 : 0);
      return popup;
    };
    const popup = await activate();
    // Exercise normal keyboard dismissal, independent of iframe hover timing.
    await Promise.all([page.waitForEvent('framedetached',f=>f===popup), popup.press('#close','Enter')]);
    await checkIdle();
    await activate();
    await page.evaluate(() => location.hash = 'next');
    await checkIdle();
    await activate();
    await page.evaluate(() => document.querySelector('html > [popover]').remove());
    await checkIdle();
    await page.close();
    console.log('PASS idle, closed, navigated and removed:',url);
  }
  const matches = ['https://mail.google.com/*','https://www.youtube.com/*','https://x.com/*'];
  assert.deepEqual(manifest.content_scripts,[{matches,js:['embed.js']}]);
  assert.deepEqual(manifest.host_permissions,matches);
  assert.deepEqual(await worker.evaluate(()=>chrome.scripting.getRegisteredContentScripts()),[]);
} finally {
  await ctx.close();
}
