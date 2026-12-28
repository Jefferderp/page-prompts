// Runs only on activation, in the top document's isolated world. Keep the
// extension frame in a closed shadow root, outside the site's CSS and capture.
(() => {
  const existing = globalThis.pagePromptsOverlay;
  if (existing?.host.isConnected) {
    if (!existing.host.matches(':popover-open')) existing.host.showPopover();
    existing.resetOpacity();
    return {reused:true,token:existing.token};
  }
  existing?.destroy();
  // getRandomValues also works on HTTP pages.
  const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const host = document.createElement('div');
  const lifetime = new AbortController();
  host.popover = 'manual';
  const root = host.attachShadow({mode:'closed'});
  const frame = document.createElement('iframe');
  frame.src = chrome.runtime.getURL(`panel.html#${token}`);
  frame.title = 'Page Prompts';
  frame.allow = 'clipboard-write';
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0;color-scheme:light dark';
  root.append(frame);
  const style = new CSSStyleSheet();
  style.replaceSync(`:host {all:initial!important;display:block!important;position:fixed!important;
    visibility:hidden!important;pointer-events:none!important;
    inset:auto!important;overflow:hidden!important;border-radius:18px!important;
    box-shadow:0 0 0 1px #8885,0 8px 24px #0002,0 20px 75px #0004!important;}
    :host(:not(:hover)) {opacity:1!important}
    :host::backdrop {background:transparent!important;pointer-events:none!important}
    @media (prefers-reduced-motion:no-preference) {
      :host {transition:opacity 150ms ease!important}
    }`);
  root.adoptedStyleSheets = [style];
  let inactive = .3, focused = false, dragging = false, engaged = false;
  // A fresh capture stays readable until the user first enters the popup.
  function resetOpacity() {
    engaged = host.matches(':hover');
    updateOpacity();
  }
  host.addEventListener('pointerenter', event => {
    if (!event.isTrusted || engaged) return;
    engaged = true;
    updateOpacity();
  });
  function updateOpacity() {
    engaged ||= focused || dragging;
    const fade = engaged && !focused && !dragging;
    style.cssRules[1].style.setProperty('opacity',String(fade ? inactive : 1),'important');
  }
  let width, height = 1080, x, y, position = 25;
  const saved = chrome.runtime.sendMessage({placement:true}).catch(()=>null);
  const clamp = (v,min,max) => Math.min(max,Math.max(v,min));
  function layout() {
    const initial = clamp(Math.floor(innerWidth/3)-24,400,780);
    const w = Math.min(width ?? initial,Math.max(1,innerWidth-32));
    const h = Math.min(height,Math.max(1,innerHeight-32));
    const left = clamp(x ?? Math.round(innerWidth*position/100), 16, innerWidth-w-16);
    const top = clamp(y ?? Math.round((innerHeight-h)/2), 16, innerHeight-h-16);
    const css = style.cssRules[0].style;
    for (const [key,value] of Object.entries({left,top,width:w,height:h})) css.setProperty(key,`${value}px`,'important');
  }
  let autoClose, url = location.href;
  function checkUrl() {
    // Defer navigation during mount until the frame supplies the preference.
    if (autoClose === undefined) return;
    if (autoClose && location.href !== url) destroy();
    url = location.href;
  }
  function onMessage(message,sender,respond) {
    // tabs.sendMessage omits sender.frameId here. Match our extension and
    // the exact random frame URL; the worker checks frameId on launch.
    if (sender.id !== chrome.runtime.id || sender.url !== frame.src) return;
    if (message === 'authorize') {
      respond(true);
    } else if (Number.isInteger(message?.inactiveOpacity) && message.inactiveOpacity >= 10 && message.inactiveOpacity <= 100) {
      inactive = message.inactiveOpacity/100;
      updateOpacity();
      respond(true);
    } else if (typeof message?.focused === 'boolean') {
      focused = message.focused;
      updateOpacity();
      respond(true);
    } else if (typeof message?.autoClose === 'boolean') {
      autoClose = message.autoClose;
      respond(true);
      checkUrl();
    } else if (message?.ready === true) {
      // Restore once, before revealing the popup. Other tabs never move it.
      saved.then(rect => {
        if (lifetime.signal.aborted) return respond(false);
        const {popupPosition} = message;
        if (Number.isInteger(popupPosition) && popupPosition >= 0 && popupPosition <= 100) position = popupPosition;
        if (rect) ({x,y,width,height = 1080} = rect);
        layout();
        const css = style.cssRules[0].style;
        css.setProperty('visibility','visible','important');
        css.setProperty('pointer-events','auto','important');
        clearTimeout(mountTimeout);
        respond(true);
      });
      return true;
    } else if (message === 'close') {
      respond(true);
      destroy();
    }
  }
  function destroy() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    removal.disconnect();
    clearTimeout(mountTimeout);
    removeEventListener('resize',layout);
    window.navigation?.removeEventListener('currententrychange',checkUrl);
    removeEventListener('popstate',checkUrl);
    removeEventListener('hashchange',checkUrl);
    if (globalThis.pagePromptsOverlay?.host === host) delete globalThis.pagePromptsOverlay;
    host.remove();
    if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(onMessage);
  }
  // Capture in the outer document: Chrome can drop pointer events as a
  // cross-origin frame moves under the pointer. Leave the buttons uncovered.
  for (const resize of [false,true]) {
    const grip = document.createElement('div');
    grip.title = resize ? 'Resize Page Prompts' : 'Drag to move';
    grip.style.cssText = 'position:absolute;touch-action:none;user-select:none;' + (resize
      ? 'bottom:0;right:0;width:20px;height:20px;cursor:nwse-resize'
      : 'top:0;left:0;right:128px;height:38px;cursor:grab');
    root.append(grip);
    grip.onpointerdown = event => {
      if (!event.isTrusted || !event.isPrimary || event.button !== 0 || dragging) return;
      event.preventDefault();
      const preferred = {x,y,width,height};
      const start = host.getBoundingClientRect();
      dragging = true;
      updateOpacity();
      frame.style.pointerEvents = 'none';
      grip.setPointerCapture(event.pointerId);
      grip.onpointermove = next => {
        if (!next.isTrusted || next.pointerId !== event.pointerId) return;
        const dx = next.clientX-event.clientX, dy = next.clientY-event.clientY;
        x = start.x;
        y = start.y;
        if (resize) {
          // Keep a usable preferred size even when layout must fit a tiny tab.
          width = clamp(start.width+dx,320,Math.max(320,innerWidth-x-16));
          height = clamp(start.height+dy,260,Math.max(260,innerHeight-y-16));
        } else {
          x += dx;
          y += dy;
        }
        layout();
      };
      grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = end => {
        if (!end.isTrusted || end.pointerId !== event.pointerId || !grip.onpointermove) return;
        dragging = false;
        updateOpacity();
        frame.style.pointerEvents = '';
        grip.onpointermove = null;
        const box = end.type === 'pointerup' ? host.getBoundingClientRect() : null;
        if (!box || ['x','y','width','height'].every(key=>box[key] === start[key])) {
          ({x,y,width,height} = preferred);
          layout();
          return;
        }
        if (!chrome.runtime?.id) return;
        // Persist the visible drop point, never overshoot or an automatic reflow.
        x = box.x;
        y = box.y;
        const bounds = {x,y};
        if (width !== undefined) Object.assign(bounds,{width,height});
        chrome.runtime.sendMessage({placement:true,bounds}).catch(()=>{});
      };
    };
  }
  const mountTimeout = setTimeout(destroy,5000);
  // Don't strand a toolbar button if a site removes or dismisses the popup.
  const removal = new MutationObserver(() => {
    if (!host.isConnected || !host.matches(':popover-open')) destroy();
  });
  removal.observe(document,{childList:true});
  removal.observe(document.documentElement,{childList:true});
  host.addEventListener('toggle',() => {
    if (!host.matches(':popover-open')) destroy();
  },{signal:lifetime.signal});
  addEventListener('pagehide',destroy,{signal:lifetime.signal});
  globalThis.pagePromptsOverlay = {host,destroy,resetOpacity,token};
  chrome.runtime.onMessage.addListener(onMessage);
  addEventListener('resize',layout);
  // Includes pushState and replaceState without patching the page's History API.
  window.navigation?.addEventListener('currententrychange',checkUrl);
  addEventListener('popstate',checkUrl);
  addEventListener('hashchange',checkUrl);
  layout();
  document.documentElement.append(host);
  host.showPopover();
  return {token};
})();
