// SEO fix pass (1 Dec 2026) — pins:
//   the shared teacherSeo title/description template (subject + city,
//   brand spelled "EduVistar", 60/160-char budgets, subject capping)
//   the homepage description mirrored between index.html and the helper
//   the profile page composing its browser title/description from the
//   same helper (the old client strings misspelled the brand as
//   "EduVista" and disagreed with the server-injected head)
//   the mobile clipping fixes (card footer wrap, shrinkable price,
//   showcase badge, 100vw noise overlay)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const {
  buildTeacherSeoTitle, buildTeacherSeoDescription, seoCity,
  HOMEPAGE_TITLE, HOMEPAGE_DESCRIPTION, SEO_TITLE_MAX, SEO_DESCRIPTION_MAX,
} = await import('../src/utils/teacherSeo.js');

// "EduVista" NOT followed by "r" — the misspelling. ("EduVistar" itself
// contains "EduVista" as a prefix, so a plain includes() cannot test it.)
const MISSPELLED_BRAND = /EduVista(?!r)/;

const adenike = {
  name: 'Adenike Enoch-Salami',
  subjects: ['Mathematics', 'Verbal & Quantitative Reasoning', 'Primary Numeracy'],
  location: 'Lagos, Nigeria',
};

const folakemi = {
  name: 'Folakemi Oluwaseun Ayedun ',
  subjects: ['Yoruba', 'English Language'],
  location: 'Lagos, Nigeria',
};

test('teacherSeo: title is {Name} — {Subject} Tutor in {City} | EduVistar within 60 chars', () => {
  const title = buildTeacherSeoTitle({
    name: 'Adaeze Okafor', subjects: ['Mathematics', 'Physics'], location: 'Lagos, Nigeria',
  });
  assert.equal(title, 'Adaeze Okafor — Mathematics Tutor in Lagos | EduVistar');
  assert.ok(title.length <= SEO_TITLE_MAX);
});

test('teacherSeo: a long first subject drops the city before it drops the subject', () => {
  // "… — Mathematics Tutor in Lagos | EduVistar" would be 61 chars.
  const title = buildTeacherSeoTitle(adenike);
  assert.equal(title, 'Adenike Enoch-Salami — Mathematics Tutor | EduVistar');
  assert.ok(title.length <= SEO_TITLE_MAX);
});

test('teacherSeo: stored-name whitespace is collapsed (no double-space artifact)', () => {
  const title = buildTeacherSeoTitle(folakemi);
  assert.equal(title, 'Folakemi Oluwaseun Ayedun — Yoruba Tutor | EduVistar');
  assert.ok(!title.includes('  '), `no double spaces in: ${title}`);
});

test('teacherSeo: fallbacks — no subjects keeps the city form; nothing keeps name + brand', () => {
  assert.equal(
    buildTeacherSeoTitle({ name: 'Tayo Balogun', subjects: [], location: 'Abuja, Nigeria' }),
    'Tayo Balogun — Tutor in Abuja | EduVistar');
  assert.equal(
    buildTeacherSeoTitle({ name: 'Tayo Balogun', subjects: [], location: '' }),
    'Tayo Balogun | EduVistar');
});

test('teacherSeo: brand is always spelled EduVistar in titles and descriptions', () => {
  for (const fixture of [adenike, folakemi, { name: 'X Y', subjects: ['Art'], location: 'Enugu' }]) {
    assert.ok(!MISSPELLED_BRAND.test(buildTeacherSeoTitle(fixture)));
    assert.ok(!MISSPELLED_BRAND.test(buildTeacherSeoDescription(fixture)));
  }
});

test('teacherSeo: description caps the subject list to stay within 160 chars', () => {
  const desc = buildTeacherSeoDescription(adenike);
  // All three subjects would be 171 chars; the template lands on two.
  assert.equal(desc, 'Adenike Enoch-Salami teaches Mathematics, Verbal & Quantitative Reasoning on EduVistar. Book 1-on-1 online or home lessons with escrow-protected payment.');
  assert.ok(desc.length <= SEO_DESCRIPTION_MAX);
});

test('teacherSeo: description keeps three subjects when they fit, and handles none', () => {
  const desc = buildTeacherSeoDescription({
    name: 'Adaeze Okafor', subjects: ['Mathematics', 'Further Mathematics', 'Physics', 'Chemistry'],
  });
  assert.equal(desc, 'Adaeze Okafor teaches Mathematics, Further Mathematics, Physics on EduVistar. Book 1-on-1 online or home lessons with escrow-protected payment.');
  assert.equal(
    buildTeacherSeoDescription({ name: 'Tayo Balogun', subjects: [] }),
    'Tayo Balogun is a private tutor on EduVistar. Book 1-on-1 online or home lessons with escrow-protected payment.');
});

test('teacherSeo: seoCity takes the first location segment', () => {
  assert.equal(seoCity('Lagos, Nigeria'), 'Lagos');
  assert.equal(seoCity('Ikeja, Lagos, Nigeria'), 'Ikeja');
  assert.equal(seoCity('Lagos'), 'Lagos');
  assert.equal(seoCity(''), '');
  assert.equal(seoCity(undefined), '');
});

test('teacherSeo: homepage strings mirror index.html exactly', () => {
  const html = readRepo('index.html');
  assert.ok(HOMEPAGE_DESCRIPTION.length <= SEO_DESCRIPTION_MAX);
  assert.ok(html.includes(`<title>${HOMEPAGE_TITLE}</title>`), 'index.html title matches HOMEPAGE_TITLE');
  assert.ok(html.includes(`name="description" content="${HOMEPAGE_DESCRIPTION}"`));
  assert.ok(html.includes(`property="og:description" content="${HOMEPAGE_DESCRIPTION}"`));
  assert.ok(html.includes(`property="twitter:description" content="${HOMEPAGE_DESCRIPTION}"`));
});

test('teacherSeo: the profile page composes title/description from the shared helper', () => {
  const src = readRepo('src/components/TeacherPublicProfile.jsx');
  assert.ok(src.includes("from '../utils/teacherSeo'"), 'profile page imports the shared helper');
  assert.ok(src.includes('document.title = buildTeacherSeoTitle(data)'));
  assert.ok(src.includes('buildTeacherSeoDescription(data)'));
  assert.ok(src.includes('document.title = HOMEPAGE_TITLE'), 'unmount restores the homepage title');
  // The old client-side strings are gone — misspelled brand and all.
  assert.ok(!src.includes('Online Home Tutoring & Lessons | EduVista'), 'old client title must be gone');
  assert.ok(!src.includes('EduVista | Premium'), 'old fallback title must be gone');
  assert.ok(!src.includes('on EduVista.'), 'old client description must be gone');
  assert.ok(!src.includes('certified, background-checked'), 'old unmount overclaim must be gone');
});

test('teacherSeo: the server meta builder uses the same shared helper', () => {
  const src = readRepo('server/lib/teacherMeta.js');
  assert.ok(src.includes("from '../../src/utils/teacherSeo.js'"));
  assert.ok(src.includes('buildTeacherSeoTitle(t)'));
  assert.ok(src.includes('buildTeacherSeoDescription(t)'));
});

test('mobile: directory card actions cannot squeeze and the price block can shrink', () => {
  const src = readRepo('src/components/TutorDirectory.jsx');
  // History: the card-overflow fix (3 Dec 2026) replaced the two-up
  // grid (which clipped labels at ~260px card widths) with a wrapping
  // footer row and a wrapping header row. The concept-match redesign
  // (7 Dec 2026) superseded that structure — see the RE-PINNED note
  // at the assertions. Same intent throughout: the actions and the
  // name stay readable on narrow cards.
  // RE-PINNED 7 Dec 2026 (teacher-card concept match, Emmanuel): the
  // card was redesigned to the AI Studio concept. The squeeze risks
  // this test guards are now excluded structurally: the rate no
  // longer sits beside the name at all (the name owns its row; the
  // rate moved to the pinned footer), and in the footer the price
  // block is the shrinkable side (min-w-0 + overflow hidden) while
  // Book Lesson is a shrink-0 nowrap pill — neither can crush the
  // other at narrow widths.
  assert.ok(src.includes('min-h-[44px] py-2.5 px-5 rounded-full bg-concept-green'), 'Book Lesson is the 44px concept pill');
  assert.ok(src.includes('whitespace-nowrap shrink-0 cursor-pointer'), 'Book Lesson cannot be squeezed');
  assert.ok(src.includes('<div className="min-w-0 overflow-hidden">'), 'the price block can shrink beside the pinned CTA');
  assert.ok(!src.includes('grid grid-cols-2 gap-2'), 'the forced two-up grid that clipped the labels must be gone');
  assert.ok(!src.includes('leading-none whitespace-nowrap'), 'the rate must not be nowrap');
  assert.ok(!src.includes('text-right min-w-0 pl-2'), 'the header rate block that crushed names is gone — the rate lives in the footer');
  assert.ok(!src.includes('text-right shrink-0 pl-2'), 'the old shrink-0 rate block must be gone');
});

test('mobile: marketplace showcase badge can wrap instead of clipping', () => {
  const src = readRepo('src/components/Marketplace.jsx');
  assert.ok(!src.includes('border-[#FDE68A] whitespace-nowrap'), 'showcase badge must not be nowrap');
  assert.ok(src.includes('flex items-center gap-2 flex-wrap'), 'the badge row must be allowed to wrap');
});

test('mobile: the fixed noise overlay no longer uses 100vw/100vh', () => {
  const css = readRepo('src/index.css');
  const block = css.match(/body::after \{([\s\S]*?)\}/);
  assert.ok(block, 'noise overlay block must exist');
  assert.ok(!block[1].includes('100vw'), 'overlay must not size by 100vw (includes scrollbar width)');
  assert.ok(!block[1].includes('100vh'), 'overlay must not size by 100vh');
  assert.ok(block[1].includes('right: 0') && block[1].includes('bottom: 0'), 'overlay is inset by its edges');
});
