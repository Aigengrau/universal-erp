/**
 * A very small rendering layer.
 *
 * No framework, no build step. `h` builds elements, `t` is a tagged template
 * that escapes interpolations, and that is the whole API. The reason to write
 * it out rather than reach for a library: this application has to open from a
 * static host with nothing installed, and a reviewer should be able to read
 * every line of it in an afternoon.
 */

/** Escapes text for interpolation into HTML. */
export const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Tagged template that escapes every interpolation.
 *
 * All data in this app is local and self-seeded, so nothing here is hostile —
 * but escaping by default means a future version that imports a real supplier
 * document cannot turn a product name into markup. Opt out deliberately with
 * `raw()` for composed fragments.
 */
export function t(strings, ...values) {
  return strings.reduce((out, str, i) => {
    if (i === 0) return str;
    const v = values[i - 1];
    const text = v && v.__raw ? v.value : Array.isArray(v) ? v.map(one).join('') : esc(v);
    return out + text + str;
  }, '');
}

const one = (v) => (v && v.__raw ? v.value : esc(v));

export const raw = (value) => ({ __raw: true, value });

/** Builds a DOM element. Children may be nodes, strings, or null. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'data' && typeof v === 'object') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/**
 * Event delegation on a container. Screens re-render wholesale, so binding
 * listeners to individual rows would mean rebinding on every repaint; one
 * delegated handler on the container survives any number of repaints.
 */
export function delegate(root, selector, event, handler) {
  root.addEventListener(event, (e) => {
    const target = e.target.closest(selector);
    if (target && root.contains(target)) handler(e, target);
  });
}

/** A transient message. Used for "posted", "resolved", and refusals. */
export function toast(message, kind = 'info') {
  let host = $('#toasts');
  if (!host) {
    host = h('div', { id: 'toasts' });
    document.body.append(host);
  }
  const el = h('div', { class: `toast toast--${kind}`, text: message });
  host.append(el);
  setTimeout(() => {
    el.classList.add('toast--out');
    setTimeout(() => el.remove(), 250);
  }, kind === 'error' ? 5200 : 2800);
}
