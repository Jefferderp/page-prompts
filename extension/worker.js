// Content scripts only launch the panel; they never need settings or the key.
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id:'prompt', title:'Page Prompts', contexts:['page','selection','link','image','video','audio','editable','frame'],
    documentUrlPatterns:['http://*/*','https://*/*','file:///*']
  }));
});

function open(tab, selection = '') {
  // Keep open() synchronous with Chrome's user gesture. The panel consumes
  // the command even if it starts up after the storage event.
  const key = `launch:${tab.windowId}`;
  const command = {tabId:tab.id, selection:selection.slice(0,120001), time:Date.now(), id:crypto.randomUUID()};
  return Promise.all([
    chrome.sidePanel.open({windowId:tab.windowId}),
    chrome.storage.session.set({[key]:command})
  ]);
}
chrome.action.onClicked.addListener(tab => open(tab));
chrome.commands.onCommand.addListener(command => {
  if (command === 'open-settings') chrome.runtime.openOptionsPage();
});
chrome.contextMenus.onClicked.addListener((info,tab) => open(tab,info.selectionText));
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (message !== 'open' || !sender.tab || sender.frameId !== 0) return;
  open(sender.tab).then(() => respond(true), () => respond(false));
  return true;
});
chrome.windows.onRemoved.addListener(id => chrome.storage.session.remove(`launch:${id}`));
