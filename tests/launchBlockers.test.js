// Launch-blocker security regression tests (endpoint hardening pass).
// Covers F-01, F-02, F-02b, F-03, F-04, F-05, F-06, F-06b, F-07, F-08,
// F-08b and the low-risk P2s (F-11 uid, F-12, F-13 payments secret).
//
// The HTTP tests boot the real Express app against a throwaway data dir
// (VERCEL=1 redirects db files + uploads to /tmp) with a test JWT secret.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'launch-blockers-test-key';
// F-07 below exercises the LIVE Academy flow (enroll/quiz/certification).
// The Academy launch gate defaults to inactive, so this file opts into
// active mode explicitly; the gate itself is pinned in
// tests/academyGate.test.js.
process.env.ACADEMY_ACTIVE = 'true';

const { escapeHtml } = await import('../server/lib/security.js');
const academy = await import('../server/lib/academy.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `lb${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body, raw } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: res.status, text: await res.text() };
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

function hashPw(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 600000, 64, 'sha512').toString('hex');
}

// ---------- shared fixtures ----------
const PARENT = `${RUN}_parent`;
const PARENT2 = `${RUN}_parent2`;
const TEACHER = `${RUN}_teacher`;
const TEACHER2 = `${RUN}_teacher2`;
const ADMIN = `${RUN}_admin`;
const STRANGER = `${RUN}_stranger`;
const STUDENT_NAME = `${RUN} Child One`;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const salt = crypto.randomBytes(16).toString('hex');
  await db.insert('users', { uid: `${RUN}_googleuser`, email: `${RUN}_google@test.local`, displayName: 'Google User', role: 'Parent', provider: 'google', status: 'active' });
  await db.insert('users', { uid: `${RUN}_pwuser`, email: `${RUN}_pw@test.local`, displayName: 'Password User', role: 'Parent', status: 'active', salt, passwordHash: hashPw('correct-horse', salt) });
  await db.insert('users', { uid: ADMIN, email: `${RUN}_admin@test.local`, displayName: 'Admin', role: 'Admin', status: 'active', salt: 'aa', passwordHash: 'bb' });
  await db.insert('students', { uid: `${RUN}_student`, name: STUDENT_NAME, parentUid: PARENT, xp: 42 });
});

after(() => { if (server) server.close(); });

// ---------- unit: escapeHtml (F-08b) ----------
test('escapeHtml neutralises markup, quotes and ampersands', () => {
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeHtml(`a & "b" 'c'`), 'a &amp; &quot;b&quot; &#39;c&#39;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(42), '42');
});

// ---------- unit: academy answer key (F-07) ----------
// Correct answers are derived from the curriculum source files so this
// suite can never drift from the shipped content.
const CURRICULUM_DIR = path.join(process.cwd(), 'server/lib/academy-curriculum');
const loadModuleFile = (moduleId) => {
  const file = fs.readdirSync(CURRICULUM_DIR).find(f => f.startsWith(`module-${String(moduleId).padStart(2, '0')}-`));
  return JSON.parse(fs.readFileSync(path.join(CURRICULUM_DIR, file), 'utf8'));
};
const CORRECT = Object.fromEntries(
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(id => [id, loadModuleFile(id).options[0]])
);
const bankAnswers = (moduleId) => loadModuleFile(moduleId).quizBank.map(q => q.correctAnswer);
const PRACTICAL_TEXT = 'Prepared in full against the module task: the work is written out, checked against every rubric line, and ready for marking.';
const practicalBody = (moduleId) => {
  if (moduleId === 2 || moduleId === 6) return { text: PRACTICAL_TEXT, checklistAttested: true };
  if (moduleId === 7) return { artifactUrl: 'https://example.test/mock-lesson.mp4' };
  return { text: PRACTICAL_TEXT };
};

test('academy: correct answer TEXT passes for every module; indices and wrong text fail', () => {
  for (const [id, text] of Object.entries(CORRECT)) {
    assert.equal(academy.isCorrectAcademyAnswer(Number(id), text), true, `module ${id}`);
    assert.equal(academy.isCorrectAcademyAnswer(Number(id), 'Asking the AI to generate a random 10-week schedule without subject details.'), false);
  }
  // The old blind contract must be dead: bare index 0 is not an answer.
  assert.equal(academy.isCorrectAcademyAnswer(1, 0), false);
  assert.equal(academy.isCorrectAcademyAnswer(1, '0'), false);
  assert.equal(academy.isCorrectAcademyAnswer(1, ''), false);
  assert.equal(academy.isCorrectAcademyAnswer(99, CORRECT[1]), false);
});

test('academy: certification needs verified records for ALL modules (dupes/unknowns do not count)', () => {
  const rec = (moduleId) => ({ moduleId, status: 'Completed' });
  assert.equal(academy.isAcademyCertified([1, 2, 3, 4, 5].map(rec)), false);
  assert.equal(academy.isAcademyCertified([1, 1, 1, 1, 1, 1].map(rec)), false);
  assert.equal(academy.isAcademyCertified([1, 2, 3, 4, 5, 99].map(rec)), false);
  assert.equal(academy.isAcademyCertified([1, 2, 3, 4, 5, 6].map(rec)), false, 'the retired six-module set no longer certifies');
  assert.equal(academy.isAcademyCertified([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(rec)), false, '11 of 12 is not certified');
  assert.equal(academy.isAcademyCertified([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(rec)), true);
  assert.equal(academy.countVerifiedCompletedModules([1, 2, 2, 3].map(rec)), 3);
});

// ---------- source scans ----------
test('source: no hardcoded B2B seed key or payments JWT fallback remains in server code', () => {
  const root = path.join(process.cwd());
  const serverJs = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8');
  const paymentsJs = fs.readFileSync(path.join(root, 'server/routes/payments.js'), 'utf8');
  assert.ok(!serverJs.includes('eb_b2b_greenwood_key_2026'), 'hardcoded B2B key still in server.js');
  assert.ok(!serverJs.includes('school_greenwood'), 'auto-seeded school still in server.js');
  assert.ok(!paymentsJs.includes('eduvista_jwt_secret_2026'), 'hardcoded JWT fallback still in payments.js');
  assert.ok(!serverJs.includes('parseInt(answer, 10) === 0'), 'uniform quiz answer still in server.js');
  assert.ok(!serverJs.includes('eliteCertificate ? ["badge-ai-cert"]'), 'register still mints badge from client flag');
  assert.ok(!serverJs.includes('dataMetadata.amountNgnMinor ||'), 'webhook still trusts metadata amount');
});

// ---------- F-01: login bypass ----------
test('F-01: passwordless (Google-created) account cannot log in with a password', async () => {
  const res = await api('POST', '/api/auth/login', { body: { email: `${RUN}_google@test.local`, password: 'anything-at-all' } });
  assert.equal(res.status, 401);
  assert.ok(!res.json.token);
});

test('F-01: password account still works — wrong password 401, correct password 200', async () => {
  const wrong = await api('POST', '/api/auth/login', { body: { email: `${RUN}_pw@test.local`, password: 'wrong' } });
  assert.equal(wrong.status, 401);
  const ok = await api('POST', '/api/auth/login', { body: { email: `${RUN}_pw@test.local`, password: 'correct-horse' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.token);
  assert.equal(ok.json.passwordHash, undefined);
  assert.equal(ok.json.salt, undefined);
});

// ---------- F-11/F-07: register does not trust uid or eliteCertificate ----------
test('F-11/F-07: register ignores unverified client uid and never mints badge-ai-cert', async () => {
  const res = await api('POST', '/api/auth/register', {
    body: {
      email: `${RUN}_reg@test.local`, displayName: 'Reg Teacher', role: 'Teacher',
      password: 'long-enough-password', username: `${RUN}regteacher`,
      uid: 'victim_uid_squat', eliteCertificate: true,
      socialLinks: { linkedin: 'https://linkedin.com/in/example' }, yearsExperience: 5,
    },
  });
  assert.equal(res.status, 200);
  assert.notEqual(res.json.uid, 'victim_uid_squat');
  const teacher = db.findOne('teachers', t => t.username === `${RUN}regteacher`);
  assert.ok(teacher);
  assert.deepEqual(teacher.badges, []);
});

// ---------- F-02: signoff idempotency ----------
test('F-02: repeated departure sign-off credits the teacher exactly once', async () => {
  const cost = 100000;
  const sessionId = `${RUN}_sess_signoff`;
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: cost });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
  await db.insert('sessions', { id: sessionId, parentId: PARENT, teacherId: TEACHER, studentName: STUDENT_NAME, cost, status: 'Scheduled', escrowReleased: false, clockLog: [] });

  const first = await api('POST', `/api/sessions/${sessionId}/departure/signoff`, { token: tokenFor(PARENT, 'Parent'), body: { rating: 5 } });
  assert.equal(first.status, 200);
  const afterFirst = db.findOne('wallets', w => w.uid === TEACHER).balance;
  assert.ok(afterFirst > 0, 'teacher credited on first sign-off');

  const second = await api('POST', `/api/sessions/${sessionId}/departure/signoff`, { token: tokenFor(PARENT, 'Parent'), body: { rating: 5 } });
  assert.equal(second.status, 200);
  const afterSecond = db.findOne('wallets', w => w.uid === TEACHER).balance;
  assert.equal(afterSecond, afterFirst, 'second sign-off must credit nothing');
  assert.equal(db.findOne('sessions', s => s.id === sessionId).escrowReleased, true);
});

// ---------- F-02b: webhook amount source ----------
test('F-02b: wallet top-up webhook credits the CHARGED amount, not metadata', async () => {
  const parentId = `${RUN}_wh_parent`;
  const reference = `${RUN}_ref_topup`;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      event: 'charge.success',
      data: {
        status: 'success', reference, amount: 10000, currency: 'NGN',
        metadata: { parentId, paymentType: 'wallet_topup', amountNgnMinor: 999999999 },
      },
    },
  });
  assert.equal(res.status, 200);
  const wallet = db.findOne('wallets', w => w.uid === parentId);
  assert.ok(wallet);
  assert.equal(wallet.balance, 10000);
});

test('F-02b: session-booking webhook splits escrow from the CHARGED amount', async () => {
  const teacherId = `${RUN}_wh_teacher`;
  await db.insert('teachers', { uid: teacherId, username: `${RUN}whteacher`, name: 'Webhook Teacher', rate: 500000, status: 'verified', verified: true });
  const reference = `${RUN}_ref_booking`;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      event: 'charge.success',
      data: {
        status: 'success', reference, amount: 500000, currency: 'NGN',
        metadata: {
          parentId: PARENT2, paymentType: 'session_booking', teacherId,
          amountNgnMinor: 50000000, slots: [{ day: 'Monday', time: '9:00 AM' }],
          studentName: STUDENT_NAME,
        },
      },
    },
  });
  assert.equal(res.status, 200);
  const wallet = db.findOne('wallets', w => w.uid === teacherId);
  assert.ok(wallet);
  assert.equal(wallet.escrow, 425000, '85% of the charged 500000, not of the metadata amount');
});

// ---------- F-04/F-05: sanitisation ----------
test('F-04: public teacher routes strip NIN and document URLs', async () => {
  const uid = `${RUN}_pubteacher`;
  await db.insert('teachers', {
    uid, username: `${RUN}pubteacher`, name: 'Public Teacher', status: 'verified', verified: true,
    nin: '12345678901', govIdUrl: 'https://files.example/id.pdf', cvUrl: 'https://files.example/cv.pdf',
    degreeUrl: 'https://files.example/deg.pdf', bio: 'A thoroughly documented public teacher profile.', subjects: ['Mathematics'], rate: 400000,
    // Complete staged application (5 Dec 2026 verification redesign) —
    // public routes serve only registration-complete teachers.
    whatsapp: '08030000000', languages: ['English'], location: 'Lagos, Nigeria', cities: ['Lagos'], lessonModes: ['online'],
    yearsExperience: 6, qualification: 'B.Sc Mathematics', qualificationInstitution: 'University of Lagos',
    subjectQualifications: { Mathematics: 'Degree in Mathematics and years teaching it' },
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'I started tutoring after helping a struggling student find confidence in mathematics through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
  });
  const single = await api('GET', `/api/teachers/${uid}`);
  assert.equal(single.status, 200);
  for (const field of ['nin', 'govIdUrl', 'cvUrl', 'degreeUrl', 'bvn']) {
    assert.equal(single.json[field], undefined, `${field} leaked on single-teacher route`);
  }
  const board = await api('GET', '/api/leaderboard');
  const mine = (board.json || []).find(t => t.uid === uid);
  assert.ok(mine, 'verified teacher should appear on leaderboard');
  assert.equal(mine.nin, undefined);
});

test('F-04: pending teacher is NOT publicly readable by uid or username', async () => {
  const uid = `${RUN}_pendingteacher`;
  await db.insert('teachers', { uid, username: `${RUN}pendingteacher`, name: 'Pending Teacher', status: 'pending_approval', verified: false, nin: '99988877766', bio: 'Awaiting vetting, should not be public.', subjects: ['English'], rate: 300000 });
  assert.equal((await api('GET', `/api/teachers/${uid}`)).status, 404);
  assert.equal((await api('GET', `/api/teachers/by-username/${RUN}pendingteacher`)).status, 404);
});

test('F-05: GET /api/admin/users returns no passwordHash/salt anywhere', async () => {
  const res = await api('GET', '/api/admin/users', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json) && res.json.length > 0);
  for (const u of res.json) {
    assert.equal(u.passwordHash, undefined);
    assert.equal(u.salt, undefined);
  }
  assert.ok(!res.text.includes('passwordHash'));
});

test('F-03: GET /api/admin/b2b-schools never exposes the old hardcoded key', async () => {
  const res = await api('GET', '/api/admin/b2b-schools', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200);
  assert.ok(!res.text.includes('eb_b2b_greenwood_key_2026'));
});

// ---------- F-06/F-06b: IDORs ----------
test('F-06: only session participants (or Admin) can write lesson notes', async () => {
  const sessionId = `${RUN}_sess_notes`;
  await db.insert('sessions', { id: sessionId, parentId: PARENT, teacherId: TEACHER, studentName: STUDENT_NAME, cost: 1000, status: 'Completed' });
  const stranger = await api('POST', '/api/sessions/notes', { token: tokenFor(STRANGER, 'Parent'), body: { sessionId, topic: 'Defaced' } });
  assert.equal(stranger.status, 403);
  assert.equal(db.findOne('sessions', s => s.id === sessionId).lessonNotes, undefined);
  const teacher = await api('POST', '/api/sessions/notes', { token: tokenFor(TEACHER, 'Teacher'), body: { sessionId, topic: 'Fractions' } });
  assert.equal(teacher.status, 200);
  assert.equal(db.findOne('sessions', s => s.id === sessionId).lessonNotes.topic, 'Fractions');
});

test('F-06b: progress report requires parent/teacher relationship to the student', async () => {
  await db.insert('assignments', { studentName: STUDENT_NAME, teacherId: TEACHER, status: 'Graded', title: 'Essay', grade: { score: 88 } });
  const stranger = await api('POST', '/api/ai/progress-report', { token: tokenFor(STRANGER, 'Parent'), body: { studentName: STUDENT_NAME } });
  assert.equal(stranger.status, 403);
  const parent = await api('POST', '/api/ai/progress-report', { token: tokenFor(PARENT, 'Parent'), body: { studentName: STUDENT_NAME } });
  assert.equal(parent.status, 200);
  const teacher = await api('POST', '/api/ai/progress-report', { token: tokenFor(TEACHER, 'Teacher'), body: { studentName: STUDENT_NAME } });
  assert.equal(teacher.status, 200);
});

// ---------- F-07: academy endpoints ----------
test('F-07: quiz endpoint rejects index answers, grades the question bank, badge only after all 12 modules complete (quiz + practical)', async () => {
  const uid = `${RUN}_academy_teacher`;
  await db.insert('teachers', { uid, username: `${RUN}acadteacher`, name: 'Academy Teacher', status: 'verified', verified: true, academyEnrolled: true, badges: [] });
  const tok = tokenFor(uid, 'Teacher');
  const adminTok = tokenFor(ADMIN, 'Admin');

  const indexAttempt = await api('POST', '/api/academy/submit-quiz', { token: tok, body: { userId: uid, moduleId: 1, answer: 0 } });
  assert.equal(indexAttempt.status, 400, 'bare index answer must be rejected');

  const wrong = await api('POST', '/api/academy/submit-quiz', { token: tok, body: { userId: uid, moduleId: 1, answers: ['x', 'x', 'x', 'x', 'x'] } });
  assert.equal(wrong.status, 200);
  assert.equal(wrong.json.success, false);
  assert.equal(wrong.json.quizPassed, false);

  const completeModule = async (id) => {
    const quiz = await api('POST', '/api/academy/submit-quiz', { token: tok, body: { userId: uid, moduleId: id, answers: bankAnswers(id) } });
    assert.equal(quiz.json.quizPassed, true, `module ${id} quiz`);
    assert.equal(quiz.json.moduleComplete, false, `module ${id}: a passed quiz alone must not complete the module`);
    const sub = await api('POST', '/api/academy/submit-practical', { token: tok, body: { userId: uid, moduleId: id, ...practicalBody(id) } });
    assert.equal(sub.status, 200, `module ${id} practical submit`);
    const record = db.findOne('academy_progress', p => p.userId === uid && p.moduleId === id);
    const marked = await api('POST', `/api/admin/academy/practicals/${record.id}/mark`, { token: adminTok, body: { decision: 'passed' } });
    assert.equal(marked.status, 200, `module ${id} marking`);
    assert.equal(marked.json.moduleComplete, true, `module ${id} completes once quiz + practical are both passed`);
    return marked;
  };

  for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) await completeModule(id);
  assert.ok(!db.findOne('teachers', t => t.uid === uid).badges.includes('badge-ai-cert'), 'no badge before all 12 modules');
  assert.notEqual(db.findOne('teachers', t => t.uid === uid).academyCompleted, true, 'no certification at 11 of 12');

  const last = await completeModule(12);
  assert.equal(last.json.academyCompleted, true);
  assert.ok(db.findOne('teachers', t => t.uid === uid).badges.includes('badge-ai-cert'));
});

// ---------- F-08: upload document protection ----------
const PDF_B64 = Buffer.from('%PDF-1.4 launch-blockers test document').toString('base64');

test('F-08: uploads are private by default; session token never works in a URL', async () => {
  const teacherTok = tokenFor(TEACHER, 'Teacher');
  const up = await api('POST', '/api/upload', { token: teacherTok, body: { fileData: PDF_B64, fileName: 'my-cv.pdf', fileType: 'application/pdf', purpose: 'document' } });
  assert.equal(up.status, 200);
  assert.match(up.json.url, /^\/uploads\/doc-/);

  const anon = await api('GET', up.json.url);
  assert.equal(anon.status, 401, 'anonymous fetch of an identity document must fail');
  const other = await api('GET', up.json.url, { token: tokenFor(TEACHER2, 'Teacher') });
  assert.equal(other.status, 403, 'another teacher must not fetch the document');
  const owner = await api('GET', up.json.url, { token: teacherTok, raw: true });
  assert.equal(owner.status, 200);
  const adminViaQuery = await api('GET', `${up.json.url}?token=${tokenFor(ADMIN, 'Admin')}`, { raw: true });
  assert.equal(adminViaQuery.status, 401, 'the 7-day session token must not work in a document URL');
  const mint = await api('POST', '/api/uploads/access', { token: tokenFor(ADMIN, 'Admin'), body: { url: up.json.url } });
  assert.equal(mint.status, 200, JSON.stringify(mint.json));
  const adminViaAccess = await api('GET', mint.json.url, { raw: true });
  assert.equal(adminViaAccess.status, 200, 'short-lived file-bound access link works for admin navigation');

  const pub = await api('POST', '/api/upload', { token: teacherTok, body: { fileData: PDF_B64, fileName: 'worksheet.pdf', fileType: 'application/pdf' } });
  assert.equal(pub.status, 200);
  const pubGet = await api('GET', pub.json.url, { raw: true });
  assert.equal(pubGet.status, 401, 'a worksheet upload without a public purpose is private by default');
  const pubOwner = await api('GET', pub.json.url, { token: teacherTok, raw: true });
  assert.equal(pubOwner.status, 200, 'the owner can still fetch it');
});

test('F-08: legacy document files referenced by vetting fields are protected too', async () => {
  const name = `${RUN}_legacy-id.pdf`;
  fs.writeFileSync(path.join('/tmp', 'uploads', name), Buffer.from('%PDF-1.4 legacy'));
  const uid = `${RUN}_legacyteacher`;
  await db.insert('teachers', { uid, username: `${RUN}legacyteacher`, name: 'Legacy Teacher', status: 'verified', verified: true, govIdUrl: `/uploads/${name}` });
  const anon = await api('GET', `/uploads/${name}`);
  assert.equal(anon.status, 401);
  const other = await api('GET', `/uploads/${name}`, { token: tokenFor(TEACHER2, 'Teacher') });
  assert.equal(other.status, 403);
  const owner = await api('GET', `/uploads/${name}`, { token: tokenFor(uid, 'Teacher'), raw: true });
  assert.equal(owner.status, 200);
});

// ---------- F-08b: legacy report download retired ----------
// The legacy /api/reports/download/:studentId generator invented an
// "80" average and "100%" attendance when a learner had no data (and a
// hard-coded parent name when the record was missing). Retired on
// Emmanuel's word (3 Dec 2026); the P5 Progress Passport download
// replaces it honestly. The XSS surface this test used to guard is
// gone with the endpoint — the route must now answer 404, even for a
// real learner owned by the caller. Full retirement coverage lives in
// tests/retireOldReportDownload.test.js.
test('F-08b: retired legacy report download answers 404', async () => {
  const studentId = `${RUN}_retired_student`;
  await db.insert('students', { uid: studentId, name: `${RUN} Retired`, parentUid: PARENT, xp: 7 });
  const res = await api('GET', `/api/reports/download/${studentId}`, { token: tokenFor(PARENT, 'Parent'), raw: true });
  assert.equal(res.status, 404, 'retired route must not serve a report');
  assert.ok(!res.text.includes('Official Progress Report'), 'retired generator output must never be served');
});
