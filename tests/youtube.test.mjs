import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

let browser;
before(async () => { browser = await chromium.launch({ executablePath: '/usr/bin/chromium' }); });
after(async () => browser?.close());

const video = 'sampleABCDE';
const watch = `https://www.youtube.com/watch?v=${video}`;
const pageHtml = content => `<title>Old title - YouTube</title>
  <ytd-watch-flexy video-id="${video}">
    <ytd-watch-metadata><h1>Lab notes</h1></ytd-watch-metadata>
    ${content}
  </ytd-watch-flexy>`;
const segment = text => `<ytd-transcript-segment-renderer>
  <div class="segment-timestamp">0:00</div>
  <yt-formatted-string class="segment-text">${text}</yt-formatted-string>
</ytd-transcript-segment-renderer>`;

// Run the file as a classic script in a fresh isolated world, not the page's JS context.
async function extract(t, html, { url = watch, request } = {}) {
  const source = await readFile(new URL('../extension/youtube.js', import.meta.url), 'utf8');
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', route => {
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: html });
    return request ? request(route) : route.abort();
  });
  await page.goto(url);
  const client = await page.context().newCDPSession(page);
  const { frameTree } = await client.send('Page.getFrameTree');
  const { executionContextId } = await client.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id });
  const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
    contextId: executionContextId, expression: source, awaitPromise: true, returnByValue: true,
  });
  assert.equal(exceptionDetails, undefined, result.description);
  return result.value;
}

test('reads only the active video’s segment text, without timestamps or chapter labels', async t => {
  const result = await extract(t, `<ytd-watch-flexy hidden video-id="pastVideo01">${segment('Old')}</ytd-watch-flexy>` +
    pageHtml(`<ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript">
      <ytd-transcript-renderer><div id="segments-container">
        <h2>Chapter one</h2>${segment('First <b>step.</b>')}${segment('Next step.')}
      </div></ytd-transcript-renderer>
    </ytd-engagement-panel-section-list-renderer>`));
  assert.deepEqual(result, { title: 'Lab notes', kind: 'Transcript', text: 'First step.\nNext step.' });
});

test('expands the description, opens the localized button and waits for modern rows to settle', async t => {
  const row = content => `<transcript-segment-view-model class="ytwTranscriptSegmentViewModelHost">
    <div aria-hidden="true" class="ytwTranscriptSegmentViewModelTimestamp">0:01</div>
    <div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">1 second</div>
    ${content}</transcript-segment-view-model>`;
  const result = await extract(t, pageHtml(`
    <ytd-engagement-panel-section-list-renderer visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
      ${segment('Previous video')}
    </ytd-engagement-panel-section-list-renderer>
    <div id="description"><ytd-text-inline-expander><button id="expand">more</button></ytd-text-inline-expander></div>
    <ytd-engagement-panel-section-list-renderer id="panel" visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED">
    </ytd-engagement-panel-section-list-renderer>
    <script>
      document.querySelector('#expand').onclick = () => setTimeout(() => {
        document.querySelector('#description').innerHTML = '<ytd-video-description-transcript-section-renderer><button>Afficher la transcription</button></ytd-video-description-transcript-section-renderer>';
        document.querySelector('#description button').onclick = () => {
          const panel = document.querySelector('#panel');
          panel.innerHTML = ${JSON.stringify(row('<span class="ytAttributedStringHost" role="text">Ready.</span>'))};
          setTimeout(() => panel.insertAdjacentHTML('beforeend', ${JSON.stringify(row('<span class="yt-core-attributed-string">Go!</span>'))}), 170);
        };
      }, 50);
    </script>`));
  assert.deepEqual(result, { title: 'Lab notes', kind: 'Transcript', text: 'Ready.\nGo!' });
});

test('rejects content if the watch URL changes during a panel request', async t => {
  const result = await extract(t, pageHtml(`
    <button aria-label="Show transcript" id="show"></button>
    <script>document.querySelector('#show').onclick = () => {
      history.pushState(null, '', '/watch?v=nextVideo02');
      document.querySelector('ytd-watch-flexy').insertAdjacentHTML('beforeend', ${JSON.stringify(segment('Stale'))});
    };</script>`));
  assert.match(result.error, /chang/i);
});

const player = (videoId, ...urls) => `<script>var ytInitialPlayerResponse = ${JSON.stringify({
  videoDetails: { videoId, title: 'Player title', shortDescription: 'Full description.' },
  captions: { playerCaptionsTracklistRenderer: { captionTracks: urls.map(baseUrl => ({ baseUrl })) } },
}).replaceAll('&', '\\u0026')};</script>`;

test('uses same-origin caption cues from current player JSON, not stale scripts or metadata', async t => {
  const requests = [];
  const result = await extract(t, pageHtml(
    player('pastVideo01', `/api/timedtext?v=${video}&lang=old`) +
    player(video, `https://example.invalid/api/timedtext?v=${video}`, '/api/timedtext?v=pastVideo01',
      `https://www.youtube.com/api/timedtext?v=${video}&lang=en`)), {
    request: route => {
      requests.push(route.request().url());
      return route.fulfill({ json: { events: [
        { id: 1 }, { tStartMs: 0, segs: [{ utf8: 'A' }, { utf8: ' cue.' }] },
        { segs: [{ utf8: '\n' }] }, { tStartMs: 1500, segs: [{ utf8: 'Second.' }] },
      ] } });
    },
  });
  assert.deepEqual(requests, [`https://www.youtube.com/api/timedtext?v=${video}&lang=en&fmt=json3`]);
  assert.deepEqual(result, { title: 'Lab notes', text: 'A cue.\nSecond.', kind: 'Transcript' });
});

const tracks = (...names) => pageHtml(player(video, ...names.map(name => `/api/timedtext?v=${video}&lang=${name}`)));

test('tries captions past mixed failures and stops at the first usable track', async t => {
  const requests = [];
  const result = await extract(t, tracks('expired', 'failed', 'empty', 'blank', 'good', 'unused'), {
    request: route => {
      const lang = new URL(route.request().url()).searchParams.get('lang');
      requests.push(lang);
      if (lang === 'expired') return route.fulfill({ status: 403 });
      if (lang === 'failed') return route.abort();
      if (lang === 'empty') return route.fulfill({ body: '' });
      return route.fulfill({ json: { events: [{ segs: [{ utf8: lang === 'blank' ? ' ' : lang }] }] } });
    },
  });
  assert.deepEqual(requests, ['expired', 'failed', 'empty', 'blank', 'good']);
  assert.equal(result.text, 'good');
});

for (const stop of ['navigation', 'timeout']) {
  test(`stops caption retries on ${stop}`, { timeout: 6000 }, async t => {
    let requests = 0;
    const result = await extract(t, tracks('expired', 'pending', 'unused'), {
      request: async route => {
        if (++requests === 2) {
          if (stop === 'timeout') return; // Leave this request pending until aborted.
          await route.request().frame().evaluate(() => history.pushState(null, '', '/watch?v=nextVideo02'));
        }
        await route.fulfill({ status: 403 });
      },
    });
    assert.equal(requests, 2);
    if (stop === 'navigation') assert.match(result.error, /chang/i);
    else assert.equal(result.kind, 'Description');
  });
}

test('empty caption response falls back to a clearly labeled description', async t => {
  const result = await extract(t, pageHtml(player(video, `/api/timedtext?v=${video}`)), {
    request: route => route.fulfill({ status: 200, body: '' }),
  });
  assert.equal(result.kind, 'Description');
  assert.equal(result.text, 'Full description.');
  assert.match(result.warning, /transcript/i);
});

test('SPA fallback reads just the current description, not initial player data or UI', async t => {
  const result = await extract(t, player('pastVideo01') + pageHtml(`
    <div id="description"><span>100 views</span>
      <ytd-text-inline-expander id="description-inline-expander">
        <yt-attributed-string id="attributed-description-text">A <a>useful</a> resource.</yt-attributed-string>
        <button>Show less</button>
      </ytd-text-inline-expander>
    </div>`));
  assert.equal(result.kind, 'Description');
  assert.equal(result.text, 'A useful resource.');
  assert.match(result.warning, /transcript/i);
});

test('metadata and timestamp labels alone are not a source', async t => {
  const result = await extract(t, pageHtml(`
    <div id="description">20 views • yesterday</div>
    <transcript-segment-view-model>
      <div class="ytwTranscriptSegmentViewModelTimestamp"><span role="text">0:02</span></div>
    </transcript-segment-view-model>`));
  assert.equal(typeof result.error, 'string');
  assert.equal(result.text, undefined);
});

test('rejects stale video markers when the watch root is absent', async t => {
  const result = await extract(t, `<meta itemprop="videoId" content="pastVideo01">${segment('Stale')}`);
  assert.match(result.error, /chang/i);
});

test('ignores other video descriptions and hidden copies on the current page', async t => {
  const result = await extract(t, pageHtml(`
    <div hidden><div id="attributed-description-text">Previous</div></div>
    <div video-id="pastVideo01"><div id="description-text">Other video</div></div>
    <div id="attributed-description-text">Current</div>`));
  assert.equal(result.text, 'Current');
});
