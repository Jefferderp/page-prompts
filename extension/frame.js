// Authorize the iframe and route Close through the extension, not page events.
export async function mount(tabId) {
  // A restored document cannot reuse a port disconnected by the back/forward cache.
  const send = message => chrome.tabs.sendMessage(tabId,message,{frameId:0}).catch(() => false);
  if (await send('authorize') !== true) return false;
  document.body.classList.add('floating');
  document.getElementById('keyHint').textContent = '1–9 selects · Ctrl/⌘ + Enter runs';
  const close = document.getElementById('close');
  close.hidden = false;
  close.onclick = () => send('close');
  const handle = document.createElement('div');
  handle.id = 'resize';
  document.body.append(handle);
  return {ready:() => send('ready'), configure:settings => send({autoClose:settings.autoClose !== false})};
}
