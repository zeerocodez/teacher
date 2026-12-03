// Integrity follow-ups — the three write-path / honesty hazards flagged
// (not fixed) by the 2 Dec 2026 collection-integrity diagnosis, pinned
// as tests:
//
//   1. persistDocumentInsert/Update/Delete swallowed every backend
//      write error: a write during a Firestore outage "succeeded" while
//      never persisting, and the writing instance alone held the record
//      until it died. Now a failed persist is recorded (DATABASE ALERT +
//      getPersistFailures()), the cache mutation is rolled back, and
//      db.insert/update/delete throw — a caller's success response can
//      no longer rest on a write that never landed.
//   2. GET /api/admin/wallet find-or-INSERTED a wallet against a
//      possibly blind wallets cache — a miss on a failed load would
//      mint a duplicate/phantom wallet. It now runs the established
//      readability guard first and refuses (503, zero writes) while
//      blind, exactly like the payment reconcile.
//   3. Two admin Financials cards ("Disbursed to date", "Held in Live
//      Escrow") rendered hardcoded ₦0 literals. They now render real
//      figures computed by GET /api/admin/stats (approved payout sum /
//      total wallet escrow), nulled per source collection under the
//      stats degraded pattern — never a fabricated zero.
//
// Harness: same fake-Firestore injection as
// tests/collectionIntegrity.test.js, extended with per-collection
// write failures (failWrite) to drive the persist paths.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { readFileSync } from 'node:fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'integrity-followups-test-secret';
process.env.DB_ENCRYPTION_KEY = 'integrity-followups-test-key';
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;

// ── Fake Firestore (collectionIntegrity shape + write failures) ───────
class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.failGet = new Set();
    this.failWrite = new Set();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  getDoc(col, id) {
    return this.store.get(col)?.get(id);
  }

  docsWith(col, pred) {
    return [...(this.store.get(col)?.values() || [])].filter(pred);
  }

  collection(name) {
    const self = this;
    return {
      get: async () => {
        const docsAtCall = [...(self.store.get(name) || new Map()).entries()];
        if (self.failGet.has(name)) throw new Error(`fake firestore: get('${name}') unavailable`);
        return {
          forEach(cb) {
            for (const [id, data] of docsAtCall) cb({ id, data: () => ({ ...data }) });
          },
        };
      },
      doc: (id) => ({
        set: async (doc) => {
          if (self.failWrite.has(name)) throw new Error(`fake firestore: set('${name}/${id}') unavailable`);
          self.putDoc(name, id, doc);
        },
        delete: async () => {
          if (self.failWrite.has(name)) throw new Error(`fake firestore: delete('${name}/${id}') unavailable`);
          self.store.get(name)?.delete(id);
        },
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

// Staged cloud truth before this instance boots.
fake.putDoc('users', 'fu_admin', { uid: 'fu_admin', email: 'fu-admin@test.local', role: 'Admin', displayName: 'FU Admin', status: 'active' });
fake.putDoc('wallets', 'w_admin', { id: 'w_admin', uid: 'admin_1', balance: 12345, escrow: 700 });
fake.putDoc('wallets', 'w_parent', { id: 'w_parent', uid: 'fu_parent', balance: 5000, escrow: 2500 });
fake.putDoc('payout_requests', 'pr_1', { id: 'pr_1', teacherId: 't_1', amount: 100000, status: 'approved' });
fake.putDoc('payout_requests', 'pr_2', { id: 'pr_2', teacherId: 't_2', amount: 50000, status: 'approved' });
fake.putDoc('payout_requests', 'pr_3', { id: 'pr_3', teacherId: 't_3', amount: 999999, status: 'pending' });
fake.putDoc('payout_requests', 'pr_4', { id: 'pr_4', teacherId: 't_4', amount: 888888, status: 'rejected' });
fake.putDoc('students', 's_seed', { id: 's_seed', uid: 's_seed', parentUid: 'fu_parent', name: 'Seed Kid' });

const dbModule = await import('../server/db.js');
const { db } = dbModule;
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const adminToken = jwt.sign({ uid: 'fu_admin', role: 'Admin', email: 'fu-admin@test.local' }, SECRET, { expiresIn: '1h' });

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
  dbModule.__stopDbBackgroundSync();
  server?.close();
});

const get = async (path, token) => {
  const res = await fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const blindCollection = (col) => {
  fake.failGet.add(col);
  dbModule.__setCollectionLoadStateForTests(col, 'failed');
};
const unblindCollection = (col) => { fake.failGet.delete(col); };

// ── Fix 3 (server side): real Financials figures in /api/admin/stats ──

test('(3a) stats carry the real disbursed + escrow figures', async () => {
  const { status, json } = await get('/api/admin/stats', adminToken);
  assert.equal(status, 200);
  assert.equal(json.degraded, false);
  // Approved payouts only: 100000 + 50000 (pending/rejected never moved money).
  assert.equal(json.disbursedToDate, 150000);
  // Escrow summed over every wallet: 700 (admin) + 2500 (parent).
  assert.equal(json.heldInEscrow, 3200);
  assert.equal(json.walletBalance, 12345);
});

test('(3b) a blind payout_requests collection nulls only the disbursed figure', async () => {
  blindCollection('payout_requests');
  const { status, json } = await get('/api/admin/stats', adminToken);
  assert.equal(status, 200, 'stats still answers, flagged degraded');
  assert.equal(json.degraded, true);
  assert.ok(json.unavailableCollections.includes('payout_requests'));
  assert.equal(json.disbursedToDate, null, 'never a fabricated zero');
  assert.equal(json.heldInEscrow, 3200, 'figures from healthy collections stay real');
  assert.equal(json.walletBalance, 12345);
});

test('(3c) the disbursed figure heals on the next pass once reads recover', async () => {
  unblindCollection('payout_requests'); // load state still 'failed' — the guard must reload
  const { status, json } = await get('/api/admin/stats', adminToken);
  assert.equal(status, 200);
  assert.equal(json.degraded, false);
  assert.equal(json.disbursedToDate, 150000);
});

test('(3d) a blind wallets collection nulls the escrow figure (and wallet balance)', async () => {
  blindCollection('wallets');
  const { status, json } = await get('/api/admin/stats', adminToken);
  assert.equal(status, 200);
  assert.equal(json.degraded, true);
  assert.ok(json.unavailableCollections.includes('wallets'));
  assert.equal(json.heldInEscrow, null);
  assert.equal(json.walletBalance, null);
  assert.equal(json.disbursedToDate, 150000, 'the payout figure is independent of wallets');
  unblindCollection('wallets');
  const healed = await get('/api/admin/stats', adminToken);
  assert.equal(healed.json.degraded, false);
  assert.equal(healed.json.heldInEscrow, 3200);
});

// ── Fix 2: /api/admin/wallet find-or-insert guard ─────────────────────

test('(2a) admin wallet refuses while blind — 503 and ZERO writes', async () => {
  blindCollection('wallets');
  const { status, json } = await get('/api/admin/wallet', adminToken);
  assert.equal(status, 503);
  assert.equal(json.status, 'data_unavailable');
  assert.ok(json.unavailableCollections.includes('wallets'));
  // The find-or-insert must not have minted a phantom wallet anywhere:
  // not in the store, not in this instance's cache.
  assert.equal(fake.docsWith('wallets', (w) => w.uid === 'fu_admin').length, 0, 'no wallet written to the store');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'fu_admin'), null, 'no wallet inserted into the cache');
  unblindCollection('wallets');
});

test('(2b) admin wallet creates exactly one wallet once readable', async () => {
  const first = await get('/api/admin/wallet', adminToken);
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { walletBalance: 0, escrowBalance: 0 });
  assert.equal(fake.docsWith('wallets', (w) => w.uid === 'fu_admin').length, 1, 'the insert persisted to the store');

  const second = await get('/api/admin/wallet', adminToken);
  assert.equal(second.status, 200);
  assert.deepEqual(second.json, { walletBalance: 0, escrowBalance: 0 });
  assert.equal(fake.docsWith('wallets', (w) => w.uid === 'fu_admin').length, 1, 'a readable re-check finds the wallet — no duplicate');
});

// ── Fix 1 (HTTP surface): a success response cannot rest on a failed persist ──

test('(1a) admin wallet insert whose persist fails is an honest error, not a fabricated wallet', async () => {
  // Remove the wallet created in (2b) so the endpoint must insert again.
  const wallet = db.findOne('wallets', (w) => w.uid === 'fu_admin');
  assert.ok(wallet, 'precondition: the (2b) wallet exists');
  await db.delete('wallets', wallet.id);
  assert.equal(db.findOne('wallets', (w) => w.uid === 'fu_admin'), null);

  fake.failWrite.add('wallets');
  const failed = await get('/api/admin/wallet', adminToken);
  assert.notEqual(failed.status, 200, 'no success response on a write that never landed');
  assert.equal(failed.json?.walletBalance, undefined, 'no fabricated wallet figures');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'fu_admin'), null, 'the failed insert was rolled back from the cache');
  assert.equal(fake.docsWith('wallets', (w) => w.uid === 'fu_admin').length, 0, 'nothing reached the store');
  assert.ok(
    dbModule.getPersistFailures().some((f) => f.collection === 'wallets' && f.operation === 'insert'),
    'the failure is in the persist-failure record'
  );

  fake.failWrite.delete('wallets');
  const recovered = await get('/api/admin/wallet', adminToken);
  assert.equal(recovered.status, 200);
  assert.deepEqual(recovered.json, { walletBalance: 0, escrowBalance: 0 });
  assert.equal(fake.docsWith('wallets', (w) => w.uid === 'fu_admin').length, 1);
});

// ── Fix 1 (db layer): insert / update / delete honesty ────────────────

test('(1b) db.insert rolls back and throws when the persist fails', async () => {
  const failuresBefore = dbModule.getPersistFailures().length;
  fake.failWrite.add('students');
  await assert.rejects(
    db.insert('students', { id: 'fu_kid_1', uid: 'fu_kid_1', parentUid: 'fu_parent', name: 'Kid One' }),
    (err) => err.code === 'PERSIST_FAILED',
    'insert must reject when its persist does not land'
  );
  assert.equal(db.findOne('students', (s) => s.id === 'fu_kid_1'), null, 'rolled back from the cache');
  assert.equal(fake.getDoc('students', 'fu_kid_1'), undefined, 'never reached the store');
  const failures = dbModule.getPersistFailures();
  assert.equal(failures.length, failuresBefore + 1, 'exactly one failure recorded');
  const entry = failures[failures.length - 1];
  assert.equal(entry.collection, 'students');
  assert.equal(entry.operation, 'insert');
  assert.equal(entry.id, 'fu_kid_1');
  assert.ok(entry.error.includes('unavailable'));

  fake.failWrite.delete('students');
  const doc = await db.insert('students', { id: 'fu_kid_1', uid: 'fu_kid_1', parentUid: 'fu_parent', name: 'Kid One' });
  assert.equal(doc.id, 'fu_kid_1');
  assert.equal(db.findOne('students', (s) => s.id === 'fu_kid_1')?.name, 'Kid One');
  assert.equal(fake.getDoc('students', 'fu_kid_1')?.name, 'Kid One', 'the healthy insert persists');
  assert.equal(dbModule.getPersistFailures().length, failuresBefore + 1, 'no new failure on the happy path');
});

test('(1c) db.update restores the previous record when the persist fails', async () => {
  fake.failWrite.add('students');
  await assert.rejects(
    db.update('students', 'fu_kid_1', { name: 'Kid Uno' }),
    (err) => err.code === 'PERSIST_FAILED'
  );
  assert.equal(db.findOne('students', (s) => s.id === 'fu_kid_1')?.name, 'Kid One', 'cache keeps the pre-update record');
  assert.equal(fake.getDoc('students', 'fu_kid_1')?.name, 'Kid One', 'store keeps the pre-update record');

  fake.failWrite.delete('students');
  const updated = await db.update('students', 'fu_kid_1', { name: 'Kid Uno' });
  assert.equal(updated.name, 'Kid Uno');
  assert.equal(fake.getDoc('students', 'fu_kid_1')?.name, 'Kid Uno', 'the healthy update persists');
});

test('(1d) db.delete restores the record when the persist fails', async () => {
  fake.failWrite.add('students');
  await assert.rejects(
    db.delete('students', 'fu_kid_1'),
    (err) => err.code === 'PERSIST_FAILED'
  );
  assert.ok(db.findOne('students', (s) => s.id === 'fu_kid_1'), 'record restored in the cache');
  assert.ok(fake.getDoc('students', 'fu_kid_1'), 'record still in the store');

  fake.failWrite.delete('students');
  assert.equal(await db.delete('students', 'fu_kid_1'), true);
  assert.equal(db.findOne('students', (s) => s.id === 'fu_kid_1'), null);
  assert.equal(fake.getDoc('students', 'fu_kid_1'), undefined, 'the healthy delete persists');
});

// ── Fix 3 (client pin): no hardcoded ₦0 remains on the two cards ──────

test('(3e) the Financials cards render the stats figures — no hardcoded ₦0 literal', () => {
  const src = readFileSync(new URL('../src/components/AdminDashboard.jsx', import.meta.url), 'utf8');

  const disbursedAt = src.indexOf('Disbursed to date');
  assert.ok(disbursedAt !== -1, 'the Disbursed card still exists');
  const disbursedCard = src.slice(disbursedAt, disbursedAt + 900);
  assert.ok(disbursedCard.includes('adminStats?.disbursedToDate'), 'the card renders the real stats figure');
  assert.ok(!disbursedCard.includes('₦0'), 'no hardcoded ₦0 on the Disbursed card');

  const escrowAt = src.indexOf('Held in Live Escrow');
  assert.ok(escrowAt !== -1, 'the Escrow card still exists');
  const escrowCard = src.slice(escrowAt, escrowAt + 900);
  assert.ok(escrowCard.includes('adminStats?.heldInEscrow'), 'the card renders the real stats figure');
  assert.ok(!escrowCard.includes('₦0'), 'no hardcoded ₦0 on the Escrow card');

  assert.ok(!src.includes('mt-1">₦0</span>'), 'the original literal figure spans are gone');
});
