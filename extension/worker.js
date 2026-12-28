// Site buttons only launch the UI. Never expose settings or the key to them.
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id:'prompt', title:'Page Prompts', contexts:['page','selection','link','image','video','audio','editable','frame'],
    documentUrlPatterns:['http://*/*','https://*/*','file:///*']
  }));
});

const panelURL = chrome.runtime.getURL('panel.html');

const launches = new Map();
function open(tab, selection = '', respond = () => {}) {
  // The callback preserves Chrome's user gesture for sidePanel.open();
  // awaiting the storage promise first loses it on Chromium 151.
  chrome.storage.local.get('settings', data => {
    if (chrome.runtime.lastError) return respond(false);
    show(tab,selection,data.settings).then(() => respond(true), () => {
      console.warn('Page Prompts could not open. Try activating again from the source tab.');
      respond(false);
    });
  });
}
async function show(tab, selection, settings) {
  if (!tab || tab.url?.startsWith(panelURL)) return;
  const sidebar = settings?.mode === 'sidebar';
  const target = sidebar ? tab.windowId : `tab:${tab.id}`;
  let token, documentId;
  if (sidebar) {
    await chrome.sidePanel.open({windowId:tab.windowId});
  } else {
    // No automatic content scripts. Only the popup owns in-page controls.
    const files = ['overlay.js'];
    if (/^https:\/\/(mail\.google\.com|www\.youtube\.com)\//.test(tab.url)) files.unshift('embed.js');
    const [frame] = await chrome.scripting.executeScript({target:{tabId:tab.id},files});
    // Only the activation that mounted the popup can queue a capture. A
    // second click during startup must also leave the pending launch alone.
    if (frame.result?.reused) return;
    if (!frame.result?.token) throw new Error('Cannot mount overlay');
    token = frame.result.token;
    documentId = frame.documentId;
  }
  // An initial check and a notification can race. Only one can claim the launch.
  const command = {tabId:tab.id, url:tab.url, selection:selection.slice(0,120001), token, documentId,
    run:!!settings?.model && (settings.activation ?? 'run') === 'run', sidebar};
  launches.set(target,command);
  setTimeout(() => { if (launches.get(target) === command) launches.delete(target); }, 15000);
  // No receiver yet is normal on first open. Don't broadcast any source data.
  chrome.runtime.sendMessage({ready:target}).catch(() => {});
}
chrome.action.onClicked.addListener(tab => open(tab));
chrome.commands.onCommand.addListener(command => {
  if (command === 'open-settings') chrome.runtime.openOptionsPage();
});
chrome.contextMenus.onClicked.addListener((info,tab) => open(tab,info.selectionText));
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (message?.take !== undefined) {
    const command = launches.get(message.take);
    if (!command) return respond(null);
    if (command.sidebar) {
      if (sender.frameId > 0 || sender.tab || sender.url !== panelURL) return respond(null);
    } else if (!(sender.frameId > 0) || sender.tab?.id !== command.tabId ||
        sender.url !== `${panelURL}#${command.token}`) return respond(null);
    launches.delete(message.take);
    respond(command);
    return;
  }
  if (message !== 'open' || !sender.tab || sender.frameId !== 0) return;
  open(sender.tab,'',respond);
  return true;
});
chrome.windows.onRemoved.addListener(id => launches.delete(id));
chrome.tabs.onRemoved.addListener(id => launches.delete(`tab:${id}`));
