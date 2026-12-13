// Homepage italki-pattern redesign tests (Emmanuel, 4 Dec 2026:
// "redisign the website landing page like italki.com — simple and
// straight forward"). The marketplace IS the homepage now: slim
// header → one headline + one subline + one search → the live tutor
// grid → 3-step How It Works → trust strip → browse by subject →
// real reviews only → diaspora banner strip → short FAQ → footer.
// The layered sections the page had accumulated (cinematic hero,
// fears grid, 4-step pipeline, goals, adult section, full
// international section, protocol stack, CTA banner, pricing +
// waitlist form, recruitment banner) were removed under this
// directive; several older pins were re-pinned to this design in
// homepageClaims/homepageDedup/homepageScale/p6GoalsAvailability/
// insertBeforeCrash/postSignupExperience — see the dated notes there.
//
// — UPDATED 4 Dec 2026 (homepage prune, Emmanuel: "We still have
// plenty repeats on the homepage... repeats makes the place
// crowded"): the trust strip and the Browse by Subject section were
// removed (the strip restated the steps; the section was the subject
// list's third rendering, as two chip walls), and the grid's chip
// rows became grouped selects. The flow is now slim header → hero →
// live grid → How It Works → real reviews only → diaspora banner →
// FAQ → footer. See the dated note in the structure test below.
//
// Mobile header acceptance item (Emmanuel, 4 Dec 2026): on his phone
// the old header showed NO visible hamburger and NO logout for a
// logged-in user. The pins below lock the fix in source: below lg,
// the hamburger and the avatar account button are ALWAYS rendered
// (never display:none), every header tap target is 44px+, Log out
// is reachable from the avatar menu AND the drawer, and logged-out
// Log In sits in the bar itself. (Verified in code — the build
// environment cannot resize a live browser to phone width.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const appJsx = readSrc('src/App.jsx');
const grid = readSrc('src/components/HomeTutorGrid.jsx');
const reviews = readSrc('src/components/HomeReviews.jsx');

test('italki header: mobile account controls always render below lg with 44px targets', () => {
  // Hamburger: rendered with xl:hidden (visible below xl), 44px box.
  const burgerIdx = appJsx.indexOf('aria-label="Toggle Menu"');
  assert.notEqual(burgerIdx, -1, 'mobile hamburger toggle missing');
  const burger = appJsx.slice(Math.max(0, burgerIdx - 400), burgerIdx);
  assert.ok(burger.includes('xl:hidden'), 'hamburger must be visible below xl');
  assert.ok(burger.includes('min-w-[44px]') && burger.includes('min-h-[44px]'), 'hamburger tap target must be at least 44px');

  // Logged-in avatar account button: same guarantees.
  const acctIdx = appJsx.indexOf('aria-label="Account menu"');
  assert.notEqual(acctIdx, -1, 'mobile account button missing');
  const acctWrap = appJsx.slice(Math.max(0, acctIdx - 500), acctIdx);
  assert.ok(acctWrap.includes('relative xl:hidden'), 'account button wrapper must render below xl only');
  const acctBtn = appJsx.slice(acctIdx - 500, acctIdx + 200);
  assert.ok(acctBtn.includes('min-h-[44px]'), 'account button tap target must be at least 44px');

  // Log out is reachable from the avatar menu AND the drawer (and the
  // desktop button): the one shared handler is wired at least 3 times.
  const logoutWirings = appJsx.split('onClick={handleLogout}').length - 1;
  assert.ok(logoutWirings >= 3, `expected handleLogout wired >= 3 times, found ${logoutWirings}`);

  // The shared handler keeps the established sign-out behaviour.
  const handlerIdx = appJsx.indexOf('const handleLogout = async () => {');
  assert.notEqual(handlerIdx, -1, 'shared handleLogout missing');
  const handler = appJsx.slice(handlerIdx, handlerIdx + 700);
  assert.ok(handler.includes('auth.signOut()'), 'sign-out must call Firebase signOut');
  assert.ok(handler.includes("localStorage.removeItem('eduvista_user')"), 'sign-out must clear eduvista_user');
  assert.ok(handler.includes("localStorage.removeItem('eduvista_token')"), 'sign-out must clear eduvista_token');
  assert.ok(handler.includes('setCurrentUser(null)'), 'sign-out must clear the user state');

  // Logged out: Log In is visible in the mobile bar itself.
  const mobileLoginIdx = appJsx.indexOf('Mobile Log In — visible in the bar');
  assert.notEqual(mobileLoginIdx, -1, 'mobile in-bar Log In missing');
  const mobileLogin = appJsx.slice(mobileLoginIdx, mobileLoginIdx + 900);
  assert.ok(mobileLogin.includes('flex xl:hidden'), 'mobile Log In must render below xl');
  assert.ok(mobileLogin.includes('min-h-[48px]'), 'mobile Log In tap target must be at least 44px');
});

test('italki header: slim public nav — Find a Tutor / How It Works / Become a Tutor', () => {
  assert.ok(appJsx.includes("scrollToHomeSection('marketplace')"), 'Find a Tutor must scroll to the grid');
  assert.ok(appJsx.includes("scrollToHomeSection('how-it-works')"), 'How It Works must scroll to the steps');
  assert.ok(appJsx.includes('Become a Tutor'), 'Become a Tutor nav item missing');
  // The old desktop Tutors dropdown and its state are gone.
  assert.ok(!appJsx.includes('isTutorMenuOpen'), 'removed Tutors dropdown state is back');
});

test('italki homepage: structure order — hero, grid, how it works, reviews, banner, FAQ, parent voices, teacher pitch, final CTA', () => {
  // UPDATED 4 Dec 2026 (homepage prune): the Browse by Subject
  // section that anchored "subjects" in this chain was removed at
  // Emmanuel's direction — the subject list rendered there a third
  // time (hero select + grid filters + the section's two chip
  // walls). Subjects now live in the hero search and the grid's
  // grouped Subject select only; the section's absence is pinned
  // in homepageDedup. The trust strip that sat between the steps
  // and the subjects section went in the same prune (it restated
  // the steps nearly word for word).
  // — RE-PINNED 7 Dec 2026 (homepage redesign, Emmanuel: "lets redo
  // our home page with this design", modelling the reference
  // concept at eduvistar.ai.studio): the page now opens with the
  // December holiday banner, the trust trio returns between the
  // grid and the steps (with deliberately non-overlapping copy —
  // steps = the parent's actions, trust = the protections; the
  // old verbatim-restatement strings stay banned in homepageDedup),
  // How It Works carries four steps, and the page closes with the
  // teacher pitch and a final parent CTA. The diaspora banner and
  // the FAQ keep their settled positions between reviews and pitch.
  // — RE-PINNED again 7 Dec 2026 (parent-voices testimonials,
  // Emmanuel's explicit direction "add them as-is", 12:45 WAT,
  // go-ahead confirmed 12:48): the concept's testimonials section
  // now sits between the FAQ and the teacher pitch — the position
  // the concept gives it, immediately ahead of its closing
  // educator/parent panels (our pitch and final CTA).
  // — RE-PINNED again later 7 Dec 2026 (hero copy, Emmanuel's own
  // words, 15:32 WAT): the hero strapline was removed (his
  // no-repetitions rule — the new headline carries its sentiment),
  // so the hero section-order anchor below now keys on the hero
  // headline itself instead of the deleted strapline render. The
  // ordering this test protects is unchanged.
  assert.ok(!appJsx.includes('December holiday bookings are open'), 'December holiday banner removed 13 Dec 2026');
  assert.ok(appJsx.includes("scrollToHomeSection('practical-skills')") && appJsx.includes('id="practical-skills"'), 'Beyond Classroom tab must anchor Practical Skills');
  const hero = appJsx.indexOf("t('heroTitleFirst')");
  const gridIdx = appJsx.indexOf('<HomeTutorGrid');
  assert.ok(!appJsx.includes('WHY FAMILIES TRUST EDUVISTAR'), 'trust section removed 13 Dec 2026 (repeated below)');
  const how = appJsx.indexOf('id="how-it-works"');
  const rev = appJsx.indexOf('<HomeReviews');
  const banner = appJsx.indexOf('Learning From Abroad');
  const faq = appJsx.indexOf('Questions, answered plainly');
  const voices = appJsx.indexOf('Verified Parent Voices');
  // — RE-PINNED again 7 Dec 2026 (CTA panels, Emmanuel: "add these
  // as it is"): the teacher pitch and the final-CTA band were
  // replaced by the concept's two-panel close in a single section —
  // the pitch anchor is now the teacher panel's eyebrow and the CTA
  // anchor is the parent panel's headline in the concept's own
  // title case. Order is unchanged: pitch panel before parent panel,
  // both after the testimonials, closing the page.
  const pitch = appJsx.indexOf('Make a living by teaching learners across the world');
  const cta = appJsx.indexOf('Create a tutor profile now');
  for (const [name, idx] of Object.entries({ hero, grid: gridIdx, how, reviews: rev, banner, faq, voices, pitch, cta })) {
    assert.notEqual(idx, -1, `homepage section missing: ${name}`);
  }
  assert.ok(hero < gridIdx && gridIdx < how && how < rev && rev < banner && banner < faq && faq < voices && voices < pitch && pitch < cta,
    'homepage sections out of order');
  assert.ok(appJsx.includes('id="marketplace"'), '#marketplace anchor must wrap the grid');
});

test('italki homepage: hero search — subject + level from the canonical lists', () => {
  assert.ok(appJsx.includes('handleHeroSearch'), 'hero search handler missing');
  assert.ok(appJsx.includes('ALL_SUBJECTS.map'), 'hero subject select must render the canonical subjects');
  assert.ok(appJsx.includes('HOME_LEVELS.map'), 'hero level select must render the shared level buckets');
  assert.ok(appJsx.includes('homeGridSeed'), 'hero search must seed the grid');
  // No stock/cinematic hero imagery remains on the homepage.
  assert.ok(!appJsx.includes('heroImage'), 'cinematic hero photo is back');
});

test('italki homepage: removed sections stay removed', () => {
  for (const gone of [
    'Sound familiar?',
    'From searching',
    'START FROM YOUR GOAL',
    'LEARNING FOR YOURSELF',
    'Are you an experienced educator?',
    'Give your child a tutor you can actually check',
    'Join the Waitlist',
    'id="protocol"',
    'id="pricing"',
    'protocol-stack',
    '<TutorShowcase',
    '<Academy',
  ]) {
    assert.ok(!appJsx.includes(gone), `removed homepage content is back: "${gone}"`);
  }
});

test('italki grid: live data only, shared card, subject · level · price selects', () => {
  // UPDATED 4 Dec 2026 (homepage prune): the filters are selects
  // now, not chip rows — the subject wall of pills was the repeat
  // Emmanuel called out. The guarantees below are unchanged (live
  // data, server-side filtering, pagination); the Subject select
  // renders the canonical catalogue grouped, pinned after them.
  // RE-PINNED 4 Dec 2026 (pagination follow-up, Emmanuel: "What if we
  // have 1000 tutors?"): the grid no longer fetches the whole pool from
  // the legacy no-params mode — it pages through the server-paginated
  // directory mode (page/pageSize + subject/level/price params), 12
  // records at a time, appending on "Show more tutors". The guarantee
  // this pin protects is unchanged: live teacher data only, from
  // GET /api/teachers.
  assert.ok(grid.includes('fetch(`/api/teachers?${params.toString()}`)'), 'grid must fetch live teacher pages');
  assert.ok(grid.includes("params.set('pageSize', String(PAGE_SIZE))"), 'grid must request bounded pages');
  assert.ok(grid.includes('const PAGE_SIZE = 12'), 'homepage pages are 12 tutors');
  assert.ok(grid.includes('Show more tutors'), 'grid must offer the next page until the set is exhausted');
  assert.ok(grid.includes("params.set('level', levelFilter)"), 'level filter must run server-side');
  assert.ok(grid.includes("params.set('subject', subjectFilter)"), 'subject filter must run server-side');
  assert.ok(!grid.includes('SEED'), 'grid must never fall back to seed teachers');
  assert.ok(grid.includes('TeacherCard'), 'grid must render the shared TeacherCard');
  assert.ok(grid.includes('Number(t.rate) > 0'), 'grid gate must require a real rate on record');
  assert.ok(grid.includes('HOME_LEVELS'), 'grid level select must use the shared level buckets');
  assert.ok(grid.includes('Under ₦3,500/hr'), 'grid price options missing');
  assert.ok(grid.includes('SUBJECT_GROUPS'), 'grid subject select must render the canonical catalogue');
  assert.ok(grid.includes('<optgroup'), 'grid subject select must group its options by catalogue group');
  assert.ok(grid.includes('Showing'), 'grid must show the honest filtered count');
  // Booking flows through the existing App handler (hydration included).
  assert.ok(appJsx.includes('onBookClick={handleBookClick}'), 'grid booking must use the existing booking path');
});

test('italki reviews: real reviews only — nothing renders when there are none', () => {
  // RE-PINNED 7 Dec 2026 (reference-concept homepage redesign): the
  // render threshold rose from "at least one" to "at least two" real
  // written reviews — one review is an anecdote, not a testimonials
  // section. The guarantee this pin protects is unchanged and
  // stronger: no real reviews, no section — and now, one real
  // review is still no section.
  assert.ok(reviews.includes('if (reviews.length < 2) return null'), 'reviews section must render nothing until at least two real reviews exist');
  assert.ok(reviews.includes("typeof r?.comment === 'string'"), 'a review must carry real written text to render');
  assert.ok(reviews.includes("fetch('/api/teachers')"), 'reviews must come from the live teacher records');
  // No invented reviewer names or quotes anywhere in the component.
  assert.ok(!reviews.includes('Mrs.'), 'reviews component must not hardcode a reviewer');
});
