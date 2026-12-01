// Forgot password — guard rails, kept in their own file so each test
// process gets a fresh authRateLimiter budget (see forgotPassword.test.js
// for the main flow).
//
// The case pinned here: a Google-only account carries NO server
// password credential (empty salt/passwordHash) — the state the F-01
// fix protects in /api/auth/login. A password reset must not mint a
// password credential for such an account behind the generic response:
// the endpoint answers with the same generic 200 (no enumeration), but
// issues no token and sends no email. The account keeps signing in with
// Google, exactly as the login error message directs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'forgot-password-guards-test-secret';
process.env.DB_ENCRYPTION_KEY = 'forgot-password-guards-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.APP_URL;
delete process.env.CLIENT_ORIGIN;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `fpg${Date.now().toString(36)}`;
const GOOGLE_EMAIL = `${RUN}_google@test.local`;
const GENERIC_MESSAGE = 'If an account exists for that email, a password reset link is on its way.';

let server;
let base;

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

before(async () => {
  await serverModule.ensureDb();
  // A Google-created record: no password credential at all.
  await db.insert('users', {
    uid: `${RUN}_google_uid`,
    email: GOOGLE_EMAIL,
    displayName: 'Google Only User',
    role: 'Parent',
    roles: ['Parent'],
    country: 'Nigeria',
    status: 'active',
    avatar: null,
    photoURL: null,
    salt: '',
    passwordHash: '',
    provider: 'google',
  });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('forgot-password without an email is a 400', async () => {
  const r = await post('/api/auth/forgot-password', {});
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /Email is required/);
});

test('Google-only account: generic 200, but no token issued and no email sent', async () => {
  const r = await post('/api/auth/forgot-password', { email: GOOGLE_EMAIL });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, { ok: true, message: GENERIC_MESSAGE });
  await new Promise(res => setTimeout(res, 300));
  const user = db.findOne('users', u => (u.email || '').toLowerCase() === GOOGLE_EMAIL);
  assert.ok(!user.passwordResetTokenHash, 'no reset token was stored');
  assert.ok(!user.passwordResetExpiresAt, 'no reset expiry was stored');
  const rec = db.findOne('sentEmails', e => e.to === GOOGLE_EMAIL && e.template === 'password_reset');
  assert.equal(rec, null, 'no reset email was sent');
});

test('reset-password without a token is a 400 with the invalid-link message', async () => {
  const r = await post('/api/auth/reset-password', { password: 'some-password-1' });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /invalid or has expired/);
});

test('reset-password with an unknown token is a 400 with the invalid-link message', async () => {
  const r = await post('/api/auth/reset-password', { token: 'a'.repeat(64), password: 'some-password-1' });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /invalid or has expired/);
});
