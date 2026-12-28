import {access, endpoint, load, validate} from './settings.js';

const $ = selector => document.querySelector(selector);
const list = $('#presets');
const status = $('#status');
const fields = ['base','api','model','key'];
const settings = await load();
for (const field of fields) $('#'+field).value = settings[field];

function refresh() {
  status.textContent = '';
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
$('form').onsubmit = async event => {
  event.preventDefault();
  const next = Object.fromEntries(fields.map(f => [f, $('#'+f).value.trim()]));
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
    status.className = '';
    status.textContent = 'Saved';
  } catch (e) {
    status.className = 'error';
    status.textContent = e.message;
  } finally {
    $('#save').disabled = false;
  }
};
