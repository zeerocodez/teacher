// Homepage premium polish tests (Emmanuel, 4 Dec 2026: "add high
// definition images and animations to the home page… make it
// premium"). The polish elevates the italki-pattern homepage WITHOUT
// undoing its simplicity: same sections, same order, same honest
// copy. These pins lock the guardrails:
//   - photography is licensed Pexels stock, credited in CREDITS.md,
//     served as small responsive WebP/JPEG variants — atmosphere,
//     never presented as platform teachers/students/results;
//   - motion is CSS-first, reveal-once, and reduced-motion safe;
//   - the mobile bar is ONE action, dismissible, and nothing like
//     the three-action dock removed on 2 Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const appJsx = readSrc('src/App.jsx');
const grid = readSrc('src/components/HomeTutorGrid.jsx');
const css = readSrc('src/index.css');
const html = readSrc('index.html');
const credits = readSrc('public/images/home/CREDITS.md');
const reveal = readSrc('src/components/Reveal.jsx');

// Photo pins updated 4 Dec 2026: all four scenes swapped to African /
// Black models in the same roles (Emmanuel's direction), each new
// photo licence-verified on its own Pexels page that day.
const PHOTOS = [
  { base: 'hero-tutor-lesson', widths: [800, 1600], photographer: 'Katerina Holmes', page: 'black-teacher-standing-near-desk-and-pointing-at-pupils-copybook-5905478' },
  { base: 'steps-family-learning', widths: [800, 1400], photographer: 'RDNE Stock project', page: 'a-family-sitting-on-the-couch-7951657' },
  { base: 'diaspora-online-lesson', widths: [480, 800], photographer: 'Katerina Holmes', page: 'photo/5905709' },
  { base: 'concierge-high-five', widths: [480, 800], photographer: 'Katerina Holmes', page: 'photo/5905918' },
];

test('premium polish: every homepage photo is credited with its Pexels page + licence', () => {
  assert.ok(credits.includes('https://www.pexels.com/license/'), 'CREDITS.md must record the Pexels License');
  for (const photo of PHOTOS) {
    assert.ok(credits.includes(photo.photographer), `CREDITS.md missing photographer ${photo.photographer}`);
    assert.ok(credits.includes(photo.page), `CREDITS.md missing Pexels page for ${photo.base}`);
    assert.ok(credits.includes(photo.base), `CREDITS.md missing file base ${photo.base}`);
  }
});

test('premium polish: image variants exist and stay inside the weight budget', () => {
  for (const photo of PHOTOS) {
    for (const w of photo.widths) {
      for (const ext of ['jpg', 'webp']) {
        const file = path.join(ROOT, 'public', 'images', 'home', `${photo.base}-${w}.${ext}`);
        assert.ok(fs.existsSync(file), `missing image variant ${photo.base}-${w}.${ext}`);
        const { size } = fs.statSync(file);
        assert.ok(size < 200 * 1024, `${photo.base}-${w}.${ext} is ${size} bytes — over the 200KB per-variant budget`);
      }
    }
  }
  // The initial viewport carries the hero only: its largest WebP
  // (what modern browsers load) must stay far under the ~600KB
  // whole-viewport budget on its own.
  const heroWebp = fs.statSync(path.join(ROOT, 'public', 'images', 'home', 'hero-tutor-lesson-1600.webp')).size;
  assert.ok(heroWebp < 120 * 1024, `hero WebP is ${heroWebp} bytes — the LCP budget blew out`);
});

test('premium polish: every placed HomePhoto width exists on disk (30 Dec 2026 broken pupil photo)', () => {
  // The pupil-at-desk scene was placed with widths [800, 1200]
  // while only 480/800 files exist: browsers picking 1200w got a
  // 404 and rendered broken alt text. Pin EVERY placement's widths
  // to real files so no scene can promise a variant that is not
  // in public/images/home.
  const placements = [];
  for (const src of [appJsx, grid]) {
    for (const match of src.matchAll(/<HomePhoto[^>]*?base="([^"]+)"[^>]*?widths=\{\[([0-9,\s]+)\]\}/gs)) {
      placements.push({ base: match[1], widths: match[2].split(',').map((w) => Number(w.trim())) });
    }
    for (const match of src.matchAll(/<HomePhoto[^>]*?widths=\{\[([0-9,\s]+)\]\}[^>]*?base="([^"]+)"/gs)) {
      placements.push({ base: match[2], widths: match[1].split(',').map((w) => Number(w.trim())) });
    }
  }
  assert.ok(placements.length >= 3, `expected placed HomePhotos, found ${placements.length}`);
  for (const { base, widths } of placements) {
    for (const w of widths) {
      for (const ext of ['jpg', 'webp']) {
        const file = path.join(ROOT, 'public', 'images', 'home', `${base}-${w}.${ext}`);
        assert.ok(fs.existsSync(file), `${base} placed at ${w}w but ${base}-${w}.${ext} does not exist — broken photo`);
      }
    }
  }
  const pupil = placements.find((p) => p.base === 'diaspora-online-lesson');
  assert.deepEqual(pupil?.widths, [480, 800], 'pupil photo must use its real 480/800 variants');
  // Belt-and-braces: a failed candidate falls back to the largest
  // local JPEG instead of leaving broken alt text.
  const photo = readSrc('src/components/HomePhoto.jsx');
  assert.ok(photo.includes('onError={handleError}'), 'HomePhoto must fall back on image error');
  assert.ok(photo.includes('fallbackApplied'), 'HomePhoto fallback must be loop-guarded');
});

test('premium polish: hero photo is eager + preloaded; everything else lazy', () => {
  // RE-PINNED 7 Dec 2026 (concept visual match, Emmanuel: "use the
  // images as in the eduvistar.ai.studio — make it look identical"):
  // the hero is now the concept site's own scene
  // (concept-hero-learning) and the How It Works frame carries the
  // concept's Beyond Classroom scene (concept-beyond-classroom).
  // Both are generic scene imagery from Emmanuel's own concept,
  // credited in CREDITS.md; the Pexels scenes they replaced stay
  // credited and in the repo. The guarantees below are unchanged:
  // hero eager + preloaded, everything else lazy, real alt text.
  assert.ok(appJsx.includes('base="guitar-teacher"'), 'hero photo missing from App.jsx');
  assert.ok(appJsx.includes('eager'), 'hero photo must be eager (it is the LCP)');
  assert.ok(html.includes('rel="preload" as="image"'), 'index.html must preload the hero image');
  assert.ok(html.includes('/images/home/guitar-teacher-1200.webp'), 'preload must point at the hero WebP');
  const photo = readSrc('src/components/HomePhoto.jsx');
  assert.ok(photo.includes("loading={eager ? 'eager' : 'lazy'}"), 'HomePhoto must lazy-load below-fold scenes');
  assert.ok(photo.includes('image/webp'), 'HomePhoto must offer WebP first');
  // Every placed photo carries real alt text.
  for (const base of ['concept-beyond-classroom', 'diaspora-online-lesson']) {
    assert.ok(appJsx.includes(`base="${base}"`), `${base} missing from App.jsx`);
  }
  // The "Not sure who to pick?" concierge card (and its photo) was
  // removed 30 Dec 2026; the Find Tutors page does that job. The
  // View All Tutors button and the subject-request line stay.
  assert.ok(!grid.includes('base="concierge-high-five"'), 'concierge card photo must stay removed from the grid');
  assert.ok(!grid.includes('>Not sure who to pick?</h3>'), 'concierge card heading must stay removed');
  assert.ok(grid.includes('View All Tutors'), 'View All Tutors button must stay');
  assert.ok(grid.includes("Don't see your subject?"), 'subject-request line must stay');
  const altCount = (appJsx.match(/alt="/g) || []).length + (grid.match(/alt="/g) || []).length;
  assert.ok(altCount >= 3, `expected alt text on all placed photos, found ${altCount}`);
});

test('premium polish: reveal-on-scroll is once-only and reduced-motion safe', () => {
  assert.ok(reveal.includes('IntersectionObserver'), 'Reveal must use IntersectionObserver');
  assert.ok(reveal.includes('io.disconnect()'), 'Reveal must stop observing after the first reveal');
  assert.ok(reveal.includes("matchMedia('(prefers-reduced-motion: reduce)')"), 'Reveal must short-circuit for reduced motion');
  assert.ok(css.includes('.reveal {') && css.includes('.reveal.is-visible'), 'reveal styles missing from index.css');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), 'the global reduced-motion flattening must remain');
});

test('premium polish: exactly one hero motion treatment — the slow zoom', () => {
  assert.ok(css.includes('@keyframes hero-kenburns'), 'Ken Burns keyframes missing');
  const uses = appJsx.split('hero-photo-zoom').length - 1;
  assert.equal(uses, 1, `hero-photo-zoom must be applied exactly once, found ${uses}`);
});

test('premium polish: FAQ accordion animates on the grid-rows axis', () => {
  assert.ok(css.includes('.faq-answer') && css.includes('grid-template-rows: 1fr'), 'faq-answer open state missing from CSS');
  assert.ok(appJsx.includes('faq-answer'), 'FAQ must use the animated answer container');
  assert.ok(appJsx.includes('aria-expanded={isOpen}'), 'FAQ buttons must expose aria-expanded');
});

test('premium polish: tutor cards lift only on hover-capable desktops', () => {
  assert.ok(grid.includes('tutor-card-lift'), 'grid cards must carry the lift wrapper');
  assert.ok(css.includes('@media (hover: hover) and (min-width: 1024px)'), 'card lift must be gated to hover desktops');
});

test('premium polish: mobile bar is one action, dismissible, and hides around grid/footer/modals', () => {
  const barStart = appJsx.indexOf('function MobileFindTutorBar');
  assert.notEqual(barStart, -1, 'MobileFindTutorBar missing');
  const bar = appJsx.slice(barStart, appJsx.indexOf('export default function App()'));
  assert.ok(bar.includes('lg:hidden'), 'bar must be mobile-only');
  assert.ok(bar.includes('Find a tutor'), 'bar must carry the single Find a tutor action');
  assert.ok(bar.includes('eduvista_findbar_dismissed'), 'bar dismissal must persist for the session');
  assert.ok(bar.includes("getElementById('marketplace')"), 'bar must hide while the grid is on screen');
  assert.ok(bar.includes("querySelector('footer')"), 'bar must hide while the footer is on screen');
  assert.ok(!bar.includes('wa.me'), 'bar must not resurrect the removed dock WhatsApp action');
  assert.ok(!bar.includes('Request'), 'bar must carry ONE action — no Request a Tutor button');
  // The parent suppresses it whenever a modal is open or off-home.
  assert.ok(appJsx.includes('isBookingOpen || isAuthOpen || isRequestTutorOpen || isChatOpen || isPrivacyOpen'),
    'bar must be suppressed while any modal is open');
});
