// Auth lookup-integrity guard tests — the 2 Dec 12:47 incident class.
//
// Production recap: Google sign-in for an EXISTING parent
// (solutionboxx1@gmail.com) was offered the new-user "Complete
// Registration" flow because POST /api/auth/google looked the user up
// in the serving instance's local `users` cache, found nothing, and
// concluded the account did not exist. That instance's users
// collection had failed to load (empty cache — the known convergence
// seam). Had the form been completed, the endpoint's auto-create
// branch would have inserted a DUPLICATE record for the same email.
// The same miss-means-absent pattern sat in POST /api/auth/login
// ("Account not found. Please register.") and in POST
// /api/auth/register's duplicate check (a blind miss green-lights a
// duplicate insert).
//
// The fix reuses the payment reconcile hardening's load-state
// machinery (db.js getCollectionLoadState / refreshCollectionNow): a
// miss is only trusted when the users cache is in the 'ok' load
// state; otherwise ONE forced reload is attempted, and if the cache
// is still unreadable the endpoints refuse with 503 and the retry
// message — never exists:false, never "account not found", never an
// insert.
//
// Exercised here against a fake Firestore (the dbConsistency.test.js
// pattern): the existing account lives in the backing store while
// this instance's users load FAILS at boot, so the cache genuinely
// cannot see it — the exact production condition.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'auth-lookup-integrity-secret';
process.env.DB_ENCRYPTION_KEY = 'auth-lookup-integrity-test-key';
// Background heal/refresh must not race the staged states; the guard's
// own forced reload is the only refresh these tests exercise. A 1ms
// write-quiet window keeps that reload from being skipped.
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.GEMINI_API_KEY;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;

// ── Fake Firestore (same shape as tests/dbConsistency.test.js) ──────
class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.failGet = new Set();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  docsByEmail(col, email) {
    return [...(this.store.get(col) || new Map()).values()]
      .filter((d) => (d.email || '').toLowerCase() === email);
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
const EXISTING = { uid: 'authguard_existing_uid', email: 'existing@authguard.test' };
const NEW_EMAIL = 'new@authguard.test';
const GHOST_EMAIL = 'ghost@authguard.test';
fake.putDoc('users', EXISTING.uid, {
  uid: EXISTING.uid, email: EXISTING.email, role: 'Parent', roles: ['Parent'],
  displayName: 'Existing Parent', country: 'Nigeria', status: 'active', provider: 'google',
});
// The users collection fails its boot fetch on this instance.
fake.failGet.add('users');

const dbModule = await import('../server/db.js');
const { db } = dbModule;
dbModule.__setFirestoreForTests(fake);
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RETRY_ERROR = "We couldn't verify your account just now. Please try again in a moment.";

let server;
let base;
const post = async (url, body) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json };
};

before(async () => {
  await serverModule.ensureDb();
  // Pin the staged production condition: the record exists in the
  // backing store, this instance's users load failed, its cache is
  // empty, and the load state says so.
  assert.equal(dbModule.__getCollectionLoadState().users.status, 'failed');
  assert.equal(db.find('users', (u) => u.email === EXISTING.email).length, 0);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  dbModule.__stopDbBackgroundSync();
  if (server) await new Promise((r) => server.close(r));
});

test('blind instance: Google sign-in for an existing email returns 503 — never exists:false', async () => {
  const res = await post('/api/auth/google', { email: EXISTING.email, uid: EXISTING.uid, displayName: 'Existing Parent' });
  assert.equal(res.status, 503, JSON.stringify(res.json));
  assert.equal(res.json.error, RETRY_ERROR);
  assert.equal(res.json.exists, undefined, 'a blind cache must never conclude the account does not exist');
  assert.equal(fake.docsByEmail('users', EXISTING.email).length, 1, 'no duplicate record may be created');
});

test('blind instance: Google sign-in WITH a role returns 503 and inserts nothing', async () => {
  const res = await post('/api/auth/google', { email: EXISTING.email, uid: EXISTING.uid, displayName: 'Existing Parent', role: 'Parent' });
  assert.equal(res.status, 503, JSON.stringify(res.json));
  assert.equal(res.json.error, RETRY_ERROR);
  assert.equal(fake.docsByEmail('users', EXISTING.email).length, 1, 'the auto-create branch must not run from an untrusted cache');
});

test('blind instance: password login for an existing email returns 503 — not "Account not found"', async () => {
  const res = await post('/api/auth/login', { email: EXISTING.email, password: 'whatever-password' });
  assert.equal(res.status, 503, JSON.stringify(res.json));
  assert.equal(res.json.error, RETRY_ERROR);
});

test('blind instance: register with an existing email returns 503 and inserts no duplicate', async () => {
  const res = await post('/api/auth/register', {
    email: EXISTING.email, displayName: 'Existing Parent', role: 'Parent', password: 'long-enough-password',
  });
  assert.equal(res.status, 503, JSON.stringify(res.json));
  assert.equal(res.json.error, RETRY_ERROR);
  assert.equal(fake.docsByEmail('users', EXISTING.email).length, 1, 'register must not insert a duplicate from a blind cache');
});

test('recovery: once the users load heals, the forced reload finds the existing account and signs in', async () => {
  fake.failGet.delete('users');
  const res = await post('/api/auth/google', { email: EXISTING.email, uid: EXISTING.uid, displayName: 'Existing Parent' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.isNewUser, false, 'the existing account must be recognised, not re-registered');
  assert.ok(res.json.token, 'sign-in completes with a session token');
  assert.equal(dbModule.__getCollectionLoadState().users.status, 'ok');
  assert.equal(db.find('users', (u) => (u.email || '').toLowerCase() === EXISTING.email).length, 1, 'still exactly one record for the email');
});

test('healthy cache: Google sign-in for a brand-new email still returns exists:false, unchanged', async () => {
  const res = await post('/api/auth/google', { email: NEW_EMAIL, uid: 'authguard_new_uid', displayName: 'New Parent' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.exists, false);
});

test('healthy cache: password login for an unknown email still returns 401 "Account not found"', async () => {
  const res = await post('/api/auth/login', { email: GHOST_EMAIL, password: 'whatever-password' });
  assert.equal(res.status, 401, JSON.stringify(res.json));
  assert.equal(res.json.error, 'Invalid email or password. If you signed up with Google, please use Google sign-in.');
});

test('healthy cache: register with an existing email still returns 400 "already exists"', async () => {
  const res = await post('/api/auth/register', {
    email: EXISTING.email, displayName: 'Existing Parent', role: 'Parent', password: 'long-enough-password',
  });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.equal(res.json.error, 'We could not create an account with that email. Please sign in, reset your password, or contact EduVistar support.');
});
