// Small helpers for building the page. Names come from map data, so text is
// always set as text and never as HTML.
export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}

export const button = (text, onclick, cls = 'btn', more = {}) => el('button', { type: 'button', class: cls, onclick, ...more }, text);

export function icon(path, cls = 'i') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

let hide;
export function toast(text, ms = 4500) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(hide);
  hide = setTimeout(() => { $('toast').hidden = true; }, ms);
}

export const megabytes = (b) => `${Math.max(1, Math.round(b / 1e6))} MB`;
