// Dashboard freshness — the blind-collection branch (5 Dec 2026).
//
// Companion to dashboardFreshness.test.js (separate file because the
// scenario needs a collection that has NEVER loaded on the instance,
// which must be arranged before boot). The 'disputes' collection's
// store reads fail from the start, so this instance has never seen a
// single disputes document:
//
//   - the PARENT dashboard (whose payload is built from 'disputes',
//     among others) refuses with the honest 503 data_unavailable
//     rather than fabricating an empty dashboard;
//   - the TEACHER dashboard (whose payload never reads 'disputes')
//     is unaffected — freshness is scoped per dashboard;
//   - once the store recovers, the very next parent dashboard load
//     succeeds: the dashboard's own forced reload is the recovery
//     path, no restart and no heal-timer wait.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['dashboard','freshness','blind','key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'dashboard-freshness-blind-test-key';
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
const RUN = `dfb${Date.now().toString(36)}`;
const TEACHER = `${RUN}_teacher`;
const PARENT = `${RUN}_parent`;

fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'Blind Teacher', status: 'active' });
fake.putDoc('users', PARENT, { uid: PARENT, email: `${PARENT}@test.local`, role: 'Parent', displayName: 'Blind Parent', status: 'active' });
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });
fake.putDoc('teachers', TEACHER, {
  id: TEACHER, uid: TEACHER, name: 'Blind Teacher', status: 'verified', verified: true,
  subjects: ['Mathematics'], rate: 500000, location: 'Lagos',
});
fake.putDoc('parents', PARENT, { uid: PARENT, children: [], paymentMethods: [] });
// 'disputes' is unreadable from before this instance boots.
fake.failGet.add('disputes');

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = ['dashboard','freshness','blind','key'].join('-');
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

const api = async (method, path, { token } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};

test('parent dashboard refuses honestly while one of its collections has never loaded', async () => {
  const res = await api('GET', `/api/parents/dashboard/${PARENT}`, { token: parentToken });
  assert.equal(res.status, 503, JSON.stringify(res.json));
  assert.equal(res.json.status, 'data_unavailable');
  assert.ok(res.json.unavailableCollections.includes('disputes'));
});

test('teacher dashboard is unaffected by the parent-only blind collection', async () => {
  const res = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: teacherToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.teacher.status, 'verified');
});

test('the parent dashboard recovers on its own next load once the store answers', async () => {
  fake.failGet.delete('disputes');
  const res = await api('GET', `/api/parents/dashboard/${PARENT}`, { token: parentToken });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(res.json.disputes, []);
});
