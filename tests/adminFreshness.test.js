// Admin freshness — HTTP coverage (5 Dec 2026).
//
// The admin console was the last unguarded surface of the stale-cache
// disease the parent/teacher dashboard build cured: GET
// /api/admin/payouts was a bare cache read with NO freshness guard,
// and GET /api/admin/stats only reloaded collections whose load had
// FAILED — a healthy-but-stale cache passed both untouched. Live
// evidence: a real payout request (created 18:08, wallet deducted,
// admins notified) was invisible in the console 12+ minutes later
// (Overview count 0, Payout Queue Log empty), and the Overview kept
// reading ₦200 "held in live escrow" after that ₦200 was released.
//
// These tests boot the real server against a fake Firestore (the
// dashboardFreshness pattern) and prove:
//   - a payout request written to the store AFTER this instance
//     loaded its cache appears in GET /api/admin/payouts on the very
//     next call, and in the stats disbursed figure once approved;
//   - the held-in-escrow figure reconciles with released state: a
//     release recorded after instance load drops out of the figure
//     on the next stats load, while a still-unreleased session's
//     escrow keeps counting. (Definition audit: heldInEscrow sums
//     wallet escrow balances; booking adds the lesson cost to the
//     parent wallet's escrow and every release/refund path subtracts
//     it, so the sum IS the unreleased escrow state in a consistent
//     store — the 18:15 incident was staleness, not definition.)
//
// "Another instance's write" is simulated by mutating the fake store
// directly (fake.putDoc), bypassing this instance's db layer exactly
// the way a different serverless instance's commit would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

const SECRET = ['admin', 'freshness', 'test', 'key'].join('-');
process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = SECRET;
process.env.DB_ENCRYPTION_KEY = 'admin-freshness-test-key';
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY;

// ── Fake Firestore (same shape as tests/dashboardFreshness.test.js) ──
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
const RUN = `af${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const TEACHER = `${RUN}_teacher`;
const PARENT1 = `${RUN}_parent1`;
const PARENT2 = `${RUN}_parent2`;
const REQ1 = `${RUN}_payout1`;

fake.putDoc('users', ADMIN, { uid: ADMIN, email: `${ADMIN}@test.local`, role: 'Admin', displayName: 'Fresh Admin', status: 'active' });
fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'Fresh Teacher', status: 'active' });
fake.putDoc('users', PARENT1, { uid: PARENT1, email: `${PARENT1}@test.local`, role: 'Parent', displayName: 'Parent One', status: 'active' });
fake.putDoc('users', PARENT2, { uid: PARENT2, email: `${PARENT2}@test.local`, role: 'Parent', displayName: 'Parent Two', status: 'active' });
fake.putDoc('teachers', TEACHER, {
  id: TEACHER, uid: TEACHER, name: 'Fresh Teacher', status: 'active', verified: true,
  subjects: ['Mathematics'], rate: 20000, location: 'Lagos',
});
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });
// Two live escrows at boot: ₦200 (session A, parent 1) and ₦50
// (session B, parent 2) — wallet escrow balances carry the held sum.
fake.putDoc('wallets', 'w_parent1', { id: 'w_parent1', uid: PARENT1, balance: 0, escrow: 20000 });
fake.putDoc('wallets', 'w_parent2', { id: 'w_parent2', uid: PARENT2, balance: 0, escrow: 5000 });
fake.putDoc('wallets', 'w_teacher', { id: 'w_teacher', uid: TEACHER, balance: 850, escrow: 0 });
fake.putDoc('sessions', 'sess_a', {
  id: 'sess_a', parentId: PARENT1, teacherId: TEACHER, studentName: 'Kid A',
  cost: 20000, status: 'Completed', escrowReleased: false,
});
fake.putDoc('sessions', 'sess_b', {
  id: 'sess_b', parentId: PARENT2, teacherId: TEACHER, studentName: 'Kid B',
  cost: 5000, status: 'Scheduled', escrowReleased: false,
});

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const adminToken = jwt.sign({ uid: ADMIN, role: 'Admin', email: `${ADMIN}@test.local` }, SECRET, { expiresIn: '1h' });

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

const api = async (method, path, { token } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};

test('baseline: payout queue is genuinely empty and both escrows count as held', async () => {
  const payouts = await api('GET', '/api/admin/payouts', { token: adminToken });
  assert.equal(payouts.status, 200, JSON.stringify(payouts.json));
  assert.deepEqual(payouts.json, []);

  const stats = await api('GET', '/api/admin/stats', { token: adminToken });
  assert.equal(stats.status, 200, JSON.stringify(stats.json));
  assert.equal(stats.json.degraded, false);
  assert.equal(stats.json.heldInEscrow, 25000);
  assert.equal(stats.json.disbursedToDate, 0);
});

test('a payout request written after instance load appears in the admin payouts list on the next call', async () => {
  // Another instance records the request (the 18:08 live pattern:
  // the teacher's wallet was already deducted by that instance).
  fake.putDoc('payout_requests', REQ1, {
    id: REQ1, teacherId: TEACHER, amount: 354, status: 'pending',
    requestedAt: new Date().toISOString(),
    bankDetails: { accountName: 'Fresh Teacher', accountNumber: '0123456789', bankCode: '058', bankName: 'GTBank' },
  });

  const payouts = await api('GET', '/api/admin/payouts', { token: adminToken });
  assert.equal(payouts.status, 200, JSON.stringify(payouts.json));
  assert.equal(payouts.json.length, 1, 'the new request must be visible without a restart or an hourly wait');
  assert.equal(payouts.json[0].id, REQ1);
  assert.equal(payouts.json[0].amount, 354);
  assert.equal(payouts.json[0].teacherName, 'Fresh Teacher');
});

test('stats counts the request once approved store-side, and held escrow reconciles with the release', async () => {
  // Pending requests never disbursed.
  let stats = await api('GET', '/api/admin/stats', { token: adminToken });
  assert.equal(stats.json.disbursedToDate, 0);

  // Another instance approves the request and, separately, session
  // A's escrow release lands: the session is stamped released and
  // the parent wallet's escrow drops by the lesson cost — exactly
  // what releaseSessionEscrow writes.
  fake.putDoc('payout_requests', REQ1, {
    id: REQ1, teacherId: TEACHER, amount: 354, status: 'approved',
    requestedAt: new Date().toISOString(), processedAt: new Date().toISOString(),
  });
  fake.putDoc('sessions', 'sess_a', {
    id: 'sess_a', parentId: PARENT1, teacherId: TEACHER, studentName: 'Kid A',
    cost: 20000, status: 'Completed', escrowReleased: true,
  });
  fake.putDoc('wallets', 'w_parent1', { id: 'w_parent1', uid: PARENT1, balance: 20000, escrow: 0 });

  stats = await api('GET', '/api/admin/stats', { token: adminToken });
  assert.equal(stats.status, 200, JSON.stringify(stats.json));
  assert.equal(stats.json.disbursedToDate, 354, 'the approved request counts on the next stats load');
  assert.equal(
    stats.json.heldInEscrow,
    5000,
    'the released ₦200 no longer counts as held; the still-unreleased ₦50 does',
  );
});
