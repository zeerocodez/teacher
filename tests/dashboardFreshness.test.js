// Dashboard freshness — HTTP coverage (5 Dec 2026).
//
// Boots the real server against a fake Firestore (the
// adminMoneyView / moneyPathHttp pattern) and proves the teacher and
// parent dashboards re-read their own collections from the store on
// every load:
//
//   - a teacher record updated in the store AFTER this instance
//     loaded its cache (the 5 Dec 17:04 admin approval pattern) is
//     reflected on the very next dashboard load — no hourly-refresh
//     wait, no restart;
//   - a session created after instance load appears in the teacher's
//     incoming requests (and in the parent's dashboard) on the next
//     load;
//   - a transient store failure during the forced reload does NOT
//     take the dashboard down or empty it: the last real snapshot is
//     served, and the next load after recovery is fresh again.
//
// "Another instance's write" is simulated by mutating the fake store
// directly (fake.putDoc), bypassing this instance's db layer exactly
// the way a different serverless instance's commit would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['dashboard','freshness','test','key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'dashboard-freshness-test-key';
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
const RUN = `df${Date.now().toString(36)}`;
const TEACHER = `${RUN}_teacher`;
const PARENT = `${RUN}_parent`;
const CHILD = `${RUN}_child`;

fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'Fresh Teacher', status: 'active' });
fake.putDoc('users', PARENT, { uid: PARENT, email: `${PARENT}@test.local`, role: 'Parent', displayName: 'Fresh Parent', status: 'active' });
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });
// The teacher as they were at 17:02 on 5 Dec: application submitted,
// still under review.
fake.putDoc('teachers', TEACHER, {
  id: TEACHER, uid: TEACHER, name: 'Fresh Teacher', status: 'pending', verified: false,
  subjects: ['Mathematics'], rate: 500000, location: 'Lagos',
});
fake.putDoc('wallets', 'w_teacher', { id: 'w_teacher', uid: TEACHER, balance: 0, escrow: 0 });
fake.putDoc('wallets', 'w_parent', { id: 'w_parent', uid: PARENT, balance: 50000, escrow: 0 });
fake.putDoc('parents', PARENT, { uid: PARENT, children: [], paymentMethods: [] });
fake.putDoc('students', CHILD, { uid: CHILD, parentUid: PARENT, name: 'Kid One' });

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = ['dashboard','freshness','test','key'].join('-');
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const teacherToken = tokenFor(TEACHER, 'Teacher');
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

test('teacher dashboard reflects a store-side approval and a brand-new booking on the next load', async () => {
  // Baseline: the instance's boot snapshot — under review, no sessions.
  const first = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: teacherToken });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.teacher.status, 'pending');
  assert.equal(first.json.teacher.verified, false);
  assert.equal(first.json.sessions.length, 0);
  assert.equal(first.json.escrowCount, 0);

  // Another instance's writes land in the store: the 17:04 approval…
  fake.putDoc('teachers', TEACHER, {
    id: TEACHER, uid: TEACHER, name: 'Fresh Teacher', status: 'verified', verified: true,
    subjects: ['Mathematics'], rate: 500000, location: 'Lagos',
  });
  // …and the 17:10 booking, awaiting the teacher's confirmation.
  fake.putDoc('sessions', 'sess_new', {
    id: 'sess_new', teacherId: TEACHER, parentId: PARENT, studentId: CHILD,
    studentName: 'Kid One', subject: 'Mathematics', cost: 20000, status: 'Pending Confirmation',
  });

  // The very next dashboard load must show both — this is the exact
  // read that served a frozen snapshot in production on 5 Dec.
  const second = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: teacherToken });
  assert.equal(second.status, 200, JSON.stringify(second.json));
  assert.equal(second.json.teacher.status, 'verified');
  assert.equal(second.json.teacher.verified, true);
  assert.ok(second.json.sessions.some((s) => s.id === 'sess_new'), 'new session must appear in incoming requests');
  assert.equal(second.json.escrowCount, 1);
});

test('parent dashboard reflects a session created after instance load', async () => {
  const first = await api('GET', `/api/parents/dashboard/${PARENT}`, { token: parentToken });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.ok(!first.json.sessions.some((s) => s.id === 'sess_parent_new'));

  fake.putDoc('sessions', 'sess_parent_new', {
    id: 'sess_parent_new', teacherId: TEACHER, parentId: PARENT, studentId: CHILD,
    studentName: 'Kid One', subject: 'Mathematics', cost: 20000, status: 'Scheduled',
  });

  const second = await api('GET', `/api/parents/dashboard/${PARENT}`, { token: parentToken });
  assert.equal(second.status, 200, JSON.stringify(second.json));
  assert.ok(second.json.sessions.some((s) => s.id === 'sess_parent_new'), 'new session must appear on the parent dashboard');
});

test('a transient store failure during the reload serves the last real snapshot, then recovers', async () => {
  fake.failGet.add('sessions');
  try {
    const during = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: teacherToken });
    assert.equal(during.status, 200, JSON.stringify(during.json));
    // Not emptied, not an error: the previously loaded sessions remain.
    assert.ok(during.json.sessions.some((s) => s.id === 'sess_new'));
  } finally {
    fake.failGet.delete('sessions');
  }
  const afterRecovery = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: teacherToken });
  assert.equal(afterRecovery.status, 200, JSON.stringify(afterRecovery.json));
  assert.ok(afterRecovery.json.sessions.some((s) => s.id === 'sess_new'));
});
