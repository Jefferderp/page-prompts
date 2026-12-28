import {load, endpoint, conversation, access} from './settings.js';
import {generate, photoContent} from './api.js';
import {format} from './markdown.js';

const $ = id => document.getElementById(id);
const limit = 120000;
const floating = window !== window.top;
const tab = await chrome.tabs.getCurrent();
let overlay;
// panel.html is frameable. Initialize only in a genuine side panel or in the
// frame created by our isolated script for this specific document.
if (floating) {
  const {mount} = await import('./frame.js');
  overlay = tab && location.hash && await mount(tab.id);
  if (!overlay) throw new Error('Inactive frame');
} else if (tab) throw new Error('Not a side panel');
const {setSource} = await import('./theme.js');
document.body.hidden = false;
let settings = await load();
let source, pending, paused, revision = 0, history = [];
const queue = [];
const target = floating ? `tab:${tab.id}` : (await chrome.windows.getCurrent()).id;

function state() {
  const busy = !!pending || !!paused;
  const first = !busy && !history.length;
  const custom = !!$('question').value.trim();
  const ready = !busy && !!source && !!settings.model;
  $('stop').hidden = !pending;
  for (const button of $('answers').querySelectorAll('.regenerate')) button.disabled = !ready;
  $('follow').hidden = !source || !settings.model;
  $('target').hidden = !first;
  $('queue').hidden = !busy;
  $('queue').disabled = !custom;
  const count = queue.length ? `${queue.length} queued${paused ? ' · paused' : ''}` : paused ? 'Interrupted' : '';
  if ($('queueCount').textContent !== count) $('queueCount').textContent = count;
  $('retryQueue').hidden = !paused;
  $('clearQueue').hidden = !queue.length && !paused;
  $('keyHint').hidden = !ready || !first || custom;
  $('preset').hidden = !first || custom;
  $('preset').disabled = !ready || !first || custom;
  $('run').hidden = !first;
  $('run').disabled = !ready || !first;
  $('run').textContent = custom ? 'Send' : 'Run';
  $('send').hidden = first || busy;
  $('send').disabled = !ready || first;
  $('question').placeholder = first ? 'Type a question or use a preset…' : 'Ask a follow-up…';
  $('question').setAttribute('aria-label',first ? 'Question' : 'Follow-up');
}

function configure() {
  $('preset').replaceChildren(...settings.presets.map(p => new Option(p.name)));
  $('target').textContent = settings.model ? `${settings.model} · ${new URL(settings.base).origin}` : 'Open Settings to connect your model first.';
  state();
}

function reset() {
  $('replace').close();
  $('confirmReplace').onclick = null;
  pending?.abort();
  pending = null;
  paused = null;
  queue.length = 0;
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

let activePost;
async function capture({tabId, selection, url, run, documentId, tweet}) {
  // A second click on the same post must not interrupt a stream or clear a draft.
  const post = tweet && JSON.stringify([tabId,documentId,tweet.id,tweet.title,tweet.text,tweet.images]);
  if (post && post === activePost) return;
  activePost = post;
  const current = ++revision;
  setSource(tabId,documentId);
  source = null;
  reset();
  $('preset').selectedIndex = 0;
  $('title').textContent = 'Reading page…';
  $('kind').textContent = 'Source';
  $('preview').open = false;
  $('preview').inert = true;
  $('title').title = $('count').textContent = '';
  $('text').textContent = $('warning').textContent = '';
  if (floating) $('preview').parentElement.scrollTop = 0;
  else window.scrollTo(0,0);
  let result;
  try {
    result = tweet ? {kind:'Post',title:tweet.title,text:tweet.text} : await readSource(tabId, selection, current, documentId);
    if (url && !selection && !tweet && (await chrome.tabs.get(tabId)).url !== url) {
      result = {error:'Page changed. Click “Use current tab” to refresh the source.'};
    }
  } catch {
    result = null;
    // Chrome's restricted pages and tabs without a user gesture are inaccessible.
  }
  if (current !== revision) return;
  const images = tweet?.images ?? [];
  if (!result?.text?.trim() && !images.length) {
    $('title').textContent = result?.error || 'Can’t read this tab. Right-click a regular web page and choose Page Prompts.';
    return;
  }
  source = {kind:result.kind, title:result.title.slice(0,500), text:result.text.slice(0,limit), images};
  $('kind').textContent = source.kind;
  $('title').textContent = source.title;
  $('text').textContent = source.text;
  $('preview').inert = false;
  $('title').title = source.title;
  $('count').textContent = `Preview · ${source.text.length.toLocaleString()} characters`;
  if (images.length) $('count').textContent += ` · ${images.length} image${images.length === 1 ? '' : 's'}`;
  $('warning').textContent = [result.warning, result.text.length > limit && 'Long source: using only the first 120,000 characters.'].filter(Boolean).join(' ');
  state();
  if (run && settings.activation === 'run' && settings.model) {
    $('preset').selectedIndex = 0;
    send();
  } else $('preset').focus({preventScroll:true});
}

function send(question = '') {
  if (!source || pending || !settings.model) return;
  const first = !history.length;
  if (!first && !question) return;
  if (first) $('answers').replaceChildren();
  const preset = settings.presets[$('preset').selectedIndex];
  const messages = first ? conversation(question || preset.prompt, source)
    : [...history, {role:'user',content:question}];
  reply(messages,question);
}

function regenerate(card, length, question) {
  if (pending || !card.isConnected) return;
  // Replay only through this question, never the old answer or later turns.
  const replay = () => {
    if (!pending && card.isConnected) reply(history.slice(0,length),question,card);
  };
  if (!card.nextElementSibling) return replay();
  const dialog = $('replace');
  $('confirmReplace').onclick = () => {
    dialog.close();
    replay();
  };
  dialog.showModal();
}

async function reply(messages, question, replaceFrom) {
  const controller = pending = new AbortController();
  // Keep the original thread intact until the replacement stream completes.
  const saved = document.createDocumentFragment();
  if (replaceFrom) {
    while (replaceFrom.nextSibling) saved.append(replaceFrom.nextSibling);
    saved.prepend(replaceFrom);
  }
  state();
  $('notice').textContent = '';
  const card = document.createElement('article');
  const heading = document.createElement('div');
  heading.className = 'row';
  const name = document.createElement('span');
  name.textContent = question || settings.model;
  name.title = $('target').textContent;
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
  if (floating) $('answers').scrollTop = $('answers').scrollHeight;
  else card.scrollIntoView({block:'nearest'});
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
    // Only a new conversation needs to load photos. Replays and follow-ups
    // already contain the original multimodal message, in order.
    if (!history.length && source.images.length && typeof messages[1].content === 'string') {
      output.textContent = 'Preparing images…';
      messages[1].content = await photoContent(messages[1].content,source.images,settings.api,controller.signal);
      if (controller !== pending) return;
      output.textContent = 'Waiting for model…';
    }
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
    const retry = document.createElement('button');
    retry.className = 'regenerate';
    retry.textContent = 'Regenerate';
    const length = messages.length;
    retry.onclick = () => regenerate(card,length,question);
    copy.before(retry);
    copy.hidden = false;
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(answer); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Copy failed'; }
      setTimeout(() => copy.textContent = 'Copy', 1600);
    };
  } catch (error) {
    if (controller !== pending) return;
    if (replaceFrom) {
      card.replaceWith(saved);
      replaceFrom.scrollIntoView({block:'nearest'});
    } else if (!partial) card.remove();
    const reason = controller.signal.reason;
    const status = reason === 'timeout' ? 'Request timed out.' : reason ? 'Stopped.' : error.message;
    $('notice').textContent = replaceFrom ? `${status} Original answer kept.` : (partial ? 'Partial answer. ' : '') + status;
    if (queue.length || (!replaceFrom && question && $('question').value)) {
      // Retry the interrupted request, never a follow-up against partial history.
      paused = () => {
        if (!replaceFrom) card.remove();
        reply(messages,question,replaceFrom);
      };
    } else if (!replaceFrom && !$('question').value) $('question').value = question;
    return;
  } finally {
    clearTimeout(timeout);
    if (paint !== undefined) flush();
    if (controller === pending) {
      pending = null;
      state();
    }
  }
  // Only a successful, still-current turn reaches here. Build context at
  // dispatch time, after the complete assistant message is in history.
  if (queue.length) send(queue.shift());
}

$('settings').onclick = () => chrome.runtime.openOptionsPage();
$('cancelReplace').onclick = () => $('replace').close();
$('replace').onclose = () => {
  if (!$('replace').open) $('confirmReplace').onclick = null;
};
$('question').oninput = state;
$('stop').onclick = () => pending?.abort();
$('retryQueue').onclick = () => {
  const retry = paused;
  paused = null;
  retry?.();
};
$('clearQueue').onclick = () => {
  paused = null;
  queue.length = 0;
  state();
};
$('follow').onsubmit = event => {
  event.preventDefault();
  const question = $('question').value.trim();
  if ($('follow').hidden || (!question && (pending || paused || history.length))) return;
  $('question').value = '';
  if (pending || paused) {
    queue.push(question);
    state();
  } else send(question);
};
document.addEventListener('keydown', event => {
  if ($('replace').open) return;
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey) return;
  if (event.shiftKey && !/^[1-9/]$/.test(event.key)) return;
  const modified = event.ctrlKey || event.metaKey;
  if (event.target === $('question')) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) $('follow').requestSubmit();
  } else if (event.key === 'Enter' && modified && !$('run').disabled) {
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
    activePost = undefined;
    if (!source) $('title').textContent = floating ? 'Click “Use current tab” to refresh the source.' : 'Activate Page Prompts on a page or selection to begin.';
    settings = changes.settings.newValue;
    reset();
    configure();
    if (floating && settings.mode === 'sidebar') $('close').click();
    else overlay?.configure(settings);
    if (!floating && settings.mode === 'popup') window.close();
  }
});
if (overlay && (!await overlay.configure(settings) || !await overlay.ready())) throw new Error('Inactive frame');
await launch();
