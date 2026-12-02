// Academy enrolment payment tests — WALLET and SPLIT paths
// (Emmanuel, 2 Dec 2026, brief amendment).
//
// Contract under test:
//   - "Pay from my wallet" spends the teacher earnings wallet's
//     AVAILABLE balance only. Escrow-held funds are never spendable.
//   - FULL coverage (available ≥ ₦50,000): one internal debit, a
//     completed 'academy_payment' ledger row, enrolment granted
//     immediately — and NO Paystack call. Double-submit is safe: the
//     second attempt reports already-enrolled and moves nothing.
//   - PARTIAL (split): the wallet pays what it can (reserved against
//     the payment reference at initialize) and the card charges ONLY
//     the remainder — the server computes it, the initialize amount is
//     the remainder, and both legs share ONE payment reference.
//     Enrolment is granted only when the card leg verifies.
//   - If the card leg fails / is abandoned, the reservation is
//     released and the balance restored in full; the teacher never
//     loses the wallet portion and it is never double-counted.
//   - A second verified payment for an already-enrolled teacher is
//     recorded and FLAGGED (flagged_duplicate_academy_payment); the
//     enrolment state is not corrupted.
//   - The confirmation email fires for both paths and notes the
//     payment method (Wallet / Wallet + Card).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'academy-wallet-test-secret';
process.env.DB_ENCRYPTION_KEY = 'academy-wallet-test-key';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_academy_wallet';
process.env.ACADEMY_ACTIVE = 'true';
delete process.env.PAYSTACK_WEBHOOK_SECRET;
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { readSentEmails } = await import('../server/services/email.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `acw${Date.now().toString(36)}`;
const PRICE = 5_000_000;
const tokenFor = (uid, email) => jwt.sign({ uid, role: 'Teacher', email }, SECRET, { expiresIn: '1h' });

// ── Paystack stub (same seams as the card-path suite) ─────────────────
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
const chargeSuccessEvent = (reference) => {
  const init = initByReference.get(reference);
  return {
    event: 'charge.success',
    data: {
      status: 'success',
      reference,
      amount: init ? init.amount : 0,
      currency: 'NGN',
      customer: { email: init ? init.email : 'nobody@test.local' },
      metadata: init ? init.metadata : {},
      authorization: { channel: 'card' },
    },
  };
};

const makeTeacher = async (label, { balance = 0, escrow = 0 } = {}) => {
  const uid = `${RUN}_${label}`;
  const email = `${uid}@test.local`;
  await db.insert('users', { uid, email, displayName: `Teacher ${label}`, role: 'Teacher', roles: ['Teacher'], status: 'active' });
  await db.insert('teachers', { uid, email, username: `${RUN}${label}`, name: `Teacher ${label}`, status: 'verified', verified: true, badges: [] });
  if (balance > 0 || escrow > 0) {
    await db.insert('wallets', { uid, balance, escrow });
  }
  return { uid, email, token: tokenFor(uid, email) };
};
const teacherRec = (uid) => db.findOne('teachers', t => t.uid === uid);
const paymentRec = (reference) => db.findOne('academy_payments', p => p.reference === reference);
const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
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

// ---------- full wallet ----------
test('full wallet payment enrols immediately, exactly once, with no Paystack call', async () => {
  const t = await makeTeacher('fullwallet', { balance: 6_000_000, escrow: 500_000 });
  const before = initializeCalls.length;

  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.method, 'wallet');
  assert.equal(res.json.enrolled, true);
  assert.equal(initializeCalls.length, before, 'a full wallet payment never calls Paystack');

  const teacher = teacherRec(t.uid);
  assert.equal(teacher.academyEnrolled, true);
  assert.equal(teacher.academyPaymentMethod, 'wallet');
  assert.equal(teacher.academyPaymentReference, res.json.reference);
  assert.equal(Number(walletOf(t.uid).balance), 1_000_000, 'exactly ₦50,000 left the available balance');
  assert.equal(Number(walletOf(t.uid).escrow), 500_000, 'escrow is untouched');

  const record = paymentRec(res.json.reference);
  assert.equal(record.status, 'settled');
  assert.equal(record.method, 'wallet');
  assert.equal(record.walletPortionMinor, PRICE);
  assert.equal(record.cardPortionMinor, 0);
  const rows = ledgerRows(res.json.reference, 'completed');
  assert.equal(rows.length, 1, 'one completed academy_payment ledger row');
  assert.equal(rows[0].method, 'wallet');

  const emails = academyEmailsTo(t.email);
  assert.equal(emails.length, 1, 'the confirmation email fires for the wallet path');
  assert.ok(emails[0].body.includes('Wallet'), 'the email notes the wallet payment method');
  assert.ok(!emails[0].body.includes('undefined'));

  // Double-submit / replay: nothing moves a second time.
  const again = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.alreadyEnrolled, true);
  assert.equal(Number(walletOf(t.uid).balance), 1_000_000, 'no second debit');
  assert.equal(ledgerRows(res.json.reference, 'completed').length, 1, 'no second ledger row');
  assert.equal(academyEmailsTo(t.email).length, 1, 'no second email');
});

// ---------- split: remainder math + settle on card success ----------
test('split payment reserves the wallet portion and charges only the remainder by card', async () => {
  const t = await makeTeacher('split', { balance: 2_000_000 });
  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.method, 'split');
  assert.equal(res.json.walletPortionMinor, 2_000_000, 'the wallet pays what it can');
  assert.equal(res.json.cardPortionMinor, 3_000_000, 'the server computes the remainder');

  const init = initByReference.get(res.json.reference);
  assert.ok(init, 'the card leg was initialized');
  assert.equal(init.amount, 3_000_000, 'the card charges ONLY the remainder');
  assert.equal(init.reference, res.json.reference, 'both legs share one payment reference');
  assert.equal(init.metadata.walletPortionMinor, 2_000_000);
  assert.equal(init.metadata.cardPortionMinor, 3_000_000);

  const record = paymentRec(res.json.reference);
  assert.equal(record.status, 'reserved', 'the wallet leg is reserved against the reference');
  assert.equal(Number(walletOf(t.uid).balance), 0, 'the wallet portion is held out of the available balance');
  assert.equal(ledgerRows(res.json.reference, 'reserved').length, 1);
  assert.ok(!teacherRec(t.uid).academyEnrolled, 'no enrolment before the card leg verifies');

  const hook = await fireWebhook(chargeSuccessEvent(res.json.reference));
  assert.equal(hook.status, 200, hook.text);
  assert.equal(hook.json.success, true);

  const teacher = teacherRec(t.uid);
  assert.equal(teacher.academyEnrolled, true, 'enrolment lands when the card leg verifies');
  assert.equal(teacher.academyPaymentMethod, 'split');
  assert.equal(paymentRec(res.json.reference).status, 'settled');
  assert.equal(ledgerRows(res.json.reference, 'settled').length, 1, 'the reserved wallet row settles');
  assert.equal(ledgerRows(res.json.reference, 'completed').length, 1, 'the card leg is recorded');
  assert.equal(Number(walletOf(t.uid).balance), 0, 'the wallet portion stays spent — settled, not refunded');

  const emails = academyEmailsTo(t.email);
  assert.equal(emails.length, 1);
  assert.ok(emails[0].body.includes('Wallet + Card'), 'the email notes the split payment method');
  assert.ok(emails[0].body.includes('₦20,000') && emails[0].body.includes('₦30,000'), 'the email itemises both legs');
});

// ---------- split: card failure restores the wallet in full ----------
test('split payment: an abandoned card leg releases the reservation and restores the balance in full', async () => {
  const t = await makeTeacher('splitfail', { balance: 2_000_000 });
  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal(Number(walletOf(t.uid).balance), 0, 'the portion is reserved while the card leg is pending');
  verifyOverrides.set(res.json.reference, { status: 'abandoned' });

  const verify = await api('POST', '/api/academy/enroll/verify', { token: t.token, body: { reference: res.json.reference } });
  assert.equal(verify.status, 200, verify.text);
  assert.equal(verify.json.enrolled, false);
  assert.equal(verify.json.walletRestored, true);
  assert.equal(Number(walletOf(t.uid).balance), 2_000_000, 'the balance is restored in full');
  assert.equal(paymentRec(res.json.reference).status, 'released');
  assert.equal(ledgerRows(res.json.reference, 'released').length, 1, 'the hold row is marked released');
  assert.equal(ledgerRows(res.json.reference, 'settled').length, 0);
  assert.ok(!teacherRec(t.uid).academyEnrolled, 'no enrolment from the failed split');

  // The teacher can start again cleanly — the released attempt does
  // not block or double-count.
  const retry = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(retry.status, 200, retry.text);
  assert.notEqual(retry.json.reference, res.json.reference, 'a fresh attempt gets a fresh reference');
  assert.equal(retry.json.walletPortionMinor, 2_000_000, 'the full restored balance is available again');
  assert.equal(Number(walletOf(t.uid).balance), 0, 'the new reservation holds the portion again — exactly once');
});

// ---------- escrow is never spendable ----------
test('a teacher whose only funds are in escrow cannot pay from the wallet', async () => {
  const t = await makeTeacher('escrowonly', { balance: 0, escrow: 9_000_000 });
  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.method, 'card', 'with no available balance the payment falls back to pure card');
  assert.equal(res.json.walletPortionMinor, 0);
  assert.equal(res.json.cardPortionMinor, PRICE);
  const init = initByReference.get(res.json.reference);
  assert.equal(init.amount, PRICE, 'the card charges the full price — escrow was not touched');
  assert.equal(Number(walletOf(t.uid).escrow), 9_000_000, 'escrow is unchanged');
  assert.equal(Number(walletOf(t.uid).balance), 0);
  assert.ok(!teacherRec(t.uid).academyEnrolled);
});

// ---------- insufficient balance + no card completion moves nothing ----------
test('insufficient balance with no card completion: nothing is enrolled and the net movement is zero', async () => {
  const t = await makeTeacher('insufficient', { balance: 1_000_000 });
  const res = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.walletPortionMinor, 1_000_000);
  assert.equal(res.json.cardPortionMinor, 4_000_000);
  assert.ok(!teacherRec(t.uid).academyEnrolled, 'a reservation alone never enrols');

  verifyOverrides.set(res.json.reference, { status: 'failed' });
  const verify = await api('POST', '/api/academy/enroll/verify', { token: t.token, body: { reference: res.json.reference } });
  assert.equal(verify.json.enrolled, false);
  assert.equal(Number(walletOf(t.uid).balance), 1_000_000, 'after release the wallet is exactly where it started');
  assert.equal(ledgerRows(res.json.reference, 'completed').length, 0, 'no completed payment was ever recorded');
  assert.equal(ledgerRows(res.json.reference, 'settled').length, 0);
  assert.ok(!teacherRec(t.uid).academyEnrolled);
});

// ---------- duplicate verified payment is flagged, state uncorrupted ----------
test('a second verified payment for an enrolled teacher is recorded and flagged, never swallowed', async () => {
  const t = await makeTeacher('duplicate', { balance: 6_000_000 });
  const paid = await api('POST', '/api/academy/enroll/checkout', { token: t.token, body: { useWallet: true } });
  assert.equal(paid.json.enrolled, true);
  const firstReference = paid.json.reference;

  // A second checkout (created in a parallel tab before the first
  // settled) completes its card leg after enrolment.
  const secondReference = `${RUN}_second_ref`;
  await db.insert('academy_payments', {
    id: secondReference, reference: secondReference, teacherId: t.uid,
    teacherRecordId: teacherRec(t.uid).id, teacherEmail: t.email,
    totalMinor: PRICE, walletPortionMinor: 0, cardPortionMinor: PRICE,
    method: 'card', status: 'card_pending', walletId: null, checkoutUrl: 'https://checkout.paystack.test/dup',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  initByReference.set(secondReference, {
    email: t.email, amount: PRICE, reference: secondReference,
    metadata: { paymentType: 'academy_enrollment', teacherId: t.uid, parentId: t.uid, walletPortionMinor: 0, cardPortionMinor: PRICE, amountNgnMinor: PRICE },
  });

  const hook = await fireWebhook(chargeSuccessEvent(secondReference));
  assert.equal(hook.status, 200, hook.text);
  assert.equal(hook.json.flagged, true, 'the duplicate is flagged for admin attention');

  const teacher = teacherRec(t.uid);
  assert.equal(teacher.academyEnrolled, true);
  assert.equal(teacher.academyPaymentReference, firstReference, 'the original enrolment record is uncorrupted');
  assert.equal(paymentRec(secondReference).status, 'flagged_duplicate');
  assert.equal(ledgerRows(secondReference, 'flagged_duplicate_academy_payment').length, 1, 'the duplicate payment is on record');
  assert.equal(Number(walletOf(t.uid).balance), 1_000_000, 'no further wallet movement');
});
