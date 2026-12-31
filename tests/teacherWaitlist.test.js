// Teacher waitlist tests (Emmanuel, 3 Dec 2026: "build the country
// step in teacher registration that routes non-Nigerians to the
// waitlist instead of the NIN/bank walls").
//
// Since 5 Dec 2026 the GATE this file originally pinned is gone —
// non-Nigerian onboarding is open (see points 6–7 below). What the
// file pins now is the RETAINED waitlist capture machinery (the
// endpoint, its dedupe, the admin demand map) plus the opened
// registration paths.
//
// What this pins:
//   1. ONE canonical country list + ring classifier
//      (src/utils/teacherCountries.js): Ring 1 = Nigeria (registration
//      open), Ring 2 = other African countries, Ring 3 = everywhere
//      else. Consumed by the client and the server alike.
//   2. A non-Nigerian submission stores a waitlist entry with the
//      ring computed SERVER-side from the country (a client-sent ring
//      is ignored); subjects/curricula are filtered to the canonical
//      catalogues; re-submitting an email UPDATES the entry (dedupe),
//      never duplicates it.
//   3. Invalid submissions are refused: bad email, missing name,
//      missing country — and Nigeria itself (registration is OPEN
//      there; the waitlist is the wrong door).
//   4. NO POLLUTION: a waitlisted applicant creates no user record
//      and no teacher record, and appears nowhere in the public
//      directory.
//   5. The admin list endpoint is admin-only (401 anonymous, 403
//      non-admin) and returns the demand-map fields.
//   6. Registration is OPEN (changed 5 Dec 2026, when non-Nigerian
//      onboarding opened and the rings gate was removed): POST
//      /api/auth/register with role=Teacher + a non-Nigerian country
//      now succeeds through the standard path (200, user + teacher
//      records carrying the real country) — the 3 Dec refusal (403,
//      TEACHER_WAITLIST) is gone from the server entirely, and the
//      Nigerian path is unchanged.
//   7. A returning waitlistee who tries to log in gets the generic
//      "account not found" message (changed 5 Dec 2026): the old
//      TEACHER_WAITLISTED status answer claimed registration "hasn't
//      opened for your country yet", which stopped being true the
//      day onboarding opened — the generic message now points at a
//      registration that will accept them. Their waitlist entry
//      itself stays in the collection (the admin demand map).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['teacher', 'waitlist', 'test', 'key'].join('-');
const PW = ['password', '123'].join('');
process.env[['JWT', 'SECRET'].join('_')] = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'teacher-waitlist-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SIGNING_KEY, { expiresIn: '1h' });

const {
  TEACHER_COUNTRIES, RING_1_COUNTRY, normalizeCountry, isNigeria,
  isNonNigerianCountry, ringForCountry, cleanWaitlistCountry,
} = await import('../src/utils/teacherCountries.js');

const { db, collections } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `tw${Date.now().toString(36)}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const authModalSource = read('src/components/AuthModal.jsx');
const adminSource = read('src/components/AdminDashboard.jsx');
const serverSource = read('server/server.js');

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

const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const GH_EMAIL = `${RUN}_ghana@test.local`;
const US_EMAIL = `${RUN}_usa@test.local`;
const NG_TEACHER_EMAIL = `${RUN}_ngteacher@test.local`;
const GH_TEACHER_EMAIL = `${RUN}_ghteacher@test.local`;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Waitlist Admin', role: 'Admin', status: 'active' });
  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Ordinary Parent', role: 'Parent', status: 'active' });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

// ---------- 1. the ring classifier ----------

test('ring classification: Nigeria = 1, other African = 2, rest of world = 3', () => {
  assert.equal(RING_1_COUNTRY, 'Nigeria');
  assert.equal(TEACHER_COUNTRIES[0], 'Nigeria', 'Nigeria is the first/default picker entry');
  assert.equal(ringForCountry('Nigeria'), 1);
  assert.equal(ringForCountry('  nigeria '), 1, 'casing/spacing-insensitive');
  assert.equal(ringForCountry('Ghana'), 2);
  assert.equal(ringForCountry('Kenya'), 2);
  assert.equal(ringForCountry('South Africa'), 2);
  assert.equal(ringForCountry('Niger'), 2, 'Niger is Ring 2 — never confused with Nigeria');
  assert.equal(ringForCountry('United States'), 3);
  assert.equal(ringForCountry('United Kingdom'), 3);
  assert.equal(ringForCountry('India'), 3);
  assert.equal(ringForCountry('Atlantis'), 3, 'an unlisted country is Ring 3, never Ring 1');
  assert.equal(ringForCountry(''), 3);
  assert.equal(ringForCountry(undefined), 3);
  assert.equal(isNigeria('Nigeria'), true);
  assert.equal(isNigeria('Ghana'), false);
  // The payout-disclosure classifier (5 Dec 2026): only a KNOWN
  // non-Nigeria country counts — blank/unlisted values keep the
  // standing Nigeria default rather than reading as foreign.
  assert.equal(isNonNigerianCountry('Ghana'), true);
  assert.equal(isNonNigerianCountry('Romania'), true);
  assert.equal(isNonNigerianCountry('Nigeria'), false);
  assert.equal(isNonNigerianCountry(''), false);
  assert.equal(isNonNigerianCountry('Atlantis'), false);
  assert.equal(isNonNigerianCountry(undefined), false);
  assert.equal(normalizeCountry('USA'), 'United States', 'aliases resolve to the canonical spelling');
  assert.equal(normalizeCountry('ghana'), 'Ghana');
  assert.equal(normalizeCountry('Atlantis'), null);
  assert.equal(cleanWaitlistCountry(' ghana '), 'Ghana');
  assert.equal(cleanWaitlistCountry('Atlantis'), 'Atlantis', 'an unlisted Ring 3 country is stored in the applicant\u2019s own words');
});

// ---------- 2. waitlist capture + dedupe ----------

test('a Ghanaian submission stores a waitlist entry with the server-computed ring', async () => {
  const res = await api('POST', '/api/teacher-waitlist', {
    body: {
      name: 'Ama Serwaa',
      email: GH_EMAIL,
      phone: '+233 24 000 0000',
      country: 'Ghana',
      ring: 1, // client-sent ring — must be ignored
      subjects: ['Mathematics', 'Not A Real Subject'],
      curricula: ['British (Cambridge)', 'Gibberish'],
    },
  });
  assert.equal(res.status, 201, `created (got ${res.status}: ${res.text})`);
  assert.equal(res.json.status, 'created');
  assert.equal(res.json.entry.country, 'Ghana');
  assert.equal(res.json.entry.ring, 2, 'ring computed server-side from the country, not the client-sent 1');
  assert.deepEqual(res.json.entry.subjects, ['Mathematics'], 'subjects filtered to the canonical catalogue');
  assert.deepEqual(res.json.entry.curricula, ['British (Cambridge)'], 'curricula filtered to the canonical list');

  const stored = db.find('teacher_waitlist', e => e.email === GH_EMAIL);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].ring, 2);
  assert.equal(stored[0].name, 'Ama Serwaa');
});

test('re-submitting the same email updates the entry — never duplicates it', async () => {
  const before1 = db.findOne('teacher_waitlist', e => e.email === GH_EMAIL);
  const res = await api('POST', '/api/teacher-waitlist', {
    body: {
      name: 'Ama Serwaa',
      email: GH_EMAIL.toUpperCase(), // dedupe is case-insensitive
      country: 'Kenya',
      subjects: ['English Language'],
      curricula: [],
    },
  });
  assert.equal(res.status, 200, `updated (got ${res.status}: ${res.text})`);
  assert.equal(res.json.status, 'updated');
  assert.equal(res.json.entry.country, 'Kenya');
  assert.equal(res.json.entry.ring, 2);

  const stored = db.find('teacher_waitlist', e => e.email.toLowerCase() === GH_EMAIL.toLowerCase());
  assert.equal(stored.length, 1, 'still exactly one entry for the email');
  assert.equal(stored[0].id, before1.id, 'same record, updated in place');
  assert.equal(stored[0].createdAt, before1.createdAt, 'original join date kept');
  assert.deepEqual(stored[0].subjects, ['English Language']);
});

test('a United States submission is stored as Ring 3', async () => {
  const res = await api('POST', '/api/teacher-waitlist', {
    body: { name: 'Jordan Miles', email: US_EMAIL, country: 'United States', subjects: [], curricula: [] },
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.entry.ring, 3);
});

// ---------- 3. invalid submissions ----------

test('invalid submissions are refused and store nothing', async () => {
  const badEmail = await api('POST', '/api/teacher-waitlist', {
    body: { name: 'No Mail', email: 'not-an-email', country: 'Ghana' },
  });
  assert.equal(badEmail.status, 400);

  const noName = await api('POST', '/api/teacher-waitlist', {
    body: { name: '  ', email: `${RUN}_noname@test.local`, country: 'Ghana' },
  });
  assert.equal(noName.status, 400);

  const noCountry = await api('POST', '/api/teacher-waitlist', {
    body: { name: 'No Country', email: `${RUN}_nocountry@test.local` },
  });
  assert.equal(noCountry.status, 400);

  const nigeria = await api('POST', '/api/teacher-waitlist', {
    body: { name: 'Nigerian Teacher', email: `${RUN}_ng@test.local`, country: 'Nigeria' },
  });
  assert.equal(nigeria.status, 400, 'Nigeria is refused — registration is open there');
  assert.equal(nigeria.json.code, 'REGISTRATION_OPEN');

  for (const email of ['not-an-email', `${RUN}_noname@test.local`, `${RUN}_nocountry@test.local`, `${RUN}_ng@test.local`]) {
    assert.equal(db.find('teacher_waitlist', e => e.email === email).length, 0, `nothing stored for ${email}`);
  }
});

// ---------- 4. no pollution ----------

test('waitlisted applicants exist nowhere as users, teachers, or directory entries', async () => {
  for (const email of [GH_EMAIL, US_EMAIL]) {
    assert.equal(db.find('users', u => (u.email || '').toLowerCase() === email.toLowerCase()).length, 0, `no user record for ${email}`);
    assert.equal(db.find('teachers', t => (t.email || '').toLowerCase() === email.toLowerCase()).length, 0, `no teacher record for ${email}`);
  }
  const directory = await api('GET', '/api/teachers');
  assert.equal(directory.status, 200);
  assert.ok(!directory.text.includes('Ama Serwaa'), 'waitlistee is not in the public directory payload');
  assert.ok(!directory.text.includes('Jordan Miles'), 'waitlistee is not in the public directory payload');
});

// ---------- 5. admin visibility ----------

test('the admin waitlist endpoint is admin-only and carries the demand-map fields', async () => {
  const anon = await api('GET', '/api/teacher-waitlist');
  assert.equal(anon.status, 401, 'anonymous refused');

  const parent = await api('GET', '/api/teacher-waitlist', { token: tokenFor(PARENT, 'Parent') });
  assert.equal(parent.status, 403, 'non-admin refused');

  const admin = await api('GET', '/api/teacher-waitlist', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(admin.status, 200, `admin allowed (got ${admin.status}: ${admin.text})`);
  assert.ok(Array.isArray(admin.json));
  const gh = admin.json.find(e => e.email.toLowerCase() === GH_EMAIL.toLowerCase());
  assert.ok(gh, 'the Ghana/Kenya entry is listed');
  assert.equal(gh.country, 'Kenya');
  assert.equal(gh.ring, 2);
  assert.deepEqual(gh.subjects, ['English Language']);
  assert.ok(gh.createdAt, 'join date carried');
  const us = admin.json.find(e => e.email === US_EMAIL);
  assert.ok(us && us.ring === 3, 'the Ring 3 entry is listed');
});

// ---------- 6. registration is open to every country ----------

const teacherRegisterBody = (email, country) => ({
  email,
  displayName: 'Prospective Teacher',
  username: `${RUN}${email === GH_TEACHER_EMAIL ? 'gh' : 'ng'}teacher`,
  role: 'Teacher',
  country,
  password: PW,
  whatsapp: '+2348012345678',
  linkedin: 'https://www.linkedin.com/in/prospective-teacher',
  socialLinks: { linkedin: 'https://www.linkedin.com/in/prospective-teacher' },
  yearsExperience: 6,
  rate: 4000,
  currency: 'NGN',
  timezone: 'Africa/Lagos',
});

test('POST /auth/register accepts a non-Nigerian teacher through the standard path', async () => {
  const res = await api('POST', '/api/auth/register', { body: teacherRegisterBody(GH_TEACHER_EMAIL, 'Ghana') });
  assert.equal(res.status, 200, `registers (got ${res.status}: ${res.text})`);
  assert.ok(res.json.token, 'a session is issued');
  const user = db.findOne('users', u => u.email === GH_TEACHER_EMAIL);
  assert.ok(user, 'the user record exists');
  assert.equal(user.country, 'Ghana', 'the user record carries the real country');
  const teacher = db.findOne('teachers', t => t.uid === res.json.uid);
  assert.ok(teacher, 'the teacher record exists');
  assert.equal(teacher.location, 'Ghana', 'the teacher record starts from the real country');
  assert.equal(teacher.status, 'pending_approval', 'the teacher lands in the same approval queue as a Nigerian');
});

test('the Nigerian teacher registration path is unchanged', async () => {
  const res = await api('POST', '/api/auth/register', { body: teacherRegisterBody(NG_TEACHER_EMAIL, 'Nigeria') });
  assert.equal(res.status, 200, `Nigerian teacher registers as before (got ${res.status}: ${res.text})`);
  assert.ok(res.json.token, 'a session is issued');
  const teacher = db.findOne('teachers', t => t.uid === res.json.uid);
  assert.ok(teacher, 'the teacher record exists');
  assert.equal(teacher.location, 'Nigeria');
});

// ---------- 7. returning waitlistee at login ----------

test('a waitlisted email at login gets the generic not-found — registration is open to them now', async () => {
  const res = await api('POST', '/api/auth/login', { body: { email: GH_EMAIL, password: PW } });
  assert.equal(res.status, 401);
  assert.equal(res.json.error, 'Invalid email or password. If you signed up with Google, please use Google sign-in.', 'no stale waitlist status: the old message claimed registration had not opened, which is no longer true');
  assert.equal(res.json.code, undefined, 'no TEACHER_WAITLISTED code any more');

  const unknown = await api('POST', '/api/auth/login', { body: { email: `${RUN}_nobody@test.local`, password: PW } });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.json.error, 'Invalid email or password. If you signed up with Google, please use Google sign-in.', 'a genuinely unknown email keeps the exact legacy message');
});

// ---------- source pins ----------

test('wiring pins: collection registered, the gate is gone, admin tab exists', () => {
  assert.ok(collections.includes('teacher_waitlist'), 'teacher_waitlist is a registered collection');
  // The gate is gone (5 Dec 2026): no client diversion, no holding
  // view, and no TEACHER_WAITLIST refusal anywhere in the server.
  assert.doesNotMatch(authModalSource, /openWaitlist/, 'the wizard no longer diverts to a waitlist');
  assert.doesNotMatch(authModalSource, /waitlistView/, 'the waitlist holding view is gone');
  assert.doesNotMatch(authModalSource, /\/teacher-waitlist/, 'the client no longer posts waitlist entries');
  assert.doesNotMatch(serverSource, /TEACHER_WAITLIST/, 'no TEACHER_WAITLIST / TEACHER_WAITLISTED refusal remains server-side');
  assert.match(authModalSource, /TEACHER_COUNTRIES\.map/, 'country pickers render the canonical list');
  assert.match(adminSource, /id: 'teacher-waitlist'/, 'the admin dashboard has the waitlist tab');
  assert.match(adminSource, /teacher-waitlist/, 'the admin dashboard fetches the waitlist endpoint');
});
