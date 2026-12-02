// Admin payment reconciliation endpoint tests.
//
// Contract under test (POST /api/admin/payments/reconcile, Admin only):
//   - Body is { reference } only; a missing/blank reference is a 400
//     and writes NOTHING. Non-admins get 403, no token 401.
//   - The transaction is verified server-to-server with Paystack; the
//     amount, metadata and customer email come ONLY from that verified
//     response, never from the request.
//   - Paystack reporting anything but success writes NOTHING
//     ('not_successful'); an unknown reference is 'not_found'.
//   - Dedicated-account (dedicated_nuban) transactions are refused
//     ('dva_out_of_scope') — they already auto-credit via the webhook.
//   - A successful charge runs through the SAME crediting path as the
//     webhook (processSuccessfulCharge): a credit stranded under a
//     foreign identifier is reconciled onto the canonical wallet
//     exactly once (orphan debited), the ledger row carries the audit
//     marker { trigger: 'admin_reconcile', adminUid }, and a second run
//     reports 'already_credited' and writes nothing.
//   - A payer that resolves to no user record follows the identity
//     fix's flagged path ('flagged' / flagged_unresolved_parent) — a
//     flagged record is written, no wallet is credited.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'reconcile-test-secret';
process.env.DB_ENCRYPTION_KEY = 'reconcile-test-key';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_reconcile';
delete process.env.PAYSTACK_WEBHOOK_SECRET;
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `rec${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;
const adminToken = tokenFor(ADMIN, 'Admin');
const parentToken = tokenFor(`${RUN}someparent`, 'Parent');

// PAYER's record deliberately carries DIFFERENT uid and id values — the
// identifier split behind the production identity seam.
const PAYER = { uid: `${RUN}_payer_uid`, docId: `${RUN}_payer_docid`, email: `${RUN}_payer@example.com` };
// The foreign identifier the pre-fix checkout put in the metadata and
// the old webhook credited: no user record owns it in any form.
const FOREIGN = `${RUN}_foreign_id`;
const GHOST = `${RUN}_ghost_id`;

const REF_STRANDED = `${RUN}_ref_stranded`;
const REF_ABANDONED = `${RUN}_ref_abandoned`;
const REF_GHOST = `${RUN}_ref_ghost`;
const REF_DVA = `${RUN}_ref_dva`;
const REF_UNKNOWN = `${RUN}_ref_unknown`;
const AMOUNT = 10153; // ₦101.53 — the production stranded top-up

// ── Paystack verify stub ────────────────────────────────────────────────
// Answers ONLY the transaction-verify calls, from fixtures keyed by
// reference. No live network anywhere in this suite.
const verifyFixtures = {
  [REF_STRANDED]: {
    ok: true, status: 200,
    body: {
      status: true,
      data: {
        status: 'success', reference: REF_STRANDED, amount: AMOUNT, currency: 'NGN',
        customer: { email: PAYER.email },
        metadata: { parentId: FOREIGN, paymentType: 'wallet_topup' },
        authorization: { channel: 'card' },
      },
    },
  },
  [REF_ABANDONED]: {
    ok: true, status: 200,
    body: {
      status: true,
      data: {
        status: 'abandoned', reference: REF_ABANDONED, amount: 5000, currency: 'NGN',
        customer: { email: PAYER.email },
        metadata: { parentId: PAYER.uid, paymentType: 'wallet_topup' },
        authorization: { channel: 'card' },
      },
    },
  },
  [REF_GHOST]: {
    ok: true, status: 200,
    body: {
      status: true,
      data: {
        status: 'success', reference: REF_GHOST, amount: 4000, currency: 'NGN',
        customer: { email: `${RUN}_ghost@example.com` },
        metadata: { parentId: GHOST, paymentType: 'wallet_topup' },
        authorization: { channel: 'card' },
      },
    },
  },
  [REF_DVA]: {
    ok: true, status: 200,
    body: {
      status: true,
      data: {
        status: 'success', reference: REF_DVA, amount: 5000, currency: 'NGN',
        customer: { email: PAYER.email, customer_code: `${RUN}_cus` },
        metadata: {},
        authorization: { channel: 'dedicated_nuban' },
      },
    },
  },
};
const realFetch = global.fetch;
global.fetch = async (url, opts = {}) => {
  const u = String(url);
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
  // Anything else (email providers etc.) fails soft.
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

// ── Write spies ─────────────────────────────────────────────────────────
// The route and these tests share the one exported db object, so
// wrapping db.insert / db.update observes every write attempted.
const insertCalls = [];
const updateCalls = [];
const realInsert = db.insert;
const realUpdate = db.update;
db.insert = async (collection, doc) => {
  insertCalls.push({ collection, doc });
  return realInsert(collection, doc);
};
db.update = async (collection, id, updates) => {
  updateCalls.push({ collection, id, updates });
  return realUpdate(collection, id, updates);
};
const writeCounts = () => ({ inserts: insertCalls.length, updates: updateCalls.length });
const walletBalance = (uid) => {
  const w = db.findOne('wallets', x => x.uid === uid);
  return w ? Number(w.balance) : null;
};

let server;
let base;
const post = async (body, { token } = {}) => {
  const res = await realFetch(`${base}/api/admin/payments/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

before(async () => {
  await serverModule.ensureDb();
  await db.insert('users', { id: PAYER.docId, uid: PAYER.uid, email: PAYER.email, role: 'Parent', roles: ['Parent'], displayName: 'Reconcile Parent' });
  // The stranded payment's production shape: money parked in a wallet
  // keyed by the foreign identifier, with a plain (unflagged) ledger row.
  await db.insert('wallets', { uid: FOREIGN, balance: AMOUNT, escrow: 0 });
  await db.insert('transactions', {
    fromUserId: 'system', toUserId: FOREIGN, amount: AMOUNT, type: 'wallet_topup',
    paymentProcessor: 'paystack', paymentReference: REF_STRANDED, date: new Date().toISOString(),
  });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.insert = realInsert;
  db.update = realUpdate;
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
});

test('non-admin is refused 403 and nothing is written', async () => {
  const beforeCounts = writeCounts();
  const res = await post({ reference: REF_STRANDED }, { token: parentToken });
  assert.equal(res.status, 403, JSON.stringify(res.json));
  assert.deepEqual(writeCounts(), beforeCounts, 'no writes attempted');
  assert.equal(walletBalance(FOREIGN), AMOUNT, 'orphan wallet untouched');
});

test('missing token is refused 401', async () => {
  const res = await post({ reference: REF_STRANDED }, {});
  assert.equal(res.status, 401, JSON.stringify(res.json));
  assert.equal(walletBalance(FOREIGN), AMOUNT);
});

test('missing or blank reference is a 400 and writes nothing', async () => {
  const beforeCounts = writeCounts();
  const missing = await post({}, { token: adminToken });
  assert.equal(missing.status, 400, JSON.stringify(missing.json));
  const blank = await post({ reference: '   ' }, { token: adminToken });
  assert.equal(blank.status, 400, JSON.stringify(blank.json));
  assert.deepEqual(writeCounts(), beforeCounts, 'no writes attempted');
});

test('unknown reference reports not_found and writes nothing', async () => {
  const beforeCounts = writeCounts();
  const res = await post({ reference: REF_UNKNOWN }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, false);
  assert.equal(res.json.status, 'not_found');
  assert.deepEqual(writeCounts(), beforeCounts, 'no writes attempted');
});

test('a payment Paystack does not report as successful writes nothing', async () => {
  const beforeCounts = writeCounts();
  const res = await post({ reference: REF_ABANDONED }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, false);
  assert.equal(res.json.status, 'not_successful');
  assert.equal(res.json.paystackStatus, 'abandoned');
  assert.deepEqual(writeCounts(), beforeCounts, 'no writes attempted');
  assert.equal(walletBalance(PAYER.uid), null, 'no wallet was created for the payer');
});

test('dedicated-account deposits are refused out of scope and write nothing', async () => {
  const beforeCounts = writeCounts();
  const res = await post({ reference: REF_DVA }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, false);
  assert.equal(res.json.status, 'dva_out_of_scope');
  assert.deepEqual(writeCounts(), beforeCounts, 'no writes attempted');
  assert.equal(walletBalance(PAYER.uid), null, 'no wallet was created for the payer');
});

test('happy path: the stranded credit is reconciled onto the canonical wallet exactly once, with the admin audit marker', async () => {
  const res = await post({ reference: REF_STRANDED }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(res.json.status, 'credited');
  assert.equal(res.json.email, PAYER.email);
  assert.equal(res.json.amountKobo, AMOUNT);
  assert.equal(res.json.reconciled, true);
  assert.equal(res.json.reconciledFrom, FOREIGN);

  assert.equal(walletBalance(PAYER.uid), AMOUNT, 'canonical wallet received the stranded amount');
  assert.equal(walletBalance(FOREIGN), 0, 'orphan wallet was debited');

  const credit = db.findOne('transactions', t => t.paymentReference === REF_STRANDED && t.toUserId === PAYER.uid);
  assert.ok(credit, 'a credit ledger row exists for the canonical parent');
  assert.equal(credit.type, 'wallet_topup');
  assert.equal(credit.status, 'reconciled');
  assert.equal(credit.reconciledFrom, FOREIGN);
  assert.equal(credit.amount, AMOUNT);
  assert.equal(credit.trigger, 'admin_reconcile', 'audit marker names the trigger');
  assert.equal(credit.adminUid, ADMIN, 'audit marker names the acting admin');
});

test('second run reports already_credited and writes nothing more', async () => {
  const beforeCounts = writeCounts();
  const res = await post({ reference: REF_STRANDED }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(res.json.status, 'already_credited');
  assert.deepEqual(writeCounts(), beforeCounts, 'no writes attempted');
  assert.equal(walletBalance(PAYER.uid), AMOUNT, 'canonical wallet unchanged — exactly one credit');
  assert.equal(walletBalance(FOREIGN), 0);
  const credits = db.find('transactions', t => t.paymentReference === REF_STRANDED && t.toUserId === PAYER.uid && !String(t.status || '').startsWith('flagged'));
  assert.equal(credits.length, 1, 'exactly one canonical credit row for the reference');
});

test('an unresolvable payer follows the flagged path: flagged record written, no wallet credited', async () => {
  const res = await post({ reference: REF_GHOST }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, false);
  assert.equal(res.json.status, 'flagged');
  assert.equal(res.json.flagStatus, 'flagged_unresolved_parent');

  const flag = db.findOne('transactions', t => t.paymentReference === REF_GHOST);
  assert.ok(flag, 'a flagged ledger record exists');
  assert.equal(flag.status, 'flagged_unresolved_parent');
  assert.equal(flag.toUserId, GHOST);
  assert.equal(flag.trigger, 'admin_reconcile', 'the flagged row also carries the audit marker');
  assert.equal(flag.adminUid, ADMIN);
  // No resolved account was credited; the amount is parked under the
  // raw identifier per the flagged path's semantics, awaiting a human.
  assert.equal(walletBalance(PAYER.uid), AMOUNT, 'the payer wallet from the earlier test is untouched by the ghost run');
  assert.equal(walletBalance(GHOST), 4000, 'amount parked under the raw identifier, not credited to any account');
});
