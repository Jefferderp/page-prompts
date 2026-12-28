import {lexer} from './marked.esm.js';

// Only use Marked's tokens. Never parse model HTML or create remote media.
function add(parent, tag) {
  const child = document.createElement(tag);
  parent.append(child);
  return child;
}

function link(parent, href) {
  let url;
  try { url = new URL(href); } catch { return parent; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return parent;
  const a = add(parent,'a');
  a.href = url.href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function table(parent, token) {
  const wrap = add(parent,'div');
  wrap.className = 'table-scroll';
  const grid = add(wrap,'table');
  function row(section, cells, tag) {
    const tr = add(section,'tr');
    for (const cell of cells) {
      const td = add(tr,tag);
      if (cell.align) td.style.textAlign = cell.align;
      render(td,cell.tokens);
    }
  }
  row(add(grid,'thead'),token.header,'th');
  const body = add(grid,'tbody');
  for (const cells of token.rows) row(body,cells,'td');
}

function render(parent, tokens) {
  for (const t of tokens) {
    switch (t.type) {
      case 'space': break;
      case 'heading': render(add(parent,`h${t.depth}`),t.tokens); break;
      case 'paragraph': render(add(parent,'p'),t.tokens); break;
      case 'strong': case 'em': case 'del': case 'blockquote':
        render(add(parent,t.type),t.tokens);
        break;
      case 'hr': case 'br': add(parent,t.type); break;
      case 'codespan': add(parent,'code').textContent = t.text; break;
      case 'code': add(add(parent,'pre'),'code').textContent = t.text; break;
      case 'link': render(link(parent,t.href),t.tokens); break;
      case 'image': parent.append(t.text || '[image]'); break;
      case 'table': table(parent,t); break;
      case 'list': {
        const list = add(parent,t.ordered ? 'ol' : 'ul');
        if (t.ordered) list.start = t.start;
        for (const item of t.items) render(add(list,'li'),item.tokens);
        break;
      }
      case 'checkbox': parent.append(t.checked ? '☑ ' : '☐ '); break;
      case 'text':
        if (t.tokens) render(parent,t.tokens);
        else parent.append(t.text);
        break;
      default: parent.append(t.text ?? t.raw);
    }
  }
}

export function format(output, text) {
  const fragment = document.createDocumentFragment();
  try {
    render(fragment,lexer(text,{gfm:true,breaks:true}));
  } catch {
    // Extremely deep nesting or malformed input must not lose the answer.
    fragment.replaceChildren(text);
  }
  // A later delta can close a fence or resolve an earlier reference. Reparse
  // the source, but keep unchanged blocks (including their selection/scroll).
  let old = output.firstChild;
  for (const block of [...fragment.childNodes]) {
    if (!old) {
      output.append(block);
      continue;
    }
    const next = old.nextSibling;
    if (!old.isEqualNode(block)) {
      // Keep the scrolling container even while its contents are growing.
      if (old.nodeName === block.nodeName && old.matches?.('pre, .table-scroll')) {
        old.replaceChildren(...block.childNodes);
      } else old.replaceWith(block);
    }
    old = next;
  }
  while (old) {
    const next = old.nextSibling;
    old.remove();
    old = next;
  }
}
