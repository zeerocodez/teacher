// Academy curriculum integration tests (Part 1, 1 Dec 2026).
//
// Pins the learning engine built on the commissioned 12-module
// curriculum (~/workspace/academy-curriculum, vendored into
// server/lib/academy-curriculum/):
//
//  - Content integrity: all 12 modules load; the generated data module
//    deep-equals the vendored JSON files; every quiz-bank answer hash
//    recomputes from its plaintext; every module carries 4 lessons, a
//    5-question bank and a complete practical; the prerequisite chain
//    is exactly 1 → 2 → … → 12.
//  - Pass standard: the bank quiz passes at >= 4 of 5 (gradeAcademyQuiz).
//  - Prerequisites (HTTP): module N's quiz / practical / lesson
//    progress refuse with ACADEMY_PREREQUISITE_INCOMPLETE until module
//    N−1 is complete; status reports per-module states.
//  - Completion semantics: quiz-pass alone ≠ complete; practical-pass
//    alone ≠ complete; both = complete and the next module unlocks;
//    11 of 12 (all practicals included) is NOT certified.
//  - Practical flow: submit → pending-review in the admin queue →
//    teacher cannot mark → admin Not-yet needs feedback and returns
//    the work → resubmit → admin Pass completes the module.
//  - Gate: with ACADEMY_ACTIVE unset, the NEW mutation routes
//    (submit-quiz, submit-practical, lesson-progress) refuse with
//    ACADEMY_INACTIVE; admin bypass still works.
//  - Legacy safety: progress records with unknown module ids (99,
//    'abc' — e.g. from the retired catalogue) never break status or
//    certification.
//  - Readiness (the Part 2 handoff): getAcademyReadiness reports the
//    Core / Online / Home tracks from verified completions only.
//
// HTTP tests boot the real Express app (VERCEL=1 throwaway data dir)
// with a test JWT secret, following academyGate.test.js's pattern.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'academy-curriculum-test-secret';
process.env.DB_ENCRYPTION_KEY = 'academy-curriculum-test-key';
process.env.ACADEMY_ACTIVE = 'true'; // flow tests run with the gate open; gate tests close it explicitly
delete process.env.GEMINI_API_KEY;

const academy = await import('../server/lib/academy.js');
const { ACADEMY_CURRICULUM } = await import('../server/lib/academyCurriculumData.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `ac${Date.now().toString(36)}`;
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
const CURRICULUM_DIR = path.join(ROOT, 'server/lib/academy-curriculum');
const loadModuleFile = (moduleId) => {
  const file = fs.readdirSync(CURRICULUM_DIR).find(f => f.startsWith(`module-${String(moduleId).padStart(2, '0')}-`));
  return JSON.parse(fs.readFileSync(path.join(CURRICULUM_DIR, file), 'utf8'));
};
const bankAnswers = (moduleId) => loadModuleFile(moduleId).quizBank.map(q => q.correctAnswer);
const PRACTICAL_TEXT = 'Worked through in full against the module task and checked line by line against the rubric before submitting.';
const practicalBody = (moduleId) => {
  if (moduleId === 2 || moduleId === 6) return { text: PRACTICAL_TEXT, checklistAttested: true };
  if (moduleId === 7) return { artifactUrl: 'https://example.test/mock-lesson.mp4' };
  return { text: PRACTICAL_TEXT };
};

const ADMIN = `${RUN}_admin`;
const T_FLOW = `${RUN}_flow`;       // prerequisite + completion drive
const T_PRAC = `${RUN}_prac`;       // practical-only ordering
const T_QUEUE = `${RUN}_queue`;     // admin marking queue flow
const T_LEGACY = `${RUN}_legacy`;   // unknown-id progress records
const T_ELEVEN = `${RUN}_eleven`;   // 11 of 12 complete

const seedTeacher = async (uid, name) => {
  await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active', salt: 'aa', passwordHash: 'bb' });
  await db.insert('teachers', { uid, username: uid.replace(/[^a-z0-9]/gi, ''), name, status: 'verified', verified: true, academyEnrolled: true, badges: [] });
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${RUN}_admin@test.local`, displayName: 'Admin', role: 'Admin', status: 'active', salt: 'aa', passwordHash: 'bb' });
  // A teacher profile owned by the admin uid, so admin-bypass calls into
  // teacher-shaped handlers have a profile to act on (as in the gate suite).
  await db.insert('teachers', { uid: ADMIN, username: `${RUN}adminteacher`, name: 'Admin Teacher', status: 'verified', verified: true, academyEnrolled: true, badges: [] });
  await seedTeacher(T_FLOW, 'Flow Teacher');
  await seedTeacher(T_PRAC, 'Practical First Teacher');
  await seedTeacher(T_QUEUE, 'Queue Teacher');
  await seedTeacher(T_LEGACY, 'Legacy Teacher');
  await seedTeacher(T_ELEVEN, 'Eleven Teacher');
  // 11 of 12 verified completions (the last one missing) — not certified.
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    await db.insert('academy_progress', { userId: T_ELEVEN, moduleId: id, status: 'Completed', score: 100, quizPassed: true, practicalStatus: 'passed', completedAt: new Date().toISOString() });
  }
  // Legacy safety fixtures: unknown ids from the retired catalogue era.
  await db.insert('academy_progress', { userId: T_LEGACY, moduleId: 99, status: 'Completed', score: 100, completedAt: new Date().toISOString() });
  await db.insert('academy_progress', { userId: T_LEGACY, moduleId: 'abc', status: 'Completed', score: 100, completedAt: new Date().toISOString() });
  await db.insert('academy_progress', { userId: T_LEGACY, moduleId: 1, status: 'Completed', score: 100, completedAt: new Date().toISOString() });
});

after(() => { if (server) server.close(); });

const passQuiz = async (uid, moduleId) => api('POST', '/api/academy/submit-quiz', {
  token: tokenFor(uid, 'Teacher'),
  body: { userId: uid, moduleId, answers: bankAnswers(moduleId) },
});
const submitPractical = async (uid, moduleId) => api('POST', '/api/academy/submit-practical', {
  token: tokenFor(uid, 'Teacher'),
  body: { userId: uid, moduleId, ...practicalBody(moduleId) },
});
const markPractical = async (uid, moduleId, decision, feedback) => {
  const record = db.findOne('academy_progress', p => p.userId === uid && p.moduleId === moduleId);
  return api('POST', `/api/admin/academy/practicals/${record.id}/mark`, {
    token: tokenFor(ADMIN, 'Admin'),
    body: { decision, ...(feedback ? { feedback } : {}) },
  });
};
const completeModule = async (uid, moduleId) => {
  const quiz = await passQuiz(uid, moduleId);
  assert.equal(quiz.json.quizPassed, true, `module ${moduleId} quiz passes`);
  const sub = await submitPractical(uid, moduleId);
  assert.equal(sub.status, 200, `module ${moduleId} practical submits`);
  const marked = await markPractical(uid, moduleId, 'passed');
  assert.equal(marked.status, 200, `module ${moduleId} marking`);
  assert.equal(marked.json.moduleComplete, true, `module ${moduleId} completes`);
};

// ---------- content integrity ----------
test('content: all 12 modules load with lessons, bank, practical and the exact chain', () => {
  assert.equal(academy.ACADEMY_MODULES.length, 12);
  assert.deepEqual(academy.ACADEMY_MODULE_IDS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(academy.ACADEMY_TOTAL_MODULES, 12);
  for (const mod of academy.ACADEMY_MODULES) {
    assert.equal(mod.lessons.length, 4, `module ${mod.id} lessons`);
    assert.equal(mod.quizBank.length, 5, `module ${mod.id} quiz bank`);
    assert.ok(mod.practical && mod.practical.task && mod.practical.passStandard && mod.practical.verification, `module ${mod.id} practical complete`);
    assert.ok(Array.isArray(mod.practical.rubric) && mod.practical.rubric.length >= 3, `module ${mod.id} rubric`);
    assert.equal(mod.prerequisite, mod.id === 1 ? null : mod.id - 1, `module ${mod.id} prerequisite`);
    for (const q of mod.quizBank) {
      assert.ok(q.options.length >= 3, `module ${mod.id} bank options (3–4 per question in the authored files)`);
      assert.ok(q.options.includes(q.correctAnswer), `module ${mod.id} correct answer is one of the options`);
      assert.ok(q.rationale, `module ${mod.id} rationale present`);
    }
  }
});

test('content: the generated data module deep-equals the vendored JSON files', () => {
  const fromFiles = academy.ACADEMY_MODULE_IDS.map(id => loadModuleFile(id));
  assert.deepEqual(ACADEMY_CURRICULUM, fromFiles);
});

test('content: every quiz-bank hash recomputes from its plaintext answer', () => {
  for (const mod of academy.ACADEMY_MODULES) {
    const file = loadModuleFile(mod.id);
    assert.equal(
      academy.hashAnswerText(file.options[0]),
      file.correctAnswerHash,
      `module ${mod.id} certifying hash`
    );
    assert.equal(academy.isCorrectAcademyAnswer(mod.id, file.options[0]), true, `module ${mod.id} certifying answer`);
    // gradeAcademyQuiz is the runtime proof: the bank's correct answers
    // (whose hashes the engine computed at load) grade as a pass.
    const graded = academy.gradeAcademyQuiz(mod.id, file.quizBank.map(x => x.correctAnswer));
    assert.equal(graded.passed, true, `module ${mod.id} bank grades all-correct as a pass`);
    assert.equal(graded.correctCount, 5);
  }
});

test('content: pass standard is 4 of 5 — 3 of 5 fails, per-question results stay hidden', () => {
  const correct = bankAnswers(1);
  const four = [...correct]; four[4] = 'a wrong answer';
  const graded4 = academy.gradeAcademyQuiz(1, four);
  assert.equal(graded4.correctCount, 4);
  assert.equal(graded4.passed, true);
  const three = [...correct]; three[3] = 'wrong'; three[4] = 'also wrong';
  const graded3 = academy.gradeAcademyQuiz(1, three);
  assert.equal(graded3.correctCount, 3);
  assert.equal(graded3.passed, false);
  assert.ok(!('perQuestion' in graded3) && !('results' in graded3), 'no per-question reveal (anti brute-force)');
});

// ---------- readiness (Part 2 handoff) ----------
test('readiness: tracks derive from verified completions only', () => {
  const rec = (moduleId) => ({ moduleId, status: 'Completed' });
  const empty = academy.getAcademyReadiness([]);
  assert.equal(empty.certified, false);
  assert.deepEqual(empty.core.missing, [1, 2, 3, 4, 5, 9, 10, 11, 12]);
  const coreOnly = academy.getAcademyReadiness([1, 2, 3, 4, 5, 9, 10, 11, 12].map(rec));
  assert.equal(coreOnly.core.complete, true);
  assert.deepEqual(coreOnly.online.missing, [6, 7]);
  assert.deepEqual(coreOnly.home.missing, [8]);
  assert.equal(coreOnly.certified, false);
  const all = academy.getAcademyReadiness([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(rec));
  assert.equal(all.certified, true);
  assert.equal(all.online.complete, true);
  assert.equal(all.home.complete, true);
  const inProgress = academy.getAcademyReadiness([{ moduleId: 1, status: 'In Progress' }]);
  assert.equal(inProgress.core.complete, false, 'in-progress records never count as readiness');
});

// ---------- modules endpoint: content served, answers never served ----------
test('modules endpoint: serves lessons/quiz/practical with NO answers or hashes', async () => {
  const res = await api('GET', '/api/academy/modules', { token: tokenFor(T_FLOW, 'Teacher') });
  assert.equal(res.status, 200);
  assert.equal(res.json.modules.length, 12);
  const raw = JSON.stringify(res.json);
  assert.ok(!raw.includes('correctAnswer'), 'no correctAnswer field leaks');
  assert.ok(!raw.includes('correctAnswerHash'), 'no answer hash leaks');
  assert.ok(!raw.includes('rationale'), 'rationales (which name the answer) stay server-side');
  const m1 = res.json.modules.find(m => m.id === 1);
  assert.equal(m1.lessons.length, 4);
  assert.equal(m1.quiz.totalQuestions, 5);
  assert.equal(m1.quiz.passRequired, 4);
  assert.equal(m1.state, 'available');
  const m2 = res.json.modules.find(m => m.id === 2);
  assert.equal(m2.state, 'locked');
});

// ---------- prerequisites + completion semantics ----------
test('prerequisites: module 2 quiz, practical and lesson progress refuse before module 1 completes', async () => {
  const quiz = await api('POST', '/api/academy/submit-quiz', {
    token: tokenFor(T_FLOW, 'Teacher'),
    body: { userId: T_FLOW, moduleId: 2, answers: bankAnswers(2) },
  });
  assert.equal(quiz.status, 403);
  assert.equal(quiz.json.code, 'ACADEMY_PREREQUISITE_INCOMPLETE');

  const prac = await submitPractical(T_FLOW, 2);
  assert.equal(prac.status, 403);
  assert.equal(prac.json.code, 'ACADEMY_PREREQUISITE_INCOMPLETE');

  const lesson = await api('POST', '/api/academy/lesson-progress', {
    token: tokenFor(T_FLOW, 'Teacher'),
    body: { userId: T_FLOW, moduleId: 2, lessonId: '2.1' },
  });
  assert.equal(lesson.status, 403);
  assert.equal(lesson.json.code, 'ACADEMY_PREREQUISITE_INCOMPLETE');
});

test('completion: quiz-pass alone does not complete module 1; the practical pass does', async () => {
  const quiz = await passQuiz(T_FLOW, 1);
  assert.equal(quiz.json.quizPassed, true);
  assert.equal(quiz.json.moduleComplete, false);
  assert.equal(quiz.json.completedCount, 0);

  let status = await api('GET', `/api/academy/status/${T_FLOW}`, { token: tokenFor(T_FLOW, 'Teacher') });
  assert.deepEqual(status.json.completedModules, []);
  assert.equal(status.json.moduleStates.find(m => m.moduleId === 1).state, 'in-progress');
  assert.equal(status.json.moduleStates.find(m => m.moduleId === 2).state, 'locked');

  const sub = await submitPractical(T_FLOW, 1);
  assert.equal(sub.status, 200);
  assert.equal(sub.json.practicalStatus, 'pending-review');
  status = await api('GET', `/api/academy/status/${T_FLOW}`, { token: tokenFor(T_FLOW, 'Teacher') });
  assert.equal(status.json.moduleStates.find(m => m.moduleId === 1).state, 'awaiting-review');

  const marked = await markPractical(T_FLOW, 1, 'passed');
  assert.equal(marked.json.moduleComplete, true);
  status = await api('GET', `/api/academy/status/${T_FLOW}`, { token: tokenFor(T_FLOW, 'Teacher') });
  assert.deepEqual(status.json.completedModules, [1]);
  assert.equal(status.json.moduleStates.find(m => m.moduleId === 1).state, 'complete');
  assert.equal(status.json.moduleStates.find(m => m.moduleId === 2).state, 'available', 'module 2 unlocks');
  assert.equal(status.json.readiness.core.complete, false);
  assert.deepEqual(status.json.readiness.completedModuleIds, [1]);
});

test('completion: practical-pass alone does not complete a module either', async () => {
  const sub = await submitPractical(T_PRAC, 1);
  assert.equal(sub.status, 200);
  const marked = await markPractical(T_PRAC, 1, 'passed');
  assert.equal(marked.json.moduleComplete, false, 'no quiz yet — module stays incomplete');
  const status = await api('GET', `/api/academy/status/${T_PRAC}`, { token: tokenFor(T_PRAC, 'Teacher') });
  assert.deepEqual(status.json.completedModules, []);
  const quiz = await passQuiz(T_PRAC, 1);
  assert.equal(quiz.json.moduleComplete, true, 'the later quiz pass completes it (order does not matter)');
});

test('lesson progress: records viewed lessons, rejects unknown lesson ids', async () => {
  const ok = await api('POST', '/api/academy/lesson-progress', {
    token: tokenFor(T_FLOW, 'Teacher'),
    body: { userId: T_FLOW, moduleId: 2, lessonId: '2.1' },
  });
  assert.equal(ok.status, 200, 'module 2 unlocked by the earlier completion');
  assert.deepEqual(ok.json.lessonsViewed, ['2.1']);
  const dupe = await api('POST', '/api/academy/lesson-progress', {
    token: tokenFor(T_FLOW, 'Teacher'),
    body: { userId: T_FLOW, moduleId: 2, lessonId: '2.1' },
  });
  assert.deepEqual(dupe.json.lessonsViewed, ['2.1'], 'no duplicates');
  const bad = await api('POST', '/api/academy/lesson-progress', {
    token: tokenFor(T_FLOW, 'Teacher'),
    body: { userId: T_FLOW, moduleId: 2, lessonId: '9.9' },
  });
  assert.equal(bad.status, 400);
});

// ---------- practical flow: queue, feedback, resubmission ----------
test('practical flow: queue lists it with rubric; not-yet needs feedback; resubmit + pass completes', async () => {
  await passQuiz(T_QUEUE, 1);
  const sub = await submitPractical(T_QUEUE, 1);
  assert.equal(sub.status, 200);

  const queueAsTeacher = await api('GET', '/api/admin/academy/practicals', { token: tokenFor(T_QUEUE, 'Teacher') });
  assert.equal(queueAsTeacher.status, 403, 'the marking queue is admin-only');

  const queue = await api('GET', '/api/admin/academy/practicals', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(queue.status, 200);
  const item = queue.json.practicals.find(p => p.teacherUid === T_QUEUE && p.moduleId === 1);
  assert.ok(item, 'submission appears in the admin queue');
  assert.equal(item.moduleTitle, 'Professional Conduct & the EduVistar Standard');
  assert.ok(item.rubric.length >= 3 && item.passStandard, 'rubric + pass standard ride along for the marker');
  assert.equal(item.submission.text, PRACTICAL_TEXT);
  assert.equal(item.quizPassed, true);

  const markAsTeacher = await api('POST', `/api/admin/academy/practicals/${item.recordId}/mark`, {
    token: tokenFor(T_QUEUE, 'Teacher'),
    body: { decision: 'passed' },
  });
  assert.equal(markAsTeacher.status, 403, 'a teacher cannot mark practicals');

  const noFeedback = await markPractical(T_QUEUE, 1, 'not-yet');
  assert.equal(noFeedback.status, 400, 'Not-yet without feedback is refused');

  const returned = await markPractical(T_QUEUE, 1, 'not-yet', 'Your side-deal response promises to handle it privately — the standard requires reporting it. Rewrite that section.');
  assert.equal(returned.status, 200);
  assert.equal(returned.json.moduleComplete, false);
  const status = await api('GET', `/api/academy/status/${T_QUEUE}`, { token: tokenFor(T_QUEUE, 'Teacher') });
  const state1 = status.json.moduleStates.find(m => m.moduleId === 1);
  assert.equal(state1.practicalStatus, 'not-yet');
  assert.match(state1.practicalFeedback, /side-deal/);

  const resub = await submitPractical(T_QUEUE, 1);
  assert.equal(resub.status, 200, 'resubmission after Not-yet is allowed');
  const passed = await markPractical(T_QUEUE, 1, 'passed');
  assert.equal(passed.json.moduleComplete, true);
  const remark = await markPractical(T_QUEUE, 1, 'passed');
  assert.equal(remark.status, 409, 'an already-marked practical cannot be marked again');
});

// ---------- 11 of 12 is not certified ----------
test('certification: 11 of 12 verified completions is NOT certified', async () => {
  const status = await api('GET', `/api/academy/status/${T_ELEVEN}`, { token: tokenFor(T_ELEVEN, 'Teacher') });
  assert.equal(status.status, 200);
  assert.equal(status.json.completedModules.length, 11);
  assert.equal(status.json.certified, false);
  assert.equal(status.json.readiness.certified, false);
  assert.equal(status.json.readiness.core.complete, false, 'module 12 is a Core module — Core is incomplete too');
  assert.equal(status.json.moduleStates.find(m => m.moduleId === 12).state, 'available');
});

// ---------- legacy safety ----------
test('legacy safety: unknown module ids in progress records break nothing', async () => {
  const status = await api('GET', `/api/academy/status/${T_LEGACY}`, { token: tokenFor(T_LEGACY, 'Teacher') });
  assert.equal(status.status, 200);
  assert.deepEqual(status.json.completedModules, [1], 'only the known completed id counts');
  assert.equal(status.json.certified, false);
  const rec = (moduleId) => ({ moduleId, status: 'Completed' });
  const withJunk = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(rec);
  withJunk.push({ moduleId: 99, status: 'Completed' }, { moduleId: 'abc', status: 'Completed' });
  assert.equal(academy.isAcademyCertified(withJunk), true, 'junk records neither block nor fake certification');
  assert.equal(academy.countVerifiedCompletedModules(withJunk), 12);
});

// ---------- gate composition for the new routes ----------
test('gate: with the gate closed, quiz/practical/lesson-progress refuse ACADEMY_INACTIVE; admin bypass works', async () => {
  delete process.env.ACADEMY_ACTIVE;
  try {
    const quiz = await passQuiz(T_FLOW, 2);
    assert.equal(quiz.status, 403);
    assert.equal(quiz.json.code, 'ACADEMY_INACTIVE');
    const prac = await submitPractical(T_FLOW, 2);
    assert.equal(prac.status, 403);
    assert.equal(prac.json.code, 'ACADEMY_INACTIVE');
    const lesson = await api('POST', '/api/academy/lesson-progress', {
      token: tokenFor(T_FLOW, 'Teacher'),
      body: { userId: T_FLOW, moduleId: 2, lessonId: '2.2' },
    });
    assert.equal(lesson.status, 403);
    assert.equal(lesson.json.code, 'ACADEMY_INACTIVE');

    const adminLesson = await api('POST', '/api/academy/lesson-progress', {
      token: tokenFor(ADMIN, 'Admin'),
      body: { userId: ADMIN, moduleId: 1, lessonId: '1.1' },
    });
    assert.equal(adminLesson.status, 200, 'admin bypass reaches the new routes too');
  } finally {
    process.env.ACADEMY_ACTIVE = 'true';
  }
});
