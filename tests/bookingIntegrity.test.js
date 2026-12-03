// Booking integrity tests (Emmanuel's rules, 1 Dec 2026):
//  - no overbooking: a filled 60-minute slot cannot be booked again, on
//    EITHER creation path (wallet booking, Paystack checkout + webhook);
//  - every lesson is exactly 60 minutes — client durations are rejected;
//  - multiple bookings are allowed (distinct slots/teachers/days);
//  - a teacher accepts or declines each booking; decline (or 24h of
//    silence) refunds the parent IN FULL and frees the slot;
//  - regressions: self-booking stays 400, unapproved teachers stay 403.
//
// Boots the real Express app against a throwaway data dir, same harness
// as tests/sameAccount.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'booking-integrity-test-key';
process.env.CRON_SECRET = 'booking-integrity-cron-secret';

const { db } = await import('../server/db.js');
const {
  parseSlotTimeToMinutes, slotsOverlap, slotDurationError, findSlotConflict, isActiveBookingStatus,
} = await import('../server/lib/security.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `bi${Date.now().toString(36)}`;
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
const PARENT2 = `${RUN}_parent2`;
const TEACHER_A = `${RUN}_teacher_a`;
const TEACHER_B = `${RUN}_teacher_b`;
const UNAPPROVED = `${RUN}_unapproved`;
const RATE = 500000;
const slot = (dateString, time, extra = {}) => ({ day: 'Some Day', dateString, time, ...extra });
const bookBody = (teacherId, parentId, slots) => ({
  teacherId, teacherName: 'Teacher', parentId, studentName: 'Kid', slots,
});
const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, name] of [[PARENT, 'Pat Parent'], [PARENT2, 'Paul Parent']]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Parent', status: 'active' });
    await db.insert('parents', { uid, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
    await db.insert('wallets', { uid, balance: 10000000, escrow: 0 });
  }
  for (const [uid, name] of [[TEACHER_A, 'Ada Teacher'], [TEACHER_B, 'Bola Teacher']]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active' });
    await db.insert('teachers', { uid, name, status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'] });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  }
  await db.insert('users', { uid: UNAPPROVED, email: `${UNAPPROVED}@test.local`, displayName: 'Una Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: UNAPPROVED, name: 'Una Teacher', status: 'pending_approval', verified: false, rate: RATE, subjects: ['Mathematics'] });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: slot helpers ----------
test('unit: time parsing and the overlap matrix', () => {
  assert.equal(parseSlotTimeToMinutes('9:00 AM'), 540);
  assert.equal(parseSlotTimeToMinutes('12:00 PM'), 720);
  assert.equal(parseSlotTimeToMinutes('12:00 AM'), 0);
  assert.equal(parseSlotTimeToMinutes('14:00'), 840);
  assert.equal(parseSlotTimeToMinutes('not a time'), null);

  const d = '2026-03-02';
  assert.equal(slotsOverlap(slot(d, '9:00 AM'), slot(d, '9:00 AM')), true, 'same slot');
  assert.equal(slotsOverlap(slot(d, '9:00 AM'), slot(d, '9:30 AM')), true, 'partial overlap after');
  assert.equal(slotsOverlap(slot(d, '9:00 AM'), slot(d, '8:30 AM')), true, 'partial overlap before');
  assert.equal(slotsOverlap(slot(d, '9:00 AM'), slot(d, '10:00 AM')), false, 'back-to-back after is allowed');
  assert.equal(slotsOverlap(slot(d, '9:00 AM'), slot(d, '8:00 AM')), false, 'back-to-back before is allowed');
  assert.equal(slotsOverlap(slot(d, '9:00 AM'), slot('2026-03-03', '9:00 AM')), false, 'different day');
});

test('unit: duration validation and conflict statuses', () => {
  assert.equal(slotDurationError(slot('2026-03-02', '9:00 AM')), null);
  assert.equal(slotDurationError(slot('2026-03-02', '9:00 AM', { durationMinutes: 60 })), null);
  assert.match(slotDurationError(slot('2026-03-02', '9:00 AM', { durationMinutes: 120 })), /60 minutes/);
  assert.match(slotDurationError(slot('2026-03-02', '9:00 AM', { endTime: '11:00 AM' })), /60 minutes/);
  assert.equal(slotDurationError(slot('2026-03-02', '9:00 AM', { endTime: '10:00 AM' })), null);

  assert.equal(isActiveBookingStatus('Pending Confirmation'), true);
  assert.equal(isActiveBookingStatus('Scheduled'), true);
  assert.equal(isActiveBookingStatus('Rejected'), false);
  assert.equal(isActiveBookingStatus('Expired'), false);
  assert.equal(isActiveBookingStatus('Cancelled'), false);
  assert.equal(isActiveBookingStatus('SomeFutureStatus'), true, 'unknown statuses fail closed');

  const existing = [{ id: 's1', teacherId: 't1', status: 'Rejected', slot: slot('2026-03-02', '9:00 AM') }];
  assert.equal(findSlotConflict(existing, 't1', [slot('2026-03-02', '9:00 AM')]), null, 'rejected frees the slot');
  existing[0].status = 'Scheduled';
  assert.ok(findSlotConflict(existing, 't1', [slot('2026-03-02', '9:00 AM')]), 'scheduled blocks');
  assert.ok(findSlotConflict([], 't1', [slot('2026-03-02', '9:00 AM'), slot('2026-03-02', '9:00 AM')])?.duplicate, 'intra-request duplicate');
});

// ---------- wallet path ----------
let firstBookingId;
test('wallet: first booking succeeds as a 60-minute pending booking', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(TEACHER_A, PARENT, [slot('2026-03-02', '9:00 AM')]),
  });
  assert.equal(res.status, 200, res.text);
  const session = db.findOne('sessions', s => s.teacherId === TEACHER_A && s.parentId === PARENT);
  assert.ok(session);
  firstBookingId = session.id;
  assert.equal(session.status, 'Pending Confirmation');
  assert.equal(session.durationMinutes, 60);
  assert.equal(session.fundingSource, 'wallet');
  assert.equal(walletOf(PARENT).escrow, RATE);
});

test('wallet: the same slot cannot be booked again — by anyone', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT2, 'Parent'),
    body: bookBody(TEACHER_A, PARENT2, [slot('2026-03-02', '9:00 AM')]),
  });
  assert.equal(res.status, 409, res.text);
  assert.match(res.json.error, /just booked/);
  assert.equal(walletOf(PARENT2).escrow, 0, 'no escrow locked for the rejected booking');
});

test('wallet: partial overlaps are rejected, back-to-back slots are allowed', async () => {
  for (const time of ['9:30 AM', '8:30 AM']) {
    const res = await api('POST', '/api/sessions/book', {
      token: tokenFor(PARENT2, 'Parent'),
      body: bookBody(TEACHER_A, PARENT2, [slot('2026-03-02', time)]),
    });
    assert.equal(res.status, 409, `${time} should conflict: ${res.text}`);
  }
  for (const time of ['10:00 AM', '8:00 AM']) {
    const res = await api('POST', '/api/sessions/book', {
      token: tokenFor(PARENT2, 'Parent'),
      body: bookBody(TEACHER_A, PARENT2, [slot('2026-03-02', time)]),
    });
    assert.equal(res.status, 200, `${time} should be free: ${res.text}`);
  }
});

test('wallet: another teacher at the same time, and more bookings on other days, are allowed', async () => {
  const other = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(TEACHER_B, PARENT, [slot('2026-03-02', '9:00 AM')]),
  });
  assert.equal(other.status, 200, other.text);
  const anotherDay = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(TEACHER_A, PARENT, [slot('2026-03-09', '9:00 AM'), slot('2026-03-09', '11:00 AM')]),
  });
  assert.equal(anotherDay.status, 200, anotherDay.text);
  assert.equal(anotherDay.json.sessions.length, 2, 'multi-slot booking in one request');
});

test('wallet: duplicate slot inside one request, and non-60-minute durations, are rejected', async () => {
  const dup = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(TEACHER_A, PARENT, [slot('2026-03-16', '9:00 AM'), slot('2026-03-16', '9:00 AM')]),
  });
  assert.equal(dup.status, 409, dup.text);
  const long = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(TEACHER_A, PARENT, [slot('2026-03-16', '2:00 PM', { durationMinutes: 120 })]),
  });
  assert.equal(long.status, 400, long.text);
  assert.match(long.json.error, /60 minutes/);
});

test('regressions: self-booking stays 400 and unapproved teachers stay 403', async () => {
  const self = await api('POST', '/api/sessions/book', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: bookBody(TEACHER_A, TEACHER_A, [slot('2026-03-17', '9:00 AM')]),
  });
  assert.equal(self.status, 400, self.text);
  assert.match(self.json.error, /yourself/);
  const unapproved = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(UNAPPROVED, PARENT, [slot('2026-03-17', '9:00 AM')]),
  });
  assert.equal(unapproved.status, 403, unapproved.text);
});

// ---------- accept / decline ----------
test('decline: full refund to the parent wallet, slot freed immediately', async () => {
  const balanceBefore = walletOf(PARENT).balance;
  const escrowBefore = walletOf(PARENT).escrow;
  const res = await api('POST', '/api/sessions/respond', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { sessionId: firstBookingId, action: 'Reject' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(db.findOne('sessions', s => s.id === firstBookingId).status, 'Rejected');
  assert.equal(walletOf(PARENT).balance, balanceBefore + RATE, 'full cost back — no commission kept');
  assert.equal(walletOf(PARENT).escrow, escrowBefore - RATE);
  const notif = db.findOne('notifications', n => n.userId === PARENT && n.type === 'booking_rejected');
  assert.ok(notif, 'parent notified of the decline');

  const rebook = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT2, 'Parent'),
    body: bookBody(TEACHER_A, PARENT2, [slot('2026-03-02', '9:00 AM')]),
  });
  assert.equal(rebook.status, 200, `declined slot must be rebookable: ${rebook.text}`);
});

test('accept: confirms the booking, and a second response is refused', async () => {
  const pending = db.findOne('sessions', s => s.teacherId === TEACHER_A && s.status === 'Pending Confirmation' && s.slot.time === '10:00 AM');
  assert.ok(pending);
  const res = await api('POST', '/api/sessions/respond', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { sessionId: pending.id, action: 'Confirm' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(db.findOne('sessions', s => s.id === pending.id).status, 'Scheduled');
  const again = await api('POST', '/api/sessions/respond', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { sessionId: pending.id, action: 'Reject' },
  });
  assert.equal(again.status, 400, 'an answered booking cannot be answered (or refunded) twice');
});

// ---------- Paystack paths ----------
// Wallet-only booking (Emmanuel, 3 Dec 2026): checkout refuses EVERY
// session_booking before any charge — the filled-slot 409 this test
// used to pin is subsumed (no booking charge can be initialized at
// all). Slot integrity for actual bookings is pinned on the wallet
// path and at webhook fulfilment in this file and hardening2.
test('checkout: session_booking is refused wallet-only before any charge', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: tokenFor(PARENT, 'Parent'),
    body: {
      parentId: PARENT, paymentType: 'session_booking', teacherId: TEACHER_A,
      slots: [slot('2026-03-02', '10:00 AM')], amount: RATE, currency: 'NGN', provider: 'paystack',
    },
  });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
});

let cardSessionId;
test('webhook: card booking lands in Pending Confirmation with the escrow split intact', async () => {
  const teacherEscrowBefore = walletOf(TEACHER_B).escrow;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      reference: `${RUN}_card_ref_1`, status: 'success', parentId: PARENT2,
      paymentType: 'session_booking', teacherId: TEACHER_B, teacherName: 'Bola Teacher',
      studentName: 'Kid', amount: RATE,
      slots: [slot('2026-03-04', '2:00 PM')],
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);
  const session = db.findOne('sessions', s => s.teacherId === TEACHER_B && s.slot.dateString === '2026-03-04');
  assert.ok(session);
  cardSessionId = session.id;
  assert.equal(session.status, 'Pending Confirmation', 'card bookings now await teacher confirmation');
  assert.equal(session.fundingSource, 'card');
  assert.equal(session.durationMinutes, 60);
  assert.equal(walletOf(TEACHER_B).escrow, teacherEscrowBefore + 425000, '85% payout share held in teacher escrow');
});

test('webhook: a second payment for the same slot is flagged, creates nothing, moves nothing', async () => {
  const teacherEscrowBefore = walletOf(TEACHER_B).escrow;
  const sessionsBefore = db.find('sessions', s => s.teacherId === TEACHER_B && s.slot.dateString === '2026-03-04').length;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      reference: `${RUN}_card_ref_2`, status: 'success', parentId: PARENT,
      paymentType: 'session_booking', teacherId: TEACHER_B, teacherName: 'Bola Teacher',
      studentName: 'Kid', amount: RATE,
      slots: [slot('2026-03-04', '2:00 PM')],
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.flagged, true);
  assert.equal(db.find('sessions', s => s.teacherId === TEACHER_B && s.slot.dateString === '2026-03-04').length, sessionsBefore);
  assert.equal(walletOf(TEACHER_B).escrow, teacherEscrowBefore);
  const flagged = db.findOne('transactions', t => t.paymentReference === `${RUN}_card_ref_2`);
  assert.equal(flagged.status, 'flagged_slot_conflict');
});

test('decline of a card booking: parent credited in full, teacher escrow reversed, slot freed', async () => {
  const parentBalanceBefore = walletOf(PARENT2).balance;
  const teacherEscrowBefore = walletOf(TEACHER_B).escrow;
  const res = await api('POST', '/api/sessions/respond', {
    token: tokenFor(TEACHER_B, 'Teacher'),
    body: { sessionId: cardSessionId, action: 'Reject' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(db.findOne('sessions', s => s.id === cardSessionId).status, 'Rejected');
  assert.equal(walletOf(PARENT2).balance, parentBalanceBefore + RATE, 'full cost credited back');
  assert.equal(walletOf(TEACHER_B).escrow, teacherEscrowBefore - 425000, 'payout share reversed out of teacher escrow');

  const rebook = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(TEACHER_B, PARENT, [slot('2026-03-04', '2:00 PM')]),
  });
  assert.equal(rebook.status, 200, `declined card slot must be rebookable: ${rebook.text}`);
});

// ---------- expiry ----------
test('expiry: an unanswered booking older than 24h is refunded in full by the daily cron', async () => {
  const booked = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: bookBody(TEACHER_A, PARENT, [slot('2026-03-05', '9:00 AM')]),
  });
  assert.equal(booked.status, 200, booked.text);
  const session = db.findOne('sessions', s => s.teacherId === TEACHER_A && s.slot.dateString === '2026-03-05');
  await db.update('sessions', session.id, { createdAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString() });

  const balanceBefore = walletOf(PARENT).balance;
  const escrowBefore = walletOf(PARENT).escrow;
  const res = await api('POST', '/api/cron/escrow-release', { headers: { 'x-cron-secret': 'booking-integrity-cron-secret' } });
  assert.equal(res.status, 200, res.text);
  assert.ok(res.json.bookingExpiry.expiredCount >= 1, 'the stale booking was swept');
  assert.equal(db.findOne('sessions', s => s.id === session.id).status, 'Expired');
  assert.equal(walletOf(PARENT).balance, balanceBefore + RATE);
  assert.equal(walletOf(PARENT).escrow, escrowBefore - RATE);
  const notif = db.findOne('notifications', n => n.userId === PARENT && n.type === 'booking_expired');
  assert.ok(notif, 'parent notified of the expiry refund');

  const rebook = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT2, 'Parent'),
    body: bookBody(TEACHER_A, PARENT2, [slot('2026-03-05', '9:00 AM')]),
  });
  assert.equal(rebook.status, 200, `expired slot must be rebookable: ${rebook.text}`);
});
