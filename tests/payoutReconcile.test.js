// Payout recovery reconciliation — HTTP coverage (7 Dec 2026).
//
// The follow-on incident: the payout recovery's first live apply
// refunded manny2's ₦178.50 payout as 'refunded_transfer_not_found'
// even though the transfer had been OTP-finalised at Paystack and
// the teacher's bank credited — its single-transfer lookup collapsed
// ANY status:false Paystack response into "not found" (message
// discarded), so the teacher held the money twice (bank + wallet).
//
// These tests boot the real server against a fake Firestore (the
// payoutVerification pattern) with a stubbed Paystack and prove:
//   (a) the HARDENED recovery verification: a single-fetch 404 /
//       status:false no longer refunds when the transfers LIST finds
//       the transfer successful — by reference, and by the composite
//       amount + recipient account + date match — with the Paystack
//       evidence surfaced on the result;
//   (b) the reconcile action reverses a recovery refund exactly
//       once, restores the record to approved/success, and is
//       idempotent — and REFUSES, writing nothing, when the wallet
//       cannot cover the reversal;
//   (c) a definitive not-found (both lookups miss on an explicit
//       Paystack not-found) leaves the recovered record untouched —
//       the refund stands;
//   (d) Paystack 500s classify 'unproven' with ZERO writes in both
//       the recovery and the reconcile;
//   (e) verification is GET-only: no transfer is ever created.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

const SECRET = ['payout', 'reconcile', 'test', 'key'].join('-');
process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = SECRET;
process.env.DB_ENCRYPTION_KEY = 'payout-reconcile-test-key';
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

// ── Fake Firestore (same shape as tests/payoutVerification.test.js) ──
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
const RUN = `pr${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const TEACHER = `${RUN}_teacher`;
const TEACHER2 = `${RUN}_teacher2`;
const FULL_BANK = { accountNumber: '0042698646', accountName: 'Vera Teacher', bankCode: '058', bankName: 'Guaranty Trust Bank' };
const BANK2 = { accountNumber: '0123456789', accountName: 'Second Teacher', bankCode: '058', bankName: 'Guaranty Trust Bank' };
// The errorDetails the SHIPPED recovery wrote on a not-found refund
// (the live record carries this text; the reconcile keys on the
// structured stamps, kept here for seed fidelity).
const SHIPPED_NOT_FOUND_ERROR = 'Recovery (7 Dec 2026): Paystack has no transfer under the reference stored for this payout — the money never moved. The amount has been refunded to the teacher\'s wallet; the teacher may request a new payout.';

fake.putDoc('users', ADMIN, { uid: ADMIN, email: `${ADMIN}@test.local`, role: 'Admin', displayName: 'PR Admin', status: 'active' });
fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'Vera Teacher', status: 'active' });
fake.putDoc('users', TEACHER2, { uid: TEACHER2, email: `${TEACHER2}@test.local`, role: 'Teacher', displayName: 'Second Teacher', status: 'active' });
fake.putDoc('teachers', TEACHER, { id: TEACHER, uid: TEACHER, name: 'Vera Teacher', status: 'active', verified: true, bankDetails: { ...FULL_BANK, verifiedAt: new Date().toISOString() } });
fake.putDoc('teachers', TEACHER2, { id: TEACHER2, uid: TEACHER2, name: 'Second Teacher', status: 'active', verified: true, bankDetails: { ...BANK2, verifiedAt: new Date().toISOString() } });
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

const seedPayout = async (id, fields) => {
  await db.insert('payout_requests', {
    id, payoutMethod: 'Paystack Bank Account', status: 'pending',
    requestedAt: new Date().toISOString(), ...fields,
  });
};

// A record in the exact state the shipped recovery left behind when
// it refunded on a (possibly false) not-found.
const seedRecoveryRefunded = async (id, fields) => {
  await seedPayout(id, {
    status: 'failed',
    transferStatus: 'otp',
    processedAt: new Date().toISOString(),
    recoveredAt: new Date().toISOString(),
    recoveryMarker: 'payout_recovery_2026_12_07',
    recoveryOutcome: 'refunded_transfer_not_found',
    errorDetails: SHIPPED_NOT_FOUND_ERROR,
    ...fields,
  });
};

// ── Paystack fetch stub ─────────────────────────────────────────────
// singleFetch: reference → 'found:<status>' | 'notfound' | 'error'.
// listTransfers: the transfers the list endpoint returns (page 1).
// listError: when true, the list endpoint 500s.
const realFetch = globalThis.fetch;
let paystackCalls = 0;
let postTransferCalls = 0;
const singleFetch = new Map();
let listTransfers = [];
let listError = false;

function installPaystackStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.paystack.co/')) return realFetch(url, opts);
    paystackCalls += 1;
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
    const parsed = new URL(u);
    if (parsed.pathname.includes('/transferrecipient')) return json({ status: true, data: { recipient_code: 'RCP_test_stub' } });
    if (parsed.pathname === '/transfer' && (opts.method || 'GET') === 'POST') {
      postTransferCalls += 1;
      return json({ status: false, message: 'tests must never create a transfer' }, 500);
    }
    if (parsed.pathname === '/transfer') {
      if (listError) return json({ status: false, message: 'An unexpected error occurred' }, 500);
      const page = Number(parsed.searchParams.get('page') || 1);
      const data = page === 1 ? listTransfers : [];
      return json({ status: true, message: 'Transfers retrieved', data, meta: { total: listTransfers.length, skipped: 0, perPage: 50, page, pageCount: 1 } });
    }
    if (parsed.pathname.startsWith('/transfer/')) {
      const ref = decodeURIComponent(parsed.pathname.slice('/transfer/'.length));
      const behaviour = singleFetch.get(ref) || 'notfound';
      if (behaviour === 'notfound') return json({ status: false, message: 'Transfer not found' }, 404);
      if (behaviour === 'error') return json({ status: false, message: 'An unexpected error occurred' }, 500);
      const status = behaviour.slice('found:'.length);
      return json({ status: true, message: 'Transfer retrieved', data: { status, reference: ref } });
    }
    return json({ status: false, message: 'unexpected Paystack call in test' }, 500);
  };
}
function uninstallPaystackStub() {
  globalThis.fetch = realFetch;
}

const withStub = async (fn) => {
  process.env.PAYSTACK_SECRET_KEY = 'sk_live_testdouble42';
  installPaystackStub();
  try {
    return await fn();
  } finally {
    uninstallPaystackStub();
    delete process.env.PAYSTACK_SECRET_KEY;
  }
};

const transferShape = ({ reference, status, amount, account, createdAt }) => ({
  reference,
  status,
  amount,
  recipient: { details: { account_number: account, account_name: 'Stub Recipient', bank_code: '058' } },
  createdAt: createdAt || new Date().toISOString(),
});

// (a) Hardened recovery: single-fetch says not-found, the LIST finds
// the transfer successful — verified, NO refund. (Regression pin for
// the live mis-settlement.)
test('recovery (hardened): a single-fetch not-found does NOT refund when the transfers list finds the transfer successful', async () => {
  const nowIso = new Date().toISOString();
  await seedPayout(`${RUN}_a_listed`, {
    teacherId: TEACHER, amount: 17850, status: 'approved', processedAt: nowIso,
    transferReference: 'ref_listed_success', transferStatus: 'otp', bankDetails: { ...FULL_BANK },
  });
  // Composite-match sibling: the stored reference resolves nowhere,
  // but a list transfer matches amount + recipient account + date.
  await seedPayout(`${RUN}_a_composite`, {
    teacherId: TEACHER2, amount: 6000, status: 'approved', processedAt: nowIso,
    transferReference: 'ref_damaged_bytes', transferStatus: 'otp', bankDetails: { ...BANK2 },
  });
  singleFetch.set('ref_listed_success', 'notfound');
  singleFetch.set('ref_damaged_bytes', 'notfound');
  listTransfers = [
    transferShape({ reference: 'ref_listed_success', status: 'success', amount: 17850, account: '0042698646', createdAt: nowIso }),
    transferShape({ reference: 'ref_actual_other', status: 'success', amount: 6000, account: '0123456789', createdAt: nowIso }),
  ];
  listError = false;

  const w1Before = walletBalance(TEACHER);
  const w2Before = walletBalance(TEACHER2);
  const applied = await withStub(() => api('POST', '/api/admin/payouts/recover-unverified', { token: adminToken, body: { apply: true } }));
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const resultOf = (id) => applied.json.results.find((r) => r.id === id);

  const listed = resultOf(`${RUN}_a_listed`);
  assert.equal(listed.outcome, 'verified_success', 'the list lookup overrules the single-fetch miss');
  assert.equal(listed.matchedBy, 'reference');
  assert.equal(listed.paystackEvidence.byReference.httpStatus, 404, 'the single-fetch evidence is preserved, not discarded');
  assert.equal(listed.paystackEvidence.byReference.message, 'Transfer not found');
  assert.equal(listed.paystackEvidence.byList.matchedBy, 'reference');
  assert.equal(payoutRow(`${RUN}_a_listed`).status, 'approved');
  assert.equal(payoutRow(`${RUN}_a_listed`).transferStatus, 'success');

  const composite = resultOf(`${RUN}_a_composite`);
  assert.equal(composite.outcome, 'verified_success');
  assert.equal(composite.matchedBy, 'amount_recipient_date');
  assert.equal(composite.matchedReference, 'ref_actual_other');
  assert.equal(payoutRow(`${RUN}_a_composite`).transferStatus, 'success');

  assert.equal(walletBalance(TEACHER), w1Before, 'NO refund — the money really moved');
  assert.equal(walletBalance(TEACHER2), w2Before, 'NO refund on the composite match either');
  assert.equal(postTransferCalls, 0, 'verification never creates a transfer');
});

// (d, recovery half) Paystack 500s: 'unproven', zero writes.
test('recovery (hardened): Paystack 500s classify unproven and write nothing', async () => {
  const nowIso = new Date().toISOString();
  await seedPayout(`${RUN}_d_rec`, {
    teacherId: TEACHER, amount: 3000, status: 'approved', processedAt: nowIso,
    transferReference: 'ref_always_500', transferStatus: 'otp', bankDetails: { ...FULL_BANK },
  });
  singleFetch.set('ref_always_500', 'error');
  listError = true;
  const wBefore = walletBalance(TEACHER);
  const applied = await withStub(() => api('POST', '/api/admin/payouts/recover-unverified', { token: adminToken, body: { apply: true } }));
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const result = applied.json.results.find((r) => r.id === `${RUN}_d_rec`);
  assert.equal(result.outcome, 'unproven');
  assert.ok(result.paystackEvidence, 'evidence attached to the unproven result');
  const row = payoutRow(`${RUN}_d_rec`);
  assert.equal(row.status, 'approved', 'record untouched');
  assert.equal(row.recoveredAt, undefined, 'no recovery stamp written');
  assert.equal(walletBalance(TEACHER), wBefore, 'no refund on a guess');
  listError = false;
});

// Reconcile auth: 401 unauthenticated, 403 non-admin.
test('reconcile: unauthenticated is 401 and a non-admin is 403', async () => {
  const noAuth = await api('POST', '/api/admin/payouts/reconcile-recovery', { body: {} });
  assert.equal(noAuth.status, 401, JSON.stringify(noAuth.json));
  const asTeacher = await api('POST', '/api/admin/payouts/reconcile-recovery', { token: teacherToken, body: {} });
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));
});

// (b) Reconcile: dry-run reports diagnostics and writes nothing;
// apply reverses the erroneous refund exactly once and restores the
// record; a second apply is a no-op (idempotent).
test('reconcile: apply reverses a recovery refund exactly once and restores the record to approved/success', async () => {
  await seedRecoveryRefunded(`${RUN}_b_main`, {
    teacherId: TEACHER, amount: 17850,
    transferReference: 'ref_recon_success', bankDetails: { ...FULL_BANK },
  });
  singleFetch.set('ref_recon_success', 'found:success');
  listTransfers = [];
  listError = false;

  // Dry-run: candidate reported with reference diagnostics, no
  // Paystack call, no writes.
  paystackCalls = 0;
  const dry = await api('POST', '/api/admin/payouts/reconcile-recovery', { token: adminToken, body: {} });
  assert.equal(dry.status, 200, JSON.stringify(dry.json));
  assert.equal(dry.json.apply, false);
  assert.equal(paystackCalls, 0, 'dry-run never calls Paystack');
  const candidate = dry.json.candidates.find((c) => c.id === `${RUN}_b_main`);
  assert.ok(candidate, 'the recovery-refunded record is in scope');
  assert.equal(candidate.referenceDiagnostics.length, 'ref_recon_success'.length);
  assert.equal(candidate.referenceDiagnostics.charsetOk, true);
  assert.equal(candidate.referenceDiagnostics.containsEllipsis, false);
  assert.match(candidate.plannedAction, /ONLY if Paystack verifies it successful/);
  assert.equal(payoutRow(`${RUN}_b_main`).reconciledAt, undefined, 'dry-run wrote nothing');

  // Apply: the wallet (which holds the erroneous refund) is debited
  // exactly once; the record is restored.
  const wBefore = walletBalance(TEACHER);
  const applied = await withStub(() => api('POST', '/api/admin/payouts/reconcile-recovery', { token: adminToken, body: { apply: true } }));
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const result = applied.json.results.find((r) => r.id === `${RUN}_b_main`);
  assert.equal(result.outcome, 'reconciled_refund_reversed');
  assert.equal(result.reversedAmount, 17850);
  assert.equal(walletBalance(TEACHER), wBefore - 17850, 'erroneous refund reversed exactly once');
  const row = payoutRow(`${RUN}_b_main`);
  assert.equal(row.status, 'approved', 'record restored to paid');
  assert.equal(row.transferStatus, 'success');
  assert.ok(row.reconciledAt, 'reconcile stamp written');
  assert.equal(row.reconcileMarker, 'payout_reconcile_2026_12_07');
  assert.match(row.reconcileNote, /Reconciliation \(7 Dec 2026\)/);
  assert.match(row.errorDetails, /verified SUCCESSFUL at Paystack/);

  // Idempotent: a second apply plans zero candidates, moves nothing.
  const again = await withStub(() => api('POST', '/api/admin/payouts/reconcile-recovery', { token: adminToken, body: { apply: true } }));
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.results.length, 0);
  assert.equal(walletBalance(TEACHER), wBefore - 17850, 'no second reversal');
  const dryAgain = await api('POST', '/api/admin/payouts/reconcile-recovery', { token: adminToken, body: {} });
  assert.equal(dryAgain.json.candidates.find((c) => c.id === `${RUN}_b_main`), undefined, 'reconciled record dropped out of scope');
});

// (b2) Reconcile refusal: the wallet cannot cover the reversal.
test('reconcile: reversal is refused with no writes when the wallet cannot cover it', async () => {
  await seedRecoveryRefunded(`${RUN}_b_refuse`, {
    teacherId: TEACHER2, amount: 9000,
    transferReference: 'ref_recon_refuse', bankDetails: { ...BANK2 },
  });
  singleFetch.set('ref_recon_refuse', 'found:success');
  // Drain TEACHER2's wallet below the refunded amount.
  const wallet2 = db.findOne('wallets', (w) => w.uid === TEACHER2);
  await db.update('wallets', wallet2.id, { balance: 4000 });

  const applied = await withStub(() => api('POST', '/api/admin/payouts/reconcile-recovery', { token: adminToken, body: { apply: true } }));
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const result = applied.json.results.find((r) => r.id === `${RUN}_b_refuse`);
  assert.equal(result.outcome, 'reversal_refused_insufficient_balance');
  assert.equal(result.walletBalance, 4000);
  assert.equal(result.requiredAmount, 9000);
  assert.equal(walletBalance(TEACHER2), 4000, 'wallet untouched');
  const row = payoutRow(`${RUN}_b_refuse`);
  assert.equal(row.status, 'failed', 'record left exactly as the recovery left it');
  assert.equal(row.reconciledAt, undefined);
});

// (c) Definitive not-found: both lookups miss on an explicit
// not-found — the refund stands, the record is untouched.
test('reconcile: a definitive not-found leaves the recovered record exactly as it was', async () => {
  await seedRecoveryRefunded(`${RUN}_c_gone`, {
    teacherId: TEACHER, amount: 77700,
    transferReference: 'ref_truly_gone', bankDetails: { ...FULL_BANK },
  });
  singleFetch.set('ref_truly_gone', 'notfound');
  listTransfers = [
    // A different transfer entirely — neither reference nor the
    // composite (amount differs) can match.
    transferShape({ reference: 'ref_unrelated', status: 'success', amount: 12300, account: '0042698646' }),
  ];
  listError = false;
  const wBefore = walletBalance(TEACHER);
  const applied = await withStub(() => api('POST', '/api/admin/payouts/reconcile-recovery', { token: adminToken, body: { apply: true } }));
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const result = applied.json.results.find((r) => r.id === `${RUN}_c_gone`);
  assert.equal(result.outcome, 'refund_stands_not_found');
  assert.equal(result.paystackEvidence.byReference.outcome, 'not_found');
  assert.equal(result.paystackEvidence.byList.outcome, 'ok');
  const row = payoutRow(`${RUN}_c_gone`);
  assert.equal(row.status, 'failed');
  assert.equal(row.errorDetails, SHIPPED_NOT_FOUND_ERROR, 'record byte-identical to the recovery’s settlement');
  assert.equal(row.reconciledAt, undefined);
  assert.equal(walletBalance(TEACHER), wBefore, 'the (correct) refund is not reversed');
});

// (d, reconcile half) Paystack 500s: 'unproven', zero writes.
test('reconcile: Paystack 500s classify unproven and write nothing', async () => {
  await seedRecoveryRefunded(`${RUN}_d_recon`, {
    teacherId: TEACHER, amount: 3000,
    transferReference: 'ref_recon_500', bankDetails: { ...FULL_BANK },
  });
  singleFetch.set('ref_recon_500', 'error');
  listError = true;
  const wBefore = walletBalance(TEACHER);
  const applied = await withStub(() => api('POST', '/api/admin/payouts/reconcile-recovery', { token: adminToken, body: { apply: true } }));
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  const result = applied.json.results.find((r) => r.id === `${RUN}_d_recon`);
  assert.equal(result.outcome, 'unproven');
  assert.ok(result.paystackEvidence, 'evidence attached');
  const row = payoutRow(`${RUN}_d_recon`);
  assert.equal(row.status, 'failed', 'record untouched');
  assert.equal(row.reconciledAt, undefined);
  assert.equal(walletBalance(TEACHER), wBefore, 'no reversal on a guess');
  listError = false;
  assert.equal(postTransferCalls, 0, 'verification stayed GET-only across the whole file');
});
