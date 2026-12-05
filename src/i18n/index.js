/* RU / KZ / EN on the page, as on the original W&D site: views keep rendering Russian, and a
   MutationObserver translates text and a few attributes (placeholder, aria-label, title, alt) as they
   appear. The original text of every node is remembered, so switching back or to another language
   is exact. Russian is the default and then nothing is touched; the dictionary is a separate chunk
   loaded only for KZ / EN. */
import { makeTr, pickLang, LANGS } from './tr.js';

let T = null;
const load = () => (T ? Promise.resolve(T) : import('./dict.js').then((m) => (T = makeTr(m.default))));
const KEY = 'wd-lang';
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT']);

let LANG = (() => {
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
  return pickLang(saved, navigator.languages || [navigator.language || '']);
})();

const orig = new WeakMap(), out = new WeakMap(), oa = new WeakMap();
const tr = (s) => (T ? T.tr(s, LANG) : s);

function doText(n) {
  const p = n.parentNode;
  if (!p || SKIP.has(p.nodeName) || p.isContentEditable) return;
  const cur = n.data;
  if (out.get(n) === cur) return;
  orig.set(n, cur);
  const t = tr(cur);
  out.set(n, t);
  if (t !== cur) n.data = t;
}
/* language switch: translate from the remembered original, unless the app has changed the text since */
function reText(n) {
  const o = orig.get(n);
  if (o == null || out.get(n) !== n.data) return doText(n);
  const t = tr(o);
  out.set(n, t);
  if (t !== n.data) n.data = t;
}
function doEl(el, re) {
  if (!el.getAttribute) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const v = el.getAttribute(a);
    let o = oa.get(el);
    if (!o) { o = {}; oa.set(el, o); }
    if (v !== o['@' + a]) o[a] = v;
    else if (!re) continue;
    const t = tr(o[a]);
    o['@' + a] = t;
    if (t !== v) el.setAttribute(a, t);
  }
}
function walk(root, re) {
  if (root.nodeType === 3) return re ? reText(root) : doText(root);
  if (root.nodeType !== 1) return;
  doEl(root, re);
  if (SKIP.has(root.nodeName)) return;
  const w = document.createTreeWalker(root, 5, {
    acceptNode: (n) => {
      if (n.nodeType === 1 && SKIP.has(n.nodeName)) { doEl(n, re); return 2; }
      return 1;
    },
  });
  let n;
  while ((n = w.nextNode())) {
    if (n.nodeType === 3) re ? reText(n) : doText(n);
    else doEl(n, re);
  }
}
function mark() {
  document.documentElement.lang = LANG;
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === LANG)));
}

export const lang = {
  get: () => LANG,
  set(l) {
    if (!LANGS.includes(l) || l === LANG) return;
    LANG = l;
    try { localStorage.setItem(KEY, l); } catch (e) { /* private mode */ }
    mark();
    if (l === 'ru') return walk(document.body, true);
    load().then(() => { if (LANG === l) walk(document.body, true); }).catch((e) => console.error(e));
  },
};

/** RU / KZ / EN buttons for the header (labels are Latin, so they are never translated) */
export const langSwitch = () => `<div class="langsw" role="group" aria-label="Язык">${[['ru', 'RU'], ['kk', 'KZ'], ['en', 'EN']]
  .map(([l, t]) => `<button type="button" data-lang="${l}" lang="${l}" aria-pressed="${l === LANG}">${t}</button>`).join('')}</div>`;

export function startI18n() {
  mark();
  if (LANG !== 'ru') load().then(() => walk(document.body, true)).catch((e) => console.error(e));
  new MutationObserver((ms) => {
    if (LANG === 'ru' || !T) return;
    for (const m of ms) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doEl(m.target);
      else m.addedNodes.forEach((n) => walk(n));
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  window.wdLang = lang;
}
