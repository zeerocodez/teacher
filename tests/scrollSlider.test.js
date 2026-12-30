// Scroll slider — regression coverage (Emmanuel, 5 Dec 2026, with
// screenshot: the teacher dashboard's tab row cut "EDIT PROFILE &
// SUBJ…" at the right edge with no indication that Earnings,
// Reputation and Academy existed beyond it; his preferred form is a
// visible SLIDER tracking scroll position).
//
// The geometry is the behaviour a 360px viewport exercises: a row
// twice the viewport's width shows the slider on load (thumb at the
// left, half the track), and at scroll end the thumb's right edge
// reaches the track's end — the indicator has "cleared" the row.
// Pinned here as pure math (sliderGeometry is what the component
// renders from) plus the component contract and every converted row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { sliderGeometry } = await import('../src/utils/scrollSlider.js');

// A 360px phone viewport; the teacher tab row is ~720px of tabs.
const PHONE = { clientWidth: 360, scrollWidth: 720 };

test('at 360px the slider shows on load: thumb at the left, sized to the visible fraction', () => {
  const g = sliderGeometry({ ...PHONE, scrollLeft: 0 });
  assert.equal(g.visible, true);
  assert.equal(g.canRight, true, 'more remains to the right');
  assert.equal(g.canLeft, false);
  assert.equal(g.thumbWidthPct, 50);
  assert.equal(g.thumbLeftPct, 0);
});

test('at the end of the row the thumb reaches the track end (the indicator clears)', () => {
  const g = sliderGeometry({ ...PHONE, scrollLeft: 360 });
  assert.equal(g.visible, true);
  assert.equal(g.canRight, false, 'nothing remains to the right');
  assert.equal(g.canLeft, true);
  assert.equal(g.thumbLeftPct + g.thumbWidthPct, 100);
});

test('mid-scroll the thumb tracks proportionally; no overflow shows no slider', () => {
  const mid = sliderGeometry({ ...PHONE, scrollLeft: 180 });
  assert.equal(mid.thumbLeftPct, 25);
  assert.equal(sliderGeometry({ clientWidth: 720, scrollWidth: 720, scrollLeft: 0 }).visible, false);
  assert.equal(sliderGeometry({ clientWidth: 720, scrollWidth: 500, scrollLeft: 0 }).visible, false, 'wrapped rows (md:flex-wrap) show nothing');
});

test('the component is a non-interactive indicator wired to scroll + resize', () => {
  const src = readSrc('src/components/ScrollSliderRow.jsx');
  assert.match(src, /sliderGeometry\(/);
  assert.match(src, /onScroll=\{update\}/);
  assert.match(src, /ResizeObserver/);
  assert.match(src, /pointer-events-none/, 'the slider can never cover a tap target');
  assert.match(src, /aria-hidden="true"/);
});

test('every dashboard nav/tab row renders through ScrollSliderRow', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  // Re-pinned 7 Dec 2026 (Phase 4 teacher reskin): the pill nav's wash and
  // border moved from the old brand tokens (bg-brand-moss/5,
  // border-brand-moss/10) to the concept tokens (bg-concept-green/5,
  // border-concept-deep/10). The row's structure and behaviour are unchanged.
  assert.match(dash, /<ScrollSliderRow[^>]*rowClassName="flex overflow-x-auto md:flex-wrap whitespace-nowrap bg-concept-green\/5 border border-concept-deep\/10 rounded-full/, 'teacher pill nav (the screenshot)');
  const student = readSrc('src/components/StudentPortal.jsx');
  assert.match(student, /<ScrollSliderRow/, 'student tab row');
  const admin = readSrc('src/components/AdminDashboard.jsx');
  assert.equal((admin.match(/<ScrollSliderRow/g) || []).length, 2, 'admin global tab switcher + requests filter tabs');
  const academy = readSrc('src/components/Academy.jsx');
  assert.match(academy, /<ScrollSliderRow/, 'academy module nav (inside the teacher dashboard)');
});

test('the audited filter/action rows render through ScrollSliderRow too', () => {
  const market = readSrc('src/components/Marketplace.jsx');
  assert.equal((market.match(/<ScrollSliderRow/g) || []).length, 2, 'subject + curriculum filter rows');
  const dir = readSrc('src/components/TutorDirectory.jsx');
  // RE-PINNED 30 Dec 2026 (Modesayo Find Tutors DNG bar): the
  // delivery-mode switcher moved into More filters as a wrapping row
  // (every button visible, nothing hidden off-screen); the stage
  // pills remain the directory's one slider row.
  assert.equal((dir.match(/<ScrollSliderRow/g) || []).length, 1, 'stage pills slider row');
});
