// Money-path repair — HTTP coverage (5 Dec 2026).
//
// Boots the real server against a fake Firestore (the
// adminMoneyView.test.js pattern) and proves:
//   - the money guard refuses money-moving endpoints (503 +
//     MONEY_PATH_UNAVAILABLE) on a JSON-fallback instance and when a
//     money collection's load state is 'failed', and lets them
//     through on a healthy instance;
//   - the escrow release branch is explicit: a wallet-funded booking
//     whose parent wallet is missing surfaces an error and moves NO
//     money (no silent card-branch fall-through, no ledger record, no
//     teacher credit) — and the happy path still releases cleanly;
//   - the reconciliation endpoint: admin-only, dry-run writes
//     nothing, apply repairs the manny2 pattern exactly once;
//   - the manual commission release: honest not-configured state with
//     no env, and a real (simulated-client) sweep when configured;
//   - Phase 6: a same-named stranger's session/assignment is NOT
//     served on a parent's dashboard, while the family's own records
//     (including a legacy unstamped assignment from the family's own
//     teacher) still are.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['money', 'path', 'http', 'test', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'money-path-http-test-key';
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;
delete process.env.COMMISSION_SWEEP_BANK_CODE;
delete process.env.COMMISSION_SWEEP_ACCOUNT_NUMBER;
delete process.env.PAYSTACK_SECRET_KEY;

// ── Fake Firestore (same shape as tests/adminMoneyView.test.js) ──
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
const RUN = `mph${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const PARENT2 = `${RUN}_parent2`;
const TEACHER = `${RUN}_teacher`;
const STRANGER_PARENT = `${RUN}_strangerparent`;
const OWN_TEACHER = `${RUN}_ownteacher`;
const STRANGER_TEACHER = `${RUN}_strangerteacher`;
const CHILD = `${RUN}_child`;
const CHILD_NAME = `${RUN} Tunde`;

fake.putDoc('users', ADMIN, { uid: ADMIN, email: `${ADMIN}@test.local`, role: 'Admin', displayName: 'MP Admin', status: 'active' });
fake.putDoc('users', PARENT, { uid: PARENT, email: `${PARENT}@test.local`, role: 'Parent', displayName: 'MP Parent', status: 'active' });
fake.putDoc('users', PARENT2, { uid: PARENT2, email: `${PARENT2}@test.local`, role: 'Parent', displayName: 'MP Parent Two', status: 'active' });
fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'MP Teacher', status: 'active' });
fake.putDoc('users', STRANGER_PARENT, { uid: STRANGER_PARENT, email: `${STRANGER_PARENT}@test.local`, role: 'Parent', displayName: 'Stranger Parent', status: 'active' });
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });

// Happy-path release fixture (₦10 wallet-funded booking).
fake.putDoc('wallets', 'w_parent', { id: 'w_parent', uid: PARENT, balance: 9153, escrow: 1000 });
fake.putDoc('wallets', 'w_teacher', { id: 'w_teacher', uid: TEACHER, balance: 0, escrow: 0 });
fake.putDoc('wallets', 'w_admin', { id: 'w_admin', uid: 'admin_1', balance: 0, escrow: 0 });
fake.putDoc('sessions', 'sess_happy', {
  id: 'sess_happy', parentId: PARENT, teacherId: TEACHER, studentName: 'Kid',
  cost: 1000, status: 'Completed', fundingSource: 'wallet', escrowReleased: false,
});
// Branch-explicitness fixture: wallet-funded, but the parent has NO wallet.
fake.putDoc('sessions', 'sess_nowallet', {
  id: 'sess_nowallet', parentId: PARENT2, teacherId: TEACHER, studentName: 'Kid',
  cost: 1000, status: 'Completed', fundingSource: 'wallet', escrowReleased: false,
});
// Reconciliation fixture (the manny2 pattern, fresh uids).
const R_PARENT = `${RUN}_rparent`;
const R_TEACHER = `${RUN}_rteacher`;
fake.putDoc('users', R_PARENT, { uid: R_PARENT, email: `${R_PARENT}@test.local`, role: 'Parent', displayName: 'R Parent', status: 'active' });
fake.putDoc('users', R_TEACHER, { uid: R_TEACHER, email: `${R_TEACHER}@test.local`, role: 'Teacher', displayName: 'R Teacher', status: 'active' });
fake.putDoc('wallets', 'w_rparent', { id: 'w_rparent', uid: R_PARENT, balance: 9153, escrow: 1000 });
fake.putDoc('wallets', 'w_rteacher', { id: 'w_rteacher', uid: R_TEACHER, balance: 0, escrow: 0 });
fake.putDoc('sessions', 'sess_recon', {
  id: 'sess_recon', parentId: R_PARENT, teacherId: R_TEACHER, studentName: 'Tunde',
  cost: 1000, status: 'Completed', fundingSource: 'wallet', escrowReleased: false,
});
// Phase 6 fixtures: parent with a child named "<RUN> Tunde"; a stranger
// family whose child carries the SAME name.
fake.putDoc('parents', PARENT, { uid: PARENT, children: [], paymentMethods: [] });
fake.putDoc('students', CHILD, { uid: CHILD, parentUid: PARENT, name: CHILD_NAME });
fake.putDoc('sessions', 'sess_own', {
  id: 'sess_own', parentId: PARENT, studentId: CHILD, teacherId: OWN_TEACHER,
  studentName: CHILD_NAME, status: 'Scheduled', cost: 2000,
});
fake.putDoc('sessions', 'sess_stranger', {
  id: 'sess_stranger', parentId: STRANGER_PARENT, studentId: `${RUN}_strangerchild`, teacherId: STRANGER_TEACHER,
  studentName: CHILD_NAME, status: 'Scheduled', cost: 2000,
});
fake.putDoc('assignments', 'asg_own_teacher', {
  id: 'asg_own_teacher', teacherId: OWN_TEACHER, studentName: CHILD_NAME, status: 'Pending', title: 'Own teacher homework',
});
fake.putDoc('assignments', 'asg_stranger', {
  id: 'asg_stranger', teacherId: STRANGER_TEACHER, studentName: CHILD_NAME, status: 'Pending', title: 'Stranger homework',
});
// Commission fixture: one settled, unswept release record.
fake.putDoc('transactions', 'tx_comm', {
  id: 'tx_comm', type: 'escrow_release', status: 'settled', sessionId: 'sess_old',
  amount: 100000, commission: 15000, payout: 85000, date: new Date().toISOString(),
});

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const db = dbModule.db;

const SECRET = process.env.JWT_SECRET;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const adminToken = tokenFor(ADMIN, 'Admin');
const parentToken = tokenFor(PARENT, 'Parent');
const parent2Token = tokenFor(PARENT2, 'Parent');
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

// ── Money guard over HTTP ────────────────────────────────────────────
test('guard: fallback instance refuses booking, top-up and payout request with 503', async () => {
  dbModule.__setBackendFallbackForTests(true);
  try {
    const book = await api('POST', '/api/sessions/book', {
      token: parentToken,
      body: { teacherId: TEACHER, parentId: PARENT, studentName: 'Kid', slots: [{ day: 'Monday', time: '10:00 AM' }] },
    });
    assert.equal(book.status, 503, JSON.stringify(book.json));
    assert.equal(book.json.code, 'MONEY_PATH_UNAVAILABLE');

    const topup = await api('POST', '/api/parents/wallet/topup', {
      token: parentToken,
      body: { amount: 5000, reference: 'ref_x' },
    });
    assert.equal(topup.status, 503, JSON.stringify(topup.json));
    assert.equal(topup.json.code, 'MONEY_PATH_UNAVAILABLE');

    const payout = await api('POST', '/api/payout/request', {
      token: teacherToken,
      body: { amount: 1000 },
    });
    assert.equal(payout.status, 503, JSON.stringify(payout.json));
    assert.equal(payout.json.code, 'MONEY_PATH_UNAVAILABLE');
  } finally {
    dbModule.__setBackendFallbackForTests(false);
  }
  // Healthy again: the same top-up now reaches its own validation
  // (a reference Paystack cannot confirm in the test env), NOT the guard.
  const topupAfter = await api('POST', '/api/parents/wallet/topup', {
    token: parentToken,
    body: { amount: 5000 },
  });
  assert.notEqual(topupAfter.json?.code, 'MONEY_PATH_UNAVAILABLE');
});

test('guard: a failed money-collection load state refuses the release path', async () => {
  dbModule.__setCollectionLoadStateForTests('wallets', 'failed');
  try {
    const res = await api('POST', '/api/sessions/sess_happy/approve-escrow', { token: parentToken, body: {} });
    assert.equal(res.status, 503, JSON.stringify(res.json));
    assert.equal(res.json.code, 'MONEY_PATH_UNAVAILABLE');
    assert.equal(db.findOne('sessions', (s) => s.id === 'sess_happy').escrowReleased, false, 'flag was NOT claimed on a refused release');
  } finally {
    dbModule.__setCollectionLoadStateForTests('wallets', 'ok');
  }
});

// ── Release branch explicitness ──────────────────────────────────────
test('release: wallet-funded booking with a missing parent wallet errors and moves NO money', async () => {
  const res = await api('POST', '/api/sessions/sess_nowallet/approve-escrow', { token: parent2Token, body: {} });
  assert.equal(res.status, 500, JSON.stringify(res.json));
  const teacherWallet = db.findOne('wallets', (w) => w.uid === TEACHER);
  assert.equal(teacherWallet.balance, 0, 'teacher was NOT credited through the card branch');
  const ledger = db.find('transactions', (t) => t.sessionId === 'sess_nowallet' && t.type === 'escrow_release');
  assert.equal(ledger.length, 0, 'no ledger record was written');
  const sess = db.findOne('sessions', (s) => s.id === 'sess_nowallet');
  assert.equal(sess.escrowReleased, true, 'the claim stands (never un-claimed) — the reconciliation tool is the repair path');
});

test('release: happy path debits parent escrow, credits teacher ₦8.50 and admin ₦1.50 exactly once', async () => {
  const res = await api('POST', '/api/sessions/sess_happy/approve-escrow', { token: parentToken, body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(db.findOne('wallets', (w) => w.uid === PARENT).escrow, 0);
  assert.equal(db.findOne('wallets', (w) => w.uid === TEACHER).balance, 850);
  assert.equal(db.findOne('wallets', (w) => w.uid === 'admin_1').balance, 150);
  const settled = db.find('transactions', (t) => t.sessionId === 'sess_happy' && t.type === 'escrow_release' && t.status === 'settled');
  assert.equal(settled.length, 1);
  const again = await api('POST', '/api/sessions/sess_happy/approve-escrow', { token: parentToken, body: {} });
  assert.equal(again.status, 400, 'a repeat approval is refused — no double credit');
  assert.equal(db.findOne('wallets', (w) => w.uid === TEACHER).balance, 850);
});

// ── Reconciliation endpoint ──────────────────────────────────────────
test('reconcile endpoint: admin-only, dry-run writes nothing, apply repairs exactly once', async () => {
  const forbidden = await api('POST', '/api/admin/sessions/sess_recon/reconcile-escrow', { token: teacherToken, body: {} });
  assert.equal(forbidden.status, 403);

  const dry = await api('POST', '/api/admin/sessions/sess_recon/reconcile-escrow', { token: adminToken, body: {} });
  assert.equal(dry.status, 200, JSON.stringify(dry.json));
  assert.equal(dry.json.dryRun, true);
  assert.equal(dry.json.plannedLegs.length, 5);
  assert.equal(db.findOne('wallets', (w) => w.uid === R_PARENT).escrow, 1000, 'dry-run moved nothing');

  const applied = await api('POST', '/api/admin/sessions/sess_recon/reconcile-escrow', { token: adminToken, body: { apply: true } });
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
  assert.equal(applied.json.applied.length, 5);
  assert.equal(db.findOne('wallets', (w) => w.uid === R_PARENT).escrow, 0, 'parent escrow ₦10 → ₦0');
  assert.equal(db.findOne('wallets', (w) => w.uid === R_TEACHER).balance, 850, 'teacher ₦0 → ₦8.50');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'admin_1').balance, 300, 'admin commission ₦1.50 more retained (150 happy-path + 150 reconciled)');

  const again = await api('POST', '/api/admin/sessions/sess_recon/reconcile-escrow', { token: adminToken, body: { apply: true } });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.deepEqual(again.json.applied, [], 'second apply is a no-op');
  assert.equal(db.findOne('wallets', (w) => w.uid === R_TEACHER).balance, 850, 'no double credit');
});

// ── Manual commission release ────────────────────────────────────────
test('commission release: honest not-configured state when the env vars are absent', async () => {
  const res = await api('POST', '/api/admin/commission/release', { token: adminToken, body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.configured, false);
  assert.match(res.json.error, /not configured/i);
  assert.equal(db.find('commission_sweeps').length, 0, 'no sweep record was created');
  assert.equal(db.findOne('transactions', (t) => t.id === 'tx_comm').commissionSweepId, undefined, 'nothing stamped swept');
});

test('commission release: configured run sweeps the retained commission exactly once', async () => {
  process.env.COMMISSION_SWEEP_BANK_CODE = '058';
  process.env.COMMISSION_SWEEP_ACCOUNT_NUMBER = '0123456789';
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_moneypath';
  try {
    const res = await api('POST', '/api/admin/commission/release', { token: adminToken, body: {} });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.success, true, JSON.stringify(res.json));
    // 15000 fixture commission + 150 from the happy-path release test
    // + 150 from the reconciliation test — every settled unswept
    // commission on the platform sweeps together.
    assert.equal(res.json.totalMinor, 15300);
    const tx = db.findOne('transactions', (t) => t.id === 'tx_comm');
    assert.ok(tx.commissionSweepId, 'the release record is stamped with its sweep');
    assert.equal(db.find('commission_sweeps').length, 1, 'one sweep record');
    const again = await api('POST', '/api/admin/commission/release', { token: adminToken, body: {} });
    assert.equal(again.json.reason, 'nothing_to_sweep', 'a second release finds nothing left');
  } finally {
    delete process.env.COMMISSION_SWEEP_BANK_CODE;
    delete process.env.COMMISSION_SWEEP_ACCOUNT_NUMBER;
    delete process.env.PAYSTACK_SECRET_KEY;
  }
});

// ── Phase 6: ownership-scoped dashboards ─────────────────────────────
test('parent dashboard: a same-named stranger\'s session and assignment are NOT served', async () => {
  const res = await api('GET', `/api/parents/dashboard/${PARENT}`, { token: parentToken });
  assert.equal(res.status, 200, JSON.stringify(res.json).slice(0, 300));
  const sessionIds = (res.json.sessions || []).map((s) => s.id);
  assert.ok(sessionIds.includes('sess_own'), 'own session is served');
  assert.ok(!sessionIds.includes('sess_stranger'), 'stranger session with the same child name is NOT served');
  const assignmentIds = [...(res.json.pendingAssignments || []), ...(res.json.gradesLog || [])].map((a) => a.id);
  assert.ok(assignmentIds.includes('asg_own_teacher'), 'legacy assignment from the family\'s own teacher is served');
  assert.ok(!assignmentIds.includes('asg_stranger'), 'stranger-teacher assignment with the same name is NOT served');
});

// ── Demo purge endpoints ─────────────────────────────────────────────
test('demo purge endpoints: manifest is a pure read; apply requires explicit confirmation', async () => {
  await db.insert('sessions', {
    id: 'sess_demo_http', parentId: 'parent_1', teacherId: 'teacher_1',
    studentName: 'Tunde Okafor', status: 'Cancelled', cost: 5000, escrowReleased: false,
  });
  const manifest = await api('GET', '/api/admin/demo-purge/manifest', { token: adminToken });
  assert.equal(manifest.status, 200, JSON.stringify(manifest.json).slice(0, 300));
  assert.ok(manifest.json.sessions.purgeable.some((s) => s.id === 'sess_demo_http'));
  assert.ok(db.findOne('sessions', (s) => s.id === 'sess_demo_http'), 'manifest deleted nothing');

  const refused = await api('POST', '/api/admin/demo-purge', { token: adminToken, body: {} });
  assert.equal(refused.status, 400, 'apply without { apply: true } is refused');

  const applied = await api('POST', '/api/admin/demo-purge', { token: adminToken, body: { apply: true } });
  assert.equal(applied.status, 200, JSON.stringify(applied.json).slice(0, 300));
  assert.equal(db.findOne('sessions', (s) => s.id === 'sess_demo_http'), null, 'demo session purged');
  assert.ok(db.findOne('sessions', (s) => s.id === 'sess_own'), 'real sessions untouched');
});
