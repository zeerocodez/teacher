// Booking calendar honesty (Emmanuel, 4 Dec 2026, live money-loop run):
// the BookingModal slot generator started TOMORROW (same-day booking was
// impossible) and invented default times (9:00 / 11:00 / 2:00 / 4:00 /
// 6:00) for every weekday the teacher had left empty — manny2 declared
// Thu+Fri only, yet parents were offered invented times all week. A
// second fallback invented three whole slots when the grid was empty.
// Slot generation now lives in src/utils/bookingSlots.js and offers ONLY
// the teacher's actual availability: today included (future times only),
// empty days offer nothing, empty grid offers nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const { generateUpcomingSlots, parseSlotMinutes } = await import('../src/utils/bookingSlots.js');

// Friday 4 Dec 2026, 09:30 on the teacher's Lagos wall clock.
const NOW = new Date('2026-12-04T08:30:00Z');
const LAGOS = 'Africa/Lagos';
const MANNY2_GRID = {
  Thursday: ['10:00 AM', '11:00 AM'],
  Friday: ['10:00 AM', '11:00 AM'],
};

test('today is included, with the teacher’s real times — and empty weekdays offer nothing', () => {
  const slots = generateUpcomingSlots(MANNY2_GRID, { now: NOW, timezone: LAGOS });
  // Fri Dec 4 (today), Thu Dec 10, Fri Dec 11, Thu Dec 17 — two times each.
  assert.equal(slots.length, 8);
  assert.deepEqual(
    slots.map((s) => s.dateString),
    ['2026-12-04', '2026-12-04', '2026-12-10', '2026-12-10', '2026-12-11', '2026-12-11', '2026-12-17', '2026-12-17']
  );
  assert.ok(slots.every((s) => s.time === '10:00 AM' || s.time === '11:00 AM'));
  // The invented defaults never appear.
  for (const invented of ['9:00 AM', '2:00 PM', '4:00 PM', '6:00 PM']) {
    assert.equal(slots.some((s) => s.time === invented), false, `invented time ${invented} must not be offered`);
  }
  // The display label and the dateString name the SAME calendar day.
  assert.match(slots[0].day, /Dec 4, 2026/);
});

test('today keeps only times still in the future', () => {
  const grid = { Friday: ['8:00 AM', '9:30 AM', '10:00 AM', 'After school'] };
  const slots = generateUpcomingSlots(grid, { now: NOW, timezone: LAGOS });
  const today = slots.filter((s) => s.dateString === '2026-12-04');
  // 8:00 AM is past, 9:30 AM is exactly now (not ahead), 'After school'
  // cannot be proven to be ahead — only 10:00 AM remains.
  assert.deepEqual(today.map((s) => s.time), ['10:00 AM']);
  // Next Friday the full grid is in the future again — all four show,
  // including the free-text slot (future days keep the grid as published).
  const nextWeek = slots.filter((s) => s.dateString === '2026-12-11');
  assert.equal(nextWeek.length, 4);
});

test('no availability means no slots — never an invented fallback', () => {
  assert.deepEqual(generateUpcomingSlots({}, { now: NOW, timezone: LAGOS }), []);
  assert.deepEqual(generateUpcomingSlots(null, { now: NOW, timezone: LAGOS }), []);
  assert.deepEqual(generateUpcomingSlots({ Monday: [] }, { now: NOW, timezone: LAGOS }), []);
});

test('the legacy Tomorrow key still applies to tomorrow only', () => {
  const slots = generateUpcomingSlots({ Tomorrow: ['4:00 PM'] }, { now: NOW, timezone: LAGOS });
  assert.equal(slots.length, 1);
  assert.equal(slots[0].dateString, '2026-12-05');
  assert.equal(slots[0].time, '4:00 PM');
});

test('dateString is the teacher-zone calendar date (no UTC shift)', () => {
  // 23:30 UTC is already 00:30 the NEXT day in Lagos: "today" there is
  // Saturday Dec 5, and its dateString must say so.
  const lateUtc = new Date('2026-12-04T23:30:00Z');
  const slots = generateUpcomingSlots({ Saturday: ['10:00 AM'] }, { now: lateUtc, timezone: LAGOS });
  assert.equal(slots[0].dateString, '2026-12-05');
  assert.match(slots[0].day, /Dec 5, 2026/);
});

test('parseSlotMinutes reads the grid’s time shapes and rejects the unreadable', () => {
  assert.equal(parseSlotMinutes('9:00 AM'), 540);
  assert.equal(parseSlotMinutes('2:00 PM'), 840);
  assert.equal(parseSlotMinutes('12:00 PM'), 720);
  assert.equal(parseSlotMinutes('12:00 AM'), 0);
  assert.equal(parseSlotMinutes('14:30'), 870);
  assert.equal(parseSlotMinutes('9 AM'), 540);
  assert.equal(parseSlotMinutes('After school'), null);
  assert.equal(parseSlotMinutes('25:00'), null);
  assert.equal(parseSlotMinutes(''), null);
  assert.equal(parseSlotMinutes(null), null);
});

test('BookingModal no longer carries the invented-slot machinery', () => {
  const modal = readSrc('src/components/BookingModal.jsx');
  assert.equal(modal.includes('defaultDailySlots'), false);
  assert.equal(modal.includes('"3:30 PM"'), false);
  assert.match(modal, /import \{ generateUpcomingSlots \} from '\.\.\/utils\/bookingSlots';/);
  assert.match(modal, /generateUpcomingSlots\(teacher\.availability \|\| \{\}, \{ timezone: teacherTimezone \}\)/);
  // The honest empty state is rendered when nothing is bookable.
  assert.match(modal, /slots\.length === 0 && \(/);
  assert.match(modal, /no available slots in the next 14 days/);
});
