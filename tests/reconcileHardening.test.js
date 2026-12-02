// Reconcile hardening tests — the shapes the 2 Dec 11:39 production run
// proved the first reconcile build could not handle.
//
// Production recap: the stranded ₦101.53 top-up (ref T829336365805594)
// was run through POST /api/admin/payments/reconcile and came back
// "Flagged for manual reconciliation. Payment recorded and flagged for
// reconciliation." — the flagged_unresolved_parent branch — even though
// the parent record existed. Diagnosis (RECONCILE_HARDENING_REPORT.md):
// the metadata identifier was a third form the record carries as
// neither uid nor id (identifier resolution structurally dead), and the
// email path failed because the serving instance's `users` cache was
// in the failed-load state (empty). These tests pin the hardened
// behaviour for every production-plausible shape:
//
//   1. verify metadata arrives as a JSON STRING → parsed, credited.
//   2. metadata lost its paymentType stamp, prior orphan trace exists
//      → inferred wallet_topup, credited.
//   3. email-only resolution: the orphan key is a third identifier form
//      matching neither the record's uid nor its id → credited via the
//      Paystack-verified customer email, orphan debited.
//   4. re-registered payer: the original record is GONE; a NEW record
//      carries the same email under fresh uid/id → credited to the NEW
//      record exactly once; second run already_credited.
//   5. payer absent entirely → flagged with reason
//      'payer_record_not_found', no wallet credited.
//   6. blind instance: the users collection is in the failed-load
//      state → the endpoint refuses with 503
//      'payer_lookup_unavailable' and writes NOTHING (no flagged row,
//      no parked wallet) — a blind lookup must never masquerade as a
//      payer who does not exist.
//   7. cross-user rail: a prior credit for the reference sits in a
//      DIFFERENT resolved user's canonical wallet → flagged with
//      reason 'cross_user_credit', money never moved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'reconcile-hardening-test-secret';
process.env.DB_ENCRYPTION_KEY = 'reconcile-hardening-test-key';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_hardening';
delete process.env.PAYSTACK_WEBHOOK_SECRET;
delete process.env.GEMINI_API_KEY;

const dbModule = await import('../server/db.js');
const { db } = dbModule;
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `hard${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;
const adminToken = tokenFor(ADMIN, 'Admin');

// Payer A — split uid/id record; metadata arrives as a JSON string.
const A = { uid: `${RUN}_a_uid`, docId: `${RUN}_a_docid`, email: `${RUN}_a@example.com` };
const FOREIGN_A = `${RUN}_a_foreign`;
// Payer B — metadata lost its paymentType stamp.
const B = { uid: `${RUN}_b_uid`, docId: `${RUN}_b_docid`, email: `${RUN}_b@example.com` };
const FOREIGN_B = `${RUN}_b_foreign`;
// Payer C — single-identifier record (id === uid); orphan key is a
// third form matching neither.
const C = { uid: `${RUN}_c_uid`, email: `${RUN}_c@example.com` };
const THIRD_C = `${RUN}_c_thirdform`;
// Payer D — re-registered: only the NEW record exists (fresh uid/id,
// same email as the deleted original).
const D = { uid: `${RUN}_d_new_uid`, docId: `${RUN}_d_new_docid`, email: `${RUN}_d@example.com` };
const OLDKEY_D = `${RUN}_d_oldkey`;
// Payer E — absent entirely.
const GHOST_E = `${RUN}_e_ghost`;
const EMAIL_E = `${RUN}_e@example.com`;
// Payer F + Other — cross-user rail.
const F = { uid: `${RUN}_f_uid`, docId: `${RUN}_f_docid`, email: `${RUN}_f@example.com` };
const OTHER = { uid: `${RUN}_other_uid`, docId: `${RUN}_other_docid`, email: `${RUN}_other@example.com` };
// Payer G — the blind-instance run.
const G = { uid: `${RUN}_g_uid`, docId: `${RUN}_g_docid`, email: `${RUN}_g@example.com` };
const FOREIGN_G = `${RUN}_g_foreign`;

const REF_STRING = `${RUN}_ref_string`;
const REF_NOTYPE = `${RUN}_ref_notype`;
const REF_THIRD = `${RUN}_ref_third`;
const REF_REREG = `${RUN}_ref_rereg`;
const REF_ABSENT = `${RUN}_ref_absent`;
const REF_CROSS = `${RUN}_ref_cross`;
const REF_BLIND = `${RUN}_ref_blind`;

const verifyFixtures = {
  [REF_STRING]: {
    ok: true, status: 200,
    body: { status: true, data: {
      status: 'success', reference: REF_STRING, amount: 10153, currency: 'NGN',
      customer: { email: A.email },
      // Metadata as a JSON STRING — the shape that silently dropped
      // parentId/paymentType in the first build.
      metadata: JSON.stringify({ parentId: FOREIGN_A, paymentType: 'wallet_topup' }),
      authorization: { channel: 'card' },
    } },
  },
  [REF_NOTYPE]: {
    ok: true, status: 200,
    body: { status: true, data: {
      status: 'success', reference: REF_NOTYPE, amount: 5000, currency: 'NGN',
      customer: { email: B.email },
      metadata: { parentId: FOREIGN_B },
      authorization: { channel: 'card' },
    } },
  },
  [REF_THIRD]: {
    ok: true, status: 200,
    body: { status: true, data: {
      status: 'success', reference: REF_THIRD, amount: 6200, currency: 'NGN',
      customer: { email: C.email },
      metadata: { parentId: THIRD_C, paymentType: 'wallet_topup' },
      authorization: { channel: 'card' },
    } },
  },
  [REF_REREG]: {
    ok: true, status: 200,
    body: { status: true, data: {
      status: 'success', reference: REF_REREG, amount: 7300, currency: 'NGN',
      customer: { email: D.email },
      metadata: { parentId: OLDKEY_D, paymentType: 'wallet_topup' },
      authorization: { channel: 'card' },
    } },
  },
  [REF_ABSENT]: {
    ok: true, status: 200,
    body: { status: true, data: {
      status: 'success', reference: REF_ABSENT, amount: 4400, currency: 'NGN',
      customer: { email: EMAIL_E },
      metadata: { parentId: GHOST_E, paymentType: 'wallet_topup' },
      authorization: { channel: 'card' },
    } },
  },
  [REF_CROSS]: {
    ok: true, status: 200,
    body: { status: true, data: {
      status: 'success', reference: REF_CROSS, amount: 8800, currency: 'NGN',
      customer: { email: F.email },
      metadata: { parentId: F.uid, paymentType: 'wallet_topup' },
      authorization: { channel: 'card' },
    } },
  },
  [REF_BLIND]: {
    ok: true, status: 200,
    body: { status: true, data: {
      status: 'success', reference: REF_BLIND, amount: 9900, currency: 'NGN',
      customer: { email: G.email },
      metadata: { parentId: FOREIGN_G, paymentType: 'wallet_topup' },
      authorization: { channel: 'card' },
    } },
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
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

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
const seedOrphan = async (key, amount, reference) => {
  await db.insert('wallets', { uid: key, balance: amount, escrow: 0 });
  await db.insert('transactions', {
    fromUserId: 'system', toUserId: key, amount, type: 'wallet_topup',
    paymentProcessor: 'paystack', paymentReference: reference, date: new Date().toISOString(),
  });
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
  await db.insert('users', { id: A.docId, uid: A.uid, email: A.email, role: 'Parent', roles: ['Parent'], displayName: 'Payer A' });
  await db.insert('users', { id: B.docId, uid: B.uid, email: B.email, role: 'Parent', roles: ['Parent'], displayName: 'Payer B' });
  await db.insert('users', { uid: C.uid, email: C.email, role: 'Parent', roles: ['Parent'], displayName: 'Payer C' });
  await db.insert('users', { id: D.docId, uid: D.uid, email: D.email, role: 'Parent', roles: ['Parent'], displayName: 'Payer D (re-registered)' });
  await db.insert('users', { id: F.docId, uid: F.uid, email: F.email, role: 'Parent', roles: ['Parent'], displayName: 'Payer F' });
  await db.insert('users', { id: OTHER.docId, uid: OTHER.uid, email: OTHER.email, role: 'Parent', roles: ['Parent'], displayName: 'Other User' });
  await db.insert('users', { id: G.docId, uid: G.uid, email: G.email, role: 'Parent', roles: ['Parent'], displayName: 'Payer G' });

  await seedOrphan(FOREIGN_A, 10153, REF_STRING);
  await seedOrphan(FOREIGN_B, 5000, REF_NOTYPE);
  await seedOrphan(THIRD_C, 6200, REF_THIRD);
  await seedOrphan(OLDKEY_D, 7300, REF_REREG);
  await seedOrphan(FOREIGN_G, 9900, REF_BLIND);
  // Cross-user: the prior credit for REF_CROSS sits in OTHER's
  // canonical wallet as a plain (non-flagged) credit.
  await db.insert('wallets', { uid: OTHER.uid, balance: 8800, escrow: 0 });
  await db.insert('transactions', {
    fromUserId: 'system', toUserId: OTHER.uid, amount: 8800, type: 'wallet_topup',
    paymentProcessor: 'paystack', paymentReference: REF_CROSS, date: new Date().toISOString(),
  });

  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  dbModule.__setCollectionLoadStateForTests('users', 'ok');
  db.insert = realInsert;
  db.update = realUpdate;
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
});

test('string metadata: parsed, payer resolved by verified email, stranded credit reconciled exactly once', async () => {
  const res = await post({ reference: REF_STRING }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.status, 'credited');
  assert.equal(res.json.email, A.email);
  assert.equal(res.json.reconciledFrom, FOREIGN_A);
  assert.equal(walletBalance(A.uid), 10153, 'canonical wallet credited');
  assert.equal(walletBalance(FOREIGN_A), 0, 'orphan wallet debited');
  const credit = db.findOne('transactions', t => t.paymentReference === REF_STRING && t.toUserId === A.uid);
  assert.ok(credit, 'credit ledger row exists');
  assert.equal(credit.status, 'reconciled');
  assert.equal(credit.trigger, 'admin_reconcile');
});

test('missing paymentType with a prior orphan top-up trace: inferred wallet_topup and reconciled', async () => {
  const res = await post({ reference: REF_NOTYPE }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.status, 'credited');
  assert.equal(res.json.email, B.email);
  assert.equal(walletBalance(B.uid), 5000);
  assert.equal(walletBalance(FOREIGN_B), 0, 'orphan wallet debited');
});

test('email-only resolution: orphan key is a third form matching neither record uid nor id', async () => {
  const record = db.findOne('users', u => u.uid === C.uid);
  assert.equal(record.id, C.uid, 'fixture sanity: single-identifier record (id === uid)');
  assert.notEqual(THIRD_C, C.uid);
  const res = await post({ reference: REF_THIRD }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.status, 'credited');
  assert.equal(res.json.email, C.email);
  assert.equal(walletBalance(C.uid), 6200);
  assert.equal(walletBalance(THIRD_C), 0, 'third-form orphan wallet debited');
});

test('re-registered payer: credited to the NEW record carrying the verified email, exactly once', async () => {
  const res = await post({ reference: REF_REREG }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.status, 'credited');
  assert.equal(res.json.email, D.email);
  assert.equal(res.json.reconciledFrom, OLDKEY_D);
  assert.equal(walletBalance(D.uid), 7300, 'the new record’s wallet received the stranded amount');
  assert.equal(walletBalance(OLDKEY_D), 0, 'orphan wallet debited');

  const beforeCounts = writeCounts();
  const again = await post({ reference: REF_REREG }, { token: adminToken });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.status, 'already_credited');
  assert.deepEqual(writeCounts(), beforeCounts, 'second run writes nothing');
  assert.equal(walletBalance(D.uid), 7300, 'exactly one credit');
});

test('payer absent entirely: flagged with reason payer_record_not_found and no wallet credited', async () => {
  const res = await post({ reference: REF_ABSENT }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, false);
  assert.equal(res.json.status, 'flagged');
  assert.equal(res.json.flagStatus, 'flagged_unresolved_parent');
  assert.equal(res.json.reason, 'payer_record_not_found', 'the flag names its reason');
  assert.match(res.json.message, /No parent account was found/, 'the message explains the recovery path');
  // No existing user received the money.
  for (const uid of [A.uid, B.uid, C.uid, D.uid, F.uid, G.uid]) {
    assert.notEqual(walletBalance(uid), 4400, `no credit landed in ${uid}'s wallet`);
  }
  assert.equal(walletBalance(F.uid), null, 'unrelated payer has no wallet');
  const flag = db.findOne('transactions', t => t.paymentReference === REF_ABSENT && t.status === 'flagged_unresolved_parent');
  assert.ok(flag, 'the shared path recorded the flag for a human');
  const flagRows = db.find('transactions', t => t.paymentReference === REF_ABSENT && t.status === 'flagged_unresolved_parent');
  assert.equal(flagRows.length, 1, 'the convergence retry inside the endpoint never duplicates the flag trail');
});

test('cross-user rail: prior credit in a different user’s canonical wallet is flagged, never moved', async () => {
  const res = await post({ reference: REF_CROSS }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, false);
  assert.equal(res.json.status, 'flagged');
  assert.equal(res.json.flagStatus, 'flagged_cross_user_credit');
  assert.equal(res.json.reason, 'cross_user_credit', 'the flag names its reason');
  assert.equal(walletBalance(OTHER.uid), 8800, 'the other user’s wallet is untouched');
  assert.equal(walletBalance(F.uid), null, 'the payer was NOT credited over another user’s credit');
  const flag = db.findOne('transactions', t => t.paymentReference === REF_CROSS && t.status === 'flagged_cross_user_credit');
  assert.ok(flag, 'a flagged_cross_user_credit row is recorded');
});

test('blind instance: users collection in failed-load state → 503 payer_lookup_unavailable, zero writes, no flag recorded', async () => {
  dbModule.__setCollectionLoadStateForTests('users', 'failed');
  try {
    const beforeCounts = writeCounts();
    const res = await post({ reference: REF_BLIND }, { token: adminToken });
    assert.equal(res.status, 503, JSON.stringify(res.json));
    assert.equal(res.json.success, false);
    assert.equal(res.json.status, 'payer_lookup_unavailable');
    assert.equal(res.json.reason, 'payer_lookup_unavailable');
    assert.deepEqual(writeCounts(), beforeCounts, 'a blind lookup writes nothing — no flagged row, no parked wallet');
    assert.equal(walletBalance(FOREIGN_G), 9900, 'orphan wallet untouched');
    assert.equal(walletBalance(G.uid), null, 'payer not credited by a blind run');
    const flag = db.findOne('transactions', t => t.paymentReference === REF_BLIND && String(t.status || '').startsWith('flagged'));
    assert.equal(flag, null, 'no misleading flagged record was written');
  } finally {
    dbModule.__setCollectionLoadStateForTests('users', 'ok');
  }
  // And once the data is readable again, the same reference reconciles.
  const retry = await post({ reference: REF_BLIND }, { token: adminToken });
  assert.equal(retry.status, 200, JSON.stringify(retry.json));
  assert.equal(retry.json.status, 'credited');
  assert.equal(walletBalance(G.uid), 9900);
  assert.equal(walletBalance(FOREIGN_G), 0);
});
