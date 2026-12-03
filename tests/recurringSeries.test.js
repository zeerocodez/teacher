// Recurring term booking tests (Phase 4, Emmanuel's phase programme):
//  - a weekly series is expanded SERVER-SIDE from { startDate, time,
//    lessons } into ordinary sessions linked by a seriesId;
//  - creation is atomic: insufficient wallet for the TOTAL, or a slot
//    conflict on ANY occurrence, creates ZERO sessions and moves NO
//    money — and the conflict refusal names every clashing date;
//  - each session holds exactly rate × 1 in escrow; the series total
//    is rate × N; ONE invoice covers the series, exactly once;
//  - "accept all in series" confirms each pending lesson with the
//    existing per-session semantics; declining ONE lesson refunds
//    just that lesson and leaves the rest of the series untouched.
//
// Boots the real Express app against a throwaway data dir, same harness
// as tests/bookingIntegrity.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'recurring-series-test-key';
process.env.CRON_SECRET = 'recurring-series-cron-secret';

const { db } = await import('../server/db.js');
const {
  validateRecurrence, expandWeeklySeries, findAllSlotConflicts,
  SERIES_MIN_LESSONS, SERIES_MAX_LESSONS,
} = await import('../server/lib/recurringSeries.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `p4${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body, headers } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const PARENT = `${RUN}_parent`;
const PARENT_POOR = `${RUN}_parent_poor`;
const TEACHER_A = `${RUN}_teacher_a`;
const TEACHER_B = `${RUN}_teacher_b`;
const UNAPPROVED = `${RUN}_unapproved`;
const RATE = 500000; // ₦5,000 per lesson, minor units
const RICH = RATE * 40;

const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionsOf = (parentId, teacherId) => db.find('sessions', s => s.parentId === parentId && s.teacherId === teacherId);
const seriesBody = (teacherId, parentId, recurrence) => ({
  teacherId, teacherName: 'Teacher', parentId, studentName: 'Kid', recurrence,
});

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT, balance: RICH, escrow: 0 });

  await db.insert('users', { uid: PARENT_POOR, email: `${PARENT_POOR}@test.local`, displayName: 'Penny Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT_POOR, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  // Enough for 3 lessons, not for a 4-lesson series.
  await db.insert('wallets', { uid: PARENT_POOR, balance: RATE * 3, escrow: 0 });

  for (const [uid, name] of [[TEACHER_A, 'Ada Teacher'], [TEACHER_B, 'Bola Teacher']]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active' });
    await db.insert('teachers', { uid, name, status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'], timezone: 'Africa/Lagos' });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  }
  await db.insert('users', { uid: UNAPPROVED, email: `${UNAPPROVED}@test.local`, displayName: 'Una Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: UNAPPROVED, name: 'Una Teacher', status: 'pending_approval', verified: false, rate: RATE, subjects: ['Mathematics'] });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: recurrence maths ----------
test('unit: validateRecurrence enforces bounds and real dates', () => {
  assert.equal(SERIES_MIN_LESSONS, 4);
  assert.equal(SERIES_MAX_LESSONS, 16);
  assert.ok(validateRecurrence({ startDate: '2026-03-02', time: '9:00 AM', lessons: 4 }).startDate);
  assert.ok(validateRecurrence({ startDate: '2026-03-02', time: '9:00 AM', lessons: 16 }).startDate);
  assert.match(validateRecurrence({ startDate: '2026-03-02', time: '9:00 AM', lessons: 3 }).error, /4 to 16/);
  assert.match(validateRecurrence({ startDate: '2026-03-02', time: '9:00 AM', lessons: 17 }).error, /4 to 16/);
  assert.match(validateRecurrence({ startDate: '2026-03-02', time: '9:00 AM', lessons: 5.5 }).error, /4 to 16/);
  assert.ok(validateRecurrence({ startDate: '2026-02-30', time: '9:00 AM', lessons: 6 }).error, 'Feb 30 is not a real date');
  assert.ok(validateRecurrence({ startDate: '02/03/2026', time: '9:00 AM', lessons: 6 }).error, 'wrong format rejected');
  assert.ok(validateRecurrence({ startDate: '2026-03-02', time: '25:00', lessons: 6 }).error, 'bad time rejected');
  assert.ok(validateRecurrence(null).error);
  assert.ok(validateRecurrence({}).error);
});

test('unit: expandWeeklySeries steps 7 days in the teacher wall-clock pattern', () => {
  const slots = expandWeeklySeries({ startDate: '2026-01-26', time: '2:00 PM', lessons: 4 });
  assert.deepEqual(slots.map(s => s.dateString), ['2026-01-26', '2026-02-02', '2026-02-09', '2026-02-16'], 'crosses the month boundary');
  assert.ok(slots.every(s => s.time === '2:00 PM' && s.durationMinutes === 60));
  assert.equal(slots[0].day, 'Mon, Jan 26, 2026');
  assert.equal(slots[1].day, 'Mon, Feb 2, 2026');
});

test('unit: findAllSlotConflicts reports every clash, not just the first', () => {
  const existing = [
    { id: 'x1', teacherId: 't1', status: 'Scheduled', slot: { day: 'Mon, Mar 9, 2026', dateString: '2026-03-09', time: '10:00 AM' } },
    { id: 'x2', teacherId: 't1', status: 'Pending Confirmation', slot: { day: 'Mon, Mar 23, 2026', dateString: '2026-03-23', time: '10:00 AM' } },
    { id: 'x3', teacherId: 't1', status: 'Rejected', slot: { day: 'Mon, Mar 16, 2026', dateString: '2026-03-16', time: '10:00 AM' } },
  ];
  const slots = expandWeeklySeries({ startDate: '2026-03-02', time: '10:00 AM', lessons: 4 });
  const conflicts = findAllSlotConflicts(existing, 't1', slots);
  assert.equal(conflicts.length, 2, 'the rejected booking frees its slot; the other two clash');
  assert.deepEqual(conflicts.map(c => c.slot.dateString), ['2026-03-09', '2026-03-23']);
  assert.equal(findAllSlotConflicts(existing, 'someone_else', slots).length, 0);
});

// ---------- API: happy path ----------
let seriesIdA;
test('series booking creates N ordinary sessions, one escrow hold each, total = rate × N', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: seriesBody(TEACHER_A, PARENT, { startDate: '2026-03-02', time: '9:00 AM', lessons: 4 }),
  });
  assert.equal(res.status, 200, res.text);
  seriesIdA = res.json.seriesId;
  assert.ok(seriesIdA, 'response carries the seriesId');
  assert.equal(res.json.sessions.length, 4);

  const sessions = sessionsOf(PARENT, TEACHER_A);
  assert.equal(sessions.length, 4);
  assert.deepEqual(sessions.map(s => s.slot.dateString).sort(), ['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23']);
  for (const s of sessions) {
    assert.equal(s.seriesId, seriesIdA);
    assert.equal(s.seriesCount, 4);
    assert.equal(s.cost, RATE, 'each session escrows exactly one lesson at the teacher rate');
    assert.equal(s.status, 'Pending Confirmation');
    assert.equal(s.fundingSource, 'wallet');
    assert.equal(s.timezone, 'Africa/Lagos', "the teacher's stored timezone is stamped, as for manual bookings");
    assert.ok(s.arrivalPin, 'each lesson keeps its own arrival PIN');
  }
  assert.deepEqual(sessions.map(s => s.seriesIndex).sort(), [1, 2, 3, 4]);

  const w = walletOf(PARENT);
  assert.equal(w.balance, RICH - RATE * 4, 'wallet debited the series total once');
  assert.equal(w.escrow, RATE * 4, 'escrow holds the series total');
});

test('series booking issues ONE invoice covering the series total, exactly once', async () => {
  const sessions = sessionsOf(PARENT, TEACHER_A);
  const numbers = new Set(sessions.map(s => s.invoiceNumber));
  assert.equal(numbers.size, 1, 'every session of the series carries the same single invoice number');
  const [number] = [...numbers];
  assert.match(number, /^EV-INV-\d{8}-[0-9A-F]{8}$/);
  assert.ok(sessions.every(s => s.invoiceEmailSent === true));
  const total = sessions.reduce((sum, s) => sum + s.cost, 0);
  assert.equal(total, RATE * 4, 'the invoiced sessions sum to the series total');
});

// ---------- API: atomicity ----------
test('insufficient wallet for the TOTAL creates zero sessions and moves no money', async () => {
  const beforeWallet = { ...walletOf(PARENT_POOR) };
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_POOR, 'Parent'),
    body: seriesBody(TEACHER_A, PARENT_POOR, { startDate: '2026-05-04', time: '9:00 AM', lessons: 4 }),
  });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /Insufficient wallet balance for the full 4-lesson series/);
  assert.equal(sessionsOf(PARENT_POOR, TEACHER_A).length, 0, 'no sessions were created');
  const w = walletOf(PARENT_POOR);
  assert.equal(w.balance, beforeWallet.balance);
  assert.equal(w.escrow, beforeWallet.escrow);
});

test('a conflict on ANY occurrence refuses the whole series and names every clashing date', async () => {
  // Two single bookings already occupy occurrences 2 and 4 of the pattern.
  for (const dateString of ['2026-06-08', '2026-06-22']) {
    const single = await api('POST', '/api/sessions/book', {
      token: tokenFor(PARENT, 'Parent'),
      body: {
        teacherId: TEACHER_B, teacherName: 'Teacher', parentId: PARENT, studentName: 'Kid',
        slots: [{ day: 'Some Day', dateString, time: '10:00 AM' }],
      },
    });
    assert.equal(single.status, 200, single.text);
  }
  const balanceBefore = walletOf(PARENT).balance;
  const escrowBefore = walletOf(PARENT).escrow;

  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: seriesBody(TEACHER_B, PARENT, { startDate: '2026-06-01', time: '10:00 AM', lessons: 4 }),
  });
  assert.equal(res.status, 409, res.text);
  assert.match(res.json.error, /Jun 8, 2026/, 'first clashing date is named');
  assert.match(res.json.error, /Jun 22, 2026/, 'second clashing date is named');
  assert.match(res.json.error, /No lessons were booked/);

  const seriesSessions = db.find('sessions', s => s.parentId === PARENT && s.teacherId === TEACHER_B && s.seriesId);
  assert.equal(seriesSessions.length, 0, 'no part of the series was created');
  assert.equal(walletOf(PARENT).balance, balanceBefore, 'no money moved');
  assert.equal(walletOf(PARENT).escrow, escrowBefore);
});

test('series validation errors and the approval gate are inherited unchanged', async () => {
  const bad = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: seriesBody(TEACHER_A, PARENT, { startDate: '2026-03-02', time: '9:00 AM', lessons: 3 }),
  });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /4 to 16/);

  const unapproved = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: seriesBody(UNAPPROVED, PARENT, { startDate: '2026-03-02', time: '9:00 AM', lessons: 4 }),
  });
  assert.equal(unapproved.status, 403, 'an unapproved teacher cannot take a series');
  assert.equal(sessionsOf(PARENT, UNAPPROVED).length, 0);
});

// ---------- API: accept-all + per-session decline isolation ----------
test('accept-all confirms every pending lesson; a second accept-all is refused', async () => {
  const res = await api('POST', '/api/sessions/respond-series', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { seriesId: seriesIdA, action: 'Confirm' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.count, 4);
  assert.ok(sessionsOf(PARENT, TEACHER_A).every(s => s.status === 'Scheduled'));

  const again = await api('POST', '/api/sessions/respond-series', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { seriesId: seriesIdA, action: 'Confirm' },
  });
  assert.equal(again.status, 400, 'nothing left pending');

  const rejectAll = await api('POST', '/api/sessions/respond-series', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { seriesId: seriesIdA, action: 'Reject' },
  });
  assert.equal(rejectAll.status, 400, 'series-level reject does not exist — decline is per-lesson');
});

test('accept-all is the series teacher’s alone', async () => {
  const created = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: seriesBody(TEACHER_B, PARENT, { startDate: '2026-07-06', time: '2:00 PM', lessons: 4 }),
  });
  assert.equal(created.status, 200, created.text);
  const sid = created.json.seriesId;

  const stranger = await api('POST', '/api/sessions/respond-series', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { seriesId: sid, action: 'Confirm' },
  });
  assert.equal(stranger.status, 404, 'another teacher cannot see or confirm the series');

  const parentTry = await api('POST', '/api/sessions/respond-series', {
    token: tokenFor(PARENT, 'Parent'),
    body: { seriesId: sid, action: 'Confirm' },
  });
  assert.equal(parentTry.status, 403, 'parents cannot confirm bookings');
});

test('declining ONE lesson refunds just that lesson; the rest of the series is untouched', async () => {
  const created = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: seriesBody(TEACHER_B, PARENT, { startDate: '2026-08-03', time: '4:00 PM', lessons: 4 }),
  });
  assert.equal(created.status, 200, created.text);
  const sid = created.json.seriesId;
  const mine = db.find('sessions', s => s.seriesId === sid).sort((a, b) => a.seriesIndex - b.seriesIndex);
  assert.equal(mine.length, 4);

  const balanceAfterBooking = walletOf(PARENT).balance;
  const escrowAfterBooking = walletOf(PARENT).escrow;

  const declined = await api('POST', '/api/sessions/respond', {
    token: tokenFor(TEACHER_B, 'Teacher'),
    body: { sessionId: mine[1].id, action: 'Reject' },
  });
  assert.equal(declined.status, 200, declined.text);

  const after = db.find('sessions', s => s.seriesId === sid);
  const rejected = after.filter(s => s.status === 'Rejected');
  const pending = after.filter(s => s.status === 'Pending Confirmation');
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].id, mine[1].id);
  assert.equal(pending.length, 3, 'the other lessons stay booked and pending');

  const w = walletOf(PARENT);
  assert.equal(w.balance, balanceAfterBooking + RATE, 'exactly one lesson was refunded to balance');
  assert.equal(w.escrow, escrowAfterBooking - RATE, 'exactly one lesson left escrow');

  // And the teacher can still accept the remainder as a series.
  const acceptRest = await api('POST', '/api/sessions/respond-series', {
    token: tokenFor(TEACHER_B, 'Teacher'),
    body: { seriesId: sid, action: 'Confirm' },
  });
  assert.equal(acceptRest.status, 200, acceptRest.text);
  assert.equal(acceptRest.json.count, 3);
  assert.equal(db.find('sessions', s => s.seriesId === sid && s.status === 'Scheduled').length, 3);
});
