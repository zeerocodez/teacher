// Time anchor: slot wall times read in Africa/Lagos (Emmanuel,
// 4 Dec 2026 — "use your recommendation": fix BOTH sides).
//
// Before this fix, the slot → instant conversion (client
// slotStartMs in src/utils/lessonTime.js, server slotIntervalMs in
// server/lib/security.js) anchored the slot's calendar day to UTC
// midnight and added the wall time on top: an 11:00 AM Lagos lesson
// sat at 12:00 WAT inside the platform. Emmanuel caught the symptom
// on the live money-loop booking — the card read "STARTS IN 20H 09M"
// at 15:50 WAT for the next day's 11:00 lesson, when the true wait
// was 19H 09M. The countdown, the lesson end gate, overlap checks,
// the day-before reminder sweep and the no-show grace all read the
// same shifted instant, so the fix had to move the anchor itself,
// not any one reader.
//
// These pins hold the anchor: a slot's day + time is a wall time in
// Africa/Lagos, converted identically on client and server, and the
// Google Calendar invite (which always converted via the real zone)
// agrees with the platform instant.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const client = await import('../src/utils/lessonTime.js');
const server = await import('../server/lib/security.js');
const { teacherNoShowEligibility, NO_SHOW_GRACE_MS } = await import('../server/lib/noShow.js');
const { selectSessionsForReminder } = await import('../server/lib/lessonReminders.js');
const { computeAdminPulse } = await import('../server/lib/adminPulse.js');
const { generateGoogleCalendarUrl } = await import('../src/utils/timezone.js');

// The live money-loop booking's shape (Tunde, Further Mathematics):
// Sat 5 Dec 2026, 11:00 AM — stored with the old client's shifted
// dateString, and in its clean form.
const TUNDE_SHIFTED = { day: 'Sat, Dec 5, 2026', dateString: '2026-12-04', time: '11:00 AM' };
const TUNDE_CLEAN = { day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time: '11:00 AM' };
const TRUE_START = Date.UTC(2026, 11, 5, 10, 0, 0); // 11:00 Africa/Lagos
const TRUE_END = Date.UTC(2026, 11, 5, 11, 0, 0); // 12:00 Africa/Lagos

test('anchor: 11:00 AM on Sat 5 Dec 2026 is 10:00 UTC — client and server', () => {
  for (const slot of [TUNDE_SHIFTED, TUNDE_CLEAN]) {
    assert.equal(client.slotStartMs(slot), TRUE_START);
    const interval = server.slotIntervalMs(slot);
    assert.equal(interval.start, TRUE_START);
    assert.equal(interval.end, TRUE_END);
  }
});

test('anchor: the slot day begins at Lagos midnight; its calendar date is unchanged', () => {
  // Lagos midnight of Dec 5 = Dec 4, 23:00 UTC.
  assert.equal(server.slotDayStartMs(TUNDE_CLEAN), Date.UTC(2026, 11, 4, 23, 0, 0));
  // The date identity readers (admin pulse) use still names Dec 5.
  assert.equal(server.slotCalendarDayMs(TUNDE_CLEAN), Date.UTC(2026, 11, 5, 0, 0, 0));
  // platformDayStartMs brackets an instant by Lagos midnights.
  assert.equal(server.platformDayStartMs(Date.UTC(2026, 11, 4, 22, 59, 0)), Date.UTC(2026, 11, 3, 23, 0, 0)); // 23:59 Lagos, Dec 4
  assert.equal(server.platformDayStartMs(Date.UTC(2026, 11, 4, 23, 0, 0)), Date.UTC(2026, 11, 4, 23, 0, 0)); // 00:00 Lagos, Dec 5
  assert.equal(server.platformDayStartMs(TRUE_START), Date.UTC(2026, 11, 4, 23, 0, 0));
});

test('anchor: lesson phases turn on the Lagos instant (the end gate reads the same)', () => {
  const session = { slot: TUNDE_CLEAN, durationMinutes: 60 };
  assert.equal(client.getLessonTiming(session, TRUE_START - 1000).phase, 'before');
  assert.equal(client.getLessonTiming(session, TRUE_START).phase, 'live');
  assert.equal(client.getLessonTiming(session, TRUE_END - 1000).phase, 'live');
  assert.equal(client.getLessonTiming(session, TRUE_END).phase, 'over');
  // The true wait at the 15:50 WAT screenshot moment: 19h 09m, not 20h 09m.
  const screenshotNow = Date.UTC(2026, 11, 4, 14, 50, 30); // 15:50:30 Lagos
  assert.equal(client.formatStartsIn(TRUE_START - screenshotNow), '19h 09m');
});

test('anchor: overlap is judged on Lagos instants', () => {
  const at = (time) => ({ day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time });
  assert.equal(server.slotsOverlap(at('11:00 AM'), at('12:00 PM')), false, 'back-to-back lessons do not overlap');
  assert.equal(server.slotsOverlap(at('11:00 AM'), at('11:30 AM')), true, 'a half-hour clash overlaps');
  assert.equal(server.slotsOverlap(at('11:00 AM'), at('11:00 AM')), true, 'the same slot overlaps itself');
});

test('anchor: the no-show grace runs from the Lagos start', () => {
  const session = { status: 'Scheduled', slot: TUNDE_CLEAN, clockedIn: false, handshakeVerified: false };
  const inGrace = teacherNoShowEligibility(session, TRUE_START + NO_SHOW_GRACE_MS - 60000);
  assert.equal(inGrace.eligible, false);
  assert.equal(inGrace.code, 'grace');
  assert.equal(inGrace.graceEndsAt, new Date(TRUE_START + NO_SHOW_GRACE_MS).toISOString());
  const reportable = teacherNoShowEligibility(session, TRUE_START + NO_SHOW_GRACE_MS);
  assert.equal(reportable.eligible, true);
  assert.equal(reportable.startMs, TRUE_START);
});

test('anchor: the day-before reminder sweep selects Lagos tomorrow', () => {
  const cronNow = new Date(Date.UTC(2026, 11, 4, 6, 0, 0)); // the 06:00 UTC cron = 07:00 Lagos, Fri 4 Dec
  const mk = (id, dateString) => ({
    id, status: 'Scheduled',
    slot: { day: dateString, dateString, time: '11:00 AM' },
  });
  const sessions = [
    mk('tomorrow', '2026-12-05'),
    mk('today', '2026-12-04'),
    mk('day-after', '2026-12-06'),
    { id: 'unconfirmed', status: 'Pending Confirmation', slot: { day: '2026-12-05', dateString: '2026-12-05', time: '11:00 AM' } },
  ];
  const selected = selectSessionsForReminder(sessions, cronNow).map((s) => s.id);
  assert.deepEqual(selected, ['tomorrow']);
});

test('anchor: the admin pulse still counts the lesson on its picked date', () => {
  // Sat 5 Dec, 13:00 Lagos: the Dec 5 lesson is a lesson OF Dec 5 —
  // the Lagos-midnight day start must not leak it into Dec 4's count.
  const nowMs = Date.UTC(2026, 11, 5, 12, 0, 0);
  const sessions = [
    { id: 'sat', status: 'Scheduled', slot: { day: 'Sat, Dec 5, 2026', time: '11:00 AM' } },
    { id: 'fri', status: 'Scheduled', slot: { day: 'Fri, Dec 4, 2026', time: '11:00 AM' } },
  ];
  const pulse = computeAdminPulse({ sessions, reviews: [], nowMs });
  assert.equal(pulse.lessonsToday, 1);
});

test('anchor: the Google Calendar invite agrees with the platform instant', () => {
  const url = generateGoogleCalendarUrl({
    subject: 'Further Mathematics',
    tutorName: 'manny 2',
    dateString: '2026-12-05',
    timeWatString: '11:00 AM',
    durationMinutes: 60,
  });
  // 11:00–12:00 Lagos = 10:00–11:00 UTC — the same interval
  // slotIntervalMs computes for the booking.
  assert.ok(url.includes('20261205T100000Z/20261205T110000Z'), url);
});
