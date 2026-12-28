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

test('popup position starts at 25%, saves independently and falls back on invalid values',async () => {
  const slider = page.getByRole('slider',{name:'Popup starting position'});
  await page.locator('.name').first().waitFor();
  assert.equal(await slider.count(),1);
  assert.equal(await slider.getAttribute('aria-valuetext'),'25%');
  await slider.press('Home');
  await page.waitForFunction(async ()=>(await chrome.storage.local.get('popupPosition')).popupPosition===0);
  await page.reload();
  await page.locator('#popupPosition:enabled').waitFor();
  assert.equal(await slider.inputValue(),'0');
  assert.equal(await page.textContent('#positionValue'),'0%');
  assert.equal(await page.evaluate(async ()=>(await chrome.storage.local.get('settings')).settings),undefined);
  await page.evaluate(()=>chrome.storage.local.set({popupPosition:101}));
  await page.waitForFunction(()=>document.querySelector('#popupPosition').value==='25');
  await page.evaluate(()=>chrome.storage.local.remove('popupPosition'));
});

test('clearing site placements leaves the default and unrelated preferences alone',async () => {
  const reset = page.getByRole('button',{name:'Forget all site positions'});
  const rect = {x:123,y:16};
  const prefs = {popupPosition:44,inactiveOpacity:85};
  await page.evaluate(data=>chrome.storage.local.set(data),{...prefs,'popupBounds:x.com':rect,'popupBounds:mail.google.com':rect});
  assert.equal(await reset.count(),1);
  await reset.click();
  await page.waitForFunction(async()=>!Object.keys(await chrome.storage.local.get()).some(k=>k.startsWith('popupBounds:')));
  assert.deepEqual(await page.evaluate(()=>chrome.storage.local.get(['popupPosition','inactiveOpacity'])),prefs);
  await page.evaluate(()=>chrome.storage.local.remove(['popupPosition','inactiveOpacity']));
});

test('inactive popup opacity defaults to 30%, persists independently and rejects invalid storage',async () => {
  const slider = page.getByRole('slider',{name:'Inactive popup opacity'});
  await page.locator('#inactiveOpacity:enabled').waitFor();
  assert.equal(await slider.count(),1);
  assert.equal(await slider.inputValue(),'30');
  await slider.press('End');
  await page.waitForFunction(async ()=>(await chrome.storage.local.get('inactiveOpacity')).inactiveOpacity===100);
  await page.reload();
  await page.locator('#inactiveOpacity:enabled').waitFor();
  assert.equal(await slider.inputValue(),'100');
  assert.equal(await page.evaluate(async ()=>(await chrome.storage.local.get('settings')).settings),undefined);
  await page.evaluate(()=>chrome.storage.local.set({inactiveOpacity:-1}));
  await page.waitForFunction(()=>document.querySelector('#inactiveOpacity').value==='30');
  await page.evaluate(()=>chrome.storage.local.remove('inactiveOpacity'));
});

test('failed opacity save restores the persisted percent and a retry clears the error',async () => {
  const slider = page.locator('#inactiveOpacity:enabled');
  await slider.waitFor();
  const hint = await page.textContent('#opacityHint');
  await page.evaluate(()=>chrome.storage.local.set({inactiveOpacity:65}));
  await page.waitForFunction(()=>document.querySelector('#inactiveOpacity').value==='65');
  await page.evaluate(()=>{
    const local = chrome.storage.local;
    const set = local.set;
    local.set = async items => {
      if (!('inactiveOpacity' in items)) return set.call(local,items);
      local.set = set;
      throw new Error('Simulated storage failure');
    };
  });
  await slider.press('End');
  await page.getByText('Could not save opacity. Try again.').waitFor();
  assert.equal(await slider.inputValue(),'65');
  assert.equal(await page.textContent('#opacityValue'),'65%');
  assert.equal(await slider.getAttribute('aria-valuetext'),'65%');
  assert.equal(await page.evaluate(async ()=>(await chrome.storage.local.get('inactiveOpacity')).inactiveOpacity),65);
  await slider.press('End');
  await page.waitForFunction(async ()=>(await chrome.storage.local.get('inactiveOpacity')).inactiveOpacity===100);
  await page.getByText(hint,{exact:true}).waitFor();
  assert.equal(await slider.inputValue(),'100');
  assert.equal(await page.textContent('#opacityValue'),'100%');
  await page.evaluate(()=>chrome.storage.local.remove('inactiveOpacity'));
});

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
    assert.equal(await page.locator(`#darkTheme option[value="${value}"]`).count(),1,`Missing ${label} option`);
    await page.selectOption('#theme','dark');
    await page.selectOption('#darkTheme',{label});
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme,value);
    assert.deepEqual(await page.evaluate(() => chrome.storage.local.get(['theme','darkTheme'])),{theme:'dark',darkTheme:value});
    const expected = {scheme:'dark',background,surface,text:'rgb(205, 214, 244)',accent,primary:'rgb(203, 166, 247)'};
    assert.deepEqual(await colors(),expected);
    await page.reload();
    await page.locator('#theme:enabled').waitFor();
    assert.equal(await page.inputValue('#theme'),'dark');
    assert.equal(await page.inputValue('#darkTheme'),value);
    assert.deepEqual(await colors(),expected);
  });
}

test('Dark and Light override the system while Auto tracks it', async () => {
  await page.selectOption('#darkTheme','dark');
  const mocha = 'rgb(30, 30, 46)', latte = 'rgb(239, 241, 245)';
  for (const [value, system, expected] of [['dark','light',mocha],['light','dark',latte],['auto','dark',mocha]]) {
    await page.emulateMedia({colorScheme:system});
    await page.selectOption('#theme',value);
    await page.waitForFunction(theme => getComputedStyle(document.body).backgroundColor === theme,expected);
    assert.equal((await colors()).background,expected);
  }
  await page.emulateMedia({colorScheme:'light'});
  await page.waitForFunction(bg => getComputedStyle(document.body).backgroundColor === bg,latte);
});

test('Auto and Match without a source follow system and both primaries', async () => {
  await page.selectOption('#lightTheme','white');
  await page.selectOption('#darkTheme','amoled');
  for (const mode of ['auto','match']) {
    await page.selectOption('#theme',mode);
    for (const [system,theme] of [['dark','amoled'],['light','white']]) {
      await page.emulateMedia({colorScheme:system});
      await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
      assert.equal((await colors()).background,system==='dark'?'rgb(0, 0, 0)':'rgb(255, 255, 255)');
    }
  }
});

test('v1.5 dark palettes become the dark primary even after changing modes', async () => {
  await page.evaluate(async()=>{await chrome.storage.local.clear(); await chrome.storage.local.set({theme:'dusk'})});
  await page.reload();
  await page.locator('#theme:enabled').waitFor();
  assert.equal(await page.inputValue('#theme'),'dark');
  assert.equal(await page.inputValue('#darkTheme'),'dusk');
  await page.selectOption('#theme','match');
  await page.reload();
  await page.locator('#theme:enabled').waitFor();
  assert.equal(await page.inputValue('#darkTheme'),'dusk');
});
