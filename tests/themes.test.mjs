import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {resolve} from 'node:path';

let context, page;
before(async () => {
  const ext = resolve(process.env.EXT || 'extension');
  context = await chromium.launchPersistentContext('', {
    executablePath:process.env.CHROME || '/usr/bin/chromium',
    args:[`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    colorScheme:'light'
  });
  context.setDefaultTimeout(6500);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  page = await context.newPage();
  await page.goto(new URL('options.html',worker.url()).href);
});
after(() => context?.close());

const colors = () => page.evaluate(() => {
  const style = selector => getComputedStyle(document.querySelector(selector));
  return {
    scheme:style('html').colorScheme,
    background:style('body').backgroundColor,
    surface:style('.appearance').backgroundColor,
    text:style('body').color,
    accent:style('#add').color,
    primary:style('#save').backgroundColor
  };
});

for (const [value, label, background, surface, accent] of [
  ['dusk','Mocha Dusk','rgb(24, 24, 37)','rgb(17, 17, 27)','rgb(180, 190, 254)'],
  ['amoled','AMOLED','rgb(0, 0, 0)','rgb(0, 0, 0)','rgb(203, 166, 247)']
]) {
  test(`Settings applies ${label} immediately and restores it on reload`, async () => {
    assert.equal(await page.locator(`#theme option[value="${value}"]`).count(),1,`Missing ${label} option`);
    await page.selectOption('#theme',{label});
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme,value);
    assert.deepEqual(await page.evaluate(() => chrome.storage.local.get('theme')),{theme:value});
    const expected = {scheme:'dark',background,surface,text:'rgb(205, 214, 244)',accent,primary:'rgb(203, 166, 247)'};
    assert.deepEqual(await colors(),expected);
    await page.reload();
    await page.locator('#theme:enabled').waitFor();
    assert.equal(await page.inputValue('#theme'),value);
    assert.deepEqual(await colors(),expected);
  });
}

test('Dark and Light override the system while Auto tracks it', async () => {
  const mocha = 'rgb(30, 30, 46)', latte = 'rgb(239, 241, 245)';
  for (const [value, system, expected] of [['dark','light',mocha],['light','dark',latte],['auto','dark',mocha]]) {
    await page.emulateMedia({colorScheme:system});
    await page.selectOption('#theme',value);
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme,value);
    assert.equal((await colors()).background,expected);
  }
  await page.emulateMedia({colorScheme:'light'});
  assert.equal((await colors()).background,latte);
});
