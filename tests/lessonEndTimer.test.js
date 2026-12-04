// Lesson timer + end-lesson tests (Emmanuel's policy, 2 Dec 2026):
//  - every class is exactly 1 hour; the shared client util computes the
//    scheduled start IDENTICALLY to the server's slotIntervalMs;
//  - BOTH the parent and the teacher may end a live lesson early via
//    POST /api/sessions/:id/end — nobody else may;
//  - ending records endedBy (uid + role) and elapsed minutes (from the
//    scheduled start, or the earlier clock-in), clamped to 0–60;
//  - ending NEVER moves money: status, escrow and wallet balances are
//    untouched, and the parent's existing sign-off afterwards still
//    releases escrow exactly once;
//  - non-live lessons (future, still pending, already completed) refuse.
//
// Boots the real Express app against a throwaway data dir, same harness
// as tests/bookingIntegrity.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['lesson', 'end', 'test', 'jwt', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'lesson-end-test-key';
process.env.CRON_SECRET = ['lesson', 'end', 'test', 'cron', 'key'].join('-');

const { db } = await import('../server/db.js');
const { slotIntervalMs } = await import('../server/lib/security.js');
const { slotStartMs, getLessonTiming, formatCountdown, formatStartsIn } = await import('../src/utils/lessonTime.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `le${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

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
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const PARENT = `${RUN}_parent`;
const PARENT2 = `${RUN}_parent2`;
const TEACHER = `${RUN}_teacher`;
const TEACHER2 = `${RUN}_teacher2`;
const COST = 500000; // ₦5,000 in kobo
const PAYOUT = 425000; // 85% after the default 15% commission

const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionOf = (id) => db.findOne('sessions', s => s.id === id);

// A slot whose start is `minutesAgo` minutes before now, expressed exactly
// the way real bookings store it (ISO dateString + 12h time on the
// Africa/Lagos wall clock — the frame slotIntervalMs and the client
// util share since the 4 Dec 2026 time-anchor fix; this formatter was
// UTC-based before the fix, when the anchor was UTC too).
function lagosParts(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const v = {};
  for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
  return v;
}
function slotMinutesAgo(minutesAgo) {
  const start = new Date(Date.now() - minutesAgo * 60000);
  const v = lagosParts(start);
  const pad = (n) => String(n).padStart(2, '0');
  const dateString = `${v.year}-${pad(v.month)}-${pad(v.day)}`;
  let h = v.hour % 24;
  const meridiem = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const time = `${h}:${pad(v.minute)} ${meridiem}`;
  return { day: 'Test Day', dateString, time, durationMinutes: 60 };
}
function slotInFuture(daysAhead) {
  const start = new Date(Date.now() + daysAhead * 24 * 3600000);
  const v = lagosParts(start);
  const pad = (n) => String(n).padStart(2, '0');
  const dateString = `${v.year}-${pad(v.month)}-${pad(v.day)}`;
  return { day: 'Test Day', dateString, time: '9:00 AM', durationMinutes: 60 };
}

const ids = {};
async function seedSession(key, overrides) {
  const record = await db.insert('sessions', {
    teacherId: TEACHER,
    teacherName: 'Ada Teacher',
    studentId: `${RUN}_student`,
    studentName: 'Kid',
    parentId: PARENT,
    cost: COST,
    durationMinutes: 60,
    fundingSource: 'wallet',
    status: 'Scheduled',
    arrivalPin: '1234',
    handshakeVerified: false,
    clockedIn: false,
    clockLog: [],
    subject: 'Mathematics',
    curriculum: 'WAEC',
    classLink: 'https://eduvistar.com/classroom',
    ...overrides,
  });
  ids[key] = record.id;
  return record;
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, name, role] of [
    [PARENT, 'Pat Parent', 'Parent'],
    [PARENT2, 'Paul Parent', 'Parent'],
    [TEACHER, 'Ada Teacher', 'Teacher'],
    [TEACHER2, 'Bola Teacher', 'Teacher'],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role, status: 'active' });
  }
  // Parent escrow holds the cost of every seeded session; teacher is unpaid.
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: COST * 10 });
  await db.insert('wallets', { uid: PARENT2, balance: 0, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER2, balance: 0, escrow: 0 });

  // Live by the clock: scheduled 35 minutes ago, never clocked in.
  await seedSession('live', { slot: slotMinutesAgo(35) });
  // Live by clock-in: teacher clocked in 20 minutes ago for a slot whose
  // scheduled start is still in the future (early arrival).
  await seedSession('clocked', {
    slot: slotInFuture(1),
    status: 'In Progress',
    handshakeVerified: true,
    clockedIn: true,
    clockInTime: new Date(Date.now() - 20 * 60000).toISOString(),
  });
  // Clock-in EARLIER than the scheduled start: elapsed must run from the
  // clock-in (45), not from the scheduled start (30).
  await seedSession('earlyClockIn', {
    slot: slotMinutesAgo(30),
    status: 'In Progress',
    handshakeVerified: true,
    clockedIn: true,
    clockInTime: new Date(Date.now() - 45 * 60000).toISOString(),
  });
  // Scheduled 90 minutes ago: elapsed clamps to the 60-minute lesson.
  await seedSession('overdue', { slot: slotMinutesAgo(90) });
  // Not live: future slot, unconfirmed booking, completed lesson.
  await seedSession('future', { slot: slotInFuture(1) });
  await seedSession('pending', { slot: slotMinutesAgo(35), status: 'Pending Confirmation' });
  await seedSession('completed', { slot: slotMinutesAgo(35), status: 'Completed', parentSignedOff: true });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: the client clock matches the server clock ----------
test('unit: client slotStartMs is identical to server slotIntervalMs', () => {
  const samples = [
    { dateString: '2026-03-02', time: '9:00 AM' },
    { dateString: '2026-12-08', time: '12:00 PM' },
    { dateString: '2026-12-08', time: '12:00 AM' },
    { dateString: '2027-01-31', time: '4:30 PM' },
    { dateString: '2027-02-01', time: '14:00' },
  ];
  for (const slot of samples) {
    assert.equal(slotStartMs(slot), slotIntervalMs(slot).start, `start parity for ${slot.dateString} ${slot.time}`);
  }
  assert.equal(slotStartMs({ time: '9:00 AM' }), null, 'no date → unknown');
  assert.equal(slotStartMs(null), null);
});

test('unit: lesson phases and countdown formatting', () => {
  // 9:00 AM Lagos = 08:00 UTC (time-anchor fix, 4 Dec 2026).
  const start = Date.UTC(2027, 0, 12, 8, 0, 0);
  const session = { slot: { dateString: '2027-01-12', time: '9:00 AM' }, durationMinutes: 60 };
  assert.equal(getLessonTiming(session, start - 60000).phase, 'before');
  assert.equal(getLessonTiming(session, start).phase, 'live');
  assert.equal(getLessonTiming(session, start + 59 * 60000).phase, 'live');
  assert.equal(getLessonTiming(session, start + 60 * 60000).phase, 'over');
  assert.equal(formatCountdown(3600000), '60:00');
  assert.equal(formatCountdown(61000), '01:01');
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatStartsIn(3 * 3600000 + 12 * 60000), '3h 12m');
  assert.equal(formatStartsIn(2 * 24 * 3600000 + 4 * 3600000), '2d 4h');
});

// ---------- the end endpoint ----------
test('end: only the session participants may end it', async () => {
  const asOtherParent = await api('POST', `/api/sessions/${ids.live}/end`, { token: tokenFor(PARENT2, 'Parent') });
  assert.equal(asOtherParent.status, 403, asOtherParent.text);
  const asOtherTeacher = await api('POST', `/api/sessions/${ids.live}/end`, { token: tokenFor(TEACHER2, 'Teacher') });
  assert.equal(asOtherTeacher.status, 403, asOtherTeacher.text);
  const anonymous = await api('POST', `/api/sessions/${ids.live}/end`, {});
  assert.equal(anonymous.status, 401, anonymous.text);
  assert.ok(!sessionOf(ids.live).lessonEnded, 'refused calls record nothing');
});

test('end: teacher ending records who + elapsed and moves NO money', async () => {
  const parentEscrowBefore = walletOf(PARENT).escrow;
  const teacherBalanceBefore = walletOf(TEACHER).balance;

  const res = await api('POST', `/api/sessions/${ids.live}/end`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);

  const s = sessionOf(ids.live);
  assert.equal(s.lessonEnded, true);
  assert.equal(s.endedByUid, TEACHER);
  assert.equal(s.endedByRole, 'Teacher');
  assert.ok(s.lessonElapsedMinutes >= 34 && s.lessonElapsedMinutes <= 37,
    `elapsed ~35, got ${s.lessonElapsedMinutes}`);
  assert.ok(s.lessonEndedAt);
  // Nothing about settlement may change:
  assert.equal(s.status, 'Scheduled', 'status untouched by ending');
  assert.ok(!s.escrowReleased, 'escrow not released by ending');
  assert.ok(!s.parentSignedOff, 'no sign-off faked by ending');
  assert.equal(walletOf(PARENT).escrow, parentEscrowBefore, 'parent escrow untouched');
  assert.equal(walletOf(TEACHER).balance, teacherBalanceBefore, 'teacher not paid by ending');
});

test('end: repeat end is idempotent and keeps the first record', async () => {
  const beforeEnd = sessionOf(ids.live);
  const res = await api('POST', `/api/sessions/${ids.live}/end`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.alreadyEnded, true);
  const s = sessionOf(ids.live);
  assert.equal(s.endedByRole, 'Teacher', 'first ender still recorded');
  assert.equal(s.lessonElapsedMinutes, beforeEnd.lessonElapsedMinutes);
  assert.equal(s.lessonEndedAt, beforeEnd.lessonEndedAt);
});

test('end: parent may end a clocked-in lesson; elapsed runs from clock-in', async () => {
  const res = await api('POST', `/api/sessions/${ids.clocked}/end`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 200, res.text);
  const s = sessionOf(ids.clocked);
  assert.equal(s.endedByRole, 'Parent');
  assert.ok(s.lessonElapsedMinutes >= 18 && s.lessonElapsedMinutes <= 22,
    `elapsed ~20 from clock-in (scheduled start is tomorrow), got ${s.lessonElapsedMinutes}`);
  assert.equal(s.status, 'In Progress', 'status untouched by ending');
});

test('end: an earlier clock-in beats the scheduled start as the anchor', async () => {
  const res = await api('POST', `/api/sessions/${ids.earlyClockIn}/end`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(res.status, 200, res.text);
  const s = sessionOf(ids.earlyClockIn);
  assert.ok(s.lessonElapsedMinutes >= 40,
    `elapsed must come from the 45-minute-old clock-in, not the 30-minute-old slot; got ${s.lessonElapsedMinutes}`);
});

test('end: elapsed clamps to the 60-minute lesson length', async () => {
  const res = await api('POST', `/api/sessions/${ids.overdue}/end`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 200, res.text);
  assert.equal(sessionOf(ids.overdue).lessonElapsedMinutes, 60);
});

test('end: non-live lessons refuse', async () => {
  for (const key of ['future', 'pending', 'completed']) {
    const res = await api('POST', `/api/sessions/${ids[key]}/end`, { token: tokenFor(PARENT, 'Parent') });
    assert.equal(res.status, 400, `${key}: ${res.text}`);
    assert.ok(!sessionOf(ids[key]).lessonEnded, `${key} records nothing`);
  }
  const missing = await api('POST', '/api/sessions/does-not-exist/end', { token: tokenFor(PARENT, 'Parent') });
  assert.equal(missing.status, 404, missing.text);
});

test('sign-off after an end still releases escrow exactly once', async () => {
  const parentEscrowBefore = walletOf(PARENT).escrow;

  const first = await api('POST', `/api/sessions/${ids.live}/departure/signoff`, {
    token: tokenFor(PARENT, 'Parent'),
    body: { rating: 5, feedback: 'Great lesson' },
  });
  assert.equal(first.status, 200, first.text);
  const s = sessionOf(ids.live);
  assert.equal(s.status, 'Completed');
  assert.equal(s.parentSignedOff, true);
  assert.equal(s.escrowReleased, true);
  assert.equal(walletOf(TEACHER).balance, PAYOUT, 'teacher credited the 85% share once');
  assert.equal(walletOf(PARENT).escrow, parentEscrowBefore - COST, 'escrow settled exactly once');

  const second = await api('POST', `/api/sessions/${ids.live}/departure/signoff`, {
    token: tokenFor(PARENT, 'Parent'),
    body: { rating: 5, feedback: 'Again' },
  });
  assert.equal(second.status, 200, second.text);
  assert.equal(walletOf(TEACHER).balance, PAYOUT, 'repeat sign-off credits nothing more');
  assert.equal(walletOf(PARENT).escrow, parentEscrowBefore - COST, 'repeat sign-off settles nothing more');
});
