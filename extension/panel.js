import {load, endpoint, conversation, access} from './settings.js';
import {generate} from './api.js';
import {format} from './markdown.js';

const $ = id => document.getElementById(id);
const limit = 120000;
const floating = window !== window.top;
const tab = await chrome.tabs.getCurrent();
let signalReady;
// panel.html is frameable. Initialize only in a genuine side panel or in the
// frame created by our isolated script for this specific document.
if (floating) {
  const {mount} = await import('./frame.js');
  signalReady = tab && location.hash && await mount(tab.id);
  if (!signalReady) throw new Error('Inactive frame');
} else if (tab) throw new Error('Not a side panel');
await import('./theme.js');
document.body.hidden = false;
let settings = await load();
let source, pending, revision = 0, history = [];
const target = floating ? `tab:${tab.id}` : (await chrome.windows.getCurrent()).id;

function state() {
  $('run').disabled = !!pending || !source || !settings.model;
  const repeat = history.length && $('preset').selectedIndex === lastPreset;
  $('run').textContent = pending ? 'Running…' : repeat ? 'Run again' : 'Run';
  $('stop').hidden = !pending;
  $('follow').hidden = !!pending || !history.length;
  $('preset').disabled = !!pending;
}

function configure() {
  $('preset').replaceChildren(...settings.presets.map(p => new Option(p.name)));
  $('target').textContent = settings.model ? `${settings.model} · ${new URL(settings.base).origin}` : 'Open Settings to connect your model first.';
  state();
}

function reset() {
  pending?.abort();
  pending = null;
  history = [];
  $('question').value = '';
  $('answers').replaceChildren();
  $('notice').textContent = '';
  state();
}

async function readSource(tabId, selection, current, documentId) {
  if (selection?.trim()) return {title:'Selected text', kind:'Selection', text:selection};
  const target = documentId ? {tabId,documentIds:[documentId]} : {tabId};
  const [frame] = await chrome.scripting.executeScript({target, files:['source.js']});
  if (current !== revision || !frame.result?.video) return frame.result;
  $('title').textContent = 'Looking for a transcript…';
  const [video] = await chrome.scripting.executeScript({target:{tabId,documentIds:[frame.documentId]}, files:['youtube.js']});
  return video.result;
}

async function capture({tabId, selection, url, run, documentId}) {
  const current = ++revision;
  source = null;
  reset();
  $('preset').selectedIndex = 0;
  $('title').textContent = 'Reading page…';
  $('kind').textContent = 'Source';
  $('preview').open = false;
  $('preview').hidden = true;
  $('text').textContent = $('warning').textContent = '';
  window.scrollTo(0,0);
  let result;
  try {
    result = await readSource(tabId, selection, current, documentId);
    if (url && !selection && (await chrome.tabs.get(tabId)).url !== url) {
      result = {error:'Page changed. Activate Page Prompts again.'};
    }
  } catch {
    result = null;
    // Chrome's restricted pages and tabs without a user gesture are inaccessible.
  }
  if (current !== revision) return;
  if (!result?.text?.trim()) {
    $('title').textContent = result?.error || 'Can’t read this tab. Right-click a regular web page and choose Page Prompts.';
    return;
  }
  source = {kind:result.kind, title:result.title.slice(0,500), text:result.text.slice(0,limit)};
  $('kind').textContent = source.kind;
  $('title').textContent = source.title;
  $('text').textContent = source.text;
  $('preview').hidden = false;
  $('count').textContent = `Preview · ${source.text.length.toLocaleString()} characters`;
  $('warning').textContent = [result.warning, result.text.length > limit && 'Long source: using only the first 120,000 characters.'].filter(Boolean).join(' ');
  state();
  if (run && settings.activation === 'run' && settings.model) {
    $('preset').selectedIndex = 0;
    send();
  } else $('preset').focus({preventScroll:true});
}

let lastPreset;
async function send(question) {
  if (!source || pending || !settings.model) return;
  const preset = settings.presets[$('preset').selectedIndex];
  if (!question) {
    lastPreset = $('preset').selectedIndex;
    reset();
  }
  const messages = question ? [...history, {role:'user',content:question}] : conversation(preset.prompt, source);
  const controller = pending = new AbortController();
  state();
  $('notice').textContent = '';
  const card = document.createElement('article');
  const heading = document.createElement('div');
  heading.className = 'row';
  const name = document.createElement('span');
  name.textContent = question || preset.name;
  const copy = document.createElement('button');
  copy.textContent = 'Copy';
  copy.hidden = true;
  heading.append(name,copy);
  const output = document.createElement('div');
  output.className = 'output';
  output.dir = 'auto';
  output.textContent = 'Waiting for model…';
  card.append(heading,output);
  $('answers').append(card);
  card.scrollIntoView({block:'nearest'});
  let partial = '', paint;
  function flush() {
    clearTimeout(paint);
    paint = undefined;
    if (controller === pending && partial) format(output,partial);
  }
  const timeout = setTimeout(() => controller.abort('timeout'), 300000);
  try {
    if (!await chrome.permissions.contains(access(settings.base))) throw new Error('Open Settings and save again to grant endpoint access.');
    if (controller !== pending) return;
    const answer = await generate({...settings, url:endpoint(settings.base, settings.api)}, messages, {
      signal:controller.signal,
      onText(delta) {
        partial += delta;
        // Coalesce bursts without waiting for the stream to go quiet.
        paint ??= setTimeout(flush,40);
      }
    });
    if (controller !== pending) return;
    history = [...messages, {role:'assistant',content:answer}];
    $('question').value = '';
    copy.hidden = false;
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(answer); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Copy failed'; }
      setTimeout(() => copy.textContent = 'Copy', 1600);
    };
  } catch (error) {
    if (controller !== pending) return;
    if (!partial) card.remove();
    const reason = controller.signal.reason;
    $('notice').textContent = (partial ? 'Partial answer. ' : '') + (reason === 'timeout' ? 'Request timed out.' : reason ? 'Stopped.' : error.message);
  } finally {
    clearTimeout(timeout);
    if (paint !== undefined) flush();
    if (controller === pending) {
      pending = null;
      state();
    }
  }
}

$('settings').onclick = () => chrome.runtime.openOptionsPage();
$('preset').onchange = state;
$('run').onclick = () => send();
$('stop').onclick = () => pending?.abort();
$('follow').onsubmit = event => {
  event.preventDefault();
  const question = $('question').value.trim();
  if (question && history.length) send(question);
};
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey) return;
  if (event.shiftKey && !/^[1-9/]$/.test(event.key)) return;
  const modified = event.ctrlKey || event.metaKey;
  if (event.target === $('question')) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) $('follow').requestSubmit();
  } else if (event.key === 'Enter' && modified) {
    event.preventDefault();
    if (!event.repeat) $('run').click();
  } else if (!modified && event.key === '/' && !$('follow').hidden) {
    event.preventDefault();
    $('question').focus();
  } else if (!modified && /^[1-9]$/.test(event.key) && !$('preset').disabled && Number(event.key) <= settings.presets.length) {
    event.preventDefault();
    $('preset').selectedIndex = Number(event.key) - 1;
    state();
    $('preset').focus();
  }
});
$('refresh').onclick = async () => {
  const current = floating ? await chrome.tabs.get(tab.id) : (await chrome.tabs.query({active:true,windowId:target}))[0];
  if (current) capture({tabId:current.id,url:current.url});
  else $('notice').textContent = 'The original window is closed. Activate Page Prompts on another page.';
};

async function launch() {
  const command = await chrome.runtime.sendMessage({take:target});
  if (command) capture(command);
}
configure();
chrome.runtime.onMessage.addListener(message => {
  if (message?.ready === target) launch();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings?.newValue) {
    ++revision;
    if (!source) $('title').textContent = 'Activate Page Prompts on a page or selection to begin.';
    settings = changes.settings.newValue;
    reset();
    configure();
    if (floating && settings.mode === 'sidebar') $('close').click();
    if (!floating && settings.mode === 'popup') window.close();
  }
});
if (floating && !await signalReady()) throw new Error('Inactive frame');
await launch();
