// Half-hour slots — regression coverage (Emmanuel, 5 Dec 2026).
//
// TRACE FIRST (the commission's condition): the slot model did NOT
// need windows. A slot is a start-time string; every downstream
// consumer already treats it as an instant on an interval timeline —
//   - the booking picker (src/utils/bookingSlots.js) offers exactly
//     the grid's strings and parses :30 (parseSlotMinutes);
//   - the reschedule validator (validateProposedSlot) matches the
//     grid by exact string, :30 included;
//   - the clash logic (slotsOverlap / slotIntervalMs) is true
//     interval arithmetic anchored to Africa/Lagos;
//   - the duration guard keeps every lesson at exactly 60 minutes.
// The ONLY whole-hour gate was declaration: the quick-pick lists in
// onboarding and the dashboard availability editor offered whole
// hours only (a :30 start reached the grid solely through the
// dashboard's free-text custom input — how the live "5:30 pm" got
// there). This build extends both quick-pick lists with :30 starts.
//
// Pinned here: the declaration lists, the picker offering a declared
// :30, and the commission's exact clash cases — a 5:30–6:30 lesson
// blocks a 6:00 start and allows a 6:30 start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { generateUpcomingSlots, parseSlotMinutes } = await import('../src/utils/bookingSlots.js');
const { slotsOverlap, slotIntervalMs, validateProposedSlot, slotDurationError } = await import('../server/lib/security.js');

// ── Declaration: quick-pick lists offer :30 starts ──────────────────────────

test('dashboard quick-add offers half-hour starts beside the whole hours', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(dash, /const standardSlots = \[([^\]]*)\];/);
  const list = dash.match(/const standardSlots = \[([^\]]*)\];/)[1];
  for (const t of ['9:00 AM', '9:30 AM', '11:30 AM', '2:30 PM', '6:30 PM']) {
    assert.ok(list.includes(`'${t}'`), `quick-add must offer ${t}`);
  }
});

test('onboarding quick-pick offers half-hour starts across the day', () => {
  const onb = readSrc('src/components/TeacherOnboarding.jsx');
  assert.equal(onb.includes('hourlySlots'), false, 'the whole-hours-only list is gone');
  const list = onb.match(/const quickSlots = \[([^\]]*)\];/)[1];
  for (const t of ['9:30 AM', '12:30 PM', '5:30 PM', '6:30 PM']) {
    assert.ok(list.includes(`'${t}'`), `onboarding must offer ${t}`);
  }
  assert.match(onb, /quickSlots\.map/);
});

// ── The booking picker offers a declared :30 ────────────────────────────────

test('the booking picker offers a declared 5:30 PM start, Lagos wall time', () => {
  assert.equal(parseSlotMinutes('5:30 PM'), 17 * 60 + 30);
  // Friday 4 Dec 2026, 10:00 Lagos — the next day is Saturday.
  const now = new Date('2026-12-04T09:00:00Z'); // 10:00 in Africa/Lagos (UTC+1)
  const slots = generateUpcomingSlots({ Saturday: ['5:30 PM'] }, { now, timezone: 'Africa/Lagos', days: 3 });
  assert.equal(slots.length, 1);
  assert.equal(slots[0].time, '5:30 PM');
  assert.equal(slots[0].dateString, '2026-12-05');
});

// ── Clash: interval arithmetic on the commission's exact cases ─────────────

const slot = (time) => ({ day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time });

test('a 5:30–6:30 lesson blocks a 6:00 start and allows a 6:30 start', () => {
  assert.equal(slotsOverlap(slot('5:30 PM'), slot('6:00 PM')), true, '6:00 falls inside 5:30–6:30');
  assert.equal(slotsOverlap(slot('5:30 PM'), slot('6:30 PM')), false, '6:30 is back-to-back, not a clash');
  assert.equal(slotsOverlap(slot('5:30 PM'), slot('5:30 PM')), true, 'the same start clashes');
  assert.equal(slotsOverlap(slot('5:30 PM'), slot('4:30 PM')), false, '4:30–5:30 ends exactly at 5:30');
  assert.equal(slotsOverlap(slot('5:30 PM'), slot('5:00 PM')), true, '5:00–6:00 overlaps the first half hour');
});

test('the interval is anchored to Lagos: 5:30 PM Lagos is 16:30 UTC, exactly 60 minutes', () => {
  const iv = slotIntervalMs(slot('5:30 PM'));
  assert.equal(iv.start, Date.UTC(2026, 11, 5, 16, 30));
  assert.equal(iv.end - iv.start, 60 * 60000, 'lessons stay exactly 60 minutes at :30 starts');
  assert.equal(slotDurationError({ time: '5:30 PM', durationMinutes: 60 }), null);
  assert.match(slotDurationError({ time: '5:30 PM', durationMinutes: 30 }), /exactly 60 minutes/);
});

// ── Reschedule: a declared :30 is proposable, an undeclared time is not ────

test('reschedule validation accepts a declared :30 and rejects an undeclared :00', () => {
  const teacher = { availability: { Saturday: ['5:30 PM'] } };
  const now = new Date('2026-12-01T00:00:00Z');
  const ok = validateProposedSlot(teacher, { dateString: '2026-12-05', time: '5:30 PM' }, { now });
  assert.equal(ok.error, undefined, JSON.stringify(ok));
  assert.equal(ok.slot.time, '5:30 PM');
  assert.equal(ok.slot.durationMinutes, 60);

  const no = validateProposedSlot(teacher, { dateString: '2026-12-05', time: '6:00 PM' }, { now });
  assert.match(no.error, /not available at 6:00 PM/);
});
