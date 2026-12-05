// Profile save feedback + helper-text bio guard (Emmanuel, 5 Dec 2026).
//
// Two defects from the re-registration walk:
//  1. The onboarding submit gave no saved/failed indication at the
//     point of action — the error banner sat at the top of a scrolled
//     form while the teacher stared at the submit button, and a
//     successful save simply made the wizard vanish. The verdict now
//     renders beside the footer buttons (verbatim server error, or
//     the saved confirmation on the button itself before hand-over).
//  2. A live teacher's bio WAS the Classes helper sentence verbatim
//     (141 chars) — the guidance printed directly above the bio field
//     reached the field and every save path stored it as the bio.
//     Platform boilerplate is now refused at every save: the shared
//     rule (src/utils/bioRule.js) names the forms' own instructional
//     strings, both clients check before submitting, and the server
//     endpoints (onboard, profile, admin update) refuse with a 400.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['profilesave', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'profilesave-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY;

const { isPlatformBioBoilerplate, bioBoilerplateMessage, PLATFORM_BIO_BOILERPLATE } = await import('../src/utils/bioRule.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const onboarding = readSrc('src/components/TeacherOnboarding.jsx');
const dashboard = readSrc('src/components/TeacherDashboard.jsx');

const SECRET = process.env.JWT_SECRET;
const RUN = `ps${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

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

const TEACHER = `${RUN}_teacher`;
const teacherToken = tokenFor(TEACHER, 'Teacher');
const GRADE_LEVEL_HELPER = "Optional — pick the exact classes you teach. Parents searching by a child's class find you by these; leave blank and your stages still apply.";
const REAL_BIO = 'Further Mathematics teacher based in Lagos. I help secondary school students master difficult topics with clear, step-by-step teaching and honest feedback.';

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await db.insert('users', { uid: TEACHER, email: `${TEACHER}@test.local`, displayName: 'Save Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER, id: TEACHER, name: 'Save Teacher', username: `${RUN}-teacher`, status: 'verified', verified: true, bio: REAL_BIO, yearsExperience: 6 });
});

after(() => { if (server) server.close(); });

// ── The guard (unit) ──────────────────────────────────────────────────
test('guard: the exact 141-character Classes helper sentence is boilerplate', () => {
  assert.equal(GRADE_LEVEL_HELPER.length, 141);
  assert.equal(isPlatformBioBoilerplate(GRADE_LEVEL_HELPER), true);
});

test('guard: matching survives case and whitespace differences', () => {
  assert.equal(isPlatformBioBoilerplate(`  ${GRADE_LEVEL_HELPER.toUpperCase()}  `), true);
  assert.equal(isPlatformBioBoilerplate(GRADE_LEVEL_HELPER.replace(/ /g, '  ')), true);
});

test('guard: every named boilerplate string is caught, and a real bio is not', () => {
  for (const s of PLATFORM_BIO_BOILERPLATE) assert.equal(isPlatformBioBoilerplate(s), true, s.slice(0, 40));
  assert.equal(isPlatformBioBoilerplate(REAL_BIO), false);
  assert.equal(isPlatformBioBoilerplate(''), false);
  assert.equal(isPlatformBioBoilerplate(null), false);
});

// ── The server refuses it on every write path ─────────────────────────
test('server: POST /api/teachers/profile refuses the helper sentence as a bio', async () => {
  const res = await api('POST', '/api/teachers/profile', { token: teacherToken, body: { uid: TEACHER, bio: GRADE_LEVEL_HELPER } });
  assert.equal(res.status, 400, res.text);
  assert.equal(res.json.error, bioBoilerplateMessage());
  assert.equal(db.findOne('teachers', t => t.uid === TEACHER).bio, REAL_BIO, 'the stored bio must be untouched');
});

test('server: POST /api/teachers/onboard refuses the helper sentence as a bio', async () => {
  const res = await api('POST', '/api/teachers/onboard', { token: teacherToken, body: { uid: TEACHER, name: 'Save Teacher', bio: GRADE_LEVEL_HELPER } });
  assert.equal(res.status, 400, res.text);
  assert.equal(res.json.error, bioBoilerplateMessage());
});

test('server: a real bio still saves through the profile endpoint', async () => {
  const updated = 'I teach Further Mathematics in Lagos, with ten years of WAEC and JAMB preparation behind me.';
  const res = await api('POST', '/api/teachers/profile', { token: teacherToken, body: { uid: TEACHER, bio: updated } });
  assert.equal(res.status, 200, res.text);
  assert.equal(db.findOne('teachers', t => t.uid === TEACHER).bio, updated);
});

// ── The clients check before submitting ───────────────────────────────
test('clients: onboarding and dashboard both refuse boilerplate before submitting', () => {
  assert.match(onboarding, /isPlatformBioBoilerplate\(bio\)/);
  assert.match(dashboard, /isPlatformBioBoilerplate\(bio\)/);
});

// ── Point-of-action feedback (onboarding) ─────────────────────────────
test('feedback: the submit verdict renders beside the footer buttons, not only at the top', () => {
  const footerIdx = onboarding.indexOf('{/* Footer Navigation Buttons */}');
  const alertIdx = onboarding.indexOf('role="alert"');
  assert.ok(footerIdx > 0 && alertIdx > 0, 'both the footer and the point-of-action alert must exist');
  assert.ok(alertIdx < footerIdx, 'the alert block must sit immediately before the footer navigation');
  assert.ok(onboarding.includes('⚠️ {error}'), 'the footer alert carries the verbatim error text');
});

test('feedback: a successful submit shows its saved state at the button before hand-over', () => {
  assert.match(onboarding, /submitSaved \? '✓ Application Saved' : 'Submit Teacher Application'/);
  assert.match(onboarding, /✓ Application saved — submitted for review/);
  assert.match(onboarding, /setSubmitSaved\(true\)/);
});
