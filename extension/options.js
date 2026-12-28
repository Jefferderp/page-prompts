import {access, endpoint, load, validate, efforts, watchPercent} from './settings.js';

const $ = selector => document.querySelector(selector);
const list = $('#presets');
const status = $('#status');
const fields = ['base','api','model','key','mode','activation'];
const settings = await load();
for (const field of fields) $('#'+field).value = settings[field];
$('#autoClose').checked = settings.autoClose !== false;

async function bindSlider(key, name) {
  const slider = $('#'+key);
  const hint = $('#'+name+'Hint');
  const defaultHint = hint.textContent;
  let saved;
  const show = () => {
    const percent = `${slider.value}%`;
    slider.setAttribute('aria-valuetext',percent);
    $('#'+name+'Value').value = percent;
  };
  await watchPercent(key, value => {
    saved = value;
    slider.value = value;
    show();
  });
  slider.disabled = false;
  slider.oninput = show;
  slider.onchange = async () => {
    const value = slider.valueAsNumber;
    try {
      await chrome.storage.local.set({[key]:value});
      saved = value;
      hint.textContent = defaultHint;
    } catch {
      slider.value = saved;
      show();
      hint.textContent = `Could not save ${name}. Try again.`;
    }
  };
}
await Promise.all([bindSlider('popupPosition','position'), bindSlider('inactiveOpacity','opacity')]);

const forget = $('#forgetPositions');
forget.disabled = false;
forget.onclick = async () => {
  forget.disabled = true;
  try {
    const local = chrome.storage.local;
    // Chrome added getKeys in 130.
    const keys = local.getKeys ? await local.getKeys() : Object.keys(await local.get(null));
    const sites = keys.filter(key=>key.startsWith('popupBounds:'));
    if (sites.length) await local.remove(sites);
    $('#forgetStatus').textContent = sites.length ? 'Site positions cleared.' : 'No saved positions.';
  } catch {
    $('#forgetStatus').textContent = 'Could not clear positions. Try again.';
  } finally {
    forget.disabled = false;
  }
};

const controls = [...document.querySelectorAll('#parameters :is(input, select, textarea)')];
for (const effort of efforts) $('#effort').add(new Option(effort, effort));
function restoreControl(control) {
  const value = settings.parameters?.[control.id];
  if (control.id === 'legacy') control.value = value ? 'legacy' : '';
  else if (control.id === 'stop') control.value = value?.join('\n') ?? '';
  else control.value = value ?? '';
}
controls.forEach(restoreControl);

// Keep routing opt-in for proxies, without carrying OpenRouter fields to a new server.
const routing = [...$('#routing').elements];
const drafts = new Map();
function currentOrigin() {
  try { return new URL($('#base').value).origin; } catch { return null; }
}
let routingOrigin = currentOrigin();
function syncRouting() {
  const origin = currentOrigin();
  if (!origin || origin === routingOrigin) return;
  const values = routing.map(control => control.value);
  if (values.some(Boolean)) drafts.set(routingOrigin, values);
  else drafts.delete(routingOrigin);
  routingOrigin = origin;
  routing.forEach((control, i) => { control.value = drafts.get(origin)?.[i] ?? ''; });
}

function readParameters() {
  const params = {};
  for (const control of controls) {
    const {id, value} = control;
    if (control.matches(':disabled')) {
      // Keep previously saved Chat preferences when using Responses.
      if (settings.parameters?.[id] !== undefined) params[id] = settings.parameters[id];
    } else if (value !== '') {
      if (id === 'stop') {
        const lines = value.split('\n').filter(Boolean);
        if (lines.length) params.stop = lines;
      } else if (id === 'legacy') params.legacy = true;
      else params[id] = control.type === 'number' ? control.valueAsNumber : value;
    }
  }
  return params;
}
$('#clearParams').onclick = () => {
  for (const control of controls) if (!control.matches(':disabled')) control.value = '';
  refresh();
};
$('#parameters').addEventListener('invalid', () => { $('#parameters').open = true; }, true);

function refresh() {
  syncRouting();
  $('#popupOptions').hidden = $('#mode').value !== 'popup';
  status.textContent = '';
  const name = list.querySelector('.name')?.value.trim() || 'First preset';
  $('#behavior').textContent = $('#activation').value === 'run'
    ? `“${name}” runs immediately, sending the selection or page content, including open emails, to your endpoint.` +
      ($('#mode').value === 'popup' ? ' Activating an open popup does not send it again.' : '')
    : 'Review the source, then run a preset or send a question. Nothing goes to your endpoint until you submit.';
  $('#chatOnly').hidden = $('#chatOnly').disabled = $('#api').value !== 'chat';
  const custom = controls.some(c => !c.matches(':disabled') && c.value !== '');
  $('#tuning').textContent = custom ? 'Custom' : 'Provider defaults';
  for (const item of list.children) {
    item.querySelector('.remove').disabled = list.children.length === 1;
    item.querySelector('.up').disabled = item === list.firstElementChild;
  }
  try {
    const url = new URL(endpoint($('#base').value, $('#api').value));
    $('#route').textContent = `POST ${url.origin}${url.pathname}` + (url.protocol === 'http:' ? ' · HTTP sends text and keys in cleartext.' : '');
  } catch {
    $('#route').textContent = 'Enter a full endpoint or an API base URL including the version prefix.';
  }
}

function add({name, prompt}) {
  const item = $('template').content.firstElementChild.cloneNode(true);
  item.querySelector('.name').value = name;
  item.querySelector('.prompt').value = prompt;
  item.querySelector('.remove').onclick = () => { item.remove(); refresh(); };
  item.querySelector('.up').onclick = () => { list.insertBefore(item, item.previousElementSibling); refresh(); };
  list.append(item);
}
settings.presets.forEach(add);
$('#add').onclick = () => {
  add({name:'', prompt:''});
  list.lastElementChild.querySelector('.name').focus();
  refresh();
};
$('form').oninput = refresh;
refresh();
$('#save').disabled = false;
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.isComposing || event.key.toLowerCase() !== 's') return;
  event.preventDefault();
  if (!event.repeat) $('#save').click();
});
async function showShortcuts() {
  const commands = await chrome.commands.getAll();
  const keys = name => commands.find(c => c.name === name)?.shortcut || 'Not assigned';
  $('#captureKeys').textContent = keys('_execute_action');
  $('#settingsKeys').textContent = keys('open-settings');
}
$('#shortcuts').ontoggle = showShortcuts;
window.addEventListener('focus', showShortcuts);
$('#remap').onclick = () => chrome.tabs.create({url:'chrome://extensions/shortcuts'});

$('form').onsubmit = async event => {
  event.preventDefault();
  syncRouting();
  const next = Object.fromEntries(fields.map(f => [f, $('#'+f).value.trim()]));
  next.parameters = readParameters();
  next.autoClose = $('#autoClose').checked;
  next.presets = [...list.children].map(item => ({
    name: item.querySelector('.name').value.trim(), prompt: item.querySelector('.prompt').value.trim()
  }));
  try {
    validate(next);
    if (settings.key && next.key === settings.key && new URL(settings.base).origin !== new URL(next.base).origin) {
      throw new Error('Endpoint changed. Clear the old key or enter a different key before saving.');
    }
    $('#save').disabled = true;
    if (!await chrome.permissions.request(access(next.base))) throw new Error('Allow access to this host to save the endpoint.');
    await chrome.storage.local.set({settings: next});
    Object.assign(settings, next);
    drafts.clear();
    for (const control of controls) if (control.matches(':disabled')) restoreControl(control);
    status.className = '';
    status.textContent = 'Saved';
  } catch (e) {
    status.className = 'error';
    status.textContent = e.message;
  } finally {
    $('#save').disabled = false;
  }
};
