// Academy booking readiness tests — Part 2 of the curriculum
// integration (Emmanuel's rules, 1 Dec 2026):
//  - While the Academy is INACTIVE the booking gate is a strict
//    no-op on BOTH creation paths (wallet /api/sessions/book and the
//    Paystack checkout + webhook): an untrained teacher books exactly
//    as before. Production ships dark.
//  - Once ACTIVE, a teacher takes bookings only for lesson modes
//    they are Academy-ready for (Online track for online lessons,
//    Home track for home lessons; both include Core). The block is a
//    403 with code ACADEMY_READINESS_REQUIRED before any money moves;
//    on the webhook it follows the F-15 flag pattern instead (no
//    sessions, no escrow split, charge flagged for reconciliation).
//  - GRANDFATHERING: teachers approved before activation keep booking
//    for 60 days from activation; teachers approved at/after
//    activation get no window; a record with no approvedAt stamp is
//    treated as pre-activation. Approval time is the record's
//    `approvedAt` — stamped set-once by the admin approval endpoint
//    from this build (no decision timestamp existed before; updatedAt
//    changes on every mutation and cannot serve).
//  - The check runs at booking CREATION only: a booking created
//    while the gate was off can still be confirmed after activation.
//
// Boots the real Express app against a throwaway data dir, same
// harness as tests/bookingIntegrity.test.js. The gate reads its env
// per request, so each test sets ACADEMY_ACTIVE /
// ACADEMY_ACTIVATION_DATE explicitly.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'academy-readiness-test-key';
delete process.env.ACADEMY_ACTIVE;
delete process.env.ACADEMY_ACTIVATION_DATE;

const { db } = await import('../server/db.js');
const gate = await import('../server/lib/academyBookingGate.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `ar${Date.now().toString(36)}`;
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

const DAY = 24 * 3600 * 1000;
const isoDaysAgo = (n) => new Date(Date.now() - n * DAY).toISOString();
const ACTIVATION_RECENT = isoDaysAgo(10); // window still open (closes in 50 days)
const ACTIVATION_OLD = isoDaysAgo(61);    // window closed a day ago
const APPROVED_LONG_AGO = isoDaysAgo(90); // before either activation date
const APPROVED_RECENT = isoDaysAgo(2);    // after ACTIVATION_RECENT

const setGate = ({ active = false, activationDate = null } = {}) => {
  if (active) process.env.ACADEMY_ACTIVE = 'true';
  else delete process.env.ACADEMY_ACTIVE;
  if (activationDate) process.env.ACADEMY_ACTIVATION_DATE = activationDate;
  else delete process.env.ACADEMY_ACTIVATION_DATE;
};

const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const T_READY_BOTH = `${RUN}_ready_both`;
const T_READY_ONLINE = `${RUN}_ready_online`;
const T_DUAL_ONLINE_READY = `${RUN}_dual_online_ready`;
const T_NOT_READY = `${RUN}_not_ready`;
const T_HOME_NOT_READY = `${RUN}_home_not_ready`;
const T_GRANDFATHERED = `${RUN}_grandfathered`;
const T_WINDOW_CLOSED = `${RUN}_window_closed`;
const T_NO_STAMP = `${RUN}_no_stamp`;
const T_FRESH = `${RUN}_fresh`;
const RATE = 500000;

const CORE = [1, 2, 3, 4, 5, 9, 10, 11, 12];
const ONLINE = [...CORE, 6, 7];
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const slot = (dateString, time) => ({ day: 'Some Day', dateString, time });
const bookBody = (teacherId, slots) => ({ teacherId, teacherName: 'Teacher', parentId: PARENT, studentName: 'Kid', slots });
const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionsOf = (uid) => db.find('sessions', s => s.teacherId === uid);
const bookWallet = (teacherId, dateString) => api('POST', '/api/sessions/book', {
  token: tokenFor(PARENT, 'Parent'),
  body: bookBody(teacherId, [slot(dateString, '9:00 AM')]),
});

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT, balance: 100000000, escrow: 0 });

  const seedTeacher = async (uid, name, { lessonModes, approvedAt, status = 'verified', verified = true } = {}) => {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active' });
    await db.insert('teachers', {
      uid, name, status, verified, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'],
      ...(lessonModes ? { lessonModes } : {}),
      ...(approvedAt ? { approvedAt } : {}),
    });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  };
  const complete = async (uid, ids) => {
    for (const moduleId of ids) {
      await db.insert('academy_progress', { userId: uid, moduleId, status: 'Completed' });
    }
  };

  await seedTeacher(T_READY_BOTH, 'Ready Both', { lessonModes: ['online', 'home'], approvedAt: APPROVED_RECENT });
  await complete(T_READY_BOTH, ALL);
  await seedTeacher(T_READY_ONLINE, 'Ready Online', { lessonModes: ['online'], approvedAt: APPROVED_RECENT });
  await complete(T_READY_ONLINE, ONLINE);
  await seedTeacher(T_DUAL_ONLINE_READY, 'Dual Online Ready', { lessonModes: ['online', 'home'], approvedAt: APPROVED_RECENT });
  await complete(T_DUAL_ONLINE_READY, ONLINE); // online ready, home missing module 8
  await seedTeacher(T_NOT_READY, 'Not Ready', { lessonModes: ['online'], approvedAt: APPROVED_RECENT });
  await seedTeacher(T_HOME_NOT_READY, 'Home Not Ready', { lessonModes: ['home'], approvedAt: APPROVED_RECENT });
  await complete(T_HOME_NOT_READY, CORE); // home missing module 8
  await seedTeacher(T_GRANDFATHERED, 'Grand Fathered', { lessonModes: ['online'], approvedAt: APPROVED_LONG_AGO });
  await seedTeacher(T_WINDOW_CLOSED, 'Window Closed', { lessonModes: ['online'], approvedAt: APPROVED_LONG_AGO });
  await seedTeacher(T_NO_STAMP, 'No Stamp', { lessonModes: ['online'] }); // approved before approvedAt existed
  await seedTeacher(T_FRESH, 'Fresh Teacher', { status: 'pending_approval', verified: false });
});

after(async () => {
  setGate({});
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: the policy layer ----------
test('unit: env and record parsing is strict and forgiving in the right places', () => {
  assert.equal(gate.getAcademyActivationTime({ ACADEMY_ACTIVATION_DATE: '2026-12-01' }).toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(gate.getAcademyActivationTime({ ACADEMY_ACTIVATION_DATE: 'not a date' }), null);
  assert.equal(gate.getAcademyActivationTime({}), null);
  assert.equal(gate.getTeacherApprovalTime({ approvedAt: APPROVED_RECENT }).toISOString(), APPROVED_RECENT);
  assert.equal(gate.getTeacherApprovalTime({}), null);
  assert.equal(gate.getTeacherApprovalTime({ approvedAt: 'garbage' }), null);
  assert.deepEqual(gate.getTeacherLessonModes({}), ['online']);
  assert.deepEqual(gate.getTeacherLessonModes({ lessonModes: [] }), ['online']);
  assert.deepEqual(gate.getTeacherLessonModes({ lessonModes: ['home', 'online', 'home'] }), ['home', 'online']);
});

test('unit: the grandfather window matrix', () => {
  const env = { ACADEMY_ACTIVE: 'true', ACADEMY_ACTIVATION_DATE: '2026-12-01T00:00:00.000Z' };
  const before = { approvedAt: '2026-11-01T00:00:00.000Z' };
  assert.equal(gate.isWithinGrandfatherWindow(before, env, new Date('2026-12-15T00:00:00.000Z')), true, 'inside the 60 days');
  assert.equal(gate.isWithinGrandfatherWindow(before, env, new Date('2027-01-29T00:00:00.000Z')), true, 'last day of the window');
  assert.equal(gate.isWithinGrandfatherWindow(before, env, new Date('2027-02-15T00:00:00.000Z')), false, 'window closed');
  assert.equal(gate.isWithinGrandfatherWindow({ approvedAt: '2026-12-05T00:00:00.000Z' }, env, new Date('2026-12-15T00:00:00.000Z')), false, 'approved after activation: no window');
  assert.equal(gate.isWithinGrandfatherWindow({}, env, new Date('2026-12-15T00:00:00.000Z')), true, 'no stamp: pre-activation record');
  // Active with NO activation date: activation is "now", so a teacher
  // approved in the past is inside a window that started today.
  assert.equal(gate.isWithinGrandfatherWindow(before, { ACADEMY_ACTIVE: 'true' }, new Date('2026-12-15T00:00:00.000Z')), true);
});

test('unit: evaluateAcademyBooking — inactive no-op, per-mode readiness, grandfathering', () => {
  const records = (ids) => ids.map(moduleId => ({ moduleId, status: 'Completed' }));
  const activeEnv = { ACADEMY_ACTIVE: 'true', ACADEMY_ACTIVATION_DATE: ACTIVATION_RECENT };

  const inactive = gate.evaluateAcademyBooking({ teacher: { lessonModes: ['online'] }, progressRecords: [], env: {} });
  assert.equal(inactive.allowed, true);
  assert.equal(inactive.active, false);

  const ready = gate.evaluateAcademyBooking({ teacher: { lessonModes: ['online', 'home'], approvedAt: APPROVED_RECENT }, progressRecords: records(ALL), env: activeEnv });
  assert.equal(ready.allowed, true);

  const dual = gate.evaluateAcademyBooking({ teacher: { lessonModes: ['online', 'home'], approvedAt: APPROVED_RECENT }, progressRecords: records(ONLINE), env: activeEnv });
  assert.equal(dual.allowed, false);
  assert.equal(dual.code, 'ACADEMY_READINESS_REQUIRED');
  assert.deepEqual(dual.modes, ['home'], 'online is ready; only home blocks');
  assert.deepEqual(dual.missingModuleIds, [8]);
  assert.deepEqual(dual.missingTitles, ['Home Tutoring Professionalism']);
  assert.match(dual.message, /home lessons/);
  assert.doesNotMatch(dual.message, /module/i, 'the parent-facing message carries no internals');

  const grandfathered = gate.evaluateAcademyBooking({ teacher: { lessonModes: ['online'], approvedAt: APPROVED_LONG_AGO }, progressRecords: [], env: activeEnv });
  assert.equal(grandfathered.allowed, true);
  assert.equal(grandfathered.grandfathered, true);
});

// ---------- inactive: both creation paths untouched ----------
test('inactive: wallet booking for an untrained teacher succeeds exactly as before', async () => {
  setGate({});
  const res = await bookWallet(T_NOT_READY, '2026-04-01');
  assert.equal(res.status, 200, res.text);
  assert.equal(walletOf(PARENT).escrow, RATE);
});

test('inactive: Paystack checkout for an untrained teacher proceeds', async () => {
  setGate({});
  const res = await api('POST', '/api/payments/checkout', {
    token: tokenFor(PARENT, 'Parent'),
    body: {
      parentId: PARENT, paymentType: 'session_booking', teacherId: T_NOT_READY,
      slots: [slot('2026-04-02', '9:00 AM')], amount: RATE, currency: 'NGN', provider: 'paystack',
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.ok(res.json.checkoutUrl);
});

let inactiveCardSessionId;
test('inactive: Paystack webhook creates the session exactly as before', async () => {
  setGate({});
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      reference: `${RUN}_inactive_card`, status: 'success', parentId: PARENT,
      paymentType: 'session_booking', teacherId: T_NOT_READY, teacherName: 'Not Ready',
      studentName: 'Kid', amount: RATE,
      slots: [slot('2026-04-03', '2:00 PM')],
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);
  const session = db.findOne('sessions', s => s.teacherId === T_NOT_READY && s.slot.dateString === '2026-04-03');
  assert.ok(session);
  inactiveCardSessionId = session.id;
});

test('creation-only: a booking created while inactive can still be confirmed after activation', async () => {
  const pending = db.findOne('sessions', s => s.teacherId === T_NOT_READY && s.slot.dateString === '2026-04-01');
  assert.ok(pending);
  assert.equal(pending.status, 'Pending Confirmation');
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const res = await api('POST', '/api/sessions/respond', {
    token: tokenFor(T_NOT_READY, 'Teacher'),
    body: { sessionId: pending.id, action: 'Confirm' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(db.findOne('sessions', s => s.id === pending.id).status, 'Scheduled', 'never re-checked after creation');
  assert.ok(inactiveCardSessionId, 'the card booking from the inactive phase is likewise untouched');
});

// ---------- active: readiness enforced ----------
test('active + ready: bookings succeed on the wallet path', async () => {
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const both = await bookWallet(T_READY_BOTH, '2026-04-06');
  assert.equal(both.status, 200, both.text);
  const online = await bookWallet(T_READY_ONLINE, '2026-04-06');
  assert.equal(online.status, 200, online.text);
});

test('active + not ready: wallet booking is a coded 403 and moves no money', async () => {
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const escrowBefore = walletOf(PARENT).escrow;
  const countBefore = sessionsOf(T_NOT_READY).length;
  const res = await bookWallet(T_NOT_READY, '2026-04-07');
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'ACADEMY_READINESS_REQUIRED');
  assert.match(res.json.error, /Academy training required for online lessons/);
  assert.equal(sessionsOf(T_NOT_READY).length, countBefore, 'no session created');
  assert.equal(walletOf(PARENT).escrow, escrowBefore, 'no escrow locked');
});

test('active + per-mode: an online-ready teacher offering home lessons is blocked for home', async () => {
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const dual = await bookWallet(T_DUAL_ONLINE_READY, '2026-04-08');
  assert.equal(dual.status, 403, dual.text);
  assert.equal(dual.json.code, 'ACADEMY_READINESS_REQUIRED');
  assert.match(dual.json.error, /home lessons/);
  const homeOnly = await bookWallet(T_HOME_NOT_READY, '2026-04-08');
  assert.equal(homeOnly.status, 403, homeOnly.text);
  assert.match(homeOnly.json.error, /home lessons/);
});

test('active + grandfathered: approved before activation, inside the window — booking succeeds', async () => {
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const res = await bookWallet(T_GRANDFATHERED, '2026-04-09');
  assert.equal(res.status, 200, res.text);
});

test('active + window closed: approved before activation but past 60 days — booking blocked', async () => {
  setGate({ active: true, activationDate: ACTIVATION_OLD });
  const res = await bookWallet(T_WINDOW_CLOSED, '2026-04-10');
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'ACADEMY_READINESS_REQUIRED');
});

test('active + no approval stamp: a pre-stamp record is treated as pre-activation', async () => {
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const res = await bookWallet(T_NO_STAMP, '2026-04-11');
  assert.equal(res.status, 200, res.text);
});

test('active + not ready: Paystack checkout refuses before any charge', async () => {
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const res = await api('POST', '/api/payments/checkout', {
    token: tokenFor(PARENT, 'Parent'),
    body: {
      parentId: PARENT, paymentType: 'session_booking', teacherId: T_NOT_READY,
      slots: [slot('2026-04-12', '9:00 AM')], amount: RATE, currency: 'NGN', provider: 'paystack',
    },
  });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'ACADEMY_READINESS_REQUIRED');
});

test('active + not ready: Paystack webhook flags the charge and creates nothing', async () => {
  setGate({ active: true, activationDate: ACTIVATION_RECENT });
  const escrowBefore = walletOf(T_NOT_READY).escrow;
  const countBefore = sessionsOf(T_NOT_READY).length;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      reference: `${RUN}_active_card`, status: 'success', parentId: PARENT,
      paymentType: 'session_booking', teacherId: T_NOT_READY, teacherName: 'Not Ready',
      studentName: 'Kid', amount: RATE,
      slots: [slot('2026-04-13', '2:00 PM')],
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.flagged, true);
  assert.equal(sessionsOf(T_NOT_READY).length, countBefore, 'no session created');
  assert.equal(walletOf(T_NOT_READY).escrow, escrowBefore, 'no escrow split');
  const flagged = db.findOne('transactions', t => t.paymentReference === `${RUN}_active_card`);
  assert.equal(flagged.status, 'flagged_academy_readiness');
});

// ---------- approvedAt stamping ----------
test('approval stamps approvedAt once; re-approval never moves the anchor', async () => {
  const beforeRec = db.findOne('teachers', t => t.uid === T_FRESH);
  assert.equal(beforeRec.approvedAt, undefined);
  const first = await api('POST', '/api/admin/applications/respond', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { teacherUid: T_FRESH, action: 'ApproveGradeB' },
  });
  assert.equal(first.status, 200, first.text);
  const stamped = db.findOne('teachers', t => t.uid === T_FRESH).approvedAt;
  assert.ok(typeof stamped === 'string' && !Number.isNaN(new Date(stamped).getTime()), 'a parseable approval stamp');
  const second = await api('POST', '/api/admin/applications/respond', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { teacherUid: T_FRESH, action: 'ApproveGradeA' },
  });
  assert.equal(second.status, 200, second.text);
  assert.equal(db.findOne('teachers', t => t.uid === T_FRESH).approvedAt, stamped, 'the first-approval anchor is set-once');
});
