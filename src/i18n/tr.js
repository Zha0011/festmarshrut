/* The W&D translator (same idea as on the original W&D site): the app is written in Russian, and
   for English or Kazakh every known Russian phrase in a text is swapped for its translation, the
   longest phrase first and only on whole words. Names, numbers and anything unknown stay as they are.
   No DOM here — views never change; src/i18n/index.js applies this to the page. */

export const LANGS = ['ru', 'kk', 'en'];
const CYR = /[Ѐ-ӿ]/;
/* a space in a phrase also matches the non-breaking space that views put after short words */
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[ \\u00a0]');
const norm = (s) => s.replace(/\u00a0/g, ' ');

/* «до / к / в» + time: the word moves after the time in Kazakh */
const TIME = '(\\d{1,2}:\\d{2})';
const pre = (w) => new RegExp(`(?<!\\p{L})${w}[ \\u00a0]${TIME}`, 'gu');
const RULES = {
  en: [[pre('до'), 'until $1'], [pre('к'), 'by $1']],
  kk: [[pre('до'), '$1 дейін'], [pre('к'), '$1 дейін'], [pre('в'), 'сағ. $1']],
};

/** @param {string} raw lines «RU<TAB>EN<TAB>KK» */
export function makeTr(raw) {
  const D = { en: new Map(), kk: new Map() };
  raw.split(/\r?\n/).forEach((l) => {
    const p = l.split('\t');
    if (!p[0] || p.length < 2) return;
    if (p[1]) D.en.set(p[0], p[1]);
    if (p[2]) D.kk.set(p[0], p[2]);
  });
  const keys = [...new Set([...D.en.keys(), ...D.kk.keys()])].sort((a, b) => b.length - a.length);
  const RE = new RegExp('(?<![\\p{L}\\p{N}])(?:' + keys.map((k) => rx(k) + (/\p{L}$/u.test(k) ? '(?!\\p{L})' : '')).join('|') + ')', 'gu');
  return {
    has: (lang) => lang === 'ru' || !!D[lang],
    /** @param {string} s @param {'ru'|'en'|'kk'} lang */
    tr(s, lang) {
      if (lang === 'ru' || !D[lang] || !s || !CYR.test(s)) return s;
      const m = D[lang];
      /* «2026 г.»: English dates have no year word */
      if (lang === 'en') s = s.replace(/(\d)[ \u00a0]г\.(?=\s|$|[,·)])/g, '$1');
      /* a name the view cut to a few letters («Регистрация уча…»): translate the whole name, then cut */
      s = s.replace(/[Ѐ-ӿ][^…→·«»]*?…/gu, (cut) => {
        const t = norm(cut.slice(0, -1));
        if (t.length < 4) return cut;
        let full = null;
        for (const k of keys) if (k.length > t.length && k.startsWith(t) && m.has(k) && (!full || k.length < full.length)) full = k;
        return full ? m.get(full).slice(0, t.length).trimEnd() + '…' : cut;
      });
      s = s.replace(RE, (k) => m.get(norm(k)) || k);
      for (const [re, to] of RULES[lang]) s = s.replace(re, to);
      return s.replace(/ {2,}/g, ' ').replace(/ ([:,.])(?=\s|$)/g, '$1');
    },
  };
}

/** saved choice, else the first browser language we have, else Russian */
export function pickLang(saved, browser = []) {
  if (LANGS.includes(saved)) return saved;
  for (const l of browser) {
    const c = String(l).slice(0, 2).toLowerCase();
    if (LANGS.includes(c)) return c;
  }
  return 'ru';
}
