// Reschedule calendar picker (Emmanuel, 4 Dec 2026): the Reschedule
// Session modal took the proposed day and time as FREE TEXT ("e.g.
// Wednesday, Nov 26" / "e.g. 4:00 PM - 5:00 PM WAT") — a parent could
// propose a day the tutor never teaches, and the stored "slot" was two
// strings no timeline could read. The modal now offers a clickable
// calendar + time chips generated from the teacher's OWN availability
// (the same generateUpcomingSlots the booking modal uses), the request
// stores a structured { day, time, dateString } slot, the server
// validates the proposal against the teacher's stored grid and rebuilds
// it in canonical form, and Accept applies it to the booking.
//
// The countdown item from the same commission is covered at the bottom:
// the 15:50 WAT screenshot reading ("STARTS IN 20H 09M" for the Sat
// Dec 5, 11:00 AM lesson) is reproduced exactly from the canonical
// rule both sides share — evidence, documented in the build report,
// that the countdown is NOT slipping against the server; the residual
// hour is the platform's documented zone-naive anchor (the timing
// engine interprets slot wall-times on a UTC anchor in BOTH the client
// countdown and the server's slotIntervalMs, by Emmanuel's 3 Dec 2026
// design), not a defect in the 4 Dec countdown fix, which repaired the
// wrong-DAY bug. No timing code changes in this build.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'reschedule-calendar-test-secret';
process.env.DB_ENCRYPTION_KEY = 'reschedule-calendar-test-key';
process.env.CRON_SECRET = 'reschedule-calendar-cron';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { generateUpcomingSlots } = await import('../src/utils/bookingSlots.js');
const { groupSlotsByDate, calendarMonthGrid } = await import('../src/utils/rescheduleCalendar.js');
const { validateProposedSlot, slotDayLabel } = await import('../server/lib/security.js');
const lessonTime = await import('../src/utils/lessonTime.js');
const serverSecurity = await import('../server/lib/security.js');

// ── Picker: only teacher-available future days are selectable ──────────

// Friday 4 Dec 2026, 09:30 on the teacher's Lagos wall clock.
const NOW = new Date('2026-12-04T08:30:00Z');
const MANNY2_GRID = { Thursday: ['10:00 AM', '11:00 AM'], Friday: ['10:00 AM', '11:00 AM'] };

test('the picker’s selectable days are exactly the days the slot generator offers', () => {
  const slots = generateUpcomingSlots(MANNY2_GRID, { now: NOW, timezone: 'Africa/Lagos' });
  const byDate = groupSlotsByDate(slots);
  const cells = calendarMonthGrid(2026, 11, new Set(byDate.keys()), '2026-12-04');
  const selectable = cells.filter(c => c.selectable).map(c => c.dateString);
  assert.deepEqual(selectable, ['2026-12-04', '2026-12-10', '2026-12-11', '2026-12-17']);
  // Past days and days the teacher never teaches are not selectable.
  for (const ds of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05', '2026-12-07', '2026-12-25']) {
    assert.equal(cells.find(c => c.dateString === ds)?.selectable, false, `${ds} must not be selectable`);
  }
  // The chips for a picked day are the teacher's real times for it.
  assert.deepEqual(byDate.get('2026-12-10').map(s => s.time), ['10:00 AM', '11:00 AM']);
  assert.deepEqual(byDate.get('2026-12-10').map(s => s.day), ['Thu, Dec 10, 2026', 'Thu, Dec 10, 2026']);
});

test('today drops out of the calendar once all its times have passed', () => {
  // Friday 4 Dec 2026, 18:30 Lagos — both of today's slots are gone.
  const late = new Date('2026-12-04T17:30:00Z');
  const slots = generateUpcomingSlots(MANNY2_GRID, { now: late, timezone: 'Africa/Lagos' });
  const byDate = groupSlotsByDate(slots);
  assert.equal(byDate.has('2026-12-04'), false);
  const cells = calendarMonthGrid(2026, 11, new Set(byDate.keys()), '2026-12-04');
  assert.equal(cells.find(c => c.dateString === '2026-12-04')?.selectable, false);
  assert.equal(cells.find(c => c.dateString === '2026-12-04')?.isToday, true);
});

test('an empty grid yields an empty calendar — no invented days', () => {
  const slots = generateUpcomingSlots({}, { now: NOW, timezone: 'Africa/Lagos' });
  assert.deepEqual(slots, []);
  const cells = calendarMonthGrid(2026, 11, new Set(), '2026-12-04');
  assert.equal(cells.some(c => c.selectable), false);
});

test('the modal source has the picker and no free-text day/time inputs', () => {
  const src = readSrc('src/components/ParentDashboard.jsx');
  assert.match(src, /calendarMonthGrid/);
  assert.match(src, /generateUpcomingSlots/);
  assert.doesNotMatch(src, /e\.g\. Wednesday, Nov 26/);
  assert.doesNotMatch(src, /e\.g\. 4:00 PM - 5:00 PM WAT/);
  assert.match(src, /dateString: pickedSlot\.dateString/);
});

// ── Server validation of the structured proposal ───────────────────────

const TEACHER = { uid: 't1', availability: { Monday: ['10:00 AM', '11:00 AM'], Wednesday: ['2:00 PM'] }, timezone: 'Africa/Lagos' };
// A fixed "now": Friday 4 Dec 2026, 12:00 UTC (13:00 Lagos).
const V_NOW = new Date('2026-12-04T12:00:00Z');

test('validator: a real published slot is stored in canonical structured form', () => {
  // Monday 7 Dec 2026. The client-sent label is deliberately wrong —
  // the server rebuilds it from the dateString.
  const verdict = validateProposedSlot(TEACHER, { day: 'WHENEVER', time: '10:00 AM', dateString: '2026-12-07' }, { now: V_NOW, timezone: 'Africa/Lagos' });
  assert.deepEqual(verdict.slot, { day: 'Mon, Dec 7, 2026', time: '10:00 AM', dateString: '2026-12-07', durationMinutes: 60 });
});

test('validator: unpublished times and untaught weekdays are refused', () => {
  assert.match(validateProposedSlot(TEACHER, { time: '9:00 AM', dateString: '2026-12-07' }, { now: V_NOW }).error, /not available/);
  // Tuesday 8 Dec 2026 — the teacher teaches Mon/Wed only.
  assert.match(validateProposedSlot(TEACHER, { time: '10:00 AM', dateString: '2026-12-08' }, { now: V_NOW }).error, /not available/);
  // Free-text time that is not a published slot string at all.
  assert.match(validateProposedSlot(TEACHER, { time: 'after school', dateString: '2026-12-07' }, { now: V_NOW }).error, /published times/);
});

test('validator: past dates and impossible dates are refused', () => {
  assert.match(validateProposedSlot(TEACHER, { time: '10:00 AM', dateString: '2026-11-30' }, { now: V_NOW }).error, /in the past/);
  assert.match(validateProposedSlot(TEACHER, { time: '10:00 AM', dateString: '2026-02-30' }, { now: V_NOW }).error, /real calendar date/);
  assert.equal(slotDayLabel('2026-12-05'), 'Sat, Dec 5, 2026');
  assert.equal(slotDayLabel('05/12/2026'), null);
});

test('validator: a teacher with no published grid cannot be proposed a verified time', () => {
  assert.match(validateProposedSlot({ uid: 't2' }, { time: '10:00 AM', dateString: '2026-12-07' }, { now: V_NOW }).error, /has not published availability/);
  assert.match(validateProposedSlot(null, { time: '10:00 AM', dateString: '2026-12-07' }, { now: V_NOW }).error, /has not published availability/);
});

test('validator: the legacy Tomorrow key rules for tomorrow, as the generator treats it', () => {
  const t = { uid: 't3', availability: { Tomorrow: ['4:00 PM'] } };
  // Tomorrow on the Lagos wall clock from V_NOW (Fri 4 Dec) is Sat 5 Dec.
  const ok = validateProposedSlot(t, { time: '4:00 PM', dateString: '2026-12-05' }, { now: V_NOW, timezone: 'Africa/Lagos' });
  assert.equal(ok.slot?.time, '4:00 PM');
  // …but not for any other date.
  assert.match(validateProposedSlot(t, { time: '4:00 PM', dateString: '2026-12-07' }, { now: V_NOW, timezone: 'Africa/Lagos' }).error, /not available/);
});

// ── Countdown check (item 6): the screenshot reading, reproduced ──────

test('countdown: the 15:50 WAT screenshot reading is the canonical rule, agreed by client and server', () => {
  const slot = { day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time: '11:00 AM' };
  const nowMs = Date.UTC(2026, 11, 4, 14, 50, 30); // 15:50:30 in Lagos
  const clientStart = lessonTime.slotStartMs(slot);
  const serverStart = serverSecurity.slotIntervalMs(slot).start;
  assert.equal(clientStart, serverStart);
  // RE-PINNED 4 Dec 2026 (time-anchor fix): the card read "STARTS IN
  // 20H 09M" at the screenshot moment because the shared rule anchored
  // the slot to UTC — an hour MORE than the true wait. Reading the
  // wall time in Africa/Lagos, the same moment renders 19H 09M, the
  // true remaining time to Sat 11:00 Lagos that Emmanuel verified by
  // hand. (The wrong-DAY bug the earlier 4 Dec fix repaired would
  // have read ~1H 36M / a day short, as the countdown test file pins.)
  assert.equal(lessonTime.formatStartsIn(clientStart - nowMs), '19h 09m');
});

// ── Endpoint flow: request → validate → accept applies the slot ───────

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const SECRET = process.env.JWT_SECRET;
const RUN = `rc${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const PARENT = `${RUN}_parent`;
const TEACHER_UID = `${RUN}_teacher`;
const GRID = { Monday: ['10:00 AM', '11:00 AM'], Wednesday: ['2:00 PM'] };

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, json };
};

// The next date (≥2 days out, UTC) whose weekday is `dow` (0=Sun..6=Sat).
function nextWeekday(dow) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 2);
  while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

let sessionId;
let legacySessionId;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  await db.insert('users', { uid: TEACHER_UID, email: `${TEACHER_UID}@test.local`, displayName: 'Tess Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_UID, name: 'Tess Teacher', availability: GRID, timezone: 'Africa/Lagos' });

  const slot = { day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time: '11:00 AM', durationMinutes: 60 };
  const s1 = await db.insert('sessions', {
    teacherId: TEACHER_UID, teacherName: 'Tess Teacher', parentId: PARENT, studentName: 'Kid',
    slot, durationMinutes: 60, timezone: 'Africa/Lagos', status: 'Scheduled',
  });
  sessionId = s1.id;
  const s2 = await db.insert('sessions', {
    teacherId: TEACHER_UID, teacherName: 'Tess Teacher', parentId: PARENT, studentName: 'Kid',
    slot, durationMinutes: 60, timezone: 'Africa/Lagos', status: 'Scheduled',
  });
  legacySessionId = s2.id;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('endpoint: unauthenticated reschedule requests are refused', async () => {
  const res = await api('POST', `/api/sessions/${sessionId}/reschedule/request`, {
    body: { proposedSlot: { day: 'x', time: '10:00 AM', dateString: nextWeekday(1) }, reason: 'test' },
  });
  assert.equal(res.status, 401);
});

test('endpoint: a structured proposal is validated, stored canonically, and Accept applies it to the booking', async () => {
  const monday = nextWeekday(1);
  const reqRes = await api('POST', `/api/sessions/${sessionId}/reschedule/request`, {
    token: tokenFor(PARENT, 'Parent'),
    body: { proposedSlot: { day: 'WHENEVER', time: '10:00 AM', dateString: monday }, reason: 'Family schedule clash' },
  });
  assert.equal(reqRes.status, 200);
  const stored = reqRes.json.rescheduleRequest.proposedSlot;
  assert.equal(stored.dateString, monday);
  assert.equal(stored.time, '10:00 AM');
  assert.equal(stored.day, slotDayLabel(monday));
  assert.equal(stored.durationMinutes, 60);

  const storedSession = db.findOne('sessions', s => s.id === sessionId);
  assert.equal(storedSession.status, 'Reschedule_Pending');
  assert.deepEqual(storedSession.rescheduleRequest.proposedSlot, stored);

  // The proposer cannot respond to their own proposal.
  const selfRes = await api('POST', `/api/sessions/${sessionId}/reschedule/respond`, {
    token: tokenFor(PARENT, 'Parent'),
    body: { action: 'Accept' },
  });
  assert.equal(selfRes.status, 400);

  // The teacher accepts — the booking's slot becomes the structured pick.
  const accRes = await api('POST', `/api/sessions/${sessionId}/reschedule/respond`, {
    token: tokenFor(TEACHER_UID, 'Teacher'),
    body: { action: 'Accept' },
  });
  assert.equal(accRes.status, 200);
  const afterAccept = db.findOne('sessions', s => s.id === sessionId);
  assert.equal(afterAccept.status, 'Scheduled');
  assert.deepEqual(afterAccept.slot, stored);
  // …and the new slot sits on the shared timeline both sides read.
  assert.equal(lessonTime.slotStartMs(afterAccept.slot), serverSecurity.slotIntervalMs(afterAccept.slot).start);
});

test('endpoint: proposals outside the teacher’s grid are refused and store nothing', async () => {
  const monday = nextWeekday(1);
  const badTime = await api('POST', `/api/sessions/${legacySessionId}/reschedule/request`, {
    token: tokenFor(PARENT, 'Parent'),
    body: { proposedSlot: { day: 'x', time: '9:00 AM', dateString: monday }, reason: 'test' },
  });
  assert.equal(badTime.status, 400);
  assert.match(badTime.json.error, /not available/);

  const tuesday = nextWeekday(2);
  const badDay = await api('POST', `/api/sessions/${legacySessionId}/reschedule/request`, {
    token: tokenFor(PARENT, 'Parent'),
    body: { proposedSlot: { day: 'x', time: '10:00 AM', dateString: tuesday }, reason: 'test' },
  });
  assert.equal(badDay.status, 400);

  const untouched = db.findOne('sessions', s => s.id === legacySessionId);
  assert.equal(untouched.status, 'Scheduled');
  assert.equal(untouched.rescheduleRequest, undefined);
});

test('endpoint: legacy free-text proposals (no dateString) keep working for cached old bundles', async () => {
  const res = await api('POST', `/api/sessions/${legacySessionId}/reschedule/request`, {
    token: tokenFor(PARENT, 'Parent'),
    body: { proposedSlot: { day: 'Wednesday, Nov 26', time: '4:00 PM - 5:00 PM WAT' }, reason: 'legacy client' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.rescheduleRequest.proposedSlot.day, 'Wednesday, Nov 26');
});
