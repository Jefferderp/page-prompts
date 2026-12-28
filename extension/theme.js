// Keep appearance separate from settings: saving a connection resets the conversation.
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: dark)');
const keys = ['theme','lightTheme','darkTheme'];
const controls = [...document.querySelectorAll('.appearance select')];
const status = document.getElementById('themeStatus');
let preferences, pageScheme;
let source, timer, generation = 0;

// Runs in the isolated world. Sample CSS colors, never page pixels or text.
function sampleBackground() {
  const host = globalThis.pagePromptsOverlay?.host;
  let box = host?.getBoundingClientRect() ?? {left:0,top:0,width:innerWidth,height:innerHeight};
  // Gmail can use opposite schemes for the sidebar and reading pane. Sample
  // the largest visible message, including backgrounds painted by its ancestors.
  if (location.hostname === 'mail.google.com') {
    let largest = 0;
    for (const message of document.querySelectorAll('[role=main] .a3s, .adn .a3s')) {
      if (message.isContentEditable || message.closest('[role=dialog]') ||
          !message.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue;
      const rect = message.getBoundingClientRect();
      const left = Math.max(0,rect.left), top = Math.max(0,rect.top);
      const width = Math.min(innerWidth,rect.right) - left;
      const height = Math.min(innerHeight,rect.bottom) - top;
      if (width <= 0 || height <= 0 || width*height <= largest) continue;
      largest = width*height;
      box = {left,top,width,height};
    }
  }
  const context = new OffscreenCanvas(3,3).getContext('2d');
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  const dark = scheme.includes('dark') && (!scheme.includes('light') || matchMedia('(prefers-color-scheme: dark)').matches);
  context.fillStyle = dark ? '#121212' : '#fff';
  context.fillRect(0,0,3,3);
  for (let x=0; x<3; x++) for (let y=0; y<3; y++) {
    const stack = document.elementsFromPoint(box.left+box.width*(x+.5)/3, box.top+box.height*(y+.5)/3);
    // Body backgrounds often paint the entire canvas even on very short pages.
    const layers = new Set([document.documentElement,document.body,...stack.reverse()]);
    for (const layer of layers) {
      if (!layer || layer === host) continue;
      const style = getComputedStyle(layer);
      context.fillStyle = style.backgroundColor;
      context.globalAlpha = Number(style.opacity);
      context.fillRect(x,y,1,1);
    }
  }
  const colors = context.getImageData(0,0,3,3).data;
  let votes = 0;
  for (let i=0; i<colors.length; i+=4) {
    if (.2126*colors[i] + .7152*colors[i+1] + .0722*colors[i+2] < 130) votes++;
  }
  return votes >= 5 ? 'dark' : 'light';
}

// Follow site theme switches and moves without watching every page mutation.
// Only sample the activated document, while this view is visible in Match.
async function matchPage() {
  clearTimeout(timer);
  const current = ++generation;
  if (!source || preferences.theme !== 'match' || document.hidden) return;
  try {
    const [frame] = await chrome.scripting.executeScript({target:source,func:sampleBackground});
    if (current !== generation) return;
    source = {tabId:source.tabId,documentIds:[frame.documentId]};
    pageScheme = frame.result;
    timer = setTimeout(matchPage,1500);
  } catch {
    if (current !== generation) return;
    pageScheme = undefined;
  }
  paint();
}
export function setSource(tabId,documentId) {
  source = documentId ? {tabId,documentIds:[documentId]} : {tabId};
  pageScheme = undefined;
  matchPage();
}
document.addEventListener('visibilitychange',matchPage);

function normalize({theme, lightTheme, darkTheme}) {
  // v1.5 stored the dark palette directly in theme.
  const legacy = ['dusk','amoled'].includes(theme);
  return {
    theme:legacy ? 'dark' : ['light','dark','match'].includes(theme) ? theme : 'auto',
    lightTheme:lightTheme === 'white' ? 'white' : 'light',
    darkTheme:legacy ? theme : ['dusk','amoled'].includes(darkTheme) ? darkTheme : 'dark'
  };
}

function paint() {
  const {theme,lightTheme,darkTheme} = preferences;
  const scheme = theme === 'match' ? pageScheme : theme;
  const dark = scheme === 'dark' || (scheme !== 'light' && system.matches);
  root.dataset.theme = dark ? darkTheme : lightTheme;
}

function apply(values) {
  preferences = normalize(values);
  for (const control of controls) control.value = preferences[control.id];
  paint();
  matchPage();
}

let revision = 0;
async function load() {
  const current = ++revision;
  try {
    const values = await chrome.storage.local.get(keys);
    if (current === revision) apply(values);
  } catch {
    if (status) status.textContent = 'Could not load theme.';
  }
}
apply({});
chrome.storage.local.onChanged.addListener(changes => {
  if (keys.some(key => changes[key])) load();
});
system.addEventListener('change',paint);
await load();
for (const control of controls) {
  control.disabled = false;
  control.onchange = async () => {
    const values = Object.fromEntries(controls.map(c => [c.id,c.value]));
    try {
      await chrome.storage.local.set(values);
      status.textContent = 'Saves immediately';
    } catch {
      await load();
      status.textContent = 'Could not save theme. Try again.';
    }
  };
}
