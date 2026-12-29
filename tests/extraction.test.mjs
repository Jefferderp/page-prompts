import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {readFileSync} from 'node:fs';

const source = readFileSync(`${process.env.EXT || 'extension'}/source.js`, 'utf8');
let browser, page;
before(async () => {
  browser = await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/chromium'});
  page = await browser.newPage();
});
after(() => browser.close());
async function capture(html) {
  await page.setContent(html);
  return page.evaluate(source);
}
const lead = 'Passengers on the first train reached the coast before sunrise. The station opened at five.';
const end = 'The last ferry departs at seven. Tickets are available from the kiosk beside the pier.';
const copy = `<h1>Travel</h1><p>${lead}</p><p>${end}</p>`;
const expected = `Travel\n${lead}\n${end}`;

test('a lone article inside a reader control cannot replace the surrounding document', async () => {
  const result = await capture(`<main><div><h1>Travel</h1><p>${lead}</p>
    <div><article>Page 1 of 3<button>Next</button></article></div><p>${end}</p></div></main>`);
  assert.equal(result.text, expected);
});
test('a component with several short status paragraphs is still a preview', async () => {
  const result = await capture(`<main><h1>Travel</h1><p>${lead}</p><file-carousel>
    <article><p>Schedule</p><p>Image 1/5</p><p>Not available</p><button>Next</button></article>
    </file-carousel><p>${end}</p></main>`);
  assert.equal(result.text, expected);
});
test('finds unmarked prose outside an empty or misleading main landmark', async () => {
  for (const stub of ['', '<article>Weather</article>', '<div role="article">Sponsored</div>']) {
    const result = await capture(`<main>${stub}</main><div><div>${copy}</div></div>`);
    assert.equal(result.text, expected);
  }
});
test('ranks competing main regions and nested articles without duplicating paragraphs', async () => {
  const result = await capture(`<main>Other edition</main><div role="main">
    <article><a href="#">Recommended</a></article><article>${copy}<article><a href="#">More</a></article></article>
    <div role="article">Tiny card</div></div>`);
  assert.equal(result.text, expected);
});
test('link volume cannot drown out a short, real article', async () => {
  const links = '<a href="#">Other destinations</a>'.repeat(200);
  const result = await capture(`<main><article>${links}</article><article><p>Last train at six.</p></article></main>`);
  assert.equal(result.text, 'Last train at six.');
});
test('one short semantic article still beats a bare label, and peers form a collection', async () => {
  assert.equal((await capture('<main>News<article>Brief update</article></main>')).text, 'Brief update');
  assert.equal((await capture(`<main><article>${lead}</article><article>${end}</article></main>`)).text, `${lead}\n${end}`);
});
test('a collection of equally short posts is not mistaken for a set of widgets', async () => {
  const posts = Array.from({length:12}, (_,i) => `Brief entry ${i}`);
  const result = await capture(`<main>${posts.map(t => `<article><p>${t}</p></article>`).join('')}</main>`);
  assert.equal(result.text, posts.join('\n'));
});
for (const format of ['plain', 'paragraph']) {
  test(`keeps short ${format} posts with two controls under a page heading`, async () => {
    const posts = ['First update', 'Second update', 'Third update'];
    const articles = posts.map(text => `<article>${format === 'plain' ? text : `<p>${text}</p>`}
      <button>Like</button><button>Share</button></article>`).join('');
    const result = await capture(`<main><h1>Updates</h1>${articles}</main>`);
    assert.equal(result.text, ['Updates', ...posts].join('\n'));
  });
}
test('keeps posts in custom element wrappers when only a heading would survive', async () => {
  const post = t => `<post-card><article><p>${t}</p><button>Like</button><button>Share</button></article></post-card>`;
  const result = await capture(`<main><h1>Updates</h1>${post('First')}${post('Second')}</main>`);
  assert.equal(result.text, 'Updates\nFirst\nSecond');
});
test('does not descend into the longest paragraph and discard plain surrounding text', async () => {
  const result = await capture(`<div>First line<p>${lead}</p>Final line</div>`);
  assert.equal(result.text, `First line\n${lead}\nFinal line`);
});
test('keeps short sibling sections, lists, code and table cells around a long middle', async () => {
  const long = lead.repeat(80);
  const result = await capture(`<main><h1>Guide</h1><section><p>Go east.</p></section><section><p>${long}</p></section>
    <ul><li>Tickets</li></ul><pre>train --list</pre><table><tr><th>Fare</th><td>$5</td></tr></table></main>`);
  assert.equal(result.text, `Guide\nGo east.\n${long}\nTickets\ntrain --list\nFare\n$5`);
});
test('does not drop inline custom elements or short paragraphs in web components', async () => {
  const result = await capture(`<main><p>Price: <local-number>$12</local-number> each.</p><p>${lead}</p></main>`);
  assert.equal(result.text, `Price: $12 each.\n${lead}`);
});
test('removes surrounding site furniture, even outside nested landmarks', async () => {
  const result = await capture(`<header><h2>Welcome</h2><p>Site account</p></header>
    <div><div role="main"><div>${copy}</div></div></div><div class="footer">${'Legal '.repeat(12)}</div>`);
  assert.equal(result.text, expected);
});
test('keeps short introductions, conclusions and data around a dominant plain section', async () => {
  const result = await capture(`<main><h1>Travel</h1><div><p>${lead}</p><p>${end}</p></div>
    <table><tr><td>Fare $5</td></tr></table></main>`);
  assert.equal(result.text, `${expected}\nFare $5`);
});
test('a tiny nested preview cannot win over short untagged text', async () => {
  const result = await capture('<main><div>Meet on platform nine.</div><div><article>1 / 3<button>Next</button></article></div></main>');
  assert.equal(result.text, 'Meet on platform nine.');
});
test('excluded ancestors cannot promote hidden articles or private drafts', async () => {
  for (const attrs of ['aria-hidden="true"','style="opacity:0"','contenteditable','role="dialog"','style="content-visibility:hidden"']) {
    const result = await capture(`<div ${attrs}><article>${copy}</article></div><main>Public</main>`);
    assert.equal(result.text, 'Public', attrs);
  }
});
test('reads open shadow DOM in composed order; skips unassigned and closed details text', async () => {
  await page.setContent('<main><my-story><em slot="intro">Arrival</em>Unassigned</my-story></main>');
  await page.evaluate(body => {
    document.querySelector('my-story').attachShadow({mode:'open'}).innerHTML =
      `<article><slot name="intro"></slot>${body}<details><summary>More</summary>Hidden</details></article>`;
  }, copy);
  assert.equal((await page.evaluate(source)).text, `Arrival\n${expected}\nMore`);
});
test('does not clip a late article because earlier navigation consumed the budget', async () => {
  const result = await capture(`<main><div><a href="#">${'Other '.repeat(50000)}</a></div><article>${copy}</article><article>Ad</article></main>`);
  assert.ok(result.text === expected, `Unexpected capture starts with ${result.text?.slice(0,30)}`);
});
