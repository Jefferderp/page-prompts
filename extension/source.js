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

  // A supplementary Figshare viewer can inject the only <article> on a paper's page.
  const viewer = 'figshare-widget, .figshare_widget';
  const articles = all('article, [role=article]').filter(el => !el.closest(`aside,nav,${viewer}`));
  const main = all('main, [role=main]')[0];
  const paper = location.hostname === 'journals.plos.org' && all('main #artText.article-text')[0];
  const article = paper || (articles.length === 1 && articles[0]);
  const root = article || main || document.body;
  const omit = `${viewer},nav,aside,footer,button,script,style,noscript,template,form,textarea,select,dialog,[contenteditable]:not([contenteditable=false]),[role=navigation],[role=button],[aria-hidden=true],header[role=banner]`;
  const parts = [];
  let length = 0;
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.data.replace(/\s+/g,' ');
      parts.push(text);
      length += text.length;
    } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches(omit)) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
      const block = !['inline','contents'].includes(style.display) || node.tagName === 'BR';
      if (block) parts.push('\n');
      for (const child of node.childNodes) {
        visit(child);
        if (length > 250000) break;
      }
      if (block) parts.push('\n');
    }
  }
  visit(root);
  const text = parts.join('').replace(/ *\n[ \n]*/g,'\n').trim();
  if (!text) return {error:'No readable text found. Try selecting a passage.'};
  return {kind:article ? 'Article' : 'Page', title:document.title || location.hostname, text:text.slice(0,120001)};
})();
