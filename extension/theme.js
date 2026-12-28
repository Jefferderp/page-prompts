// Keep appearance separate from settings: saving a connection resets the conversation.
const root = document.documentElement;
const picker = document.getElementById('theme');
const status = document.getElementById('themeStatus');

function apply(value) {
  root.dataset.theme = ['dark','light','dusk','amoled'].includes(value) ? value : 'auto';
  if (picker) picker.value = root.dataset.theme;
}

chrome.storage.local.onChanged.addListener(changes => {
  if (changes.theme) apply(changes.theme.newValue);
});
try {
  const {theme} = await chrome.storage.local.get('theme');
  // A newer storage event may have arrived while the initial read was pending.
  if (!root.dataset.theme) apply(theme);
} catch {
  if (status) status.textContent = 'Could not load theme. Using system colors.';
}

if (picker) {
  picker.disabled = false;
  picker.onchange = async () => {
    try {
      await chrome.storage.local.set({theme:picker.value});
      status.textContent = 'Saves immediately';
    } catch {
      picker.value = root.dataset.theme || 'auto';
      status.textContent = 'Could not save theme. Try again.';
    }
  };
}
