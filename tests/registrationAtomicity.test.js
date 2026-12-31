// Registration cannot split (Emmanuel, 4 Dec 2026 — the support@ orphan
// from the live money-loop morning): POST /api/auth/register wrote the
// user account FIRST and only then validated the Teacher block, so a
// refusal (blob: document URL, no social profile, invalid or taken
// username) stranded a half-registration — an account with no teacher
// record, unfixable in place, and the email burned for re-registration.
// Now every refusal check runs before the first write, and the mutation
// phase is wrapped so a mid-write failure rolls back every record it
// created (users / teachers / parents / students / wallets). A failed
// registration leaves NOTHING behind; a successful one always yields a
// login-able account with its role record attached.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['registration', 'atomicity', 'test', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'registration-atomicity-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverSource = fs.readFileSync(path.join(ROOT, 'server/server.js'), 'utf8');

const RUN = `ra${Date.now().toString(36)}`;
let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const teacherBody = (suffix, overrides = {}) => ({
  email: `${RUN}_${suffix}@fam.example`,
  displayName: `Atomic Teacher ${suffix}`,
  role: 'Teacher',
  country: 'Nigeria',
  password: 'long-enough-1',
  username: `t${RUN}${suffix}`.slice(0, 30),
  socialLinks: { linkedin: 'https://www.linkedin.com/in/atomic-teacher' },
  // Compulsory since item 10 (4 Dec 2026): the base body is a VALID
  // registration; each refusal case below breaks exactly one rule.
  yearsExperience: 8,
  ...overrides,
});

const usersByEmail = (email) => db.find('users', (u) => (u.email || '').toLowerCase() === email.toLowerCase());
const teachersByEmail = (email) => {
  const user = usersByEmail(email)[0];
  return user ? db.find('teachers', (t) => t.uid === user.uid) : [];
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('a refused teacher registration (no social profile) leaves nothing behind — and the email stays usable', async () => {
  const body = teacherBody('nosocial', { socialLinks: {}, linkedin: undefined });
  const res = await api('POST', '/api/auth/register', { body });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.match(res.json.error, /social or professional profile is required/);

  // Nothing behind: no user, no teacher, and login agrees there is no account.
  assert.equal(usersByEmail(body.email).length, 0, 'no orphan user record');
  const login = await api('POST', '/api/auth/login', { body: { email: body.email, password: body.password } });
  assert.equal(login.status, 401);
  assert.equal(login.json.error, 'Invalid email or password. If you signed up with Google, please use Google sign-in.');

  // The same email can register properly afterwards — the failure did not burn it.
  const retry = await api('POST', '/api/auth/register', { body: teacherBody('nosocial') });
  assert.equal(retry.status, 200, JSON.stringify(retry.json));
  assert.ok(retry.json.token);
  assert.equal(usersByEmail(body.email).length, 1);
  assert.equal(teachersByEmail(body.email).length, 1, 'the teacher record is attached to the account');
  const login2 = await api('POST', '/api/auth/login', { body: { email: body.email, password: body.password } });
  assert.equal(login2.status, 200, 'a successful registration always yields a login-able account');
});

test('a refused teacher registration (blob: document URL) leaves nothing behind', async () => {
  const body = teacherBody('blobdoc', { govIdUrl: 'blob:https://eduvistar.com/9f2c' });
  const res = await api('POST', '/api/auth/register', { body });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.match(res.json.error, /must be an uploaded file URL/);
  assert.equal(usersByEmail(body.email).length, 0, 'no orphan user record');
});

test('a refused teacher registration (missing username) leaves nothing behind', async () => {
  const body = teacherBody('nousername', { username: undefined });
  const res = await api('POST', '/api/auth/register', { body });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.match(res.json.error, /username is required/);
  assert.equal(usersByEmail(body.email).length, 0, 'no orphan user record');
});

test('a refused teacher registration (taken username) leaves nothing behind', async () => {
  const first = await api('POST', '/api/auth/register', { body: teacherBody('first') });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  const takenUsername = `t${RUN}first`.slice(0, 30);

  const body = teacherBody('second', { username: takenUsername });
  const res = await api('POST', '/api/auth/register', { body });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.match(res.json.error, /username is taken/);
  assert.equal(usersByEmail(body.email).length, 0, 'no orphan user record for the refused registration');
});

test('parent registration is untouched: success creates account + parent + wallet and logs in', async () => {
  const email = `${RUN}_parent@fam.example`;
  const res = await api('POST', '/api/auth/register', {
    body: { email, displayName: 'Atomic Parent', role: 'Parent', country: 'Nigeria', password: 'long-enough-1' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const user = usersByEmail(email)[0];
  assert.ok(user);
  assert.equal(db.find('parents', (p) => p.uid === user.uid).length, 1);
  assert.equal(db.find('wallets', (w) => w.uid === user.uid).length, 1);
  const login = await api('POST', '/api/auth/login', { body: { email, password: 'long-enough-1' } });
  assert.equal(login.status, 200);
});

test('source: validations precede the first insert, and the mutation phase carries the rollback', () => {
  const registerAt = serverSource.indexOf("app.post('/api/auth/register'");
  const segment = serverSource.slice(registerAt, serverSource.indexOf("app.post('/api/auth/login'", registerAt));
  const validationAt = segment.indexOf('let teacherReg = null;');
  const firstInsertAt = segment.indexOf("await db.insert('users'");
  assert.ok(validationAt !== -1 && firstInsertAt !== -1 && validationAt < firstInsertAt,
    'teacher validation must be computed before the users insert');
  assert.match(segment, /const createdRecords = \[\];/);
  assert.match(segment, /\} catch \(mutationErr\) \{[\s\S]*?await db\.delete\(collection, recordId\)[\s\S]*?throw mutationErr;/);
  for (const collection of ['users', 'teachers', 'parents', 'students', 'wallets']) {
    assert.match(segment, new RegExp(`createdRecords\\.push\\(\\['${collection}',`), `rollback must track ${collection}`);
  }
});
