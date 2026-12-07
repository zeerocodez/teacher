// Payout verification — HTTP coverage (7 Dec 2026).
//
// The incident: an admin approval of a ₦178.50 payout was recorded
// 'approved' and announced as "SUCCESSFULLY DISBURSED" while Paystack's
// own history proved no transfer ever ran — the respond endpoint never
// checked executePaystackTransfer's returned status (a returned
// {status:'failed'} object, a non-final 'pending', and a no-bank-code
// request all settled as "paid"), and the teacher's deducted wallet was
// never refunded.
//
// These tests boot the real server against a fake Firestore (the
// adminFreshness pattern) and prove:
//   (a) a RETURNED failure object refunds the wallet exactly once,
//       marks 'failed', and sends no payout_approved notification;
//   (b) a request with no bank code and no resolvable saved account
//       refuses 400 and stays 'pending' with the wallet still
//       deducted — while a saved verified account DOES resolve it;
//   (c) a 'pending' transfer result settles as 'processing' (no
//       success notification) and the re-check action settles it on a
//       later Paystack 'success' — or refunds it on 'failed';
//   (d) a 'success' result settles 'approved' with the reference
//       stored and the notification sent;
//   (e) the recovery endpoint: dry-run reports the mis-marked records'
//       stored fields and writes nothing (and never calls Paystack);
//       apply refunds provably-unsent payouts exactly once, corrects
//       a Paystack-verified one, and is idempotent;
//   (f) GET /api/admin/money force-refreshes: a payout written by
//       "another instance" after this instance loaded is in the very
//       next money response.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

const SECRET = ['payout', 'verification', 'test', 'key'].join('-');
process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = SECRET;
process.env.DB_ENCRYPTION_KEY = 'payout-verification-test-key';
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY;
delete process.env.COMMISSION_SWEEP_BANK_CODE;
delete process.env.COMMISSION_SWEEP_ACCOUNT_NUMBER;

// ── Fake Firestore (same shape as tests/adminFreshness.test.js) ──
class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.failGet = new Set();
    this.getDelayMs = new Map();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  collection(name) {
    const self = this;
    return {
      get: async () => {
        const docsAtCall = [...(self.store.get(name) || new Map()).entries()];
        const delay = self.getDelayMs.get(name) || 0;
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (self.failGet.has(name)) throw new Error(`fake firestore: get('${name}') unavailable`);
        return {
          forEach(cb) {
            for (const [id, data] of docsAtCall) cb({ id, data: () => ({ ...data }) });
          },
        };
      },
      doc: (id) => ({
        set: async (doc) => { self.putDoc(name, id, doc); },
        delete: async () => { self.store.get(name)?.delete(id); },
      }),
    };
  }

  batch() {
    const ops = [];
    return {
      set: (ref, data) => ops.push(() => ref.set(data)),
      delete: (ref) => ops.push(() => ref.delete()),
      commit: async () => { for (const op of ops) await op(); },
    };
  }
}

const fake = new FakeFirestore();
const RUN = `pv${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const TEACHER = `${RUN}_teacher`;
const TEACHER2 = `${RUN}_teacher2`;
const FULL_BANK = { accountNumber: '0042698646', accountName: 'Vera Teacher', bankCode: '058', bankName: 'Guaranty Trust Bank' };

fake.putDoc('users', ADMIN, { uid: ADMIN, email: `${ADMIN}@test.local`, role: 'Admin', displayName: 'PV Admin', status: 'active' });
fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'Vera Teacher', status: 'active' });
fake.putDoc('users', TEACHER2, { uid: TEACHER2, email: `${TEACHER2}@test.local`, role: 'Teacher', displayName: 'Second Teacher', status: 'active' });
// TEACHER has a Paystack-verified account on file; TEACHER2 has none.
fake.putDoc('teachers', TEACHER, { id: TEACHER, uid: TEACHER, name: 'Vera Teacher', status: 'active', verified: true, bankDetails: { ...FULL_BANK, verifiedAt: new Date().toISOString() } });
fake.putDoc('teachers', TEACHER2, { id: TEACHER2, uid: TEACHER2, name: 'Second Teacher', status: 'active', verified: true });
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });

const dbModule = await import('../server/db.js');
const db = dbModule.db;
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const adminToken = jwt.sign({ uid: ADMIN, role: 'Admin', email: `${ADMIN}@test.local` }, SECRET, { expiresIn: '1h' });
const teacherToken = jwt.sign({ uid: TEACHER, role: 'Teacher', email: `${TEACHER}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;

before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  // Wallets in their post-deduction state (requests deduct at creation).
  await db.insert('wallets', { id: `${RUN}_w1`, uid: TEACHER, balance: 100000, escrow: 0 });
  await db.insert('wallets', { id: `${RUN}_w2`, uid: TEACHER2, balance: 50000, escrow: 0 });
});

after(() => {
  dbModule.__stopDbBackgroundSync();
  server?.close();
});

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};

const walletBalance = (uid) => Number(db.findOne('wallets', (w) => w.uid === uid)?.balance);
const payoutRow = (id) => db.findOne('payout_requests', (p) => p.id === id);
const sentNotifications = (uid) => db.find('notifications', (n) => n.userId === uid && n.type === 'payout_approved');

const seedPayout = async (id, fields) => {
  await db.insert('payout_requests', {
    id, payoutMethod: 'Paystack Bank Account', status: 'pending',
    requestedAt: new Date().toISOString(), ...fields,
  });
};

// ── Paystack fetch stub (for the live-key paths) ──
const realFetch = globalThis.fetch;
let paystackCalls = 0;
let stubTransferStatus = 'pending';
let stubRefCounter = 0;
const stubVerifyByReference = new Map();

function installPaystackStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.paystack.co/')) return realFetch(url, opts);
    paystackCalls += 1;
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('/transferrecipient')) return json({ status: true, data: { recipient_code: 'RCP_test_stub' } });
    if ((opts.method || 'GET') === 'GET' && /\/transfer\/[^/]+$/.test(u)) {
      const ref = decodeURIComponent(u.split('/transfer/')[1]);
      const st = stubVerifyByReference.get(ref);
      if (!st) return json({ status: false, message: 'Transfer not found' }, 404);
      return json({ status: true, data: { status: st, reference: ref } });
    }
    if (u.endsWith('/transfer') && opts.method === 'POST') {
      stubRefCounter += 1;
      return json({ status: true, data: { status: stubTransferStatus, reference: `ref_stub_${stubRefCounter}` } });
    }
    return json({ status: false, message: 'unexpected Paystack call in test' }, 500);
  };
}
function uninstallPaystackStub() {
  globalThis.fetch = realFetch;
}

// (d) Success: sandbox-simulated 'success' settles approved + notified.
test('approve: a successful transfer settles approved with the reference stored and the teacher notified', async () => {
  const id = `${RUN}_p_ok`;
  await seedPayout(id, { teacherId: TEACHER, amount: 17850, bankDetails: { ...FULL_BANK } });
  const res = await api('POST', `/api/admin/payouts/${id}/respond`, { token: adminToken, body: { action: 'approve' } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.status, 'approved');
  assert.equal(res.json.transferStatus, 'success');
  assert.ok(res.json.transferReference, 'reference returned');
  const row = payoutRow(id);
  assert.equal(row.status, 'approved');
  assert.equal(row.transferStatus, 'success');
  assert.equal(row.transferReference, res.json.transferReference);
  assert.equal(sentNotifications(TEACHER).length, 1, 'teacher told the money is on its way — because it is');
});

// (a) Returned failure object: refund exactly once, mark failed, no notification.
test('approve: a RETURNED failure object refunds exactly once, marks failed, sends no success notification', async () => {
  const id = `${RUN}_p_retfail`;
  await seedPayout(id, { teacherId: TEACHER2, amount: 5000, bankDetails: { accountNumber: '0123456789', accountName: 'Second Teacher', bankCode: '058', bankName: 'Guaranty Trust Bank' } });
  const beforeBal = walletBalance(TEACHER2);
  // Production + no live key: executePaystackTransfer RETURNS
  // { status:'failed', error } instead of throwing (its key guard).
  process.env.NODE_ENV = 'production';
  delete process.env.PAYSTACK_SECRET_KEY;
  try {
    const res = await api('POST', `/api/admin/payouts/${id}/respond`, { token: adminToken, body: { action: 'approve' } });
    assert.equal(res.status, 500, JSON.stringify(res.json));
    assert.match(res.json.error, /live key is not configured/i);
    const row = payoutRow(id);
    assert.equal(row.status, 'failed', 'NOT recorded as approved');
    assert.match(row.errorDetails, /live key is not configured/i);
    assert.equal(walletBalance(TEACHER2), beforeBal + 5000, 'wallet refunded the deducted amount');
    // Exactly once: the record is no longer pending, a second respond refuses and moves nothing.
    const again = await api('POST', `/api/admin/payouts/${id}/respond`, { token: adminToken, body: { action: 'approve' } });
    assert.equal(again.status, 400);
    assert.equal(walletBalance(TEACHER2), beforeBal + 5000, 'no second refund');
    assert.equal(sentNotifications(TEACHER2).length, 0, 'no payout_approved notification was sent');
  } finally {
    process.env.NODE_ENV = 'test';
  }
});

// (b) Missing bank code + no saved account: refuse 400, stay pending, wallet untouched.
test('approve: missing bank code with no saved account refuses 400 and leaves the request pending', async () => {
  const id = `${RUN}_p_nobank`;
  await seedPayout(id, { teacherId: TEACHER2, amount: 3000, bankDetails: { accountNumber: '0123456789', accountName: 'Second Teacher', bankName: 'Guaranty Trust Bank' } });
  const beforeBal = walletBalance(TEACHER2);
  const res = await api('POST', `/api/admin/payouts/${id}/respond`, { token: adminToken, body: { action: 'approve' } });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.match(res.json.error, /no complete verified bank destination/i);
  const row = payoutRow(id);
  assert.equal(row.status, 'pending', 'never marked approved, never silently paid');
  assert.equal(row.transferReference, undefined);
  assert.equal(walletBalance(TEACHER2), beforeBal, 'wallet stays deducted, exactly as pending semantics are');
  assert.equal(sentNotifications(TEACHER2).length, 0);
});

// (b2) Missing snapshot entirely, but the teacher's saved verified account resolves it.
test('approve: an unusable snapshot falls back to the teacher\u2019s verified account on file', async () => {
  const id = `${RUN}_p_resolve`;
  await seedPayout(id, { teacherId: TEACHER, amount: 2000, bankDetails: null });
  const res = await api('POST', `/api/admin/payouts/${id}/respond`, { token: adminToken, body: { action: 'approve' } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.status, 'approved');
  assert.equal(payoutRow(id).transferStatus, 'success');
});

// (c) Non-final transfer: processing, no notification; recheck settles on success.
test('approve: a pending transfer settles as processing (no success notification); recheck settles it on success', async () => {
  const id = `${RUN}_p_pend`;
  await seedPayout(id, { teacherId: TEACHER, amount: 7000, bankDetails: { ...FULL_BANK } });
  const notifBefore = sentNotifications(TEACHER).length;
  process.env.PAYSTACK_SECRET_KEY = 'sk_live_testdouble42';
  stubTransferStatus = 'pending';
  installPaystackStub();
  try {
    const res = await api('POST', `/api/admin/payouts/${id}/respond`, { token: adminToken, body: { action: 'approve' } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.status, 'processing', 'the API carries the real outcome');
    const row = payoutRow(id);
    assert.equal(row.status, 'processing');
    assert.equal(row.transferStatus, 'pending');
    assert.ok(row.transferReference, 'real reference stored for the re-check');
    assert.equal(sentNotifications(TEACHER).length, notifBefore, 'NO "money sent" notification for an unconfirmed transfer');

    // Recheck against a now-successful transfer settles it as paid.
    stubVerifyByReference.set(row.transferReference, 'success');
    const recheck = await api('POST', `/api/admin/payouts/${id}/recheck`, { token: adminToken, body: {} });
    assert.equal(recheck.status, 200, JSON.stringify(recheck.json));
    assert.equal(recheck.json.status, 'approved');
    const settled = payoutRow(id);
    assert.equal(settled.status, 'approved');
    assert.equal(settled.transferStatus, 'success');
    assert.equal(sentNotifications(TEACHER).length, notifBefore + 1, 'notification sent only once the money is proven sent');

    // Recheck refuses a non-processing record.
    const again = await api('POST', `/api/admin/payouts/${id}/recheck`, { token: adminToken, body: {} });
    assert.equal(again.status, 400);
  } finally {
    uninstallPaystackStub();
    delete process.env.PAYSTACK_SECRET_KEY;
  }
});

// (c2) Recheck on a failed transfer refunds the wallet and marks failed.
test('recheck: a transfer Paystack reports failed refunds the wallet and marks the payout failed', async () => {
  const id = `${RUN}_p_pend2`;
  await seedPayout(id, { teacherId: TEACHER, amount: 4500, bankDetails: { ...FULL_BANK } });
  process.env.PAYSTACK_SECRET_KEY = 'sk_live_testdouble42';
  stubTransferStatus = 'pending';
  installPaystackStub();
  try {
    const res = await api('POST', `/api/admin/payouts/${id}/respond`, { token: adminToken, body: { action: 'approve' } });
    assert.equal(res.json.status, 'processing');
    const ref = payoutRow(id).transferReference;
    const beforeBal = walletBalance(TEACHER);
    stubVerifyByReference.set(ref, 'failed');
    const recheck = await api('POST', `/api/admin/payouts/${id}/recheck`, { token: adminToken, body: {} });
    assert.equal(recheck.status, 200, JSON.stringify(recheck.json));
    assert.equal(recheck.json.status, 'failed');
    assert.equal(recheck.json.refunded, true);
    assert.equal(payoutRow(id).status, 'failed');
    assert.equal(walletBalance(TEACHER), beforeBal + 4500, 'deducted amount returned to the wallet');
  } finally {
    uninstallPaystackStub();
    delete process.env.PAYSTACK_SECRET_KEY;
  }
});

// (e) Recovery: dry-run reports and writes nothing; apply settles exactly once.
test('recovery: dry-run reports stored fields and writes nothing; apply refunds the unsent and corrects the verified', async () => {
  const nowIso = new Date().toISOString();
  // The incident shape: approved, NO reference/status stored, no bank code.
  await seedPayout(`${RUN}_r_incident`, {
    teacherId: TEACHER, amount: 17850, status: 'approved', processedAt: nowIso,
    bankDetails: { accountNumber: '0042698646', accountName: 'Vera Teacher', bankName: 'Guaranty Trust Bank' },
  });
  // 'simulated' reference shape.
  await seedPayout(`${RUN}_r_sim`, {
    teacherId: TEACHER2, amount: 1000, status: 'approved', processedAt: nowIso,
    transferReference: 'simulated', transferStatus: 'success', bankDetails: { ...FULL_BANK },
  });
  // Real reference, recorded non-final — Paystack will confirm success.
  await seedPayout(`${RUN}_r_verify`, {
    teacherId: TEACHER, amount: 2000, status: 'approved', processedAt: nowIso,
    transferReference: 'ref_rec_verify', transferStatus: 'pending', bankDetails: { ...FULL_BANK },
  });
  // Out of scope: verified approved, and a still-pending request.
  await seedPayout(`${RUN}_r_ok`, {
    teacherId: TEACHER, amount: 3000, status: 'approved', processedAt: nowIso,
    transferReference: 'ref_rec_ok', transferStatus: 'success', bankDetails: { ...FULL_BANK },
  });
  await seedPayout(`${RUN}_r_pending`, { teacherId: TEACHER, amount: 3000, bankDetails: { ...FULL_BANK } });

  // Auth: unauthenticated 401, non-admin 403.
  const noAuth = await api('POST', '/api/admin/payouts/recover-unverified', { body: {} });
  assert.equal(noAuth.status, 401, JSON.stringify(noAuth.json));
  const asTeacher = await api('POST', '/api/admin/payouts/recover-unverified', { token: teacherToken, body: {} });
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));

  // Dry-run.
  paystackCalls = 0;
  installPaystackStub();
  try {
    var dry = await api('POST', '/api/admin/payouts/recover-unverified', { token: adminToken, body: {} });
  } finally {
    uninstallPaystackStub();
  }
  assert.equal(dry.status, 200, JSON.stringify(dry.json));
  assert.equal(dry.json.apply, false);
  assert.equal(paystackCalls, 0, 'dry-run never calls Paystack');
  const candIds = dry.json.candidates.map((c) => c.id).sort();
  assert.deepEqual(candIds, [`${RUN}_r_incident`, `${RUN}_r_sim`, `${RUN}_r_verify`].sort());
  const incident = dry.json.candidates.find((c) => c.id === `${RUN}_r_incident`);
  assert.equal(incident.transferReference, null);
  assert.equal(incident.transferStatus, null);
  assert.equal(incident.hasBankCode, false, 'the stored-fields report shows the missing bank code');
  assert.equal(incident.accountMasked, '••••••8646', 'account number is masked in the report');
  assert.equal(incident.suspectedPath, 'silent_skip_no_transfer_attempted');
  // Dry-run wrote nothing.
  assert.equal(payoutRow(`${RUN}_r_incident`).status, 'approved');
  assert.equal(payoutRow(`${RUN}_r_incident`).recoveredAt, undefined);

  // Apply: ref_rec_verify verifies as success at Paystack.
  const w1Before = walletBalance(TEACHER);
  const w2Before = walletBalance(TEACHER2);
  process.env.PAYSTACK_SECRET_KEY = 'sk_live_testdouble42';
  stubVerifyByReference.set('ref_rec_verify', 'success');
  installPaystackStub();
  let applied;
  try {
    applied = await api('POST', '/api/admin/payouts/recover-unverified', { token: adminToken, body: { apply: true } });
  } finally {
    uninstallPaystackStub();
    delete process.env.PAYSTACK_SECRET_KEY;
  }
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const outcomeOf = (id) => applied.json.results.find((r) => r.id === id)?.outcome;
  assert.equal(outcomeOf(`${RUN}_r_incident`), 'refunded_no_reference');
  assert.equal(outcomeOf(`${RUN}_r_sim`), 'refunded_no_reference');
  assert.equal(outcomeOf(`${RUN}_r_verify`), 'verified_success');
  assert.equal(payoutRow(`${RUN}_r_incident`).status, 'failed');
  assert.match(payoutRow(`${RUN}_r_incident`).errorDetails, /Recovery \(7 Dec 2026\)/);
  assert.equal(payoutRow(`${RUN}_r_verify`).status, 'approved', 'a real transfer stays approved');
  assert.equal(payoutRow(`${RUN}_r_verify`).transferStatus, 'success', '…with its status corrected');
  assert.equal(walletBalance(TEACHER), w1Before + 17850, 'incident amount refunded; the verified 2000 NOT refunded');
  assert.equal(walletBalance(TEACHER2), w2Before + 1000, 'simulated-reference amount refunded');

  // Idempotent: a second apply plans zero candidates and moves nothing.
  const again = await api('POST', '/api/admin/payouts/recover-unverified', { token: adminToken, body: { apply: true } });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.results.length, 0);
  assert.equal(walletBalance(TEACHER), w1Before + 17850, 'no double refund');
  assert.equal(walletBalance(TEACHER2), w2Before + 1000, 'no double refund');
});

// (f) Money view freshness: an external write is in the very next response.
test('money view: a payout approved by another instance after load counts on the next money call', async () => {
  const first = await api('GET', '/api/admin/money?period=month', { token: adminToken });
  assert.equal(first.status, 200, JSON.stringify(first.json).slice(0, 300));
  const baselineFigure = first.json.flows.payoutsDisbursed;
  assert.equal(typeof baselineFigure, 'number');
  // "Another instance" commits an approved payout straight to the store.
  fake.putDoc('payout_requests', `${RUN}_external`, {
    id: `${RUN}_external`, teacherId: TEACHER, amount: 424200, status: 'approved',
    payoutMethod: 'Paystack Bank Account', bankDetails: { ...FULL_BANK },
    requestedAt: new Date().toISOString(), processedAt: new Date().toISOString(),
    transferReference: 'ref_external', transferStatus: 'success',
  });
  const second = await api('GET', '/api/admin/money?period=month', { token: adminToken });
  assert.equal(second.status, 200, JSON.stringify(second.json).slice(0, 300));
  assert.equal(second.json.flows.payoutsDisbursed, baselineFigure + 424200,
    'the forced refresh reads the store, not the instance snapshot');
});
