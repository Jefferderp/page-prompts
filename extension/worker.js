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
function open(tab, selection = '', respond = () => {}, tweet, documentId) {
  // The callback preserves Chrome's user gesture for sidePanel.open();
  // awaiting the storage promise first loses it on Chromium 151.
  chrome.storage.local.get('settings', data => {
    if (chrome.runtime.lastError) return respond(false);
    show(tab,selection,data.settings,tweet,documentId).then(() => respond(true), () => {
      console.warn('Page Prompts could not open. Try activating again from the source tab.');
      respond(false);
    });
  });
}
async function show(tab, selection, settings, tweet, documentId) {
  if (!tab || tab.url?.startsWith(panelURL)) return;
  const sidebar = settings?.mode === 'sidebar';
  const target = sidebar ? tab.windowId : `tab:${tab.id}`;
  let token;
  if (sidebar) {
    await chrome.sidePanel.open({windowId:tab.windowId});
  } else {
    const page = documentId ? {tabId:tab.id,documentIds:[documentId]} : {tabId:tab.id};
    const [frame] = await chrome.scripting.executeScript({target:page,files:['overlay.js']});
    // Multiple posts share a URL. Let the panel check post identity on reuse.
    if (frame.result?.reused && !tweet) return;
    if (!frame.result?.token) throw new Error('Cannot mount overlay');
    token = frame.result.token;
    documentId = frame.documentId;
  }
  // An initial check and a notification can race. Only one can claim the launch.
  const command = {tabId:tab.id, url:tab.url, selection:selection.slice(0,120001), tweet, token, documentId,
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

// Storage is restricted to trusted contexts. Never accept a host or storage
// key from a content script. Independent keys avoid cross-tab lost updates.
async function placement(sender, bounds) {
  if (sender.tab.incognito) return null;
  const {hostname,protocol} = new URL(sender.url);
  if (!hostname || !['http:','https:'].includes(protocol)) return null;
  const key = `popupBounds:${hostname}`;
  const saving = bounds !== undefined;
  const value = saving ? bounds : (await chrome.storage.local.get(key))[key];
  if (!value) return null;
  const {x,y,width,height} = value;
  if (![x,y].every(n => Number.isFinite(n) && n >= 0)) return null;
  const rect = {x,y};
  if (width !== undefined || height !== undefined) {
    if (!(Number.isFinite(width) && width >= 320 && Number.isFinite(height) && height >= 260)) return null;
    Object.assign(rect,{width,height});
  }
  if (saving) await chrome.storage.local.set({[key]:rect});
  return rect;
}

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
  if (!sender.tab || sender.frameId !== 0) return;
  if (message?.placement === true) {
    placement(sender,message.bounds).then(respond,()=>respond(null));
    return true;
  }
  if (message === 'open') open(sender.tab,'',respond);
  else {
    const tweet = message?.tweet;
    const images = tweet?.images ?? [];
    if (sender.origin !== 'https://x.com' || !sender.documentId ||
        !Array.isArray(images) || images.length > 8 || images.some(url => typeof url !== 'string' ||
          !/^https:\/\/pbs\.twimg\.com\/media\/[\w-]{1,128}\?format=(jpe?g|png|webp|gif)&name=large$/.test(url)) ||
        typeof tweet?.text !== 'string' || (!tweet.text.trim() && !images.length) || tweet.text.length > 120001 ||
        typeof tweet.title !== 'string' || tweet.title.length > 500 ||
        typeof tweet.id !== 'string' || !/^\d{0,24}$/.test(tweet.id)) return;
    open(sender.tab,'',respond,{id:tweet.id,title:tweet.title,text:tweet.text,images},sender.documentId);
  }
  return true;
});
chrome.windows.onRemoved.addListener(id => launches.delete(id));
chrome.tabs.onRemoved.addListener(id => launches.delete(`tab:${id}`));
