// Forgot password — the reset must run through the SERVER, not
// Firebase's sendPasswordResetEmail.
//
// Why: registration writes the password to two stores — Firebase Auth
// (client SDK) and a PBKDF2 hash on the server users record. But
// POST /api/auth/login verifies ONLY the server hash; it never consults
// Firebase. A Firebase-only reset would change a credential login
// ignores while leaving the verified one untouched — the user would
// "reset" successfully and still be unable to sign in (exactly the
// lockout this feature exists to fix). So the server issues a
// single-use token (SHA-256 hashed at rest, 1-hour expiry), emails the
// link via the transactional mailer, and on completion rewrites the
// server hash (plus a best-effort Firebase Admin sync in production,
// where an Admin app exists — none is initialised in this test posture,
// so only the server store is exercised here).
//
// These tests drive the REAL endpoints. Mail is deliberately
// unconfigured, so sends are recorded in the 'sentEmails' collection as
// not_sent_no_provider — which is also how the test recovers the raw
// token: from the recorded email body, exactly as a user would from
// their inbox. The shared authRateLimiter allows 10 calls per window
// per process, so the flow below is budgeted to exactly that.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'forgot-password-test-secret';
process.env.DB_ENCRYPTION_KEY = 'forgot-password-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.APP_URL;
delete process.env.CLIENT_ORIGIN;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `fp${Date.now().toString(36)}`;
const EMAIL = `${RUN}_parent@test.local`;
const UNKNOWN_EMAIL = `${RUN}_nobody@test.local`;
const OLD_PASSWORD = 'old-password-123';
const NEW_PASSWORD = 'new-password-456';
const GENERIC_MESSAGE = 'If an account exists for that email, a password reset link is on its way.';

let server;
let base;
let token1 = null;
let token2 = null;
let genericBody = null;

const post = async (url, body) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const userByEmail = (email) => db.findOne('users', u => (u.email || '').toLowerCase() === email);

const waitForResetEmail = async (email) => {
  for (let i = 0; i < 40; i++) {
    const rec = db.findOne('sentEmails', e => e.to === email && e.template === 'password_reset');
    if (rec) return rec;
    await new Promise(r => setTimeout(r, 50));
  }
  return null;
};

// Stage a password account exactly the way /api/auth/register stores
// one: PBKDF2-SHA512, 600k iterations, 64-byte key, hex salt — computed
// here so staging does not spend rate-limiter budget on a register call.
const pbkdf2Hex = (password, salt) => new Promise((resolve, reject) => {
  crypto.pbkdf2(password, salt, 600000, 64, 'sha512', (err, key) => err ? reject(err) : resolve(key.toString('hex')));
});

before(async () => {
  await serverModule.ensureDb();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = await pbkdf2Hex(OLD_PASSWORD, salt);
  await db.insert('users', {
    uid: `${RUN}_uid`,
    email: EMAIL,
    displayName: 'Reset Test Parent',
    role: 'Parent',
    roles: ['Parent'],
    country: 'Nigeria',
    status: 'active',
    avatar: null,
    photoURL: null,
    salt,
    passwordHash,
  });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('unknown email gets the same generic 200 and no email is recorded', async () => {
  const r = await post('/api/auth/forgot-password', { email: UNKNOWN_EMAIL });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, { ok: true, message: GENERIC_MESSAGE });
  genericBody = r.json;
  await new Promise(res => setTimeout(res, 300));
  const rec = db.findOne('sentEmails', e => e.to === UNKNOWN_EMAIL);
  assert.equal(rec, null);
});

test('known email: identical generic response, token issued hashed with a 1-hour expiry', async () => {
  const r = await post('/api/auth/forgot-password', { email: EMAIL });
  assert.equal(r.status, 200, r.text);
  // Byte-identical body to the unknown-email case — no enumeration.
  assert.deepEqual(r.json, genericBody);

  const mail = await waitForResetEmail(EMAIL);
  assert.ok(mail, 'a password_reset email record exists');
  const m = mail.body.match(/reset_token=([a-f0-9]{64})/);
  assert.ok(m, 'the email body carries the reset link with the raw token');
  token1 = m[1];

  const user = userByEmail(EMAIL);
  const expectedHash = crypto.createHash('sha256').update(token1).digest('hex');
  assert.equal(user.passwordResetTokenHash, expectedHash, 'only the SHA-256 hash is stored');
  assert.ok(!JSON.stringify(user).includes(token1), 'the raw token appears nowhere on the record');
  const ttl = Number(user.passwordResetExpiresAt) - Date.now();
  assert.ok(ttl > 59 * 60 * 1000 && ttl <= 60 * 60 * 1000, `expiry is ~1 hour out (got ${ttl}ms)`);
});

test('a short new password is refused and does NOT consume the token', async () => {
  const r = await post('/api/auth/reset-password', { token: token1, password: 'short' });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /at least 8 characters/);
  const user = userByEmail(EMAIL);
  assert.equal(user.passwordResetTokenHash, crypto.createHash('sha256').update(token1).digest('hex'));
});

test('reset with the real token succeeds and burns it', async () => {
  const r = await post('/api/auth/reset-password', { token: token1, password: NEW_PASSWORD });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ok, true);
  const user = userByEmail(EMAIL);
  assert.equal(user.passwordResetTokenHash, null);
  assert.equal(user.passwordResetExpiresAt, null);
});

test('the old password no longer logs in', async () => {
  const r = await post('/api/auth/login', { email: EMAIL, password: OLD_PASSWORD });
  assert.equal(r.status, 401, r.text);
});

test('the new password logs in, and the response leaks no credential fields', async () => {
  const r = await post('/api/auth/login', { email: EMAIL, password: NEW_PASSWORD });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.token);
  for (const field of ['passwordHash', 'salt', 'passwordResetTokenHash', 'passwordResetExpiresAt']) {
    assert.ok(!(field in r.json), `login response must not contain ${field}`);
  }
});

test('the same token cannot be used twice', async () => {
  const r = await post('/api/auth/reset-password', { token: token1, password: 'another-password-1' });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /invalid or has expired/);
});

test('requesting a second link invalidates the first token', async () => {
  const r = await post('/api/auth/forgot-password', { email: EMAIL });
  assert.equal(r.status, 200, r.text);
  // The second send appends a new record; find the one that is not token1's.
  let mail = null;
  for (let i = 0; i < 40 && !mail; i++) {
    const recs = db.find('sentEmails', e => e.to === EMAIL && e.template === 'password_reset');
    for (const rec of recs) {
      const m = rec.body.match(/reset_token=([a-f0-9]{64})/);
      if (m && m[1] !== token1) { mail = rec; token2 = m[1]; break; }
    }
    if (!mail) await new Promise(res => setTimeout(res, 50));
  }
  assert.ok(token2, 'a second, different token was issued');

  const stale = await post('/api/auth/reset-password', { token: token1, password: 'another-password-2' });
  assert.equal(stale.status, 400, stale.text);
  assert.match(stale.json.error, /invalid or has expired/);
});

test('an expired token is refused and burned', async () => {
  const user = userByEmail(EMAIL);
  await db.update('users', user.id || user.uid, { passwordResetExpiresAt: Date.now() - 1000 });
  const r = await post('/api/auth/reset-password', { token: token2, password: 'another-password-3' });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /invalid or has expired/);
  const after = userByEmail(EMAIL);
  assert.equal(after.passwordResetTokenHash, null);
  assert.equal(after.passwordResetExpiresAt, null);
});

// ── Client wiring (source-level, the repo's pattern for components) ──

test('client: the login view carries a Forgot password? entry into the reset view', () => {
  const modal = readSrc('src/components/AuthModal.jsx');
  assert.ok(modal.includes('Forgot password?'));
  assert.ok(modal.includes("setAuthView('forgot')"));
});

test('client: the modal posts to the server reset endpoints, never to Firebase reset', () => {
  const modal = readSrc('src/components/AuthModal.jsx');
  assert.ok(modal.includes('/auth/forgot-password'));
  assert.ok(modal.includes('/auth/reset-password'));
  assert.ok(!modal.includes('sendPasswordResetEmail'), 'Firebase-only reset would desync the server hash');
});

test('client: confirmation copy is the honest generic wording', () => {
  const modal = readSrc('src/components/AuthModal.jsx');
  assert.ok(modal.includes('If an account exists for that email, a password reset link is on its way.'));
});

test('client: an emailed reset_token opens the modal in the reset view', () => {
  const modal = readSrc('src/components/AuthModal.jsx');
  assert.ok(modal.includes("resetToken ? 'reset' : 'auth'"));
  const appSrc = readSrc('src/App.jsx');
  assert.ok(appSrc.includes("get('reset_token')"));
  assert.ok(appSrc.includes('resetToken={authResetToken}'));
});
