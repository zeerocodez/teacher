// Teacher next-lesson upgrade tests (gap audit T1, Emmanuel,
// 4 Dec 2026).
//
// Contract under test:
//   - slotDateLabel renders the slot's FULL calendar date: a display
//     day that already carries the date is used verbatim; a
//     weekday-only slot falls back to its ISO dateString, formatted
//     from its own components; a slot with no date anywhere keeps its
//     weekday — a date is never invented.
//   - The teacher band's Next Lesson card: full date + time headline,
//     subject in the detail, and a lesson-home target that opens the
//     lesson directly (the empty state keeps the scroll target).
//   - sortClassrooms: upcoming/live lessons first, chronological;
//     past/completed after, most recent first; unplaceable slots keep
//     their relative order at the end.
//   - TeacherDashboard wires all three: sorted classrooms state, the
//     lesson-home band navigation, and subject + full date on the
//     classroom card header.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slotDateLabel } from '../src/utils/lessonTime.js';
import { teacherBirdsEye, sortClassrooms } from '../src/utils/dashboardSummary.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const money = (v) => `NGN${v}`;
// Thu 3 Dec 2026, 12:00 UTC.
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

/* ---------------- slotDateLabel ---------------- */

test('slotDateLabel: a display day carrying a full date is used verbatim', () => {
  assert.equal(slotDateLabel({ day: 'Sat, Dec 5, 2026', time: '11:00 AM' }), 'Sat, Dec 5, 2026');
  assert.equal(slotDateLabel({ day: 'Saturday, December 5, 2026', time: '11:00 AM' }), 'Saturday, December 5, 2026');
});

test('slotDateLabel: a weekday-only slot is completed from its dateString', () => {
  assert.equal(slotDateLabel({ day: 'Saturday', dateString: '2026-12-05', time: '11:00 AM' }), 'Sat, Dec 5, 2026');
  assert.equal(slotDateLabel({ day: 'Friday', dateString: '2026-12-04', time: '2:00 PM' }), 'Fri, Dec 4, 2026');
});

test('slotDateLabel: no date anywhere → the weekday stands, nothing invented', () => {
  assert.equal(slotDateLabel({ day: 'Saturday', time: '11:00 AM' }), 'Saturday');
  assert.equal(slotDateLabel({ day: 'Saturday', dateString: 'not-a-date', time: '11:00 AM' }), 'Saturday');
  assert.equal(slotDateLabel(null), '');
  assert.equal(slotDateLabel({}), '');
});

/* ---------------- band next-lesson card ---------------- */

test('band: next lesson shows full date, subject, and opens Lesson Home', () => {
  const next = {
    id: 's-next', studentName: 'Tunde', subject: 'Further Mathematics', status: 'Scheduled',
    slot: { day: 'Saturday', dateString: '2026-12-05', time: '11:00 AM' },
  };
  const later = {
    id: 's-later', studentName: 'Ada', subject: 'English', status: 'Scheduled',
    slot: { day: 'Sat, Dec 12, 2026', time: '11:00 AM' },
  };
  const cards = teacherBirdsEye({
    bookingRequests: [], activeSessions: [later, next],
    wallet: { balance: 0, escrow: 0 }, nowMs: NOW, formatMoney: money,
  });
  const card = cards.find(c => c.id === 'next-lesson');
  assert.equal(card.headline, 'Sat, Dec 5, 2026 · 11:00 AM');
  assert.match(card.detail, /Tunde · Further Mathematics · 2 upcoming/);
  assert.deepEqual(card.target, { kind: 'lesson-home', sessionId: 's-next' });
});

test('band: no next lesson keeps the scroll target and the honest empty state', () => {
  const cards = teacherBirdsEye({
    bookingRequests: [], activeSessions: [],
    wallet: { balance: 0, escrow: 0 }, nowMs: NOW, formatMoney: money,
  });
  const card = cards.find(c => c.id === 'next-lesson');
  assert.equal(card.headline, 'No lessons scheduled');
  assert.deepEqual(card.target, { kind: 'scroll', anchor: 'teacher-active-classrooms' });
});

/* ---------------- sortClassrooms ---------------- */

test('sortClassrooms: upcoming first chronologically, then past most-recent first', () => {
  const mk = (id, day, extra = {}) => ({ id, status: 'Scheduled', slot: { day, time: '11:00 AM' }, ...extra });
  const sessions = [
    mk('past-old', 'Tue, Dec 1, 2026', { status: 'Completed' }),
    mk('future-late', 'Sat, Dec 12, 2026'),
    mk('past-recent', 'Wed, Dec 2, 2026', { status: 'Completed' }),
    mk('future-next', 'Sat, Dec 5, 2026'),
    { id: 'unplaced', status: 'Scheduled', slot: { day: 'Saturday', time: '11:00 AM' } },
  ];
  const sorted = sortClassrooms(sessions, NOW);
  assert.deepEqual(sorted.map(s => s.id), ['future-next', 'future-late', 'past-recent', 'past-old', 'unplaced']);
});

test('sortClassrooms: non-array input yields an empty list', () => {
  assert.deepEqual(sortClassrooms(null), []);
  assert.deepEqual(sortClassrooms(undefined), []);
});

/* ---------------- dashboard wiring ---------------- */

test('dashboard: classrooms state is sorted, the band opens Lesson Home, card headers carry subject + date', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(src, /setActiveSessions\(sortClassrooms\(/);
  assert.match(src, /target\?\.kind === 'lesson-home'/);
  assert.match(src, /setLessonHomeSessionId\(target\.sessionId\)/);
  assert.match(src, /slotDateLabel\(session\.slot\)/);
});
