// Admin wallet-balance reset endpoint tests.
//
// Contract under test (POST /api/admin/wallets/reset-all, Admin only):
//   - Requires the exact confirmation phrase RESET_ALL_WALLET_BALANCES;
//     a wrong/missing confirm is a 400 and writes NOTHING.
//   - Non-admins get 403 and nothing is written.
//   - Every wallet with balance > 0 whose uid resolves to an existing
//     user record (canonical resolution: record uid OR record id) is
//     zeroed — `balance` only; `escrow` is never touched.
//   - An audit ledger row (type 'admin_balance_reset', negative amount,
//     previousBalance, acting admin uid, shared batch id) is written for
//     each zeroed account.
//   - Wallets whose uid resolves to NO user record are ORPHANS: counted
//     in skippedOrphans and left completely untouched (a parked credit
//     awaiting webhook reconciliation must survive this reset).
//   - Zero-balance wallets are no-ops (no ledger rows); a second run is
//     a full no-op (resetCount 0, no new ledger rows).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'wallet-reset-test-secret';
process.env.DB_ENCRYPTION_KEY = 'wallet-reset-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `wr${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;
const adminToken = tokenFor(ADMIN, 'Admin');
const parentToken = tokenFor(`${RUN}someparent`, 'Parent');

// Fixtures. Amounts are kobo (₦25,000 = 2_500_000).
const A = { uid: `${RUN}_parent_a`, email: `${RUN}_a@example.com`, balance: 2_500_000, escrow: 75_000 };
// B's record carries DIFFERENT uid and id; its wallet is keyed by the
// record id — the canonical resolver must still find the record, and the
// ledger row must name the canonical uid.
const B = { uid: `${RUN}_parent_b_uid`, docId: `${RUN}_parent_b_docid`, email: `${RUN}_b@example.com`, balance: 650_000, escrow: 0 };
// C is already at zero: a no-op that must produce no ledger row.
const C = { uid: `${RUN}_parent_c`, email: `${RUN}_c@example.com`, balance: 0, escrow: 12_000 };
// ORPHAN: a wallet keyed by an identifier no user record owns (the
// parked ₦101.53 shape from the identity bug).
const ORPHAN = { uid: `${RUN}_orphan_foreign_id`, balance: 10_153, escrow: 0 };

const fixtureWalletUids = new Set([A.uid, B.docId, C.uid, ORPHAN.uid]);

// ── Write spies ─────────────────────────────────────────────────────────────
// The route and these tests share the one exported db object, so wrapping
// db.insert / db.update observes every write the endpoint attempts.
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
const resetLedgerRows = () => db.find('transactions', t => t.type === 'admin_balance_reset' && (t.fromUserId === A.uid || t.fromUserId === B.uid));
const walletOf = (key) => db.findOne('wallets', w => w.uid === key);

let server;
let base;
const post = async (body, { token } = {}) => {
  const res = await fetch(`${base}/api/admin/wallets/reset-all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

before(async () => {
  await serverModule.ensureDb();
  await db.insert('users', { id: A.uid, uid: A.uid, email: A.email, role: 'Parent', displayName: 'Reset Parent A' });
  await db.insert('users', { id: B.docId, uid: B.uid, email: B.email, role: 'Parent', displayName: 'Reset Parent B' });
  await db.insert('users', { id: C.uid, uid: C.uid, email: C.email, role: 'Parent', displayName: 'Reset Parent C' });
  await db.insert('wallets', { uid: A.uid, balance: A.balance, escrow: A.escrow });
  await db.insert('wallets', { uid: B.docId, balance: B.balance, escrow: B.escrow });
  await db.insert('wallets', { uid: C.uid, balance: C.balance, escrow: C.escrow });
  await db.insert('wallets', { uid: ORPHAN.uid, balance: ORPHAN.balance, escrow: ORPHAN.escrow });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.insert = realInsert;
  db.update = realUpdate;
  if (server) await new Promise((r) => server.close(r));
});

test('non-admin is refused 403 and nothing is written', async () => {
  const insertsBefore = insertCalls.length;
  const updatesBefore = updateCalls.length;
  const res = await post({ confirm: 'RESET_ALL_WALLET_BALANCES' }, { token: parentToken });
  assert.equal(res.status, 403, JSON.stringify(res.json));
  assert.equal(insertCalls.length, insertsBefore, 'no inserts attempted');
  assert.equal(updateCalls.length, updatesBefore, 'no updates attempted');
  assert.equal(walletOf(A.uid).balance, A.balance);
});

test('missing token is refused 401', async () => {
  const res = await post({ confirm: 'RESET_ALL_WALLET_BALANCES' }, {});
  assert.equal(res.status, 401, JSON.stringify(res.json));
  assert.equal(walletOf(A.uid).balance, A.balance);
});

test('wrong or missing confirm is a 400 and writes nothing', async () => {
  const insertsBefore = insertCalls.length;
  const updatesBefore = updateCalls.length;
  const wrong = await post({ confirm: 'RESET' }, { token: adminToken });
  assert.equal(wrong.status, 400, JSON.stringify(wrong.json));
  const missing = await post({}, { token: adminToken });
  assert.equal(missing.status, 400, JSON.stringify(missing.json));
  assert.equal(insertCalls.length, insertsBefore, 'no inserts attempted');
  assert.equal(updateCalls.length, updatesBefore, 'no updates attempted');
  assert.equal(walletOf(A.uid).balance, A.balance);
  assert.equal(resetLedgerRows().length, 0, 'no ledger rows written');
});

test('happy path: zeroes exactly the resolvable non-zero wallets, audits each, spares escrow and the orphan', async () => {
  const res = await post({ confirm: 'RESET_ALL_WALLET_BALANCES' }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.ok(res.json.batchId, 'response carries the batch id');
  assert.equal(res.json.resetCount, 2);
  assert.equal(res.json.totalZeroedKobo, A.balance + B.balance);

  const byUid = Object.fromEntries(res.json.accounts.map(a => [a.uid, a]));
  assert.deepEqual(byUid[A.uid], { email: A.email, uid: A.uid, previousBalanceKobo: A.balance });
  // B's wallet was keyed by the record id; the account is reported under
  // the record's canonical uid.
  assert.deepEqual(byUid[B.uid], { email: B.email, uid: B.uid, previousBalanceKobo: B.balance });
  assert.equal(byUid[C.uid], undefined, 'zero-balance wallet is not reported as reset');

  assert.deepEqual(res.json.skippedOrphans, { count: 1, totalKobo: ORPHAN.balance });

  // Balances zeroed; escrow untouched everywhere.
  assert.equal(walletOf(A.uid).balance, 0);
  assert.equal(walletOf(A.uid).escrow, A.escrow, 'escrow untouched');
  assert.equal(walletOf(B.docId).balance, 0);
  assert.equal(walletOf(C.uid).balance, 0);
  assert.equal(walletOf(C.uid).escrow, C.escrow, 'escrow untouched');
  // Orphan completely untouched.
  assert.equal(walletOf(ORPHAN.uid).balance, ORPHAN.balance, 'orphan wallet must survive the reset');

  // One audit row per zeroed account, written under the shared batch id.
  const rows = resetLedgerRows();
  assert.equal(rows.length, 2);
  const rowA = rows.find(r => r.fromUserId === A.uid);
  const rowB = rows.find(r => r.fromUserId === B.uid);
  assert.ok(rowA && rowB, 'one ledger row per zeroed account');
  assert.equal(rowA.amount, -A.balance);
  assert.equal(rowA.previousBalance, A.balance);
  assert.equal(rowB.amount, -B.balance);
  assert.equal(rowB.previousBalance, B.balance);
  for (const row of rows) {
    assert.equal(row.type, 'admin_balance_reset');
    assert.equal(row.adminUid, ADMIN, 'row names the acting admin');
    assert.equal(row.batchId, res.json.batchId, 'rows share the run batch id');
    assert.equal(row.toUserId, 'system');
  }
});

test('second run is a no-op: resetCount 0, no new ledger rows, orphan still reported and untouched', async () => {
  const rowsBefore = resetLedgerRows().length;
  const res = await post({ confirm: 'RESET_ALL_WALLET_BALANCES' }, { token: adminToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.resetCount, 0);
  assert.equal(res.json.totalZeroedKobo, 0);
  assert.deepEqual(res.json.accounts, []);
  assert.deepEqual(res.json.skippedOrphans, { count: 1, totalKobo: ORPHAN.balance });
  assert.equal(resetLedgerRows().length, rowsBefore, 'no new ledger rows');
  assert.equal(walletOf(ORPHAN.uid).balance, ORPHAN.balance);
});
