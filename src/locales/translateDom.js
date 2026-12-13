// Full-content language switch (Emmanuel, 13 Dec 2026): a French
// reader reads the WHOLE site in French, not just the hero.
//
// How it works: dictionary.js maps every user-facing English string
// in the app (extracted from source: JSX text, placeholders, titles,
// aria-labels, labels, toasts) to Français / Kiswahili. When a
// language is chosen, this module walks the rendered DOM and swaps
// text nodes + placeholder/title/aria-label/alt attributes in place,
// then keeps watching with a MutationObserver so screens that render
// later (directory, dashboards, modals, toasts) are translated too.
// Switching back to English restores the exact originals.
//
// Exact-match only, by design: teacher names, bios, reviews and other
// user content are never in the dictionary, so they are never mangled
// by partial word substitution. Dynamic strings with numbers/names
// are handled by the pattern rules below. Proper nouns (EduVistar,
// WAEC, JAMB, WhatsApp…) stay as they are in every language.

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

// Dynamic UI strings: numbers/names interpolated into a fixed frame.
const PATTERNS = [
  [/^Showing (\d+) of (\d+)(.*)$/, { fr: 'Affichage de $1 sur $2$3', sw: 'Inaonyesha $1 kati ya $2$3' }],
  [/^(\d+) tutors?$/, { fr: '$1 tuteurs', sw: 'Walimu $1' }],
  [/^(\d+) teachers?$/, { fr: '$1 enseignants', sw: 'Walimu $1' }],
  [/^(\d+) lessons?$/, { fr: '$1 cours', sw: 'Masomo $1' }],
  [/^(\d+) students?$/, { fr: '$1 élèves', sw: 'Wanafunzi $1' }],
  [/^(\d+) reviews?$/, { fr: '$1 avis', sw: 'Maoni $1' }],
  [/^(\d+) minutes?$/, { fr: '$1 minutes', sw: 'Dakika $1' }],
  [/^(\d+) hours?$/, { fr: '$1 heures', sw: 'Saa $1' }],
  [/^(\d+) days? ago$/, { fr: 'il y a $1 jours', sw: 'siku $1 zilizopita' }],
  [/^(\d+) hours? ago$/, { fr: 'il y a $1 heures', sw: 'saa $1 zilizopita' }],
  [/^(\d+) minutes? ago$/, { fr: 'il y a $1 minutes', sw: 'dakika $1 zilizopita' }],
  [/^Welcome back, (.+)$/, { fr: 'Bon retour, $1', sw: 'Karibu tena, $1' }],
  [/^Welcome, (.+)$/, { fr: 'Bienvenue, $1', sw: 'Karibu, $1' }],
  [/^Hello, (.+)$/, { fr: 'Bonjour, $1', sw: 'Habari, $1' }],
  [/^Hi, (.+)$/, { fr: 'Bonjour, $1', sw: 'Habari, $1' }],
  [/^Step (\d+) of (\d+)$/, { fr: 'Étape $1 sur $2', sw: 'Hatua ya $1 kati ya $2' }],
  [/^Page (\d+) of (\d+)$/, { fr: 'Page $1 sur $2', sw: 'Ukurasa wa $1 kati ya $2' }],
  [/^(\d+)% complete$/, { fr: '$1 % terminé', sw: '$1% imekamilika' }],
  [/^(.+) per hour$/, { fr: '$1 par heure', sw: '$1 kwa saa' }],
  [/^(.+)\/hr$/, { fr: '$1/h', sw: '$1/saa' }],
  [/^(.+)\/hour$/, { fr: '$1/heure', sw: '$1/saa' }],
  [/^(.+)\/month$/, { fr: '$1/mois', sw: '$1/mwezi' }],
  [/^(.+)\/lesson$/, { fr: '$1/cours', sw: '$1/somo' }],
];

export function translateText(text, lang, dict) {
  if (!text || lang === 'en' || !dict) return text;
  const lead = text.match(/^\s*/)[0];
  const trail = text.match(/\s*$/)[0];
  const core = text.trim().replace(/\s+/g, ' ');
  if (!core || !/[A-Za-z]{2}/.test(core)) return text;
  const hit = dict[core];
  if (hit) return lead + hit + trail;
  for (const [re, repl] of PATTERNS) {
    if (re.test(core)) return lead + core.replace(re, repl[lang]) + trail;
  }
  // Trailing punctuation variants ("Save." vs dictionary "Save")
  const m = core.match(/^(.*?)([.!?:…]+)$/);
  if (m && dict[m[1]]) return lead + dict[m[1]] + m[2] + trail;
  return text;
}

let observer = null;
let applying = false;
let currentLang = 'en';
let currentDict = null;
const originals = new WeakMap(); // text node -> {original, applied}
const attrOriginals = new WeakMap(); // element -> Map(attr -> {original, applied})

function skipNode(node) {
  let el = node.parentElement;
  while (el) {
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'CODE' || tag === 'PRE') return true;
    if (el.hasAttribute?.('data-no-translate')) return true;
    if (el.isContentEditable) return true;
    el = el.parentElement;
  }
  return false;
}

function applyTextNode(node) {
  if (skipNode(node)) return;
  const rec = originals.get(node);
  let original;
  if (rec && node.nodeValue === rec.applied) original = rec.original;
  else original = node.nodeValue; // React rendered something new
  const next = currentLang === 'en' ? original : translateText(original, currentLang, currentDict);
  originals.set(node, { original, applied: next });
  if (node.nodeValue !== next) node.nodeValue = next;
}

function applyAttrs(el) {
  if (el.hasAttribute?.('data-no-translate')) return;
  let map = attrOriginals.get(el);
  if (!map) { map = new Map(); attrOriginals.set(el, map); }
  for (const attr of ATTRS) {
    if (!el.hasAttribute?.(attr)) continue;
    const cur = el.getAttribute(attr);
    const rec = map.get(attr);
    const original = rec && cur === rec.applied ? rec.original : cur;
    const next = currentLang === 'en' ? original : translateText(original, currentLang, currentDict);
    map.set(attr, { original, applied: next });
    if (cur !== next) el.setAttribute(attr, next);
  }
}

function walk(root) {
  if (!root) return;
  if (root.nodeType === 3) { applyTextNode(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 11) return;
  if (root.nodeType === 1) applyAttrs(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n;
  while ((n = walker.nextNode())) {
    if (n.nodeType === 3) applyTextNode(n);
    else applyAttrs(n);
  }
}

function applyAll() {
  applying = true;
  try {
    walk(document.body);
    if (document.title) {
      const base = document.title.split('|')[0].trim();
      const rest = document.title.includes('|') ? ' |' + document.title.split('|').slice(1).join('|') : '';
      document.title = (currentLang === 'en' ? base : translateText(base, currentLang, currentDict)) + rest;
    }
  } finally { applying = false; }
}

// Switch the whole rendered site to `lang` ('en' | 'fr' | 'sw').
// Dictionary is lazy-loaded so English visitors never download it.
export async function setSiteLanguage(lang) {
  currentLang = lang;
  if (lang === 'fr' || lang === 'sw') {
    // Only the chosen language downloads (~120KB gzip, cached after).
    const mod = lang === 'fr'
      ? await import('./dictionary-fr.js')
      : await import('./dictionary-sw.js');
    currentDict = mod.DICT || null;
  }
  if (currentLang !== lang) return; // a newer switch won the race
  applyAll();
  if (!observer) {
    observer = new MutationObserver((mutations) => {
      if (applying || currentLang === 'en') return;
      applying = true;
      try {
        for (const m of mutations) {
          if (m.type === 'characterData') applyTextNode(m.target);
          else if (m.type === 'attributes') applyAttrs(m.target);
          else m.addedNodes.forEach(walk);
        }
      } finally { applying = false; }
    });
    observer.observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS,
    });
  }
}
