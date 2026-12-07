// Homepage de-duplication tests.
// Owner directive: information was repeated on the main page — each piece
// of information should appear just once. These source scans pin the
// de-duplicated structure of the public homepage (src/App.jsx renders the
// whole landing page) so the duplicates cannot creep back:
//   1. The tutor catalogue rendered TWICE — TutorDirectory plus the
//      Marketplace component (a second full listing of the same teachers
//      with its own search, filters, educator count and a rotating
//      "Featured Elite Tutors" re-listing). Only the directory remains
//      on the homepage; Marketplace stays in use in the parent dashboard.
//   2. The "Register as a Tutor" recruitment block appeared twice
//      (banner in Teacher Quality Standards + pre-footer callout in the
//      Pricing section). Only the banner remains.
//      (Updated 4 Dec 2026: the banner itself was then removed under
//      the italki-pattern redesign — recruitment lives in the header
//      now; the pin below asserts the banner stays gone entirely.)
//   3. A standalone "Manifesto" statement section restated the Vetting
//      Trust Manifesto's three claims in the same words. It is gone.
//      (Updated 3 Dec 2026: the Trust Manifesto itself was then removed
//      entirely under Emmanuel's homepage-removals directive — both
//      manifesto sections are now gone.)
//   4. An "Escrow Promise" card restated the adjacent Escrow feature
//      card ("no lesson → no release") in the same column. It is gone;
//      the feature card remains, and the dispute detail it carried
//      still appears in the Fears & Solutions grid and the FAQ.
//      (Updated 4 Dec 2026, homepage prune: the feature card itself —
//      the trust strip's "Escrow Protection for Lessons" — was then
//      removed too, because the italki redesign's How It Works steps
//      2–3 now state the same mechanism in full. See the re-pinned
//      escrow test and the prune test below.)
//   5. The 4 Dec 2026 prune (Emmanuel: "We still have plenty repeats
//      on the homepage... repeats makes the place crowded") removed
//      the trust strip, the Browse by Subject section (two subject
//      chip walls), the grid's own chip walls, and the footer's
//      slogan pill + duplicate directory link. Pinned below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const appJsx = readSrc('src/App.jsx');

test('dedup: tutor catalogue renders exactly once on the homepage', () => {
  assert.ok(appJsx.includes('<TutorDirectory'), 'TutorDirectory must render on the homepage');
  assert.ok(!appJsx.includes('<Marketplace'), 'Marketplace must not render a second catalogue on the homepage');
  // The #marketplace anchor still lands on the directory wrapper.
  assert.ok(appJsx.includes('id="marketplace"'), '#marketplace anchor missing');
  // Marketplace itself was not deleted — the parent dashboard still uses it.
  const pd = readSrc('src/components/ParentDashboard.jsx');
  assert.ok(pd.includes('<Marketplace'), 'ParentDashboard must keep its nested Marketplace');
});

test('dedup: Register as a Tutor recruitment block appears once', () => {
  // UPDATED 4 Dec 2026 (Emmanuel's italki-pattern homepage
  // redesign): the recruitment banner block itself was removed —
  // tutor recruitment now lives in the slim header ("Become a
  // Tutor" nav item) and the signed-in account paths. The dedup
  // guarantee survives in its new shape: the banner markup is gone
  // entirely (zero blocks, not two), and the pre-footer callout
  // bans below still hold.
  const buttonCount = appJsx.split('<span>Register as a Tutor</span>').length - 1;
  assert.equal(buttonCount, 0, `expected the removed recruitment banner to stay gone, found ${buttonCount} block(s)`);
  assert.ok(!appJsx.includes('Are you an experienced educator?'), 'removed recruitment banner headline is back');
  assert.ok(appJsx.includes('Become a Tutor'), 'header tutor-recruitment nav item missing');
  assert.ok(!appJsx.includes("Join EduVistar's Educators"), 'pre-footer educator callout is back');
  assert.ok(!appJsx.includes('TEACH WITH EDUVISTA AFRICA'), 'pre-footer educator callout is back');
});

test('dedup: standalone Manifesto statement section is gone; Trust Manifesto also removed (3 Dec 2026)', () => {
  assert.ok(!appJsx.includes('id="manifesto"'), 'duplicate manifesto section is back');
  assert.ok(!appJsx.includes('Most tutoring sites hand you a list of strangers'), 'duplicate manifesto copy is back');
  // NOTE (updated 2 Dec 2026, offers restore): the offers build had
  // set the headline to its positioning line — "Check the tutor.
  // Control the money. Read the report." Emmanuel reversed the offers
  // placement the same evening ("remove these, and restore our old
  // contents"), so the headline carried the pre-offers wording again.
  // UPDATED 3 Dec 2026: under Emmanuel's homepage-removals directive
  // the Vetting Trust Manifesto section itself was removed entirely,
  // so the presence pin that stood here flipped to an absence pin.
  assert.ok(
    !appJsx.includes('You can check the tutor. You control the money.'),
    'the removed Vetting Trust Manifesto headline is back'
  );
  assert.ok(!appJsx.includes('trust-section'), 'removed Trust Manifesto section markup is back');
});

test('dedup: Escrow Promise card is gone; escrow lives in How It Works — trust-strip restatement removed (prune, 4 Dec 2026)', () => {
  assert.ok(!appJsx.includes('Escrow Promise'), 'duplicate Escrow Promise card is back');
  assert.ok(!appJsx.includes('No Lesson? No Release.'), 'duplicate Escrow Promise headline is back');
  // UPDATED 4 Dec 2026 (homepage prune, Emmanuel: "We still have
  // plenty repeats on the homepage... repeats makes the place
  // crowded"): the trust strip's "Escrow Protection for Lessons"
  // card — the feature card this pin used to protect — restated
  // How It Works steps 2–3 nearly word for word (fee held in
  // escrow, released on sign-off or automatically 24 hours later,
  // never released if the lesson never happens), so the strip was
  // removed and this pin flips: the escrow mechanism's single
  // explanatory home on the homepage is the steps.
  // — ADDENDUM 7 Dec 2026 (reference-concept homepage redesign):
  // a trust trio returned at Emmanuel's commission, but written to
  // the division of labour the prune demanded — the steps carry
  // the parent's actions in one line each; the trust card carries
  // the protection detail (24-hour backstop, no-lesson refund) and
  // nothing else repeats it. The assertions below are unchanged:
  // the old strip's exact strings stay banned, and the steps still
  // carry "Pay into escrow" / "held in escrow".
  assert.ok(!appJsx.includes('Escrow Protection for Lessons'), 'removed trust-strip escrow restatement is back');
  assert.ok(appJsx.includes('Pay into escrow'), 'How It Works escrow step missing');
  assert.ok(appJsx.includes('held in escrow'), 'escrow mechanism wording missing from the steps');
});

test('dedup: homepage prune (4 Dec 2026) — repeated sections stay gone, one subject system remains', () => {
  // Emmanuel, 4 Dec 2026: "We still have plenty repeats on the
  // homepage. I personally think repeats makes the place crowded."
  // Removed in this prune (each idea, list and ask now appears
  // once, in its strongest position):
  //   - the trust strip: its grades/vetting block restated step 1
  //     and the FAQ's qualification answer (its escrow block is
  //     pinned in the test above);
  //   - the Browse by Subject section: the taught-subject chip wall
  //     (the subject list's THIRD rendering, after the hero select
  //     and the grid filters) and the "New subjects you can request"
  //     chip wall (26 grouped pills). Subjects now live in the hero
  //     search and the grid's grouped Subject select only, and
  //     anything unlisted is covered by the grid's one request
  //     line — never a second wall;
  //   - the grid's own chip walls (47 subject pills + level and
  //     price rows), replaced by the one-row select toolbar;
  //   - the footer's slogan pill, which restated the footer
  //     tagline's three beats verbatim, and the footer's duplicate
  //     "Find Teachers" link (the same click target as the kept
  //     "Tutor Directory" link beside it).
  assert.ok(!appJsx.includes('Grades & vetting in the open'), 'removed trust-strip vetting restatement is back');
  assert.ok(!appJsx.includes('BROWSE BY SUBJECT'), 'removed Browse by Subject section is back');
  assert.ok(!appJsx.includes('Subjects our tutors teach'), 'removed taught-subject chip wall is back');
  assert.ok(!appJsx.includes('Start with the subject'), 'removed Browse by Subject heading is back');
  assert.ok(!appJsx.includes('New subjects you can request'), 'removed request chip wall is back');
  assert.ok(!appJsx.includes('ESCROW PROTECTED //'), 'removed footer slogan pill is back');
  assert.ok(!appJsx.includes('Find Teachers'), 'removed duplicate footer link is back');
  assert.ok(appJsx.includes('Tutor Directory'), 'kept footer directory link missing');
  const grid = readSrc('src/components/HomeTutorGrid.jsx');
  assert.ok(!grid.includes('SUBJECT_OPTIONS'), 'grid subject chip wall is back');
  assert.ok(grid.includes('SUBJECT_GROUPS'), 'grid grouped subject select missing');
  assert.ok(grid.includes('<optgroup'), 'grid subject select must render the catalogue groups');
  assert.ok(grid.includes("Don't see your subject?"), 'grid single request line missing');
});
