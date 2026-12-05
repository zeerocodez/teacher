// Auto top-up reconcile — HTTP + sweep coverage (5 Dec 2026).
//
// Emmanuel's directive: "Parents wallets should reconcile
// automatically after topup." The incident: a parent paid ₦203.05 at
// 14:16, Paystack's charge.success webhook sat "Pending" for 35+
// minutes, and the wallet only credited when an admin ran the manual
// Reconcile a Payment tool.
//
// Two automatic paths are proven here, exactly-once against the
// webhook and each other via the shared paymentReference dedupe:
//   1. RETURN PATH — the browser comes back from Paystack carrying
//      ?trxref=<reference>; the client hands the reference to
//      POST /api/parents/wallet/topup with NO amount, and the server
//      credits the VERIFIED Paystack amount (the incident's trap: the
//      parent asked for ₦200, Paystack charged ₦203.05 with its fee
//      on top — a client-stated amount would fail verification).
//   2. SWEEPER — runTopupReconcileSweep verifies 'pending_topups'
//      records (written at checkout initialisation) that were never
//      credited and credits the paid ones through
//      processSuccessfulCharge with audit trigger
//      'auto_reconcile_sweep'.
// Plus: checkout writes the pending record; a wrong-parent reference
// is refused on the return path; the Phase-1 money guard refuses
// both paths on a fallback instance.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { readFileSync } from 'node:fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['auto', 'topup', 'reconcile', 'test', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'auto-topup-reconcile-test-key';
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_autotopup';
delete process.env.PAYSTACK_WEBHOOK_SECRET;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;

// ── Fake Firestore (same shape as tests/moneyPathHttp.test.js) ──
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
const RUN = `atr${Date.now().toString(36)}`;
const PARENT = `${RUN}_parent`;
const OTHER = `${RUN}_other`;

fake.putDoc('users', PARENT, { uid: PARENT, email: `${PARENT}@test.local`, role: 'Parent', displayName: 'ATR Parent', status: 'active' });
fake.putDoc('users', OTHER, { uid: OTHER, email: `${OTHER}@test.local`, role: 'Parent', displayName: 'ATR Other', status: 'active' });
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });
// ₦91.53 — the incident parent's balance while the ₦203.05 sat pending.
fake.putDoc('wallets', 'w_parent', { id: 'w_parent', uid: PARENT, balance: 9153, escrow: 0 });
fake.putDoc('wallets', 'w_other', { id: 'w_other', uid: OTHER, balance: 0, escrow: 0 });

// ── References ──────────────────────────────────────────────────────
const REF_INIT = `${RUN}_ref_init`;       // returned by the initialize stub
const REF_RET = `${RUN}_ref_return`;      // return-path credit (fee-on-top shape)
const REF_WH = `${RUN}_ref_webhookfirst`;// webhook credits first
const REF_WRONG = `${RUN}_ref_wrong`;     // belongs to OTHER
const REF_GUARD = `${RUN}_ref_guard`;     // return-path guard refusal
const REF_SWEEP = `${RUN}_ref_sweep`;     // stranded, sweep credits
const REF_AB = `${RUN}_ref_abandoned`;    // stranded, abandoned at Paystack
const REF_UNK = `${RUN}_ref_unknown`;     // stranded, unknown to Paystack
const REF_SGUARD = `${RUN}_ref_sguard`;   // sweep guard refusal, then credit
const REF_SEAL = `${RUN}_ref_seal`;       // webhook credits, sweep seals

const successTx = (reference, amount, parentId, email) => ({
  ok: true, status: 200,
  body: {
    status: true,
    data: {
      status: 'success', reference, amount, currency: 'NGN',
      customer: { email },
      metadata: { parentId, paymentType: 'wallet_topup' },
      authorization: { channel: 'bank' },
    },
  },
});
const verifyFixtures = {
  [REF_RET]: successTx(REF_RET, 20305, PARENT, `${PARENT}@test.local`),
  [REF_WH]: successTx(REF_WH, 5000, PARENT, `${PARENT}@test.local`),
  [REF_WRONG]: successTx(REF_WRONG, 9000, OTHER, `${OTHER}@test.local`),
  [REF_GUARD]: successTx(REF_GUARD, 4000, PARENT, `${PARENT}@test.local`),
  [REF_SWEEP]: successTx(REF_SWEEP, 7500, PARENT, `${PARENT}@test.local`),
  [REF_SGUARD]: successTx(REF_SGUARD, 6200, PARENT, `${PARENT}@test.local`),
  [REF_AB]: {
    ok: true, status: 200,
    body: {
      status: true,
      data: {
        status: 'abandoned', reference: REF_AB, amount: 5000, currency: 'NGN',
        customer: { email: `${PARENT}@test.local` },
        metadata: { parentId: PARENT, paymentType: 'wallet_topup' },
        authorization: { channel: 'card' },
      },
    },
  },
};

// ── Paystack fetch stub ─────────────────────────────────────────────
// Intercepts ONLY api.paystack.co; the suite's own HTTP calls use
// realFetch captured here, before the stub is installed.
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('api.paystack.co/transaction/initialize')) {
    const body = { status: true, data: { authorization_url: 'https://checkout.paystack.com/test', reference: REF_INIT } };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }
  const verifyMatch = u.match(/api\.paystack\.co\/transaction\/verify\/(.+)$/);
  if (verifyMatch) {
    const fixture = verifyFixtures[decodeURIComponent(verifyMatch[1])];
    if (fixture) {
      return { ok: fixture.ok, status: fixture.status, json: async () => fixture.body, text: async () => JSON.stringify(fixture.body) };
    }
    return { ok: false, status: 404, json: async () => ({ status: false, message: 'Transaction not found' }), text: async () => '' };
  }
  if (u.includes('api.paystack.co')) {
    return { ok: false, status: 404, json: async () => ({ status: false, message: 'not stubbed' }), text: async () => '' };
  }
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  // Anything else (email providers etc.) fails soft, like the
  // reconcile suite's stub.
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const { recordTopupSweepRun, readTopupSweepRun } = await import('../server/lib/cronRuns.js');
const app = serverModule.default;
const db = dbModule.db;

const SECRET = process.env.JWT_SECRET;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const parentToken = tokenFor(PARENT, 'Parent');

let server;
let base;

before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  dbModule.__setBackendFallbackForTests(false);
  dbModule.__stopDbBackgroundSync();
  server?.close();
});

const api = async (method, path, { token, body } = {}) => {
  const res = await realFetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};

const balanceOf = (uid) => {
  const w = db.findOne('wallets', (x) => x.uid === uid);
  return w ? Number(w.balance) : null;
};
const creditRows = (reference) => db.find('transactions', (t) => t.paymentReference === reference && t.type === 'wallet_topup');
const pendingRecord = (reference) => db.findOne('pending_topups', (r) => r.reference === reference);
const stalePending = async (reference) => {
  await db.insert('pending_topups', {
    id: `pt_${reference}`,
    reference,
    parentId: PARENT,
    provider: 'paystack',
    paymentType: 'wallet_topup',
    amountMinor: 5000,
    currency: 'NGN',
    amountNgnMinor: 5000,
    status: 'initialised',
    createdAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
  });
};
const webhookCharge = (reference, amount, parentId) => api('POST', '/api/payments/webhook', {
  body: {
    event: 'charge.success',
    data: {
      status: 'success', reference, amount, currency: 'NGN',
      metadata: { parentId, paymentType: 'wallet_topup' },
      customer: { email: `${parentId}@test.local` },
      authorization: { channel: 'bank' },
    },
  },
});
const GRACE = { graceMs: 10 * 60 * 1000 };

// ── Checkout writes the pending record ──────────────────────────────
test('checkout: a wallet_topup initialisation writes the pending_topups record the sweeper reads', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: { amount: 20000, currency: 'NGN', provider: 'paystack', paymentType: 'wallet_topup' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.reference, REF_INIT);
  const record = pendingRecord(REF_INIT);
  assert.ok(record, 'pending record exists');
  assert.equal(record.status, 'initialised');
  assert.equal(record.parentId, PARENT, 'record carries the canonical payer from the token');
  assert.equal(record.amountMinor, 20000);
  assert.equal(record.currency, 'NGN');
  assert.equal(record.provider, 'paystack');
});

// ── Return path ─────────────────────────────────────────────────────
test('return path: reference-only submission credits the VERIFIED amount (fee-on-top shape)', async () => {
  const beforeBal = balanceOf(PARENT);
  const res = await api('POST', '/api/parents/wallet/topup', {
    token: parentToken,
    body: { reference: REF_RET },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.ok(!res.json.duplicate, 'first credit is not a duplicate');
  // The parent asked for ₦200; Paystack charged ₦203.05. The credit
  // is the verified 20305 kobo — a client-stated amount could never
  // have produced it.
  assert.equal(balanceOf(PARENT), beforeBal + 20305);
  const rows = creditRows(REF_RET);
  assert.equal(rows.length, 1, 'exactly one credit row');
  assert.equal(Number(rows[0].amount), 20305);
});

test('return path: a repeat submission reports duplicate and credits nothing more', async () => {
  const beforeBal = balanceOf(PARENT);
  const res = await api('POST', '/api/parents/wallet/topup', {
    token: parentToken,
    body: { reference: REF_RET },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.duplicate, true);
  assert.equal(balanceOf(PARENT), beforeBal);
  assert.equal(creditRows(REF_RET).length, 1);
});

test('exactly-once: the webhook arriving AFTER a return-path credit dedupes to one credit', async () => {
  const beforeBal = balanceOf(PARENT);
  const res = await webhookCharge(REF_RET, 20305, PARENT);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(balanceOf(PARENT), beforeBal, 'webhook credited nothing further');
  assert.equal(creditRows(REF_RET).length, 1, 'still exactly one credit row');
});

test('exactly-once: webhook first, return path after — the return reports duplicate', async () => {
  const beforeBal = balanceOf(PARENT);
  const wh = await webhookCharge(REF_WH, 5000, PARENT);
  assert.equal(wh.status, 200, JSON.stringify(wh.json));
  assert.equal(balanceOf(PARENT), beforeBal + 5000, 'webhook credited');
  const res = await api('POST', '/api/parents/wallet/topup', {
    token: parentToken,
    body: { reference: REF_WH },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.duplicate, true);
  assert.equal(balanceOf(PARENT), beforeBal + 5000, 'no second credit');
  assert.equal(creditRows(REF_WH).length, 1);
});

test('return path: a reference belonging to a different parent is refused and credits nobody', async () => {
  const parentBefore = balanceOf(PARENT);
  const otherBefore = balanceOf(OTHER);
  const res = await api('POST', '/api/parents/wallet/topup', {
    token: parentToken,
    body: { reference: REF_WRONG },
  });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.match(res.json.error, /different account/);
  assert.equal(balanceOf(PARENT), parentBefore);
  assert.equal(balanceOf(OTHER), otherBefore, 'the rightful owner is not credited by someone else\'s call either');
  assert.equal(creditRows(REF_WRONG).length, 0);
});

test('return path: the money guard refuses on a fallback instance (503, no credit)', async () => {
  const beforeBal = balanceOf(PARENT);
  dbModule.__setBackendFallbackForTests(true);
  try {
    const res = await api('POST', '/api/parents/wallet/topup', {
      token: parentToken,
      body: { reference: REF_GUARD },
    });
    assert.equal(res.status, 503, JSON.stringify(res.json));
    assert.equal(res.json.code, 'MONEY_PATH_UNAVAILABLE');
  } finally {
    dbModule.__setBackendFallbackForTests(false);
  }
  assert.equal(balanceOf(PARENT), beforeBal);
  assert.equal(creditRows(REF_GUARD).length, 0);
});

// ── Sweeper ─────────────────────────────────────────────────────────
test('sweep: credits a stranded top-up (no browser return) through the shared path, audited as auto_reconcile_sweep', async () => {
  await stalePending(REF_SWEEP);
  const beforeBal = balanceOf(PARENT);
  const summary = await serverModule.runTopupReconcileSweep(GRACE);
  assert.equal(summary.guardRefused, false);
  assert.equal(summary.checked, 1, 'only the stale record is in scope (the fresh checkout record is inside its grace window)');
  assert.equal(summary.credited, 1, JSON.stringify(summary));
  assert.equal(balanceOf(PARENT), beforeBal + 7500);
  const rows = creditRows(REF_SWEEP);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].trigger, 'auto_reconcile_sweep', 'the credit carries the sweep audit trigger');
  const record = pendingRecord(REF_SWEEP);
  assert.equal(record.status, 'credited');
  assert.equal(record.settledVia, 'auto_reconcile_sweep');
  // The cron_runs-style run record round-trips.
  await recordTopupSweepRun(db, { source: 'test', status: 'ok', summary });
  const runRecord = readTopupSweepRun(db);
  assert.ok(runRecord, 'run record written');
  assert.equal(runRecord.id, 'topup-reconcile-sweep');
  assert.equal(runRecord.creditedCount, 1);
});

test('sweep: abandoned and unknown checkouts are never credited', async () => {
  await stalePending(REF_AB);
  await stalePending(REF_UNK);
  const beforeBal = balanceOf(PARENT);
  const summary = await serverModule.runTopupReconcileSweep(GRACE);
  assert.equal(summary.checked, 2, JSON.stringify(summary));
  assert.equal(summary.credited, 0);
  assert.equal(summary.abandoned, 1);
  assert.equal(summary.skipped, 1, 'the unknown reference is skipped silently');
  assert.equal(balanceOf(PARENT), beforeBal);
  assert.equal(creditRows(REF_AB).length, 0);
  assert.equal(creditRows(REF_UNK).length, 0);
  assert.equal(pendingRecord(REF_AB).status, 'abandoned', 'terminal at Paystack — leaves the sweep queue');
  assert.equal(pendingRecord(REF_UNK).status, 'initialised', 'unknown stays queued for a later run');
});

test('sweep: the money guard refuses the whole run on a fallback instance; the next healthy run credits', async () => {
  await stalePending(REF_SGUARD);
  const beforeBal = balanceOf(PARENT);
  dbModule.__setBackendFallbackForTests(true);
  let refused;
  try {
    refused = await serverModule.runTopupReconcileSweep(GRACE);
  } finally {
    dbModule.__setBackendFallbackForTests(false);
  }
  assert.equal(refused.guardRefused, true);
  assert.equal(refused.checked, 0, 'a refused run inspects nothing');
  assert.equal(balanceOf(PARENT), beforeBal);
  assert.equal(pendingRecord(REF_SGUARD).status, 'initialised', 'the record was not stamped by the refused run');
  const summary = await serverModule.runTopupReconcileSweep(GRACE);
  assert.equal(summary.credited, 1, JSON.stringify(summary));
  assert.equal(balanceOf(PARENT), beforeBal + 6200);
});

test('sweep: a record the webhook already credited is sealed, never double-credited', async () => {
  await stalePending(REF_SEAL);
  const beforeBal = balanceOf(PARENT);
  const wh = await webhookCharge(REF_SEAL, 5000, PARENT);
  assert.equal(wh.status, 200, JSON.stringify(wh.json));
  assert.equal(balanceOf(PARENT), beforeBal + 5000);
  const summary = await serverModule.runTopupReconcileSweep(GRACE);
  // (The still-queued unknown reference from the earlier test is
  // legitimately re-checked and skipped by this run too, so `checked`
  // is not asserted exactly — the contract here is the seal counts.)
  assert.equal(summary.credited, 0, JSON.stringify(summary));
  assert.equal(summary.alreadyCredited, 1);
  assert.equal(balanceOf(PARENT), beforeBal + 5000, 'exactly one credit across webhook + sweep');
  assert.equal(creditRows(REF_SEAL).length, 1);
  assert.equal(pendingRecord(REF_SEAL).status, 'credited');
});

// ── Wiring (source) ─────────────────────────────────────────────────
test('wiring: the client return path, the checkout record and the sweep triggers are present in source', () => {
  const appSource = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(appSource, /trxref/, 'App.jsx reads the Paystack return reference');
  assert.match(appSource, /parents\/wallet\/topup/, 'App.jsx submits the reference to the top-up endpoint');
  const paymentsSource = readFileSync(new URL('../server/routes/payments.js', import.meta.url), 'utf8');
  assert.match(paymentsSource, /pending_topups/, 'checkout persists the pending top-up record');
  const serverSource = readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  assert.match(serverSource, /auto_reconcile_sweep/, 'the sweep credits with its audit trigger');
  assert.match(serverSource, /runTopupReconcileSweep/, 'the sweeper exists and is wired');
});
