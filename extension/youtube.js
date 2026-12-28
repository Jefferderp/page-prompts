(async () => {
  const watchId = () => /^(www\.)?youtube\.com$/.test(location.hostname) && location.pathname === '/watch'
    ? new URL(location.href).searchParams.get('v') : null;
  const id = watchId();
  if (!id) return { error: 'Open a YouTube watch page first.' };

  // The URL can change before YouTube has swapped the old watch page out.
  const activeRoot = () => {
    const roots = [...document.querySelectorAll('ytd-watch-flexy')];
    if (roots.length) return roots.find(el => !el.closest('[hidden]') && el.getAttribute('video-id') === id);
    const marker = document.querySelector('meta[itemprop="videoId"]')?.content;
    return marker && marker !== id ? null : document;
  };
  const root = activeRoot();
  const changed = { error: 'Video changed. Try again once it loads.' };
  if (!root) return changed;
  const current = () => watchId() === id && activeRoot() === root;
  const belongs = el => {
    const owner = el.closest('[video-id]');
    return (!owner || owner.getAttribute('video-id') === id)
      && !el.closest('[hidden], [visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"]');
  };
  const first = selector => [...root.querySelectorAll(selector)].find(belongs);
  const title = player => first('ytd-watch-metadata h1, #title h1, h1.ytd-watch-metadata')?.textContent.trim()
    || player?.videoDetails.title || document.title.replace(/ - YouTube$/, '');

  function panelText() {
    // Modern expanded panels don't always have a target-id. Only read the
    // text inside cue elements, never the enclosing row (two timestamps).
    const lines = [];
    for (const row of root.querySelectorAll('ytd-transcript-segment-renderer, transcript-segment-view-model, yt-transcript-segment-view-model')) {
      if (!belongs(row)) continue;
      const node = row.querySelector('.segment-text, .ytwTranscriptSegmentViewModelText')
        || [...row.querySelectorAll('span[role="text"], span.ytAttributedStringHost, span.yt-core-attributed-string')]
          .find(span => !span.closest('[class*="timestamp" i], [aria-hidden="true"]'));
      const line = node?.textContent.replace(/\s+/g, ' ').trim();
      if (line) lines.push(line);
    }
    return lines.join('\n');
  }

  function showButton() {
    return first('ytd-video-description-transcript-section-renderer button, button[aria-label="Show transcript" i]')
      || [...root.querySelectorAll('#description button, ytd-watch-metadata button')]
        .find(button => belongs(button) && /^show transcript$/i.test(button.textContent.trim()));
  }

  // Page globals aren't shared with the extension. Parse only JSON, and
  // ignore initial-load data left behind by a previous SPA route.
  function playerData() {
    for (const script of document.querySelectorAll('script:not([src])')) {
      const match = script.textContent.match(/\bytInitialPlayerResponse\s*=\s*(\{.*?\})\s*(?:;|$)/s);
      if (!match) continue;
      try {
        const data = JSON.parse(match[1]);
        if (data?.videoDetails?.videoId === id) return data;
      } catch { /* Not a JSON assignment. */ }
    }
  }

  async function captions(tracks) {
    if (!Array.isArray(tracks)) return '';
    const signal = AbortSignal.timeout(2500);
    for (const track of tracks) {
      if (!URL.canParse(track?.baseUrl, location.origin)) continue;
      const url = new URL(track.baseUrl, location.origin);
      if (url.origin !== location.origin || url.pathname !== '/api/timedtext' || url.searchParams.get('v') !== id) continue;
      if (signal.aborted || !current()) break;
      url.searchParams.set('fmt', 'json3');
      try {
        const response = await fetch(url, { mode: 'same-origin', redirect: 'error', signal });
        if (!response.ok) continue;
        const { events } = await response.json();
        const text = events.map(event => event.segs?.map(seg => seg.utf8).join('').trim())
          .filter(Boolean).join('\n');
        if (text) return text;
      } catch { /* Another track may still be usable. */ }
    }
    return '';
  }

  // Allow for lazy mounting of the button and incremental rendering of cues.
  let expanded = false, opened = false, previous = '', stableSince = 0;
  let deadline = performance.now() + 800;
  while (current()) {
    const text = panelText();
    const now = performance.now();
    if (text !== previous) {
      previous = text;
      stableSince = now;
    }
    if (text && (now - stableSince >= 300 || now >= deadline)) return { title: title(), text, kind: 'Transcript' };
    if (!text && !opened) {
      const show = showButton();
      const expand = !expanded && first('#description #expand, ytd-watch-metadata ytd-text-inline-expander #expand');
      if (show) {
        opened = true;
        deadline = now + 4000;
        show.click();
      } else if (expand) {
        expanded = true;
        deadline = now + 1000;
        expand.click();
      }
    }
    if (now >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, 125));
  }
  if (!current()) return changed;
  const player = playerData();
  const cues = await captions(player?.captions?.playerCaptionsTracklistRenderer?.captionTracks);
  if (!current()) return changed;
  const text = panelText() || cues;
  if (text) return { title: title(player), text, kind: 'Transcript' };

  const description = player?.videoDetails.shortDescription?.trim()
    || first('#attributed-description-text, #description-text, #description-inline-expander #plain-snippet-text')?.textContent.trim();
  if (!description) return { error: 'No transcript or description found for this video.' };
  return {
    title: title(player), text: description, kind: 'Description',
    warning: 'Transcript unavailable. Using the video description instead.',
  };
})()
