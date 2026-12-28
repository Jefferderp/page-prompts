// Site buttons only launch the UI. Never expose settings or the key to them.
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id:'prompt', title:'Page Prompts', contexts:['page','selection','link','image','video','audio','editable','frame'],
    documentUrlPatterns:['http://*/*','https://*/*','file:///*']
  }));
});

const panelURL = chrome.runtime.getURL('panel.html');
const opening = new Map();
async function showPopup(windowId) {
  const url = `${panelURL}?parent=${windowId}`;
  // Without the tabs permission Chrome omits tab URLs, even for our own UI.
  const views = await chrome.runtime.getContexts({contextTypes:['TAB'],documentUrls:[url]});
  const windows = await chrome.windows.getAll({windowTypes:['popup']});
  const existing = windows.find(w => views.some(view => view.windowId === w.id));
  if (existing) {
    if (existing.state === 'minimized') await chrome.windows.update(existing.id,{state:'normal'});
    return chrome.windows.update(existing.id,{focused:true});
  }
  const parent = await chrome.windows.get(windowId);
  const width = Math.min(780, parent.width);
  const height = Math.min(1080, parent.height);
  return chrome.windows.create({url, type:'popup', focused:true, width, height,
    left:parent.left + Math.floor((parent.width - width) / 2),
    top:parent.top + Math.floor((parent.height - height) / 2)});
}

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
  const parent = tab.windowId;
  const sidebar = settings?.mode === 'sidebar';
  let target = parent;
  if (sidebar) {
    await chrome.sidePanel.open({windowId:parent});
  } else {
    if (!opening.has(parent)) opening.set(parent, showPopup(parent).finally(() => opening.delete(parent)));
    target = (await opening.get(parent)).id;
  }
  // An initial check and a notification can race. Only one can claim the launch.
  const command = {tabId:tab.id, url:tab.url, selection:selection.slice(0,120001),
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
    if (!command || sender.frameId > 0) return respond(null);
    if (command.sidebar ? sender.url !== panelURL :
        sender.tab?.windowId !== message.take || !sender.url?.startsWith(`${panelURL}?parent=`)) return respond(null);
    launches.delete(message.take);
    respond(command);
    return;
  }
  if (message !== 'open' || !sender.tab || sender.frameId !== 0) return;
  open(sender.tab,'',respond);
  return true;
});
chrome.windows.onRemoved.addListener(id => launches.delete(id));
