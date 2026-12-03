// Academy booking freedom tests — the booking gate REMOVAL
// (Emmanuel, 2 Dec 2026: "remove the grandfather window. let everyone
// be available for booking, both old and new teachers").
//
// History: Part 2 of the curriculum integration (1 Dec 2026) gated
// booking creation on Academy readiness — wallet /api/sessions/book
// and the Paystack checkout refused with 403 ACADEMY_READINESS_REQUIRED,
// the Paystack webhook flagged charges `flagged_academy_readiness`,
// and teachers approved before activation got a 60-day grandfather
// window keyed off ACADEMY_ACTIVATION_DATE + the record's approvedAt.
// Emmanuel removed the whole policy on 2 Dec 2026. These tests pin
// the NEW behaviour:
//
//  - Every APPROVED teacher is bookable on BOTH creation paths,
//    whatever their Academy progress (including zero), whatever their
//    approval date, and whether or not the Academy is active — even
//    under the exact env configuration that blocked hardest under
//    the old rules (active + activation 61 days ago, so every
//    grandfather window had closed).
//  - The Paystack webhook creates the session and splits escrow
//    normally and NEVER writes a flagged_academy_readiness charge.
//  - The gate module itself is gone, so the block cannot silently
//    return.
//  - What did NOT change: Academy readiness computation and
//    certification (lib/academy.js + the status payload) behave
//    exactly as before — readiness now only informs certification
//    progress and the Grade A criterion; the F-15 approval gate
//    still refuses bookings for unapproved teachers; the set-once
//    approvedAt approval stamp is still written.
//
// Boots the real Express app against a throwaway data dir, same
// harness as tests/bookingIntegrity.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'academy-booking-freedom-test-key';
delete process.env.ACADEMY_ACTIVE;
delete process.env.ACADEMY_ACTIVATION_DATE;

const { db } = await import('../server/db.js');
const academy = await import('../server/lib/academy.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `abf${Date.now().toString(36)}`;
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
// The harshest configuration under the old rules: Academy active with
// activation 61 days ago (every grandfather window closed) — teachers
// approved after it got no window at all. Nothing may read these for
// a booking decision any more; they are set to prove exactly that.
const ACTIVATION_OLD = isoDaysAgo(61);
const APPROVED_LONG_AGO = isoDaysAgo(90); // before activation
const APPROVED_RECENT = isoDaysAgo(2);    // after activation

const setAcademyActive = () => {
  process.env.ACADEMY_ACTIVE = 'true';
  process.env.ACADEMY_ACTIVATION_DATE = ACTIVATION_OLD;
};
const setAcademyInactive = () => {
  delete process.env.ACADEMY_ACTIVE;
  delete process.env.ACADEMY_ACTIVATION_DATE;
};

const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const T_NO_PROGRESS = `${RUN}_no_progress`;       // zero Academy progress, approved after activation
const T_OLD_APPROVED = `${RUN}_old_approved`;     // zero progress, approved before activation (old window closed)
const T_DUAL_PARTIAL = `${RUN}_dual_partial`;     // dual-mode, Online track complete, Home missing module 8
const T_CERTIFIED = `${RUN}_certified`;           // all 12 modules complete
const T_PENDING = `${RUN}_pending`;               // never approved (F-15 must still refuse)
const T_FRESH = `${RUN}_fresh`;                   // for the approvedAt stamping test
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
const checkout = (teacherId, dateString) => api('POST', '/api/payments/checkout', {
  token: tokenFor(PARENT, 'Parent'),
  body: {
    parentId: PARENT, paymentType: 'session_booking', teacherId,
    slots: [slot(dateString, '9:00 AM')], amount: RATE, currency: 'NGN', provider: 'paystack',
  },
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

  await seedTeacher(T_NO_PROGRESS, 'No Progress', { lessonModes: ['online'], approvedAt: APPROVED_RECENT });
  await seedTeacher(T_OLD_APPROVED, 'Old Approved', { lessonModes: ['online'], approvedAt: APPROVED_LONG_AGO });
  await seedTeacher(T_DUAL_PARTIAL, 'Dual Partial', { lessonModes: ['online', 'home'], approvedAt: APPROVED_RECENT });
  await complete(T_DUAL_PARTIAL, ONLINE); // online track complete; home missing module 8
  await seedTeacher(T_CERTIFIED, 'Certified', { lessonModes: ['online', 'home'], approvedAt: APPROVED_RECENT });
  await complete(T_CERTIFIED, ALL);
  await seedTeacher(T_PENDING, 'Pending', { status: 'pending_approval', verified: false });
  await seedTeacher(T_FRESH, 'Fresh Teacher', { status: 'pending_approval', verified: false });
});

after(async () => {
  setAcademyInactive();
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: the gate is gone; readiness computation is not ----------
test('unit: the booking gate module no longer exists', async () => {
  await assert.rejects(
    import('../server/lib/academyBookingGate.js'),
    /Cannot find module|ERR_MODULE_NOT_FOUND/,
    'academyBookingGate.js was deleted with the gate — reintroducing it must fail this test on purpose',
  );
});

test('unit: getAcademyReadiness computation is unchanged (certification input)', () => {
  const records = (ids) => ids.map(moduleId => ({ moduleId, status: 'Completed' }));
  const none = academy.getAcademyReadiness([]);
  assert.equal(none.core.complete, false);
  assert.equal(none.online.complete, false);
  assert.equal(none.home.complete, false);
  assert.equal(none.certified, false);

  const onlineOnly = academy.getAcademyReadiness(records(ONLINE));
  assert.equal(onlineOnly.core.complete, true);
  assert.equal(onlineOnly.online.complete, true);
  assert.deepEqual(onlineOnly.home.missing, [8]);
  assert.equal(onlineOnly.certified, false);

  const all = academy.getAcademyReadiness(records(ALL));
  assert.equal(all.certified, true);
  assert.equal(all.home.complete, true);
  assert.equal(academy.isAcademyCertified(records(ALL)), true);
  assert.equal(academy.isAcademyCertified(records(ONLINE)), false);
});

// ---------- wallet path: bookable in every configuration ----------
test('inactive: wallet booking for a zero-progress teacher succeeds (pre-gate behaviour preserved)', async () => {
  setAcademyInactive();
  const escrowBefore = walletOf(PARENT).escrow;
  const res = await bookWallet(T_NO_PROGRESS, '2026-05-01');
  assert.equal(res.status, 200, res.text);
  assert.equal(walletOf(PARENT).escrow, escrowBefore + RATE);
});

test('active + zero progress + approved after activation: wallet booking succeeds', async () => {
  setAcademyActive();
  const escrowBefore = walletOf(PARENT).escrow;
  const countBefore = sessionsOf(T_NO_PROGRESS).length;
  const res = await bookWallet(T_NO_PROGRESS, '2026-05-02');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.code, undefined, 'no readiness code on a successful booking');
  assert.equal(sessionsOf(T_NO_PROGRESS).length, countBefore + 1, 'session created');
  assert.equal(walletOf(PARENT).escrow, escrowBefore + RATE, 'escrow locked exactly as for any teacher');
});

test('active + approved before activation + old window long closed: wallet booking succeeds', async () => {
  setAcademyActive();
  const res = await bookWallet(T_OLD_APPROVED, '2026-05-03');
  assert.equal(res.status, 200, res.text);
});

test('active + dual-mode teacher whose Home track is incomplete: wallet booking succeeds', async () => {
  setAcademyActive();
  const res = await bookWallet(T_DUAL_PARTIAL, '2026-05-04');
  assert.equal(res.status, 200, res.text);
});

test('active: a booking created now can be confirmed by the teacher (respond flow untouched)', async () => {
  setAcademyActive();
  const session = db.findOne('sessions', s => s.teacherId === T_NO_PROGRESS && s.slot.dateString === '2026-05-02');
  assert.ok(session);
  assert.equal(session.status, 'Pending Confirmation');
  const res = await api('POST', '/api/sessions/respond', {
    token: tokenFor(T_NO_PROGRESS, 'Teacher'),
    body: { sessionId: session.id, action: 'Confirm' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(db.findOne('sessions', s => s.id === session.id).status, 'Scheduled');
});

// ---------- Paystack path: the webhook never flags readiness ----------
// Wallet-only booking (Emmanuel, 3 Dec 2026): /payments/checkout no
// longer initializes session_booking charges for ANY teacher, so the
// old "checkout proceeds" assertion is replaced by the refusal. The
// readiness-is-not-a-condition property this section pins is proven
// where bookings actually happen now: the wallet path above and the
// webhook fulfilment test below.
test('active + zero progress: booking checkout is refused wallet-only (no charge initialized)', async () => {
  setAcademyActive();
  const res = await checkout(T_NO_PROGRESS, '2026-05-05');
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
});

test('active + zero progress: Paystack webhook creates the session, splits escrow, flags nothing', async () => {
  setAcademyActive();
  const escrowBefore = walletOf(T_NO_PROGRESS).escrow;
  const countBefore = sessionsOf(T_NO_PROGRESS).length;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      reference: `${RUN}_card`, status: 'success', parentId: PARENT,
      paymentType: 'session_booking', teacherId: T_NO_PROGRESS, teacherName: 'No Progress',
      studentName: 'Kid', amount: RATE,
      slots: [slot('2026-05-06', '2:00 PM')],
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);
  assert.equal(res.json.flagged, undefined, 'no flag of any kind for Academy progress');
  assert.equal(sessionsOf(T_NO_PROGRESS).length, countBefore + 1, 'session created');
  const payout = RATE - Math.round(RATE * 0.15);
  assert.equal(walletOf(T_NO_PROGRESS).escrow, escrowBefore + payout, 'teacher escrow credited with the normal payout');
  const txns = db.find('transactions', t => t.paymentReference === `${RUN}_card`);
  assert.equal(txns.filter(t => t.status === 'flagged_academy_readiness').length, 0, 'no flagged_academy_readiness charge is ever written');
});

// ---------- status payload: readiness + certification unchanged ----------
test('status payload still reports readiness tracks and certification (informational only)', async () => {
  setAcademyActive();
  const partial = await api('GET', `/api/academy/status/${T_DUAL_PARTIAL}`, { token: tokenFor(T_DUAL_PARTIAL, 'Teacher') });
  assert.equal(partial.status, 200, partial.text);
  assert.equal(partial.json.readiness.online.complete, true);
  assert.deepEqual(partial.json.readiness.home.missing, [8]);
  assert.equal(partial.json.certified, false);

  const certified = await api('GET', `/api/academy/status/${T_CERTIFIED}`, { token: tokenFor(T_CERTIFIED, 'Teacher') });
  assert.equal(certified.status, 200, certified.text);
  assert.equal(certified.json.readiness.certified, true);
  assert.equal(certified.json.certified, true);
});

// ---------- approval (F-15) is still a booking condition ----------
test('active: an UNAPPROVED teacher is still refused — Academy freedom is not approval freedom', async () => {
  setAcademyActive();
  const escrowBefore = walletOf(PARENT).escrow;
  const res = await bookWallet(T_PENDING, '2026-05-07');
  assert.equal(res.status, 403, res.text);
  assert.match(res.json.error, /not currently approved for bookings/);
  assert.equal(walletOf(PARENT).escrow, escrowBefore, 'no escrow locked');
});

// ---------- approvedAt stamping (kept as the approval-moment record) ----------
test('approval still stamps approvedAt once; re-approval never moves the anchor', async () => {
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
