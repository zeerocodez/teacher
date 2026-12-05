// Admin "Release Early" escrow settlement — HTTP coverage (5 Dec 2026).
//
// The Timed Escrow panel's Release Early button used to call the
// PARENT endpoint POST /api/sessions/:id/approve-escrow, which
// refuses anyone who is not the session's own parent (403 "Access
// forbidden.") and refuses again once the release has happened —
// the button could work for no account, and a cooling session could
// only ever settle via the 24h auto-release cron. This suite boots
// the real server against a fake Firestore (the moneyPathHttp
// pattern) and proves the new admin endpoint
// POST /api/admin/sessions/:id/release-early:
//   - admin-only (parent/teacher 403, anonymous 401);
//   - money-guarded (503 MONEY_PATH_UNAVAILABLE on a fallback
//     instance and on a failed money-collection load, with the
//     session's claim NOT taken and no money moved);
//   - settles a cooling session exactly once through the same
//     release the cron runs (parent escrow debited, teacher balance
//     credited, commission retained, session stamped
//     'admin_early_release', one settled ledger record, one
//     admin_audit record);
//   - a repeat call is idempotent (alreadySettled, writes nothing);
//   - card-funded sessions settle through the teacher-escrow branch;
//   - honest refusals for unknown (404), not-completed, disputed
//     and no-show sessions (400, nothing moves).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'release-early-test-secret';
process.env.DB_ENCRYPTION_KEY = 'release-early-test-key';
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY;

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
const RUN = `re${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const TEACHER2 = `${RUN}_teacher2`;

fake.putDoc('users', ADMIN, { uid: ADMIN, email: `${ADMIN}@test.local`, role: 'Admin', displayName: 'RE Admin', status: 'active' });
fake.putDoc('users', PARENT, { uid: PARENT, email: `${PARENT}@test.local`, role: 'Parent', displayName: 'RE Parent', status: 'active' });
fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'RE Teacher', status: 'active' });
fake.putDoc('users', TEACHER2, { uid: TEACHER2, email: `${TEACHER2}@test.local`, role: 'Teacher', displayName: 'RE Teacher Two', status: 'active' });
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });

const FUTURE = new Date(Date.now() + 21 * 3600 * 1000).toISOString();

// Wallet-funded cooling session (₦10): parent escrow holds the cost.
fake.putDoc('wallets', 'w_parent', { id: 'w_parent', uid: PARENT, balance: 9153, escrow: 1000 });
fake.putDoc('wallets', 'w_teacher', { id: 'w_teacher', uid: TEACHER, balance: 0, escrow: 0 });
fake.putDoc('wallets', 'w_admin', { id: 'w_admin', uid: 'admin_1', balance: 0, escrow: 0 });
fake.putDoc('sessions', 'sess_cool_wallet', {
  id: 'sess_cool_wallet', parentId: PARENT, teacherId: TEACHER, studentName: 'Kid',
  cost: 1000, status: 'Completed', fundingSource: 'wallet', escrowReleased: false,
  autoReleaseAt: FUTURE,
});
// Card-funded cooling session (₦10): the payout (₦8.50 after 15%
// commission) sits in the TEACHER's wallet escrow.
fake.putDoc('wallets', 'w_teacher2', { id: 'w_teacher2', uid: TEACHER2, balance: 0, escrow: 850 });
fake.putDoc('sessions', 'sess_cool_card', {
  id: 'sess_cool_card', parentId: PARENT, teacherId: TEACHER2, studentName: 'Kid',
  cost: 1000, status: 'Completed', fundingSource: 'card', escrowReleased: false,
  autoReleaseAt: FUTURE,
});
// Refusal fixtures.
fake.putDoc('sessions', 'sess_scheduled', {
  id: 'sess_scheduled', parentId: PARENT, teacherId: TEACHER, studentName: 'Kid',
  cost: 1000, status: 'Scheduled', fundingSource: 'wallet', escrowReleased: false,
});
fake.putDoc('sessions', 'sess_disputed', {
  id: 'sess_disputed', parentId: PARENT, teacherId: TEACHER, studentName: 'Kid',
  cost: 1000, status: 'Disputed', disputeStatus: 'Open - Under Investigation',
  fundingSource: 'wallet', escrowReleased: false, autoReleaseAt: null,
});
fake.putDoc('sessions', 'sess_noshow', {
  id: 'sess_noshow', parentId: PARENT, teacherId: TEACHER, studentName: 'Kid',
  cost: 1000, status: 'No Show', fundingSource: 'wallet', escrowReleased: false,
  autoReleaseAt: null,
});

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const db = dbModule.db;

const SECRET = process.env.JWT_SECRET;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const adminToken = tokenFor(ADMIN, 'Admin');
const parentToken = tokenFor(PARENT, 'Parent');
const teacherToken = tokenFor(TEACHER, 'Teacher');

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
  const res = await fetch(`${base}${path}`, {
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

const releaseEarly = (id, token) => api('POST', `/api/admin/sessions/${id}/release-early`, { token, body: {} });
const auditsFor = (id) => db.find('admin_audit', (a) => a.sessionId === id && a.action === 'escrow_release_early');
const ledgerFor = (id) => db.find('transactions', (t) => t.sessionId === id && t.type === 'escrow_release' && t.status === 'settled');

// ── Authorization ────────────────────────────────────────────────────
test('release-early: anonymous 401, parent and teacher 403 — and nothing moves', async () => {
  const anon = await releaseEarly('sess_cool_wallet', undefined);
  assert.equal(anon.status, 401, JSON.stringify(anon.json));
  const asParent = await releaseEarly('sess_cool_wallet', parentToken);
  assert.equal(asParent.status, 403, JSON.stringify(asParent.json));
  const asTeacher = await releaseEarly('sess_cool_wallet', teacherToken);
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));
  assert.equal(db.findOne('sessions', (s) => s.id === 'sess_cool_wallet').escrowReleased, false);
  assert.equal(db.findOne('wallets', (w) => w.uid === TEACHER).balance, 0);
  assert.equal(auditsFor('sess_cool_wallet').length, 0);
});

// ── Money guard ──────────────────────────────────────────────────────
test('release-early: guard refuses on a fallback instance (503, claim NOT taken, no audit)', async () => {
  dbModule.__setBackendFallbackForTests(true);
  try {
    const res = await releaseEarly('sess_cool_wallet', adminToken);
    assert.equal(res.status, 503, JSON.stringify(res.json));
    assert.equal(res.json.code, 'MONEY_PATH_UNAVAILABLE');
  } finally {
    dbModule.__setBackendFallbackForTests(false);
  }
  assert.equal(db.findOne('sessions', (s) => s.id === 'sess_cool_wallet').escrowReleased, false, 'flag was NOT claimed on a refused release');
  assert.equal(db.findOne('wallets', (w) => w.uid === PARENT).escrow, 1000, 'parent escrow untouched');
  assert.equal(auditsFor('sess_cool_wallet').length, 0);
});

test('release-early: guard refuses when a money collection failed to load', async () => {
  dbModule.__setCollectionLoadStateForTests('wallets', 'failed');
  try {
    const res = await releaseEarly('sess_cool_wallet', adminToken);
    assert.equal(res.status, 503, JSON.stringify(res.json));
    assert.equal(res.json.code, 'MONEY_PATH_UNAVAILABLE');
  } finally {
    dbModule.__setCollectionLoadStateForTests('wallets', 'ok');
  }
  assert.equal(db.findOne('sessions', (s) => s.id === 'sess_cool_wallet').escrowReleased, false);
});

// ── Validation refusals ──────────────────────────────────────────────
test('release-early: unknown session is a 404', async () => {
  const res = await releaseEarly('sess_does_not_exist', adminToken);
  assert.equal(res.status, 404, JSON.stringify(res.json));
});

test('release-early: not-completed, disputed and no-show sessions are refused honestly, nothing moves', async () => {
  const scheduled = await releaseEarly('sess_scheduled', adminToken);
  assert.equal(scheduled.status, 400, JSON.stringify(scheduled.json));
  assert.match(scheduled.json.error, /not completed/i);

  const disputed = await releaseEarly('sess_disputed', adminToken);
  assert.equal(disputed.status, 400, JSON.stringify(disputed.json));
  assert.match(disputed.json.error, /dispute/i);

  const noshow = await releaseEarly('sess_noshow', adminToken);
  assert.equal(noshow.status, 400, JSON.stringify(noshow.json));
  assert.match(noshow.json.error, /no-show/i);

  for (const id of ['sess_scheduled', 'sess_disputed', 'sess_noshow']) {
    assert.equal(db.findOne('sessions', (s) => s.id === id).escrowReleased, false, `${id} untouched`);
    assert.equal(ledgerFor(id).length, 0, `${id} wrote no ledger record`);
    assert.equal(auditsFor(id).length, 0, `${id} wrote no audit record`);
  }
  assert.equal(db.findOne('wallets', (w) => w.uid === PARENT).escrow, 1000, 'parent escrow untouched by refusals');
  assert.equal(db.findOne('wallets', (w) => w.uid === TEACHER).balance, 0, 'teacher balance untouched by refusals');
});

// ── Happy path: wallet-funded ────────────────────────────────────────
test('release-early: settles a wallet-funded cooling session exactly once, with an audit record', async () => {
  const res = await releaseEarly('sess_cool_wallet', adminToken);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(res.json.settled, true);
  assert.equal(res.json.payout, 850);
  assert.equal(res.json.commission, 150);

  const sess = db.findOne('sessions', (s) => s.id === 'sess_cool_wallet');
  assert.equal(sess.escrowReleased, true);
  assert.equal(sess.escrowReleaseReason, 'admin_early_release');
  assert.ok(sess.escrowReleasedAt, 'settlement timestamp stamped');

  assert.equal(db.findOne('wallets', (w) => w.uid === PARENT).escrow, 0, 'parent escrow ₦10 → ₦0');
  assert.equal(db.findOne('wallets', (w) => w.uid === TEACHER).balance, 850, 'teacher available balance ₦0 → ₦8.50');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'admin_1').balance, 150, 'commission ₦1.50 retained');

  const ledger = ledgerFor('sess_cool_wallet');
  assert.equal(ledger.length, 1, 'exactly one settled ledger record');
  assert.equal(ledger[0].releaseReason, 'admin_early_release');
  assert.equal(ledger[0].payout, 850);
  assert.equal(ledger[0].commission, 150);

  const audits = auditsFor('sess_cool_wallet');
  assert.equal(audits.length, 1, 'exactly one admin_audit record');
  assert.equal(audits[0].adminUid, ADMIN);
  assert.equal(audits[0].teacherId, TEACHER);
  assert.equal(audits[0].amount, 1000);
  assert.ok(audits[0].date, 'audit carries a timestamp');
});

test('release-early: a repeat call reports already settled and writes nothing', async () => {
  const res = await releaseEarly('sess_cool_wallet', adminToken);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(res.json.alreadySettled, true);
  assert.equal(db.findOne('wallets', (w) => w.uid === TEACHER).balance, 850, 'no double credit');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'admin_1').balance, 150, 'no double commission');
  assert.equal(ledgerFor('sess_cool_wallet').length, 1, 'still one ledger record');
  assert.equal(auditsFor('sess_cool_wallet').length, 1, 'still one audit record');
});

// ── Happy path: card-funded (teacher-escrow branch) ──────────────────
test('release-early: settles a card-funded cooling session from the teacher escrow branch', async () => {
  const res = await releaseEarly('sess_cool_card', adminToken);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.settled, true);
  const w = db.findOne('wallets', (w2) => w2.uid === TEACHER2);
  assert.equal(w.escrow, 0, 'teacher escrow ₦8.50 → ₦0');
  assert.equal(w.balance, 850, 'teacher available balance ₦0 → ₦8.50');
  const sess = db.findOne('sessions', (s) => s.id === 'sess_cool_card');
  assert.equal(sess.escrowReleased, true);
  assert.equal(sess.escrowReleaseReason, 'admin_early_release');
  assert.equal(ledgerFor('sess_cool_card').length, 1);
  assert.equal(auditsFor('sess_cool_card').length, 1);
  assert.equal(auditsFor('sess_cool_card')[0].teacherId, TEACHER2);
});
