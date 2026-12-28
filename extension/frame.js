import {watchPercent} from './settings.js';

// Authorize the iframe and route Close through the extension, not page events.
export async function mount(tabId) {
  // A restored document cannot reuse a port disconnected by the back/forward cache.
  const send = message => chrome.tabs.sendMessage(tabId,message,{frameId:0}).catch(() => false);
  if (await send('authorize') !== true) return false;
  await watchPercent('inactiveOpacity', inactiveOpacity => send({inactiveOpacity}));
  // Chrome doesn't propagate :focus-within across this out-of-process iframe.
  // Use keyboard-visible focus so a click on the answer doesn't pin opacity.
  let focused = false;
  function updateFocus() {
    const active = document.hasFocus() && document.activeElement?.matches(':focus-visible');
    if (active === focused) return;
    focused = active;
    send({focused});
  }
  addEventListener('focus',updateFocus,true);
  addEventListener('blur',updateFocus,true);
  addEventListener('keydown',updateFocus,true);
  document.body.classList.add('floating');
  const answers = document.getElementById('answers');
  answers.tabIndex = 0;
  answers.setAttribute('role','region');
  answers.setAttribute('aria-label','Conversation');
  document.getElementById('keyHint').textContent = '1–9 selects · Ctrl/⌘ + Enter runs';
  const close = document.getElementById('close');
  close.hidden = false;
  close.onclick = () => send('close');
  const handle = document.createElement('div');
  handle.id = 'resize';
  document.body.append(handle);
  // Snapshot position once per mount; live changes must not move an open popup.
  const {popupPosition} = await chrome.storage.local.get('popupPosition').catch(() => ({}));
  return {
    ready:() => send({ready:true, popupPosition:Number.isInteger(popupPosition) ? popupPosition : 25}),
    configure:settings => send({autoClose:settings.autoClose !== false})
  };
}
