// Academy enrolment payment tests — CARD paths (Emmanuel, 2 Dec 2026).
//
// Contract under test (the mock POST /api/academy/enroll is DELETED —
// enrolment is granted only against a verified payment record):
//   - POST /api/academy/enroll/checkout initializes a REAL Paystack
//     charge for exactly ₦50,000 (5,000,000 kobo) under a server-side
//     reference locked into an academy_payments record BEFORE money
//     moves; metadata attributes the payment to the teacher
//     (paymentType 'academy_enrollment' + teacherId + parentId).
//   - Enrolment is granted ONLY by the shared charge path once the
//     charge is verified — webhook (signature-verified) or the
//     teacher's server-to-server verify call — exactly once per
//     reference; replays are 'already_processed' and write nothing.
//   - A failed/abandoned payment grants nothing.
//   - Grandfathering: teachers who already have Academy access (the
//     enrolled flag, or any module progress) are never charged and
//     their state is untouched.
//   - Production honesty guard: a test/mock Paystack key in production
//     BLOCKS the payment (503) — it is never simulated.
//   - A verified charge whose amount does not match the record's card
//     leg is flagged (flagged_amount_mismatch), never enrolled.
//   - The confirmation email (template 'academy_enrollment',
//     snake_case contract) fires with the payment method noted.
//   - Copy pins (Emmanuel's pricing model, stated 2 Dec: "register as
//     a tutor FREE. BUT GETTING CERTIFIED IS N50,000"): no Academy
//     surface may imply registration is paid; the payment screens
//     frame the ₦50,000 as the CERTIFICATION price.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'academy-pay-test-secret';
process.env.DB_ENCRYPTION_KEY = 'academy-pay-test-key';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_academy';
process.env.ACADEMY_ACTIVE = 'true';
delete process.env.PAYSTACK_WEBHOOK_SECRET;
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { readSentEmails } = await import('../server/services/email.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `acp${Date.now().toString(36)}`;
const PRICE = 5_000_000;
const tokenFor = (uid, email) => jwt.sign({ uid, role: 'Teacher', email }, SECRET, { expiresIn: '1h' });

// ── Paystack stub ──────────────────────────────────────────────────────
const realFetch = global.fetch;
const initializeCalls = [];
const initByReference = new Map();
const verifyOverrides = new Map();
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('api.paystack.co/transaction/initialize')) {
    const body = JSON.parse(opts.body || '{}');
    initializeCalls.push(body);
    initByReference.set(body.reference, body);
    return {
      ok: true, status: 200,
      json: async () => ({ status: true, data: { authorization_url: 'https://checkout.paystack.test/academy', reference: body.reference } }),
      text: async () => '',
    };
  }
  if (u.includes('api.paystack.co/transaction/verify/')) {
    const ref = decodeURIComponent(u.split('/transaction/verify/')[1]);
    const init = initByReference.get(ref);
    const override = verifyOverrides.get(ref) || {};
    return {
      ok: true, status: 200,
      json: async () => ({
        status: true,
        data: {
          status: override.status || 'success',
          reference: ref,
          amount: override.amount ?? (init ? init.amount : 0),
          currency: 'NGN',
          customer: { email: init ? init.email : 'nobody@test.local' },
          metadata: init ? init.metadata : {},
          authorization: { channel: 'card' },
        },
      }),
      text: async () => '',
    };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

let server;
let base;
const api = async (method, url, { token, body, headers } = {}) => {
  const res = await realFetch(`${base}${url}`, {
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

const sign = (bodyObj) => crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(JSON.stringify(bodyObj)).digest('hex');
const fireWebhook = (bodyObj) => api('POST', '/api/payments/webhook', {
  body: bodyObj,
  headers: { 'x-paystack-signature': sign(bodyObj) },
});
const chargeSuccessEvent = (reference, amountOverride) => {
  const init = initByReference.get(reference);
  return {
    event: 'charge.success',
    data: {
      status: 'success',
      reference,
      amount: amountOverride ?? (init ? init.amount : 0),
      currency: 'NGN',
      customer: { email: init ? init.email : 'nobody@test.local' },
      metadata: init ? init.metadata : {},
      authorization: { channel: 'card' },
    },
  };
};

const makeTeacher = async (label, { enrolled = false, enrolledAt = null, progressModules = [] } = {}) => {
  const uid = `${RUN}_${label}`;
  const email = `${uid}@test.local`;
  await db.insert('users', { uid, email, displayName: `Teacher ${label}`, role: 'Teacher', roles: ['Teacher'], status: 'active' });
  await db.insert('teachers', {
    uid, email, username: `${RUN}${label}`, name: `Teacher ${label}`,
    status: 'verified', verified: true, badges: [],
    ...(enrolled ? { academyEnrolled: true, academyEnrolledAt: enrolledAt } : {}),
  });
  for (const moduleId of progressModules) {
    await db.insert('academy_progress', { userId: uid, moduleId, status: 'Completed', score: 100, completedAt: new Date().toISOString() });
  }
  return { uid, email, token: tokenFor(uid, email) };
};
const teacherRec = (uid) => db.findOne('teachers', t => t.uid === uid);
const paymentRec = (reference) => db.findOne('academy_payments', p => p.reference === reference);
const ledgerRows = (reference, status) => db.find('transactions', t =>
  t.type === 'academy_payment' && t.paymentReference === reference && (!status || t.status === status));
const academyEmailsTo = (email) => readSentEmails().filter(e => e.template === 'academy_enrollment' && e.to === email);

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { global.fetch = realFetch; if (server) server.close(); });

// ---------- initialize: price, reference, attribution ----------
test('card checkout initializes exactly ₦50,000 with locked reference and teacher attribution', async () => {
  const t = await makeTeacher('card');
  const statusBefore = await api('GET', `/api/academy/status/${t.uid}`, { token: t.token });
  assert.equal(statusBefore.json.enrollmentPriceMinor, PRICE, 'the price is served by the server');
  assert.equal(statusBefore.json.walletAvailableMinor, 0);
  assert.equal(statusBefore.json.pendingAcademyPayment, null);

  const before = initializeCalls.length;
  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: false } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.method, 'card');
  assert.ok(res.json.reference.startsWith('EV-ACAD-'), 'server-generated payment reference');
  assert.equal(res.json.cardPortionMinor, PRICE);
  assert.equal(res.json.walletPortionMinor, 0);

  assert.equal(initializeCalls.length, before + 1, 'exactly one Paystack initialize');
  const init = initializeCalls[initializeCalls.length - 1];
  assert.equal(init.amount, PRICE, 'initialize charges the full ₦50,000 for a pure card payment');
  assert.equal(init.reference, res.json.reference, 'Paystack charges under OUR reference');
  assert.equal(init.metadata.paymentType, 'academy_enrollment');
  assert.equal(init.metadata.teacherId, t.uid, 'metadata names the paying teacher unambiguously');
  assert.equal(init.metadata.parentId, t.uid);
  assert.equal(init.metadata.cardPortionMinor, PRICE);

  const record = paymentRec(res.json.reference);
  assert.ok(record, 'the payment record exists before money moves');
  assert.equal(record.status, 'card_pending');
  assert.equal(record.method, 'card');
  assert.equal(record.teacherId, t.uid);
  assert.equal(teacherRec(t.uid).academyEnrolled, undefined, 'initialize alone never enrols');

  const statusAfter = await api('GET', `/api/academy/status/${t.uid}`, { token: t.token });
  assert.equal(statusAfter.json.pendingAcademyPayment.reference, res.json.reference, 'the pending attempt is visible on status');

  t.reference = res.json.reference;
  cardTeacher = t;
});
let cardTeacher;

// ---------- webhook grants exactly once ----------
test('webhook grants enrolment exactly once; replay is a no-op', async () => {
  const t = cardTeacher;
  const res = await fireWebhook(chargeSuccessEvent(t.reference));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);

  const teacher = teacherRec(t.uid);
  assert.equal(teacher.academyEnrolled, true);
  assert.equal(teacher.academyPaymentReference, t.reference);
  assert.equal(teacher.academyPaymentMethod, 'card');
  const enrolledAt = teacher.academyEnrolledAt;
  assert.ok(enrolledAt);
  assert.equal(paymentRec(t.reference).status, 'settled');
  assert.equal(ledgerRows(t.reference, 'completed').length, 1, 'one completed ledger row');

  const emails = academyEmailsTo(t.email);
  assert.equal(emails.length, 1, 'one confirmation email');
  assert.match(emails[0].body, /Wallet \+ Card|Card/, 'the email notes the payment method');
  assert.ok(emails[0].body.includes(t.reference), 'the email carries the reference');
  assert.ok(!emails[0].body.includes('undefined'), 'no undefined fields in the rendered email');

  const replay = await fireWebhook(chargeSuccessEvent(t.reference));
  assert.equal(replay.status, 200);
  assert.equal(ledgerRows(t.reference, 'completed').length, 1, 'replay writes no second ledger row');
  assert.equal(teacherRec(t.uid).academyEnrolledAt, enrolledAt, 'replay does not touch the enrolment');
  assert.equal(academyEmailsTo(t.email).length, 1, 'replay sends no second email');
});

// ---------- verify path settles; later webhook is already_processed ----------
test('verify endpoint settles the return from Paystack; the webhook then reports already processed', async () => {
  const t = await makeTeacher('verify');
  const start = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: false } });
  assert.equal(start.status, 200, start.text);

  const verify = await api('POST', '/api/academy/enroll/verify', { token: t.token, body: { reference: start.json.reference } });
  assert.equal(verify.status, 200, verify.text);
  assert.equal(verify.json.enrolled, true);
  assert.equal(teacherRec(t.uid).academyEnrolled, true);
  assert.equal(paymentRec(start.json.reference).status, 'settled');

  const hook = await fireWebhook(chargeSuccessEvent(start.json.reference));
  assert.equal(hook.status, 200);
  assert.equal(ledgerRows(start.json.reference, 'completed').length, 1, 'webhook after verify writes nothing new');
});

// ---------- failed / abandoned payments grant nothing ----------
test('an abandoned card payment grants nothing and closes the attempt', async () => {
  const t = await makeTeacher('fail');
  const start = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: false } });
  assert.equal(start.status, 200, start.text);
  verifyOverrides.set(start.json.reference, { status: 'abandoned' });

  const verify = await api('POST', '/api/academy/enroll/verify', { token: t.token, body: { reference: start.json.reference } });
  assert.equal(verify.status, 200, verify.text);
  assert.equal(verify.json.enrolled, false);
  assert.equal(verify.json.status, 'not_successful');
  assert.ok(!teacherRec(t.uid).academyEnrolled, 'no enrolment from a failed payment');
  assert.equal(paymentRec(start.json.reference).status, 'released');
  assert.equal(ledgerRows(start.json.reference, 'completed').length, 0);
  assert.equal(academyEmailsTo(t.email).length, 0, 'no confirmation email for a failed payment');
});

// ---------- amount mismatch is flagged, never enrolled ----------
test('a verified charge for the wrong amount is flagged and grants nothing', async () => {
  const t = await makeTeacher('mismatch');
  const start = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: false } });
  assert.equal(start.status, 200, start.text);

  const res = await fireWebhook(chargeSuccessEvent(start.json.reference, PRICE - 1_000_000));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.flagged, true);
  assert.ok(!teacherRec(t.uid).academyEnrolled);
  assert.equal(ledgerRows(start.json.reference, 'flagged_amount_mismatch').length, 1);
});

// ---------- grandfathering ----------
test('grandfathering: an already-enrolled teacher is never charged and is untouched', async () => {
  const enrolledAt = '2026-12-01T10:00:00.000Z';
  const t = await makeTeacher('grandenrolled', { enrolled: true, enrolledAt });
  const before = initializeCalls.length;
  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.alreadyEnrolled, true);
  assert.equal(initializeCalls.length, before, 'no Paystack call for an enrolled teacher');
  assert.equal(teacherRec(t.uid).academyEnrolledAt, enrolledAt, 'the original enrolment is untouched');
  assert.equal(db.find('academy_payments', p => p.teacherId === t.uid).length, 0, 'no payment record is created');
});

test('grandfathering: module progress alone proves access — healed, never charged', async () => {
  const t = await makeTeacher('grandprogress', { progressModules: [1, 2] });
  const before = initializeCalls.length;
  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: false } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.alreadyEnrolled, true);
  assert.equal(initializeCalls.length, before, 'no Paystack call for a grandfathered teacher');
  assert.equal(teacherRec(t.uid).academyEnrolled, true, 'the enrolled flag is healed from proven progress');
  assert.equal(db.find('academy_payments', p => p.teacherId === t.uid).length, 0);
});

// ---------- production test-key guard ----------
test('production guard: a test Paystack key in production BLOCKS the payment — never simulated', async () => {
  const t = await makeTeacher('guard');
  const before = initializeCalls.length;
  process.env.NODE_ENV = 'production';
  try {
    const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: false } });
    assert.equal(res.status, 503, res.text);
    assert.match(res.json.error, /unavailable/i);
  } finally {
    process.env.NODE_ENV = 'test';
  }
  assert.equal(initializeCalls.length, before, 'Paystack is never called with a test key in production');
  assert.ok(!teacherRec(t.uid).academyEnrolled);
  assert.equal(db.find('academy_payments', p => p.teacherId === t.uid).length, 0, 'nothing is written when the guard blocks');
});

// ---------- the mock is gone ----------
test('the legacy mock enrol endpoint no longer exists', async () => {
  const t = await makeTeacher('mockgone');
  const res = await api('POST', '/api/academy/enroll', { token: t.token, body: { userId: t.uid, plan: 'monthly', cardDetails: { name: 'T', number: '4242' } } });
  assert.equal(res.status, 404, res.text);
  assert.ok(!teacherRec(t.uid).academyEnrolled, 'the old mock body enrols nobody');
});

// ---------- copy pins: free registration vs paid certification ----------
test('copy pins: registration is free, the ₦50,000 is certification — nothing implies registration is paid', () => {
  const ROOT = process.cwd();
  const academy = fs.readFileSync(path.join(ROOT, 'src/components/Academy.jsx'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  const server = fs.readFileSync(path.join(ROOT, 'server/server.js'), 'utf8');

  assert.ok(!/registration fee/i.test(academy), 'the paywall never calls the ₦50,000 a registration fee');
  assert.ok(!academy.includes('Register as a Tutor — Academy Certification: ₦50,000'),
    'the guest CTA no longer fuses registration and the certification price into one claim');
  assert.ok(academy.includes('Register as a Tutor — Free'), 'the guest CTA states registration is free');
  assert.ok(academy.includes('Registering as a tutor on EduVistar is free. This payment is only for Academy Certification'),
    'the payment screen separates the two facts explicitly');
  assert.ok(academy.includes('ACADEMY CERTIFICATION'), 'the payment screen frames the charge as certification');
  assert.ok(!academy.includes('One-Time Password') && !academy.includes('cardNumber'),
    'the fake card/OTP flow is gone from the client');
  assert.ok(!server.includes("app.post('/api/academy/enroll',"), 'the legacy mock enrol route registration is gone from the server');
  assert.ok(!server.includes('subscriptionFee'), 'the mock plan-pricing constants are gone from the server');
  assert.ok(server.includes('/api/academy/enroll/checkout'), 'the real checkout endpoint exists');
  assert.ok(!app.includes('bundled free'), 'no surface claims certification is bundled free');
});
