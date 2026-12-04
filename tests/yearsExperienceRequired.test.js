// Years of experience compulsory — queue item 10(a) (Emmanuel,
// 4 Dec 2026: "years of experience compulsory to fill").
//
// The rule, enforced at every surface where a teacher submits their
// data — and nowhere else:
//   - POST /api/auth/register refuses a Teacher registration with no
//     sane years value, BEFORE anything is written (item 8's
//     no-split rule), and stores the value on the record.
//   - POST /api/teachers/onboard refuses a submit that would leave
//     the record without a value (submitted now or already stated).
//   - POST /api/teachers/profile refuses a profile-engaging save that
//     would leave the record without a value — but a partial save
//     that touches no profile fields (the dashboard's availability-
//     only save) is never blocked: existing teachers without the
//     value are prompted (dashboard checklist), not locked out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['years', 'experience', 'required', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'years-experience-required-test-key';

const { db } = await import('../server/db.js');
const { buildTeacherRegisterPayload } = await import('../src/utils/teacherSignup.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `yr${Date.now().toString(36)}`;
const EMAIL = `${RUN}teacher@example.com`;
const USERNAME = `${RUN}teacher`;
const PASSWORD = 'Str0ngPass!';
const LONG_BIO = 'Experienced mathematics tutor with a decade in Lagos classrooms, focused on calm, structured lessons that build real understanding and exam confidence for every learner I teach.';

let server;
let base;
let uid;
let token;

const api = async (method, url, { auth, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
};

const registerBody = (extra) => ({
  email: EMAIL,
  password: PASSWORD,
  displayName: 'Years Teacher',
  role: 'Teacher',
  country: 'Nigeria',
  username: USERNAME,
  socialLinks: { linkedin: 'https://www.linkedin.com/in/yearsteacher' },
  ...(extra || {}),
});

const clearYears = async () => {
  const t = await db.findOne('teachers', (x) => x.uid === uid);
  await db.update('teachers', t.id, { yearsExperience: null, experienceYears: null, experience: null });
};

const readYears = async () => {
  const t = await db.findOne('teachers', (x) => x.uid === uid);
  return t.yearsExperience;
};

before(async () => {
  await new Promise((resolve) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('registration without years is refused and leaves nothing behind', async () => {
  const res = await api('POST', '/api/auth/register', { body: registerBody() });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /Years of experience is required/);
  assert.equal(await db.findOne('users', (u) => u.email === EMAIL), null, 'no user record survives the refusal');
  assert.equal(await db.findOne('teachers', (t) => t.username === USERNAME), null, 'no teacher record survives the refusal');
});

test('registration with years succeeds, stores the value, and the account logs in', async () => {
  const res = await api('POST', '/api/auth/register', { body: registerBody({ yearsExperience: 7 }) });
  assert.equal(res.status, 200, res.text);
  uid = res.json.uid;
  token = res.json.token;
  assert.ok(uid && token);
  assert.equal(await readYears(), 7);
  const login = await api('POST', '/api/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  assert.equal(login.status, 200, login.text);
});

test('onboarding refuses to leave the record without years, then accepts it', async () => {
  await clearYears();
  const body = {
    uid, name: 'Years Teacher', username: USERNAME, bio: LONG_BIO,
    subjects: ['Mathematics'], availability: { Monday: ['9:00 AM'] },
    lessonModes: ['online'], timezone: 'Africa/Lagos', currency: 'NGN', rate: 450000,
    videoUrl: 'https://files.example.com/intro.mp4',
  };
  const refused = await api('POST', '/api/teachers/onboard', { auth: token, body });
  assert.equal(refused.status, 400, refused.text);
  assert.match(refused.json.error, /Years of experience is required/);

  const ok = await api('POST', '/api/teachers/onboard', { auth: token, body: { ...body, yearsExperience: 9 } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await readYears(), 9);

  // And a re-onboard that omits the field is fine — the record has it.
  const again = await api('POST', '/api/teachers/onboard', { auth: token, body });
  assert.equal(again.status, 200, again.text);
  assert.equal(await readYears(), 9);
});

test('a profile save cannot leave the record without years — but partial saves are never blocked', async () => {
  await clearYears();
  const refused = await api('POST', '/api/teachers/profile', {
    auth: token,
    body: { uid, name: 'Years Teacher', bio: LONG_BIO, subjects: ['Mathematics'] },
  });
  assert.equal(refused.status, 400, refused.text);
  assert.match(refused.json.error, /Years of experience is required/);

  // Availability-only save: touches no profile fields, never gated.
  const avail = await api('POST', '/api/teachers/profile', {
    auth: token,
    body: { uid, availability: { Tuesday: ['10:00 AM'] } },
  });
  assert.equal(avail.status, 200, avail.text);

  const ok = await api('POST', '/api/teachers/profile', {
    auth: token,
    body: { uid, name: 'Years Teacher', bio: LONG_BIO, subjects: ['Mathematics'], yearsExperience: 11 },
  });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await readYears(), 11);

  // With a value on record, a save that omits the field keeps it.
  const keep = await api('POST', '/api/teachers/profile', {
    auth: token,
    body: { uid, name: 'Years Teacher', bio: LONG_BIO, subjects: ['Mathematics'] },
  });
  assert.equal(keep.status, 200, keep.text);
  assert.equal(await readYears(), 11);
});

test('the sign-up wizard payload carries years in canonical form', () => {
  const p = buildTeacherRegisterPayload({ email: EMAIL, name: 'Years Teacher', username: USERNAME, country: 'Nigeria', yearsExperience: '7' });
  assert.equal(p.yearsExperience, 7);
  const blank = buildTeacherRegisterPayload({ email: EMAIL, name: 'Years Teacher', username: USERNAME, country: 'Nigeria' });
  assert.equal(blank.yearsExperience, null, 'no sane value → null, which the endpoint refuses');
});

test('client surfaces name the requirement (wizard field + validation, dashboard gate + checklist prompt)', () => {
  const modal = fs.readFileSync(new URL('../src/components/AuthModal.jsx', import.meta.url), 'utf8');
  assert.ok(modal.includes('Years of Experience'), 'the wizard collects the field');
  assert.ok(modal.includes('Please enter your years of teaching experience.'), 'the wizard validates before submit');
  const dash = fs.readFileSync(new URL('../src/components/TeacherDashboard.jsx', import.meta.url), 'utf8');
  assert.ok(dash.includes('Years of experience is required — please enter'), 'the profile save gates client-side too');
  assert.ok(dash.includes('Add your years of teaching experience'), 'the checklist prompts teachers who predate the rule');
});
