// Login / forgot-password / reset-password guard tests — the 3 Dec
// support@eduvistar.com incident class.
//
// Production recap: the teacher "manny" was registered with
// support@eduvistar.com (welcome email in that inbox, 2 Dec 12:21),
// his profile intact in the admin panel, yet password login for that
// email intermittently answered "Account not found. Please register.",
// on other attempts resolved to a SECOND record that shared the email
// (a disposable test record, since deleted in the store), and a
// forgot-password request produced no reset email at all.
//
// Root causes pinned here:
//   1. POST /api/auth/forgot-password resolved the email with a RAW
//      db.findOne — no lookup-integrity guard at all. A blind/stale
//      cache miss silently sent nothing behind the generic 200.
//   2. POST /api/auth/reset-password resolved the token the same raw
//      way — a blind cache reported a live token "invalid or expired".
//   3. Duplicate emails: login's guarded lookup still used findOne,
//      whose first match is whatever this instance's cache orders
//      first — different instances resolved the same email to
//      different accounts, and a stale cache resurrected a record
//      that was deleted in the persisted store.
//
// The fix: login + forgot-password resolve through
// guardedUserByEmail (guardedUsersLookup's trust rule — a miss is
// only trusted from an 'ok' load state, else one forced reload, else
// an honest 503 — plus, for duplicates, a forced reload so the pick
// reflects persisted state and a documented deterministic pick:
// password credential first, then approved teacher profile, then
// earliest createdAt, then lowest uid). Reset-password's token
// lookup goes through guardedUsersLookup.
//
// Exercised against a fake Firestore (the authLookupIntegrity.test.js
// pattern): accounts live in the backing store while this instance's
// users load FAILS at boot, so the cache genuinely cannot see them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'login-guard-secret';
process.env.DB_ENCRYPTION_KEY = 'login-guard-test-key';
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
delete process.env.APP_URL;
delete process.env.CLIENT_ORIGIN;

// ── Fake Firestore (same shape as tests/authLookupIntegrity.test.js) ──
class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.failGet = new Set();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  deleteDoc(col, id) {
    this.store.get(col)?.delete(id);
  }

  docByUid(col, uid) {
    return [...(this.store.get(col) || new Map()).values()].find((d) => d.uid === uid) || null;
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

const pbkdf2Hex = (password, salt) => new Promise((resolve, reject) => {
  crypto.pbkdf2(password, salt, 600000, 64, 'sha512', (err, key) => err ? reject(err) : resolve(key.toString('hex')));
});
const sha256Hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

const fake = new FakeFirestore();

// ── Staged persisted truth: a password account this instance cannot see ──
const PARENT = { uid: 'loginguard_parent_uid', email: 'parent@loginguard.test' };
const PARENT_PASSWORD = 'parent-password-1';
const NEW_PASSWORD = 'parent-password-2';
const GHOST_EMAIL = 'ghost@loginguard.test';
const RAW_TOKEN = 'a'.repeat(64);
const parentSalt = crypto.randomBytes(16).toString('hex');
const parentHash = await pbkdf2Hex(PARENT_PASSWORD, parentSalt);
fake.putDoc('users', PARENT.uid, {
  uid: PARENT.uid, email: PARENT.email, role: 'Parent', roles: ['Parent'],
  displayName: 'Guarded Parent', country: 'Nigeria', status: 'active',
  salt: parentSalt, passwordHash: parentHash,
  // A live, unexpired reset token issued earlier (e.g. by another
  // instance) — the reset handler must not call it "invalid" just
  // because THIS instance's cache is blind.
  passwordResetTokenHash: sha256Hex(RAW_TOKEN),
  passwordResetExpiresAt: Date.now() + 30 * 60 * 1000,
});
// The users collection fails its boot fetch on this instance.
fake.failGet.add('users');

const dbModule = await import('../server/db.js');
const { db } = dbModule;
dbModule.__setFirestoreForTests(fake);
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RETRY_ERROR = "We couldn't verify your account just now. Please try again in a moment.";
const GENERIC = { ok: true, message: 'If an account exists for that email, a password reset link is on its way.' };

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
  return { status: res.status, json, text };
};

const waitForResetEmail = async (email, notToken) => {
  for (let i = 0; i < 40; i++) {
    const recs = db.find('sentEmails', e => e.to === email && e.template === 'password_reset');
    for (const rec of recs) {
      const m = (rec.body || '').match(/reset_token=([a-f0-9]{64})/);
      if (m && m[1] !== notToken) return { rec, token: m[1] };
    }
    await new Promise(r => setTimeout(r, 50));
  }
  return null;
};

before(async () => {
  await serverModule.ensureDb();
  // Pin the staged production condition: the account exists in the
  // backing store, this instance's users load failed, its cache is
  // empty, and the load state says so.
  assert.equal(dbModule.__getCollectionLoadState().users.status, 'failed');
  assert.equal(db.find('users', (u) => u.email === PARENT.email).length, 0);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  dbModule.__stopDbBackgroundSync();
  if (server) await new Promise((r) => server.close(r));
});

// ── Phase A: the store stays unreadable — honest 503s, never lies ──

test('unreadable users: forgot-password answers 503 and sends nothing (never a false "on its way")', async () => {
  const res = await post('/api/auth/forgot-password', { email: PARENT.email });
  assert.equal(res.status, 503, res.text);
  assert.equal(res.json.error, RETRY_ERROR);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(db.findOne('sentEmails', e => e.to === PARENT.email && e.template === 'password_reset'), null,
    'no reset email may be recorded while the account cannot be resolved');
  assert.equal(fake.docByUid('users', PARENT.uid).passwordResetTokenHash, sha256Hex(RAW_TOKEN),
    'the stored token must be untouched — no new token was issued');
});

test('unreadable users: reset-password with a live token answers 503 — not "invalid or expired"', async () => {
  const res = await post('/api/auth/reset-password', { token: RAW_TOKEN, password: NEW_PASSWORD });
  assert.equal(res.status, 503, res.text);
  assert.equal(res.json.error, RETRY_ERROR);
  assert.equal(fake.docByUid('users', PARENT.uid).passwordResetTokenHash, sha256Hex(RAW_TOKEN),
    'the live token must not be burned by a blind lookup');
});

// ── Phase B: the store heals — the forced reload finds the truth ──

test('blind-cache login: miss → forced reload → found, and the correct password signs in', async () => {
  fake.failGet.delete('users');
  const res = await post('/api/auth/login', { email: PARENT.email, password: PARENT_PASSWORD });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.uid, PARENT.uid);
  assert.ok(res.json.token, 'sign-in completes with a session token');
  assert.equal(dbModule.__getCollectionLoadState().users.status, 'ok');
});

test('blind-cache login, truly absent email: honest 401 "Account not found" after the reload', async () => {
  const res = await post('/api/auth/login', { email: GHOST_EMAIL, password: 'whatever-password' });
  assert.equal(res.status, 401, res.text);
  assert.equal(res.json.error, 'Invalid email or password. If you signed up with Google, please use Google sign-in.');
});

test('forgot-password for an existing account under a cold cache actually sends the reset email', async () => {
  const res = await post('/api/auth/forgot-password', { email: PARENT.email });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.json, GENERIC);
  const mail = await waitForResetEmail(PARENT.email, RAW_TOKEN);
  assert.ok(mail, 'a password_reset email record exists — the send path fired');
  const user = db.findOne('users', u => u.uid === PARENT.uid);
  assert.equal(user.passwordResetTokenHash, sha256Hex(mail.token),
    'the emailed token is the one stored (hashed) on the account');
  assert.notEqual(mail.token, RAW_TOKEN, 'a fresh token replaced the earlier one');
});

test('forgot-password for an absent email: same generic 200, nothing sent', async () => {
  const res = await post('/api/auth/forgot-password', { email: GHOST_EMAIL });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.json, GENERIC);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(db.findOne('sentEmails', e => e.to === GHOST_EMAIL), null);
});

test('reset with the emailed token succeeds end-to-end and the new password logs in', async () => {
  const mail = await waitForResetEmail(PARENT.email, RAW_TOKEN);
  assert.ok(mail, 'reset email from the previous step is on record');
  const res = await post('/api/auth/reset-password', { token: mail.token, password: NEW_PASSWORD });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.ok, true);
  const login = await post('/api/auth/login', { email: PARENT.email, password: NEW_PASSWORD });
  assert.equal(login.status, 200, login.text);
  assert.equal(login.json.uid, PARENT.uid);
});

// ── Phase C: duplicate emails — deterministic canonical resolution ──

const SHARED_EMAIL = 'shared@loginguard.test';
const MANNY = { uid: 'loginguard_manny_uid', password: 'manny-password-1' };
const DOJAH = { uid: 'loginguard_dojah_uid', password: 'dojah-password-1' };

test('staging: two records share one email, the disposable one first in cache order', async () => {
  // Two records, one email — staged the production way: the
  // disposable record was created FIRST (so a bare findOne returns
  // it), the real teacher a day later. The real teacher's profile is
  // approved; the disposable one is still pending. createdAt would
  // favour the disposable record — the documented pick order puts
  // the approved profile ahead of it.
  const dojahSalt = crypto.randomBytes(16).toString('hex');
  await db.insert('users', {
    uid: DOJAH.uid, email: SHARED_EMAIL, role: 'Teacher', roles: ['Teacher'],
    displayName: 'Dojah Test Teacher', country: 'Nigeria', status: 'active',
    salt: dojahSalt, passwordHash: await pbkdf2Hex(DOJAH.password, dojahSalt),
    createdAt: '2026-12-01T00:00:00.000Z',
  });
  const mannySalt = crypto.randomBytes(16).toString('hex');
  await db.insert('users', {
    uid: MANNY.uid, email: SHARED_EMAIL, role: 'Teacher', roles: ['Teacher'],
    displayName: 'manny', country: 'Nigeria', status: 'active',
    salt: mannySalt, passwordHash: await pbkdf2Hex(MANNY.password, mannySalt),
    createdAt: '2026-12-02T00:00:00.000Z',
  });
  await db.insert('teachers', { uid: DOJAH.uid, username: 'dojah-test-teacher', status: 'pending_approval', verified: false });
  await db.insert('teachers', { uid: MANNY.uid, username: 'manny', status: 'verified', verified: true });
  assert.equal(db.find('users', u => u.email === SHARED_EMAIL).length, 2, 'both duplicates are in the cache');
  assert.equal(db.findOne('users', u => u.email === SHARED_EMAIL).uid, DOJAH.uid,
    'staged so a bare findOne returns the disposable record first');
});

test('duplicate emails: login resolves deterministically to the approved teacher record', async () => {
  const res = await post('/api/auth/login', { email: SHARED_EMAIL, password: MANNY.password });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.uid, MANNY.uid, 'the canonical record is the approved teacher, not the first cache match');
  assert.ok(res.json.token);
});

test('duplicate emails: the shadowed duplicate cannot sign in — the pick does not flip between attempts', async () => {
  const res = await post('/api/auth/login', { email: SHARED_EMAIL, password: DOJAH.password });
  assert.equal(res.status, 401, res.text);
  assert.equal(res.json.error, 'Invalid email or password. If you signed up with Google, please use Google sign-in.');
  assert.equal(res.json.token, undefined, 'no session may be issued for the shadowed duplicate');
});

test('duplicate emails: forgot-password issues the token on the canonical record only', async () => {
  const res = await post('/api/auth/forgot-password', { email: SHARED_EMAIL });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.json, GENERIC);
  const mail = await waitForResetEmail(SHARED_EMAIL, null);
  assert.ok(mail, 'the reset email was sent for the shared email');
  const manny = db.findOne('users', u => u.uid === MANNY.uid);
  const dojah = db.findOne('users', u => u.uid === DOJAH.uid);
  assert.equal(manny.passwordResetTokenHash, sha256Hex(mail.token), 'token stored on the canonical record');
  assert.ok(!dojah.passwordResetTokenHash, 'no token may be issued on the shadowed duplicate');
});

test('duplicate emails: a record deleted in the store is never resurrected from the stale cache', async () => {
  // The deletion lands in the persisted store (another instance's
  // write); THIS instance's cache still holds both records.
  fake.deleteDoc('users', DOJAH.uid);
  assert.equal(db.find('users', u => u.email === SHARED_EMAIL).length, 2, 'the stale cache still holds the deleted record');
  const res = await post('/api/auth/login', { email: SHARED_EMAIL, password: MANNY.password });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.uid, MANNY.uid);
  const survivors = db.find('users', u => u.email === SHARED_EMAIL);
  assert.equal(survivors.length, 1, 'the forced reload replaced the cache with persisted state');
  assert.equal(survivors[0].uid, MANNY.uid, 'the deleted record stays deleted');
});

test('after the duplicate is gone, login keeps resolving to the surviving account', async () => {
  const res = await post('/api/auth/login', { email: SHARED_EMAIL, password: MANNY.password });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.uid, MANNY.uid);
});
