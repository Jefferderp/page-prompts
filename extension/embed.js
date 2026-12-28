// Site launchers live independently of the popup.
(() => {
  const mail = location.origin === 'https://mail.google.com';
  const x = location.origin === 'https://x.com';
  if (!mail && !x && location.origin !== 'https://www.youtube.com') return;
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible';
  const first = selector => [...document.querySelectorAll(selector)].find(visible);
  const button = document.createElement('button');
  button.title = 'Page Prompts';
  button.type = 'button';
  button.setAttribute('aria-label', button.title);
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox','0 0 24 24');
  icon.setAttribute('width',mail ? '20' : '22');
  icon.setAttribute('height',mail ? '20' : '22');
  icon.setAttribute('aria-hidden','true');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute('fill','currentColor');
  path.setAttribute('d','M4 2h12a3 3 0 0 1 3 3v3h-2V5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12h8v2H7l-5 3V19a2 2 0 0 1-1-2V5a3 3 0 0 1 3-3Zm2 5h8v2H6zm0 4h5v2H6zm12-2 1.7 5.3L24 16l-4.3 1.7L18 23l-1.7-5.3L12 16l4.3-1.7Z');
  icon.append(path);
  button.append(icon);
  async function launch(control, message) {
    try {
      if (await chrome.runtime.sendMessage(message)) return;
    } catch { /* the extension may have been reloaded */ }
    control.title = 'Reload this tab or use the Page Prompts toolbar icon.';
  }
  if (x) return watchPosts();
  const bg = mail ? 'transparent' : 'var(--yt-spec-badge-chip-background, #8882)';
  const fg = mail ? 'inherit' : 'var(--yt-spec-text-primary, inherit)';
  button.style.cssText = `all:unset;display:inline-flex;box-sizing:border-box;width:36px;height:36px;flex:none;align-items:center;justify-content:center;border-radius:50%;vertical-align:middle;cursor:pointer;background:${bg};color:${fg}`;
  if (mail) button.style.outlineOffset = '-3px';
  else button.style.marginInline = '4px';
  button.onmouseenter = () => button.style.background = mail ? 'color-mix(in srgb,currentColor 8%,transparent)' : '#8884';
  button.onmouseleave = () => button.style.background = bg;
  button.onfocus = () => {
    if (!mail || button.matches(':focus-visible')) button.style.outline = '2px solid currentColor';
  };
  button.onblur = () => button.style.outline = '';
  button.onclick = event => {
    event.stopPropagation();
    if (event.isTrusted) launch(button,'open');
  };

  function watchPosts() {
    const post = 'article, [role="article"]';
    const frame = '[data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"]';
    const quote = `[role="link"]:not(a[href*="/photo/"]), ${frame}`;
    const buttons = new WeakMap();
    // The newer layout nests an article in a clickable wrapper. Never cross
    // into another post or a quote, even when both have action buttons.
    const owned = (article, selector) => [...article.querySelectorAll(selector)].filter(el =>
      el.parentElement.closest(`${post}, ${quote}`) === article);
    const textSelector = '[data-testid="tweetText"], div[lang][dir="auto"].whitespace-pre-wrap';
    const body = article => owned(article,textSelector)[0];
    const excluded = 'form, [data-testid="card.wrapper"], [aria-hidden="true"]';
    const ignored = `${excluded}, [data-testid="User-Name"]`;

    // A quote can be a clickable card, or a whole article inside that card.
    // Keep the action row and identity tied to the outer post in both layouts.
    function* quotes(article, content) {
      for (const card of owned(article,quote)) {
        if (content?.contains(card) || card.closest(ignored) || card.matches('a:not([href*="/status/"])')) continue;
        const nested = card.querySelector(post);
        const root = nested || card;
        // A plain role=link may instead be a profile, preview or action.
        const shown = el => !el.closest(ignored) && visible(el);
        const handle = [...card.querySelectorAll('span')].find(el =>
          /^@\w{1,15}$/.test(el.textContent.trim()) && !el.closest('div[lang], [data-testid="tweetText"]') && shown(el));
        const isPost = nested || handle || card.matches(frame) || card.querySelector(`${frame}, [data-testid="User-Name"], [data-testid="tweetPhoto"]`);
        const text = [...root.querySelectorAll(textSelector)].find(shown) ||
          (isPost && [...root.querySelectorAll('div[lang][dir="auto"]')].find(shown));
        if (!text && !isPost) continue;
        const media = photos(root,true);
        if (text || media.size) {
          const author = identity(card,text,true).handle || handle?.textContent.trim();
          yield {author,text,media};
        }
      }
    }
    function actions(article) {
      const engagement = ':is([data-engagement-action="reply"], [data-engagement-action="like"], [data-engagement-action="share"])';
      const [native, next] = owned(article,`[data-testid="reply"], [data-testid="like"], [data-testid="unlike"],
        button.x-engagement-button, button${engagement}, ${engagement} button`);
      if (!native) return {};
      let row = native.closest('[role=group]');
      // With all counts zero, X drops role=group. Find the shared row.
      if (!row && next) {
        row = native.parentElement;
        while (row !== article && !row.contains(next)) row = row.parentElement;
      }
      return {native,row};
    }

    function photos(article, insideQuote = false) {
      const media = new Map();
      const selector = 'img[src], img[srcset]';
      for (const img of insideQuote ? article.querySelectorAll(selector) : owned(article,selector)) {
        if (img.closest(ignored) || !visible(img)) continue;
        const url = img.currentSrc || img.src;
        if (!url.startsWith('https://pbs.twimg.com/media/')) continue;
        const src = new URL(url);
        const match = src.pathname.match(/^\/media\/([\w-]{1,128})(?:\.(jpe?g|png|webp|gif))?$/);
        if (!match) continue;
        // Normalize responsive variants, retaining the original display order.
        const format = src.searchParams.get('format') || match[2] || 'jpg';
        if (/^(jpe?g|png|webp|gif)$/.test(format)) {
          media.set(match[1],`https://pbs.twimg.com/media/${match[1]}?format=${format}&name=large`);
        }
      }
      return media;
    }

    function identity(root,content,insideQuote = false) {
      const fields = selector => (insideQuote ? [...root.querySelectorAll(selector)].filter(visible) : owned(root,selector))
        .filter(el=>!content?.contains(el) && !el.closest(excluded));
      const link = [root,...fields('a[href*="/status/"]')].find(a =>
        a.origin === location.origin && /^\/\w+\/status\/\d+\/?$/.test(a.pathname));
      const match = link?.pathname.match(/^\/(\w+)\/status\/(\d+)/);
      const handle = fields('[data-testid="User-Name"]')[0]?.innerText.match(/@\w+/)?.[0];
      // /i/status/123 identifies the post, not an author named @i.
      return {id:match?.[2] || '',handle:match && match[1].toLowerCase() !== 'i' ? `@${match[1]}` : handle};
    }

    function snapshot(article) {
      const content = body(article);
      const cards = [...quotes(article,content)];
      const media = photos(article);
      for (const card of cards) {
        for (const [id,url] of card.media) if (!media.has(id)) media.set(id,url);
      }
      // Apply the attachment budget once, then number the images actually sent.
      const ids = [...media.keys()];
      const selected = ids.length <= 8 ? ids : [...ids.slice(0,4), ...ids.slice(-4)];
      const images = selected.map(id=>media.get(id));
      // X renders emoji as images. Read only the post's displayed text, not
      // the enclosing article (engagement totals, quotes and other controls).
      function read(node) {
        if (node.nodeType === Node.TEXT_NODE) return node.data;
        if (node.nodeType !== Node.ELEMENT_NODE || node.matches('button,[role=button],[aria-hidden=true],script,style') ||
            getComputedStyle(node).display === 'none' || getComputedStyle(node).visibility !== 'visible') return '';
        if (node.tagName === 'IMG') return node.alt;
        if (node.tagName === 'BR') return '\n';
        return Array.from(node.childNodes,read).join('');
      }
      const parts = [content && visible(content) ? read(content).trim() : ''];
      for (const {author,text,media} of cards) {
        const value = text ? read(text).trim() : '';
        const numbers = selected.flatMap((id,i)=>media.has(id) ? [i+1] : []);
        if (!value && !numbers.length) continue;
        const label = numbers.length ? ` (image${numbers.length > 1 ? 's' : ''} ${numbers.join(', ')})` : '';
        parts.push(`Quoted post${author ? ` by ${author}` : ''}${label}${value ? ':\n'+value : ''}`);
      }
      const text = parts.filter(Boolean).join('\n\n').slice(0,120001);
      if (!text && !images.length) return;
      const {id,handle} = identity(article,content);
      const tweet = {id,title:handle || 'X post',text};
      if (images.length) tweet.images = images;
      return tweet;
    }

    function create() {
      const control = button.cloneNode(true);
      control.style.cssText = 'all:unset;display:inline-flex;align-items:center;justify-content:center;align-self:center;flex:none;width:32px;height:32px;margin-block:-6px;border-radius:50%;cursor:pointer;outline-offset:-2px';
      control.firstChild.setAttribute('width','19');
      control.firstChild.setAttribute('height','19');
      control.onmouseenter = () => control.style.background = 'color-mix(in srgb,currentColor 12%,transparent)';
      control.onmouseleave = () => control.style.background = '';
      control.onfocus = () => { if (control.matches(':focus-visible')) control.style.outline = '2px solid currentColor'; };
      control.onblur = () => control.style.outline = '';
      control.onkeydown = event => { if (['Enter',' '].includes(event.key)) event.stopPropagation(); };
      control.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.isTrusted) return;
        const article = control.closest(post);
        const tweet = article && snapshot(article);
        if (tweet) launch(control,{tweet});
      };
      return control;
    }

    // Reconcile only affected posts as X inserts or recycles timeline cells.
    const dirty = new Set();
    let scheduled;
    function update() {
      scheduled = null;
      for (const article of dirty) {
        if (!article.isConnected) continue;
        const {native,row} = actions(article);
        let control = buttons.get(article);
        if (!row || row === article || !article.contains(row) || article.closest(quote) ||
            (!body(article) && !photos(article).size && quotes(article).next().done)) {
          control?.remove();
          continue;
        }
        if (!control) buttons.set(article, control = create());
        // X can finish loading the theme after the timeline is mounted.
        // Follow its live icon color rather than freezing the initial black.
        const fallback = getComputedStyle(native.querySelector('svg') || native).color;
        control.style.color = `var(--x-fg-secondary, ${fallback})`;
        if (control.parentNode !== row) row.append(control);
      }
      dirty.clear();
    }
    function added(node) {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches(post)) dirty.add(node);
      node.querySelectorAll(post).forEach(el=>dirty.add(el));
    }
    new MutationObserver(records => {
      for (const record of records) {
        const article = record.target.closest?.(post);
        if (article) {
          dirty.add(article);
          const outer = article.closest(quote)?.parentElement.closest(post);
          if (outer) dirty.add(outer);
        }
        record.addedNodes.forEach(added);
      }
      if (dirty.size) scheduled ??= requestAnimationFrame(update);
    }).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['data-testid','role','lang','data-engagement-action','src','srcset']});
    added(document.documentElement);
    update();
  }

  const group = document.createElement('span');
  const theme = new MutationObserver(schedule);
  if (mail) {
    group.style.cssText = 'display:inline-flex;align-items:center;vertical-align:middle;flex:none';
    const divider = document.createElement('span');
    divider.style.cssText = 'width:1px;height:20px;margin-inline:8px;background:currentColor;opacity:.25';
    divider.setAttribute('aria-hidden','true');
    group.append(divider,button);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change',schedule);
  }

  // Gmail can paint light icons on a dark surface while still inheriting black text.
  // Composite translucent layers from the toolbar out, not from the message body.
  function mailColor(target, more) {
    let remaining = 1, brightness = 0;
    for (let el = target; el; el = el.parentElement) {
      theme.observe(el,{attributes:true,attributeFilter:['style','class','hidden']});
      if (!remaining) continue;
      const style = getComputedStyle(el);
      if (style.backgroundImage !== 'none') {
        brightness += remaining * frameBrightness(more || target);
        remaining = 0;
        continue;
      }
      const bg = style.backgroundColor;
      if (!bg.startsWith('rgb')) continue;
      const [r,g,b,a=1] = bg.match(/[\d.]+/g).map(Number);
      brightness += remaining * a * (.2126*r + .7152*g + .0722*b);
      remaining *= 1 - a;
    }
    if (remaining) brightness += remaining * frameBrightness(more || target);
    return brightness < 123 ? '#e3e3e3' : '#444746';
  }

  // Wallpaper has no single CSS background color. A light navigation label
  // signals a dark frame even when Gmail renders the email itself on white.
  function frameBrightness(fallback) {
    const label = first('[role=navigation] .aio, .aim .aio') || first('[role=navigation] a') || fallback;
    const [r,g,b] = getComputedStyle(label).color.match(/[\d.]+/g)?.map(Number) || [];
    return .2126*r + .7152*g + .0722*b > 160 ? 0 : 255;
  }

  function mountMail() {
    theme.disconnect();
    const message = first('[role=main] .a3s, .adn .a3s');
    const row = message && (first('[gh=mtb]') || first('.G-atb [role=toolbar]') ||
      first('.G-atb, [role=main] [role=toolbar]') || first('.ha .G-tF, .ha'));
    if (!row) return group.remove();

    // Prefer Gmail's language-independent More control, not the first toolbar section (Back).
    const more = [...row.querySelectorAll('.nf[role=button]')].find(visible) ||
      [...row.querySelectorAll(':is(button,[role=button]):is([aria-label="More"],[data-tooltip="More"])')].find(visible);
    const target = more?.parentElement || [...row.querySelectorAll('.G-Ni')].filter(visible).at(-1) || row;
    if (more) {
      if (more.nextElementSibling !== group) more.after(group);
    } else if (group.parentElement !== target) target.append(group);
    const size = Math.max(32, Math.min(40, more?.offsetHeight || 40));
    button.style.width = button.style.height = `${size}px`;
    group.style.color = mailColor(target, more);
  }

  function controls() {
    if (location.pathname !== '/watch') return;
    return first('ytd-watch-metadata #top-level-buttons-computed, #menu-container #top-level-buttons-computed') ||
      first('ytd-watch-metadata #actions-inner, ytd-watch-metadata #actions, #above-the-fold #menu-container');
  }

  let timer;
  function schedule() {
    timer ??= setTimeout(() => {
      timer = null;
      if (mail) return mountMail();
      const row = controls();
      if (!row) button.remove();
      else if (button.parentElement !== row) row.prepend(button);
    }, 150);
  }
  const updates = new MutationObserver(schedule);
  updates.observe(document,{childList:true, subtree:true});
  for (const event of ['yt-navigate-finish','hashchange','popstate','resize']) window.addEventListener(event,schedule,true);
  window.navigation?.addEventListener('currententrychange',schedule);
  schedule();
})();
