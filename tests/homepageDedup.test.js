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

test('dedup: Escrow Promise card is gone, Escrow feature card stays', () => {
  assert.ok(!appJsx.includes('Escrow Promise'), 'duplicate Escrow Promise card is back');
  assert.ok(!appJsx.includes('No Lesson? No Release.'), 'duplicate Escrow Promise headline is back');
  assert.ok(appJsx.includes('Escrow Protection for Lessons'), 'the kept escrow feature card is missing');
});
