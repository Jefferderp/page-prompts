// Executed on demand in the active tab's isolated world.
(() => {
  const selected = getSelection()?.toString().trim();
  if (selected) return {kind:'Selection', title:location.hostname, text:selected.slice(0,120001)};
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  const all = selector => [...document.querySelectorAll(selector)].filter(visible);
  if (location.hostname === 'mail.google.com') {
    const bodies = all('[role=main] .a3s, .adn .a3s').filter(el => !el.isContentEditable && !el.closest('[role=dialog]'));
    const text = bodies.map(el => el.innerText.trim()).filter(Boolean).join('\n\n—\n\n');
    if (!text) return {error:'Open a message in Gmail or select text first.'};
    const title = all('[role=main] .hP, h2.hP')[0]?.innerText || 'Open message';
    return {kind: bodies.length > 1 ? 'Email thread' : 'Email', title, text:text.slice(0,120001)};
  }
  if (location.hostname === 'www.youtube.com' && location.pathname === '/watch') return {video:true};

  // Score and render the same visible tree. Never start at a descendant that
  // could bypass an excluded ancestor. No page mutations or cloned elements.
  const omit = `nav,aside,footer,script,style,noscript,template,form,textarea,select,dialog,iframe,object,
    [contenteditable]:not([contenteditable=false]),[aria-hidden=true],[role=dialog],[role=alertdialog],
    [role=navigation],[role=toolbar],[role=menu],[role=complementary],[role=banner],[role=contentinfo]`;
  function children(el) {
    if (el.shadowRoot) return el.shadowRoot.childNodes;
    if (el.localName === 'slot' && el.assignedNodes) return el.assignedNodes({flatten:true});
    if (el.localName === 'details' && !el.open) return el.querySelectorAll(':scope > summary:first-of-type');
    return el.childNodes;
  }

  function measure(el) {
    if (el.matches(omit)) return;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0' || style.contentVisibility === 'hidden') return;
    const block = !['inline','inline-block','inline-flex','inline-grid','contents'].includes(style.display) || el.tagName === 'BR';
    const article = el.matches('article,[role=article],[itemprop~=articleBody]');
    const main = el.matches('main,[role=main]');
    const parts = [];
    let plain = 0, linked = 0, controls = 0, paragraphs = 0, headings = 0;
    for (const child of children(el)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.data.replace(/\s+/g,' ');
        parts.push(text);
        plain += text.trim().length;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.matches('button,input,[role=button]')) { controls++; continue; }
        const part = measure(child);
        if (!part) continue;
        parts.push(part);
        plain += part.plain;
        linked += part.linked;
        controls += part.controls;
        paragraphs += part.paragraphs;
        headings += part.headings;
      }
    }
    if (el.matches('a[href],[role=link]')) { linked += plain; plain = 0; }
    if (plain && el.matches('p,pre,blockquote,[role=paragraph]')) paragraphs++;
    const heading = el.matches('h1,h2,h3,h4,h5,h6,[role=heading]');
    if (plain && heading) headings++;
    // Links are retained in the output, but a directory of them is weak
    // evidence. Reward multiple independent paragraphs, not just byte count.
    const score = plain + 36 * paragraphs + 16 * headings;
    const embeddedCard = el.localName.includes('-') && parts.some(p => p.article) &&
      !headings && (!paragraphs || (controls > 0 && plain < paragraphs * 50));
    const widget = plain < 240 && (embeddedCard || (article && controls > 0 && (!paragraphs || controls >= 2)));
    const peripheral = el.matches('header,.footer,.sidebar,[role=search]') || (linked > 4 * plain && !paragraphs);
    const structured = el.matches('section,table,ul,ol,dl,figure,pre,blockquote') || paragraphs || headings;
    const container = !el.matches('p,pre,blockquote,li,td,th,h1,h2,h3,h4,h5,h6,a');
    return {parts, block, article, main, plain, linked, controls, paragraphs, heading, headings, score, widget, peripheral, structured, container};
  }

  // Descend through wrappers only while one branch accounts for most of
  // the reading material. Stop at siblings that belong together, even if
  // one section is much longer. A semantic tag is a preference, not a veto.
  function choose(root) {
    while (root) {
      let best, rank = 0, rest = root.score;
      for (const part of root.parts) {
        if (typeof part === 'string') continue;
        if (part.widget || part.peripheral) { rest -= part.score; continue; }
        if (!part.score || (!part.block && !part.article && !part.main)) continue;
        const value = part.score + (part.article ? 32 : part.main ? 16 : 0);
        if (value > rank) { best = part; rank = value; }
      }
      if (!best) break;
      rest -= best.score;
      const landmark = best.article || best.main;
      if (rank < rest * 2 || (root.article && !best.article)) break;
      if (!landmark && (!best.container || (!best.structured && best.plain < 80))) break;
      if (root.parts.some(p => p !== best && !p.widget && !p.peripheral && !p.article && !p.main &&
        (p.structured || p.plain >= 60))) break;
      if (!landmark && root.main && best.paragraphs < 2 && !best.headings && rest) break;
      root = best;
    }
    return root;
  }

  const root = document.body && choose(measure(document.body));
  const parts = [];
  let length = 0, hasBodyText = false;
  function render(node, filter, inHeading = false) {
    if (filter && node !== root && root.score > node.score) {

      if (node.widget || (node.article && node.score < root.score / 5 && node.plain < 180 && !node.structured && (root.headings || root.article))) return;
      if (node.block && node.linked > 250 && node.linked > node.plain * 8 && !node.paragraphs) return;
    }
    inHeading ||= node.heading;
    if (node.block) parts.push('\n');
    for (const part of node.parts) {
      if (typeof part === 'string') {
        parts.push(part);
        length += part.length;
        if (!hasBodyText && !inHeading && part.trim()) hasBodyText = true;
      } else render(part, filter, inHeading);
      if (length > 250000) break;
    }
    if (node.block) parts.push('\n');
  }
  function collect(filter) {
    if (!root) return '';
    parts.length = length = 0;
    render(root, filter);
    return parts.join('').replace(/ *\n[ \n]*/g,'\n').trim();
  }
  // A heading alone shouldn't prevent fallback for a collection of cards.
  const filtered = collect(true);
  const text = hasBodyText ? filtered : collect(false);
  if (!text) return {error:'No readable text found. Try selecting a passage.'};
  const article = root.article || (root.paragraphs >= 2 && root.headings > 0);
  return {kind:article ? 'Article' : 'Page', title:document.title || location.hostname, text:text.slice(0,120001)};
})();
