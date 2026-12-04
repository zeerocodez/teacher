// Google sign-in must reach the owner's EXISTING admin account — and,
// for an owner email with no record yet, must create the account
// already holding the Admin role instead of stranding the owner in the
// public "Complete Registration" role picker.
//
// What existed: POST /api/auth/google verifies the Firebase ID token
// server-side and matches an existing users record by the VERIFIED
// email (or uid) — that path already lands in the account. But when NO
// record matched, the endpoint returned { exists: false } and the
// client showed the role picker; completing it could only ever create
// a Teacher/Parent account (the creation branch maps any role to
// Teacher|Parent). OWNER_ADMIN_EMAILS / enforceOwnerAdminRoles() were
// never consulted in the sign-in path, and boot enforcement only
// promotes records that already exist — so zeerocodes@gmail.com, which
// has no completed record, could never reach the admin dashboard via
// Google sign-in. That is the bug the owner hit on launch day.
//
// The fix, exercised here through the REAL endpoint: after the
// existing-record check and before both creation branches, a VERIFIED
// email on the existing OWNER_ADMIN_EMAILS list creates the account
// with role 'Admin' and completes sign-in (no exists:false, no modal).
// In production the verified email comes only from the
// cryptographically verified Firebase ID token; the regression test
// below pins the production posture — a request that merely POSTS an
// owner email in the body, with no verifiable token, is refused and
// creates nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'google-admin-link-test-secret';
process.env.DB_ENCRYPTION_KEY = 'google-admin-link-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `gal${Date.now().toString(36)}`;
const OWNER_PRIMARY = 'zeerocodes@gmail.com';       // no record — the launch-day bug
const OWNER_EXISTING = 'edeteffiong20002@gmail.com'; // staged record below
const OWNER_THIRD = 'admin@eduvista.com';            // used by regression + role-submit tests
const OWNER_FOURTH = 'morichcare@gmail.com';         // added to OWNER_ADMIN_EMAILS 4 Dec 2026 (Emmanuel)
const REGULAR_EMAIL = `${RUN}_regular@test.local`;

let server;
let base;
const post = async (url, body, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};
const get = async (url, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const userByEmail = (email) => db.findOne('users', u => (u.email || '').toLowerCase() === email);

before(async () => {
  await serverModule.ensureDb();
  // Isolation: the local store persists across runs of this file, so
  // clear any owner-email records a previous run created — each test
  // below stages exactly the starting state it pins.
  for (const email of [OWNER_PRIMARY, OWNER_EXISTING, OWNER_THIRD, OWNER_FOURTH]) {
    for (const rec of db.find('users', u => (u.email || '').toLowerCase() === email)) {
      await db.delete('users', rec.id || rec.uid);
    }
  }
  // The launch-morning situation: edeteffiong20002@gmail.com HAS a
  // completed record, already promoted to Admin by boot enforcement.
  await db.insert('users', {
    uid: `${RUN}_existing_owner_uid`,
    email: OWNER_EXISTING,
    displayName: 'Effiong Edet',
    role: 'Admin',
    roles: ['Admin'],
    country: 'Nigeria',
    status: 'active',
    provider: 'google',
  });
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('regression: in production posture, a body-supplied owner email with no verifiable token is refused and creates nothing', async () => {
  // The endpoint reads NODE_ENV per request. With no Firebase Admin
  // app initialised (the test posture) there is nothing that can
  // verify an ID token, so production must refuse outright — merely
  // knowing the owner's email can never mint an admin account.
  process.env.NODE_ENV = 'production';
  try {
    const r = await post('/api/auth/google', {
      email: OWNER_THIRD, displayName: 'Mallory', uid: `${RUN}_attacker_uid`,
    });
    assert.equal(r.status, 401, r.text);
  } finally {
    process.env.NODE_ENV = 'test';
  }
  assert.ok(!userByEmail(OWNER_THIRD), 'no record may be created for the owner email');
});

test('existing record + Google sign-in lands in the account — no Complete Registration branch', async () => {
  // A deliberately NON-matching uid: the match must happen by the
  // verified email, as it does for the owner's real account.
  const r = await post('/api/auth/google', {
    email: OWNER_EXISTING, displayName: 'Effiong Edet', uid: `${RUN}_unrelated_uid`,
  });
  assert.equal(r.status, 200, r.text);
  assert.notEqual(r.json.exists, false, 'an existing record must never trigger the role picker');
  assert.equal(r.json.isNewUser, false);
  assert.equal(r.json.role, 'Admin', 'the stored (promoted) role is what sign-in lands on');
  assert.ok(r.json.token, 'a session token must be issued');
});

test('new owner-listed Google email is created as Admin and signed in — no role picker', async () => {
  const r = await post('/api/auth/google', {
    email: OWNER_PRIMARY, displayName: 'Emmanuel Effiong', uid: `${RUN}_owner_uid`,
  });
  assert.equal(r.status, 200, r.text);
  assert.notEqual(r.json.exists, false, 'owner first sign-in must not return the registration branch');
  assert.equal(r.json.isNewUser, true);
  assert.equal(r.json.role, 'Admin');
  assert.ok(r.json.token, 'a session token must be issued');

  const decoded = jwt.verify(r.json.token, process.env.JWT_SECRET);
  assert.equal(decoded.role, 'Admin', 'the session token itself must carry the Admin role');
  assert.ok(decoded.roles.includes('Admin'), 'the session token must carry the Admin capability');

  const rec = userByEmail(OWNER_PRIMARY);
  assert.ok(rec, 'the account must now exist');
  assert.equal(rec.role, 'Admin');
  assert.equal(rec.provider, 'google');

  // The issued token must actually pass an Admin-only route.
  const adminProbe = await get('/api/admin/announcements/count?audience=parents', { token: r.json.token });
  assert.equal(adminProbe.status, 200, adminProbe.text);
});

test('returning owner sign-in (record now exists) stays Admin, no registration branch', async () => {
  const r = await post('/api/auth/google', {
    email: OWNER_PRIMARY, displayName: 'Emmanuel Effiong', uid: `${RUN}_owner_uid`,
  });
  assert.equal(r.status, 200, r.text);
  assert.notEqual(r.json.exists, false);
  assert.equal(r.json.isNewUser, false);
  assert.equal(r.json.role, 'Admin');
});

test('an owner email can never be created as Teacher/Parent, even if a role is submitted', async () => {
  const r = await post('/api/auth/google', {
    email: OWNER_THIRD, displayName: 'System Admin', uid: `${RUN}_third_owner_uid`, role: 'Parent',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.role, 'Admin', 'the owner branch runs before the role-creation branch');
  assert.equal(userByEmail(OWNER_THIRD).role, 'Admin');
});

test('morichcare@gmail.com first sign-in (owner list, added 4 Dec 2026) is created as Admin — no role picker', async () => {
  const r = await post('/api/auth/google', {
    email: OWNER_FOURTH, displayName: 'Morichcare', uid: `${RUN}_morichcare_uid`,
  });
  assert.equal(r.status, 200, r.text);
  assert.notEqual(r.json.exists, false, 'owner first sign-in must not return the registration branch');
  assert.equal(r.json.isNewUser, true);
  assert.equal(r.json.role, 'Admin');
  assert.ok(r.json.token, 'a session token must be issued');

  const rec = userByEmail(OWNER_FOURTH);
  assert.ok(rec, 'the account must now exist');
  assert.equal(rec.role, 'Admin');
});

test('new non-owner Google email still gets the Complete Registration branch, unchanged', async () => {
  const r = await post('/api/auth/google', {
    email: REGULAR_EMAIL, displayName: 'Regular User', uid: `${RUN}_regular_uid`,
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.exists, false, 'a brand-new non-owner must still be offered role setup');
  assert.equal(r.json.email, REGULAR_EMAIL);
  assert.ok(!userByEmail(REGULAR_EMAIL), 'no account is created before a role is chosen');
});

test('non-owner completing registration is created with the chosen role — and holds no admin power', async () => {
  const r = await post('/api/auth/google', {
    email: REGULAR_EMAIL, displayName: 'Regular User', uid: `${RUN}_regular_uid`, role: 'Parent',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.isNewUser, true);
  assert.equal(r.json.role, 'Parent');

  const adminProbe = await get('/api/admin/announcements/count?audience=parents', { token: r.json.token });
  assert.equal(adminProbe.status, 403, 'a regular account token must be refused by Admin-only routes');
});
