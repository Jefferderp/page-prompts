(() => {
  const mail = location.hostname === 'mail.google.com';
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible';
  const first = selector => [...document.querySelectorAll(selector)].find(visible);
  const button = document.createElement('button');
  button.title = 'Page Prompts';
  button.type = 'button';
  button.setAttribute('aria-label', button.title);
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox','0 0 24 24');
  icon.setAttribute('width','22');
  icon.setAttribute('height','22');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute('fill','currentColor');
  path.setAttribute('d','M4 2h12a3 3 0 0 1 3 3v3h-2V5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12h8v2H7l-5 3V19a2 2 0 0 1-1-2V5a3 3 0 0 1 3-3Zm2 5h8v2H6zm0 4h5v2H6zm12-2 1.7 5.3L24 16l-4.3 1.7L18 23l-1.7-5.3L12 16l4.3-1.7Z');
  icon.append(path);
  button.append(icon);
  // Gmail themes can leave dark text on a dark toolbar. Supply both colors.
  const bg = mail ? '#93e1c5' : 'var(--yt-spec-badge-chip-background, #8882)';
  const fg = mail ? '#102f2b' : 'var(--yt-spec-text-primary, inherit)';
  button.style.cssText = `all:unset;display:inline-flex;box-sizing:border-box;width:36px;height:36px;flex:none;align-items:center;justify-content:center;border-radius:50%;margin-inline:4px;vertical-align:middle;cursor:pointer;background:${bg};color:${fg}`;
  if (mail) {
    button.style.border = '1px solid #09675c';
    button.style.outlineOffset = '-3px';
  }
  button.onmouseenter = () => button.style.background = mail ? '#71cfaf' : '#8884';
  button.onmouseleave = () => button.style.background = bg;
  button.onfocus = () => button.style.outline = '2px solid currentColor';
  button.onblur = () => button.style.outline = '';
  button.onclick = async event => {
    event.stopPropagation();
    if (!event.isTrusted) return;
    try {
      if (await chrome.runtime.sendMessage('open')) return;
    } catch { /* the extension may have been reloaded */ }
    button.title = 'Reload this tab or use the Page Prompts toolbar icon.';
  };

  function controls() {
    if (mail) {
      if (!first('[role=main] .a3s, .adn .a3s')) return;
      return first('.G-atb [role=toolbar], .G-atb .G-Ni') || first('.G-atb, [role=main] [role=toolbar]') || first('.ha .G-tF, .ha');
    }
    if (location.pathname !== '/watch') return;
    return first('ytd-watch-metadata #top-level-buttons-computed, #menu-container #top-level-buttons-computed') ||
      first('ytd-watch-metadata #actions-inner, ytd-watch-metadata #actions, #above-the-fold #menu-container');
  }

  let timer;
  function schedule() {
    timer ??= setTimeout(() => {
      timer = null;
      const row = controls();
      if (!row) button.remove();
      else if (button.parentElement !== row) row.prepend(button);
    }, 150);
  }
  new MutationObserver(schedule).observe(document.body,{childList:true, subtree:true});
  for (const event of ['yt-navigate-finish','hashchange','popstate','resize']) window.addEventListener(event,schedule,true);
  schedule();
})();
