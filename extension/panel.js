import {load, endpoint, conversation, access} from './settings.js';
import {generate} from './api.js';

const $ = id => document.getElementById(id);
const limit = 120000;
let settings = await load();
let source, pending, revision = 0, history = [];
const windowId = (await chrome.windows.getCurrent()).id;
const launchKey = `launch:${windowId}`;

function state() {
  $('run').disabled = !!pending || !source || !settings.model;
  $('run').textContent = pending ? 'Running…' : 'Run';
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

async function readSource(tabId, selection, current) {
  if (selection?.trim()) return {title:'Selected text', kind:'Selection', text:selection};
  const [frame] = await chrome.scripting.executeScript({target:{tabId}, files:['source.js']});
  if (current !== revision || !frame.result?.video) return frame.result;
  $('title').textContent = 'Looking for a transcript…';
  const [video] = await chrome.scripting.executeScript({target:{tabId,documentIds:[frame.documentId]}, files:['youtube.js']});
  return video.result;
}

async function capture({tabId, selection}) {
  const current = ++revision;
  source = null;
  reset();
  $('title').textContent = 'Reading page…';
  $('kind').textContent = 'Source';
  $('preview').open = false;
  $('preview').hidden = true;
  $('text').textContent = $('warning').textContent = '';
  window.scrollTo(0,0);
  let result;
  try {
    result = await readSource(tabId, selection, current);
  } catch {
    // Chrome's restricted pages and tabs without a user gesture are inaccessible.
  }
  if (current !== revision) return;
  if (!result?.text) {
    $('title').textContent = result?.error || 'Can’t read this tab. Right-click a regular web page and choose Page Prompts.';
    return;
  }
  source = {kind:result.kind, title:result.title.slice(0,500), text:result.text.slice(0,limit)};
  $('kind').textContent = source.kind;
  $('title').textContent = source.title;
  $('text').textContent = source.text;
  $('preview').hidden = false;
  $('count').textContent = `Preview · ${source.text.length.toLocaleString()} characters`;
  $('warning').textContent = [result.warning, result.text.length > limit && 'Long source: only the first 120,000 characters will be sent.'].filter(Boolean).join(' ');
  state();
  $('preset').focus({preventScroll:true});
}

// Render only a small formatting subset. No provider HTML or remote media.
function format(node, text) {
  node.replaceChildren();
  for (const part of text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)) {
    const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const code = part.startsWith('`') && part.endsWith('`') && part.length > 2;
    if (bold || code) {
      const span = document.createElement(bold ? 'strong' : 'code');
      span.textContent = bold ? part.slice(2,-2) : part.slice(1,-1);
      node.append(span);
    } else node.append(part);
  }
}

async function send(question) {
  if (!source || pending || !settings.model) return;
  const preset = settings.presets[$('preset').selectedIndex];
  if (!question) reset();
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
  let started = false;
  const timeout = setTimeout(() => controller.abort('timeout'), 300000);
  try {
    if (!await chrome.permissions.contains(access(settings.base))) throw new Error('Open Settings and save again to grant endpoint access.');
    if (controller !== pending) return;
    const answer = await generate({...settings, url:endpoint(settings.base, settings.api)}, messages, {
      signal:controller.signal,
      onText(delta) {
        if (!started) output.textContent = '';
        started = true;
        output.append(delta);
      }
    });
    if (controller !== pending) return;
    format(output, answer);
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
    if (!started) card.remove();
    const reason = controller.signal.reason;
    $('notice').textContent = (started ? 'Partial answer. ' : '') + (reason === 'timeout' ? 'Request timed out.' : reason ? 'Stopped.' : error.message);
  } finally {
    clearTimeout(timeout);
    if (controller === pending) {
      pending = null;
      state();
    }
  }
}

$('settings').onclick = () => chrome.runtime.openOptionsPage();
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
  if (event.key === 'Escape' && !modified && pending) {
    event.preventDefault();
    $('stop').click();
  } else if (event.target === $('question')) {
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
    $('preset').focus();
  }
});
$('refresh').onclick = async () => {
  const [tab] = await chrome.tabs.query({active:true,windowId});
  if (tab) capture({tabId:tab.id});
};

let lastLaunch;
function launch(command) {
  if (!command || command.id === lastLaunch) return;
  lastLaunch = command.id;
  chrome.storage.session.remove(launchKey);
  if (Date.now() - command.time < 30000) capture(command);
}
configure();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session') launch(changes[launchKey]?.newValue);
  if (area === 'local' && changes.settings?.newValue) {
    settings = changes.settings.newValue;
    reset();
    configure();
  }
});
const initial = await chrome.storage.session.get(launchKey);
if (!lastLaunch) launch(initial[launchKey]);
