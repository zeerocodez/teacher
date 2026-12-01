// Academy launch gate tests (Emmanuel, 1 Dec 2026).
//
// Emmanuel's ruling: the Academy is NOT YET ACTIVE — classes and training
// launch only once he says so. This file pins the gate that enforces it:
//
//  - The Academy is active ONLY when ACADEMY_ACTIVE is exactly "true";
//    absent/anything else = inactive (production is gated by default).
//  - While inactive, every Academy mutation (enroll, submit-quiz,
//    roleplay, forum writes) refuses with 403 + code ACADEMY_INACTIVE,
//    and NOTHING is written: no enrollment, no academy_progress record,
//    no certification — a teacher one quiz short stays uncertified even
//    after submitting the correct final answer.
//  - The enroll handler's mock subscription charge sits behind the gate,
//    so it never runs while inactive.
//  - Admin-authenticated requests bypass the gate (Emmanuel tests the
//    full flow pre-launch as admin).
//  - GET /api/academy/status reports `active` from the server — the
//    source of truth the Academy page and dashboard tab render from.
//  - With ACADEMY_ACTIVE=true the pre-existing flow works unchanged
//    (the F-07 endpoint behaviour is pinned in launchBlockers.test.js,
//    which runs in active mode for the same reason).
//
// The HTTP tests boot the real Express app against a throwaway data dir
// (VERCEL=1 redirects db files + uploads to /tmp) with a test JWT secret.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'academy-gate-test-secret';
process.env.DB_ENCRYPTION_KEY = 'academy-gate-test-key';
delete process.env.ACADEMY_ACTIVE; // the gate's default state: inactive
delete process.env.GEMINI_API_KEY; // roleplay uses its local fallback tree

const academy = await import('../server/lib/academy.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `ag${Date.now().toString(36)}`;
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

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// The correct answer TEXT per module (same key launchBlockers pins).
const CORRECT = {
  1: 'Ensures parents and students have a single source of truth for syllabi, live lesson links, and grades.',
  6: 'Optimising profile SEO keywords, sharing copyable parent referral links, and building high-trust verified reviews.',
};

const ADMIN = `${RUN}_admin`;
const T_NEW = `${RUN}_new_teacher`;       // not enrolled
const T_ALMOST = `${RUN}_almost_teacher`; // enrolled, modules 1–5 done — one quiz short
const FORUM_TITLE = `${RUN} gated forum thread`;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${RUN}_admin@test.local`, displayName: 'Admin', role: 'Admin', status: 'active', salt: 'aa', passwordHash: 'bb' });
  await db.insert('teachers', { uid: T_NEW, username: `${RUN}newteacher`, name: 'New Teacher', status: 'verified', verified: true, badges: [] });
  await db.insert('teachers', { uid: T_ALMOST, username: `${RUN}almostteacher`, name: 'Almost Teacher', status: 'verified', verified: true, academyEnrolled: true, badges: [] });
  for (const id of [1, 2, 3, 4, 5]) {
    await db.insert('academy_progress', { userId: T_ALMOST, moduleId: id, status: 'Completed', score: 100, completedAt: new Date().toISOString() });
  }
  // A teacher record owned by the admin uid, so admin-bypass enroll/quiz
  // calls have a profile to act on (the handlers key on req.user.uid).
  await db.insert('teachers', { uid: ADMIN, username: `${RUN}adminteacher`, name: 'Admin Teacher', status: 'verified', verified: true, badges: [] });
});

after(() => { if (server) server.close(); });

// ---------- unit: the switch itself ----------
test('gate unit: active ONLY when ACADEMY_ACTIVE is exactly "true"', () => {
  assert.equal(academy.isAcademyActive({ ACADEMY_ACTIVE: 'true' }), true);
  assert.equal(academy.isAcademyActive({}), false);
  assert.equal(academy.isAcademyActive({ ACADEMY_ACTIVE: 'TRUE' }), false);
  assert.equal(academy.isAcademyActive({ ACADEMY_ACTIVE: '1' }), false);
  assert.equal(academy.isAcademyActive({ ACADEMY_ACTIVE: 'false' }), false);
  assert.equal(academy.isAcademyActive({ ACADEMY_ACTIVE: ' true' }), false);
});

// ---------- inactive (default): status reports the gate ----------
test('gate inactive: status reports active:false and the one-short teacher is NOT certified', async () => {
  const res = await api('GET', `/api/academy/status/${T_ALMOST}`, { token: tokenFor(T_ALMOST, 'Teacher') });
  assert.equal(res.status, 200);
  assert.equal(res.json.active, false);
  assert.equal(res.json.certified, false);
  assert.equal(res.json.completedModules.length, 5);
});

// ---------- inactive: enroll refused, nothing written ----------
test('gate inactive: enroll refuses with ACADEMY_INACTIVE and writes no enrollment', async () => {
  const res = await api('POST', '/api/academy/enroll', {
    token: tokenFor(T_NEW, 'Teacher'),
    body: { userId: T_NEW, plan: 'monthly', cardDetails: { name: 'New Teacher', number: '4242' } },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'ACADEMY_INACTIVE');
  const teacher = db.findOne('teachers', t => t.uid === T_NEW);
  assert.ok(!teacher.academyEnrolled, 'no enrollment may be written while gated');
  assert.ok(!teacher.academyEnrolledAt, 'no enrollment timestamp may be written while gated');
});

// ---------- inactive: quiz refused, no progress, no certification ----------
test('gate inactive: submit-quiz refuses — the final correct answer earns nothing', async () => {
  const res = await api('POST', '/api/academy/submit-quiz', {
    token: tokenFor(T_ALMOST, 'Teacher'),
    body: { userId: T_ALMOST, moduleId: 6, answerText: CORRECT[6] },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'ACADEMY_INACTIVE');
  assert.ok(!db.findOne('academy_progress', p => p.userId === T_ALMOST && p.moduleId === 6), 'no progress record may be written while gated');
  const teacher = db.findOne('teachers', t => t.uid === T_ALMOST);
  assert.ok(!teacher.academyCompleted, 'certification flag may not be set while gated');
  assert.ok(!(teacher.badges || []).includes('badge-ai-cert'), 'certification badge may not be minted while gated');
  const status = await api('GET', `/api/academy/status/${T_ALMOST}`, { token: tokenFor(T_ALMOST, 'Teacher') });
  assert.equal(status.json.certified, false, 'still uncertified after the gated attempt');
});

// ---------- inactive: roleplay + forum writes refused ----------
test('gate inactive: roleplay refuses with ACADEMY_INACTIVE', async () => {
  const res = await api('POST', '/api/academy/roleplay', {
    token: tokenFor(T_ALMOST, 'Teacher'),
    body: { scenario: 'classroom_distraction', message: 'Chidi, please put the phone away.' },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'ACADEMY_INACTIVE');
});

test('gate inactive: forum writes refuse with ACADEMY_INACTIVE and store nothing', async () => {
  const res = await api('POST', '/api/academy/forum', {
    token: tokenFor(T_ALMOST, 'Teacher'),
    body: { title: FORUM_TITLE, content: 'This thread must never be stored.' },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'ACADEMY_INACTIVE');
  assert.ok(!db.findOne('academy_forum', p => p.title === FORUM_TITLE), 'no forum post may be written while gated');
  // The forum READ path stays available for the pre-launch preview.
  const list = await api('GET', '/api/academy/forum', {});
  assert.equal(list.status, 200);
});

// ---------- admin bypass while inactive ----------
test('gate inactive: Admin bypasses — enroll, quiz and forum writes all work', async () => {
  const adminTok = tokenFor(ADMIN, 'Admin');

  const enroll = await api('POST', '/api/academy/enroll', {
    token: adminTok,
    body: { userId: ADMIN, plan: 'monthly', cardDetails: { name: 'Admin', number: '4242' } },
  });
  assert.equal(enroll.status, 200);
  assert.equal(enroll.json.success, true);
  assert.equal(db.findOne('teachers', t => t.uid === ADMIN).academyEnrolled, true);

  const quiz = await api('POST', '/api/academy/submit-quiz', {
    token: adminTok,
    body: { userId: ADMIN, moduleId: 1, answerText: CORRECT[1] },
  });
  assert.equal(quiz.status, 200);
  assert.equal(quiz.json.success, true);
  assert.ok(db.findOne('academy_progress', p => p.userId === ADMIN && p.moduleId === 1), 'admin progress is written under the bypass');

  const forum = await api('POST', '/api/academy/forum', {
    token: adminTok,
    body: { title: `${RUN} admin thread`, content: 'Admin pre-launch test thread.' },
  });
  assert.equal(forum.status, 200);
  assert.equal(forum.json.success, true);
});

// ---------- active mode: the pre-existing flow works unchanged ----------
test('gate active: with ACADEMY_ACTIVE=true, enroll + final quiz complete the flow', async () => {
  process.env.ACADEMY_ACTIVE = 'true';
  try {
    const statusBefore = await api('GET', `/api/academy/status/${T_NEW}`, { token: tokenFor(T_NEW, 'Teacher') });
    assert.equal(statusBefore.json.active, true, 'status reports the open gate');

    const enroll = await api('POST', '/api/academy/enroll', {
      token: tokenFor(T_NEW, 'Teacher'),
      body: { userId: T_NEW, plan: 'monthly', cardDetails: { name: 'New Teacher', number: '4242' } },
    });
    assert.equal(enroll.status, 200);
    assert.equal(enroll.json.success, true);
    assert.equal(db.findOne('teachers', t => t.uid === T_NEW).academyEnrolled, true);

    const last = await api('POST', '/api/academy/submit-quiz', {
      token: tokenFor(T_ALMOST, 'Teacher'),
      body: { userId: T_ALMOST, moduleId: 6, answerText: CORRECT[6] },
    });
    assert.equal(last.status, 200);
    assert.equal(last.json.success, true);
    assert.equal(last.json.academyCompleted, true, 'the one-short teacher certifies once the gate is open');

    const statusAfter = await api('GET', `/api/academy/status/${T_ALMOST}`, { token: tokenFor(T_ALMOST, 'Teacher') });
    assert.equal(statusAfter.json.certified, true);
  } finally {
    delete process.env.ACADEMY_ACTIVE;
  }
  const statusOff = await api('GET', `/api/academy/status/${T_NEW}`, { token: tokenFor(T_NEW, 'Teacher') });
  assert.equal(statusOff.json.active, false, 'gate closes again when the env is removed');
});

// ---------- client pins ----------
test('client: Academy page renders the pre-launch state from the server flag, with no enroll path while inactive', () => {
  const src = readSrc('src/components/Academy.jsx');
  assert.ok(src.includes('data.active'), 'page consumes the server-reported active flag');
  assert.ok(src.includes('academyActive === false'), 'pre-launch branch is keyed on the inactive state');
  assert.ok(src.includes('The Academy is not yet active'), 'honest pre-launch framing is shown');
  assert.ok(src.includes('Preview'), 'curriculum is labelled as a preview while inactive');
});

test('client: dashboard Academy tab keys its framing on the server active flag', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(src.includes('academyStatus?.active'), 'tab framing follows the server-reported active flag');
  assert.ok(src.includes('The Academy is not yet active'), 'pre-launch framing remains for the inactive state');
});
