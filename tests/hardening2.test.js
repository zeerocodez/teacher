// Endpoint hardening round 2 — the audit's remaining P2 findings:
//   F-09 dispute resolution idempotency (double-credit on re-resolve)
//   F-10 POST /api/tutor-requests dedicated rate limiter
//   F-15 booking approval gate (wallet booking + Paystack checkout/webhook)
//   F-16 POST /api/sessions/:id/complete force-complete restrictions
//   Academy quiz content served from the server (no answer key in bundle)
//   CSP script-src 'unsafe-inline' removal (JSON-LD allow-listed by hash)
//   F-11 remainder: register requires a password (unless Firebase-proven)
//   F-14 POST /api/admin/parents/clear confirm phrase + test-only scope
//   F-13 verbose 500 errors (source scan) + public reviews parentId strip
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['hardening2', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'hardening2-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY;

const academy = await import('../server/lib/academy.js');
const security = await import('../server/lib/security.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `h2${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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
  return { status: res.status, json, text, headers: res.headers };
};

const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const adminToken = tokenFor(ADMIN, 'Admin');
const parentToken = tokenFor(PARENT, 'Parent');
const teacherToken = tokenFor(TEACHER, 'Teacher');

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { if (server) server.close(); });

// ---------- unit: shared approval predicate ----------
test('isApprovedTeacherRecord mirrors the directory approval gate', () => {
  assert.equal(security.isApprovedTeacherRecord({ status: 'verified' }), true);
  assert.equal(security.isApprovedTeacherRecord({ status: 'active' }), true);
  assert.equal(security.isApprovedTeacherRecord({ verified: true }), true);
  assert.equal(security.isApprovedTeacherRecord({ status: 'pending_approval' }), false);
  assert.equal(security.isApprovedTeacherRecord({ status: 'onboarding' }), false);
  assert.equal(security.isApprovedTeacherRecord({ status: 'rejected', verified: true }), false);
  assert.equal(security.isApprovedTeacherRecord({ status: 'needs_revision' }), false);
  assert.equal(security.isApprovedTeacherRecord(null), false);
});

// ---------- unit: academy client payload carries no answer key ----------
// Part 1 (curriculum integration) redesigned the payload: each module
// now serves its lessons, its 5-question quiz bank and its practical.
// The security invariant is unchanged and stronger: NOTHING in the
// payload marks any answer as correct — no correctAnswer, no hashes,
// and no rationales (which name the correct answer in prose).
test('academy payload: 12 modules with lessons, quiz bank and practical — no correctness fields anywhere', () => {
  const payload = academy.getAcademyModulesForClient();
  assert.equal(payload.length, 12);
  const raw = JSON.stringify(payload);
  assert.ok(!raw.includes('correctAnswer'), 'no correctAnswer anywhere in the payload');
  assert.ok(!raw.includes('correctAnswerHash'), 'no answer hashes in the payload');
  assert.ok(!raw.includes('rationale'), 'rationales name the correct answer — they stay server-side');
  for (const m of payload) {
    assert.equal(m.lessons.length, 4, `module ${m.id} lessons`);
    assert.equal(m.quiz.questions.length, 5, `module ${m.id} quiz questions`);
    assert.equal(m.quiz.passRequired, 4, `module ${m.id} pass mark`);
    const src = academy.ACADEMY_MODULES.find(x => x.id === m.id);
    for (const q of m.quiz.questions) {
      assert.deepEqual(Object.keys(q).sort(), ['options', 'question'], 'question objects carry no correctness fields');
      assert.ok(q.options.every(o => typeof o === 'string'), 'options must be bare strings — no per-option correctness flags');
      // The served options are exactly the file's option set (shuffled).
      const srcQ = src.quizBank.find(x => x.question === q.question);
      assert.ok(srcQ, `module ${m.id} question comes from the bank`);
      assert.deepEqual([...q.options].sort(), [...srcQ.options].sort());
    }
    assert.ok(m.practical && m.practical.task && m.practical.passStandard, `module ${m.id} practical served for the workspace`);
  }
});

// ---------- F-09: dispute resolution is idempotent ----------
test('F-09: resolving a dispute twice credits the parent exactly once', async () => {
  const disputeId = `${RUN}_dispute1`;
  const sessionId = `${RUN}_dispute_sess`;
  await db.insert('sessions', { id: sessionId, parentId: PARENT, teacherId: TEACHER, cost: 100000, status: 'Disputed' });
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: 100000 });
  await db.insert('disputes', { id: disputeId, sessionId, parentId: PARENT, teacherId: TEACHER, amount: 100000, status: 'Open', timeline: [] });

  const first = await api('POST', '/api/disputes/resolve', { token: adminToken, body: { disputeId, action: 'refund_parent' } });
  assert.equal(first.status, 200, first.text);
  let wallet = db.findOne('wallets', w => w.uid === PARENT);
  assert.equal(wallet.balance, 100000);
  assert.equal(wallet.escrow, 0);

  const second = await api('POST', '/api/disputes/resolve', { token: adminToken, body: { disputeId, action: 'refund_parent' } });
  assert.equal(second.status, 409, 're-resolve must be refused');
  assert.equal(second.json.alreadyResolved, true);
  wallet = db.findOne('wallets', w => w.uid === PARENT);
  assert.equal(wallet.balance, 100000, 'balance must not be credited twice');

  const refunds = db.find('transactions', t => t.sessionId === sessionId && t.type === 'Refund');
  assert.equal(refunds.length, 1, 'exactly one refund transaction may exist');
});

test('F-09: a resolved dispute cannot be reopened via the admin update route', async () => {
  const disputeId = `${RUN}_dispute1`;
  const res = await api('POST', `/api/admin/disputes/${disputeId}/update`, { token: adminToken, body: { status: 'Open' } });
  assert.equal(res.status, 409);
  const dispute = db.findOne('disputes', d => d.id === disputeId);
  assert.ok(dispute.status.startsWith('Resolved'), 'status must stay resolved');
});

test('F-09: resolving an unknown dispute is a 404, not a silent success', async () => {
  const res = await api('POST', '/api/disputes/resolve', { token: adminToken, body: { disputeId: `${RUN}_nope`, action: 'refund_parent' } });
  assert.equal(res.status, 404);
});

// ---------- F-15: booking approval gate (wallet booking) ----------
const PENDING_TEACHER = `${RUN}_pending_teacher`;
const APPROVED_TEACHER = `${RUN}_approved_teacher`;
test('F-15: wallet booking rejects an unapproved teacher and locks no escrow', async () => {
  await db.insert('teachers', { uid: PENDING_TEACHER, name: 'Pending Teacher', status: 'pending_approval', verified: false, rate: 500000, subjects: ['Mathematics'] });
  await db.insert('wallets', { uid: `${RUN}_book_parent`, balance: 10000000, escrow: 0 });
  const bookParent = `${RUN}_book_parent`;
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(bookParent, 'Parent'),
    body: { teacherId: PENDING_TEACHER, teacherName: 'Pending Teacher', parentId: bookParent, studentName: 'Kid', slots: [{ day: 'Monday', time: '4:00 PM', dateString: '2027-01-05' }] },
  });
  assert.equal(res.status, 403, res.text);
  const wallet = db.findOne('wallets', w => w.uid === bookParent);
  assert.equal(wallet.balance, 10000000, 'no funds may move for a rejected booking');
  assert.equal(wallet.escrow, 0);
  assert.equal(db.find('sessions', s => s.teacherId === PENDING_TEACHER).length, 0);
});

test('F-15: wallet booking still works for an approved teacher', async () => {
  await db.insert('teachers', { uid: APPROVED_TEACHER, name: 'Approved Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['Mathematics'] });
  const bookParent = `${RUN}_book_parent`;
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(bookParent, 'Parent'),
    body: { teacherId: APPROVED_TEACHER, teacherName: 'Approved Teacher', parentId: bookParent, studentName: 'Kid', slots: [{ day: 'Tuesday', time: '5:00 PM', dateString: '2027-01-06' }] },
  });
  assert.equal(res.status, 200, res.text);
  const sessions = db.find('sessions', s => s.teacherId === APPROVED_TEACHER);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].status, 'Pending Confirmation');
  const wallet = db.findOne('wallets', w => w.uid === bookParent);
  assert.equal(wallet.escrow, 500000);
});

// ---------- F-15: paid checkout + webhook gate ----------
test('F-15: Paystack checkout refuses an unapproved teacher before charging', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: { parentId: PARENT, paymentType: 'session_booking', teacherId: PENDING_TEACHER, slots: [{ day: 'Monday', time: '4:00 PM', dateString: '2027-01-05' }], amount: 500000, currency: 'NGN', provider: 'paystack' },
  });
  assert.equal(res.status, 403, res.text);
  // Wallet-only booking (Emmanuel, 3 Dec 2026): the refusal is now the
  // uniform WALLET_ONLY_BOOKING gate — no session_booking charge is
  // initialized for any teacher, approved or not. The F-15 approval
  // gate itself remains armed at webhook fulfilment (next test) and
  // on the wallet booking path.
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
});

test('F-15: webhook flags a session booking for an unapproved teacher and creates nothing', async () => {
  const reference = `${RUN}_ref_flagged`;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      event: 'charge.success',
      data: {
        status: 'success', reference, amount: 500000, currency: 'NGN',
        metadata: { parentId: PARENT, paymentType: 'session_booking', teacherId: PENDING_TEACHER, slots: [{ day: 'Monday', time: '9:00 AM' }], studentName: 'Kid' },
      },
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.flagged, true);
  assert.equal(db.find('sessions', s => s.teacherId === PENDING_TEACHER).length, 0, 'no session may be created');
  const teacherWallet = db.findOne('wallets', w => w.uid === PENDING_TEACHER);
  assert.ok(!teacherWallet || !teacherWallet.escrow, 'no escrow may be credited to the unapproved teacher');
  const flagged = db.findOne('transactions', t => t.paymentReference === reference);
  assert.equal(flagged.status, 'flagged_unapproved_teacher');
});

// ---------- F-16: session completion restrictions ----------
const mkSession = async (id, extra) => {
  await db.insert('sessions', { id, parentId: PARENT, teacherId: TEACHER, studentName: 'Kid', subject: 'Mathematics', clockLog: [], ...extra });
  return id;
};

test('F-16: a Pending Confirmation session cannot be completed', async () => {
  const id = await mkSession(`${RUN}_c_pending`, { status: 'Pending Confirmation' });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 409, res.text);
  assert.equal(db.findOne('sessions', s => s.id === id).status, 'Pending Confirmation');
});

test('F-16: a Disputed session cannot be completed', async () => {
  const id = await mkSession(`${RUN}_c_disputed`, { status: 'Disputed' });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 409);
});

test('F-16: a future lesson cannot be completed', async () => {
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  const id = await mkSession(`${RUN}_c_future`, { status: 'Scheduled', slot: { day: 'Tomorrow', time: '11:59 PM', dateString: tomorrow } });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 409, res.text);
  assert.equal(db.findOne('sessions', s => s.id === id).status, 'Scheduled');
});

test('F-16: the parent cannot use the teacher completion route', async () => {
  const id = await mkSession(`${RUN}_c_parent`, { status: 'Scheduled' });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: parentToken, body: {} });
  assert.equal(res.status, 403);
  assert.equal(db.findOne('sessions', s => s.id === id).status, 'Scheduled');
});

test('F-16: teacher completion works once, and a repeat is an idempotent no-op', async () => {
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
  const id = await mkSession(`${RUN}_c_ok`, { status: 'Scheduled', slot: { day: 'Yesterday', time: '9:00 AM', dateString: yesterday } });
  const first = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: { classSummary: 'Covered fractions today.' } });
  assert.equal(first.status, 200, first.text);
  const afterFirst = db.findOne('sessions', s => s.id === id);
  assert.equal(afterFirst.status, 'Completed');
  assert.ok(afterFirst.autoReleaseAt);

  const second = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(second.status, 200);
  assert.equal(second.json.alreadyCompleted, true);
  const afterSecond = db.findOne('sessions', s => s.id === id);
  assert.equal(afterSecond.autoReleaseAt, afterFirst.autoReleaseAt, 'the 24h clock must not reset');
  assert.equal(db.find('communication_books', cb => cb.sessionId === id).length, 1, 'no duplicate Communication Book entry');
});

test('F-16: an In Progress (clocked-in) session can be completed by its teacher', async () => {
  const id = await mkSession(`${RUN}_c_live`, { status: 'In Progress', clockedIn: true, handshakeVerified: true });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 200, res.text);
});

// ---------- Academy modules endpoint ----------
test('academy modules endpoint: enrolled teacher gets lessons and quiz questions with no answer key', async () => {
  await db.insert('teachers', { uid: TEACHER, name: 'Academy Teacher', status: 'verified', verified: true, academyEnrolled: true, badges: [] });
  const res = await api('GET', '/api/academy/modules', { token: teacherToken });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.modules.length, 12);
  const raw = JSON.stringify(res.json);
  assert.ok(!raw.includes('correctAnswer') && !raw.includes('correctAnswerHash') && !raw.includes('rationale'), 'no answer key anywhere in the response');
  for (const m of res.json.modules) {
    assert.equal(m.lessons.length, 4);
    assert.equal(m.quiz.questions.length, 5);
    for (const q of m.quiz.questions) {
      assert.ok(Array.isArray(q.options) && q.options.length >= 3);
      assert.ok(!('correctAnswer' in q) && !('answerIndex' in q) && !('correct' in q));
    }
  }
});

test('academy modules endpoint: non-enrolled teacher and parents are refused', async () => {
  const other = `${RUN}_teacher2`;
  await db.insert('teachers', { uid: other, name: 'Not Enrolled', status: 'verified', verified: true, academyEnrolled: false, badges: [] });
  const res = await api('GET', '/api/academy/modules', { token: tokenFor(other, 'Teacher') });
  assert.equal(res.status, 403);
  const asParent = await api('GET', '/api/academy/modules', { token: parentToken });
  assert.equal(asParent.status, 403);
  const anon = await api('GET', '/api/academy/modules', {});
  assert.equal(anon.status, 401);
});

// ---------- F-11 remainder: register password policy ----------
test('F-11: registration without a password (or a short one) is rejected', async () => {
  const noPw = await api('POST', '/api/auth/register', { body: { email: `${RUN}_nopw@fam.example`, displayName: 'No Password', role: 'Parent' } });
  assert.equal(noPw.status, 400, noPw.text);
  const shortPw = await api('POST', '/api/auth/register', { body: { email: `${RUN}_shortpw@fam.example`, displayName: 'Short Password', role: 'Parent', password: 'short' } });
  assert.equal(shortPw.status, 400);
  const ok = await api('POST', '/api/auth/register', { body: { email: `${RUN}_okpw@fam.example`, displayName: 'Proper Password', role: 'Parent', password: 'long-enough-1' } });
  assert.equal(ok.status, 200, ok.text);
  assert.ok(ok.json.token);
});

// ---------- F-14: parents/clear confirm + scope ----------
test('F-14: parents/clear needs the confirm phrase and only removes test-pattern records', async () => {
  const realUid = `${RUN}_realparent`;
  const testUid = `parent_${RUN}_test`;
  await db.insert('users', { uid: realUid, role: 'Parent', email: `${RUN}@family.example`, displayName: 'Real Parent' });
  await db.insert('parents', { uid: realUid, children: [] });
  await db.insert('users', { uid: testUid, role: 'Parent', email: `${RUN}@fam.example`, displayName: 'Test Parent' });
  await db.insert('parents', { uid: testUid, children: [] });

  const noConfirm = await api('POST', '/api/admin/parents/clear', { token: adminToken, body: {} });
  assert.equal(noConfirm.status, 400, noConfirm.text);
  assert.ok(db.findOne('parents', p => p.uid === testUid), 'nothing may be deleted without the confirm phrase');

  const confirmed = await api('POST', '/api/admin/parents/clear', { token: adminToken, body: { confirm: 'CLEAR_PARENT_TEST_DATA' } });
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(db.findOne('parents', p => p.uid === testUid), null, 'test-pattern parent record removed');
  assert.ok(db.findOne('parents', p => p.uid === realUid), 'a real parent record must survive');
  assert.ok(db.findOne('users', u => u.uid === realUid), 'a real parent user must survive');

  const asParent = await api('POST', '/api/admin/parents/clear', { token: parentToken, body: { confirm: 'CLEAR_PARENT_TEST_DATA' } });
  assert.equal(asParent.status, 403);
});

// ---------- public reviews: no parent uid ----------
test('public teacher reviews do not expose the parent account uid', async () => {
  const tid = `${RUN}_reviewed_teacher`;
  await db.insert('teachers', {
    uid: tid, name: 'Reviewed Teacher', username: tid, location: 'Lagos, Nigeria',
    subjects: ['Mathematics'],
    subjectQualifications: { Mathematics: 'Degree in Mathematics and years teaching it' },
    whatsapp: '08030000000', cities: ['Lagos'], lessonModes: ['online'],
    yearsExperience: 6, qualification: 'B.Sc Mathematics',
    qualificationInstitution: 'University of Lagos',
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'I started tutoring after helping a struggling student find confidence in mathematics through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
    examBodies: ['WAEC'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true, curricula: ['WAEC'], rate: 400000,
    bio: 'A qualified mathematics teacher with years of classroom experience.',
    languages: ['English'], verified: true, status: 'verified',
  });
  await db.insert('reviews', { teacherId: tid, parentId: `${RUN}_secret_parent_uid`, parentName: 'Mrs A', overallRating: 5, comment: 'Great tutor', createdAt: new Date().toISOString() });
  const res = await api('GET', `/api/teachers/${tid}/reviews`);
  assert.equal(res.status, 200);
  assert.ok(!res.text.includes(`${RUN}_secret_parent_uid`), 'parent uid must not appear in the public payload');
  assert.equal(res.json.reviews[0].parentId, undefined);
  assert.equal(res.json.reviews[0].parentName, 'Mrs A');
});

// ---------- F-10: tutor-requests rate limiter (runs last in this file) ----------
test('F-10: POST /api/tutor-requests is rate limited like the other public intakes', async () => {
  let lastStatus = 0;
  for (let i = 0; i < 31; i++) {
    // Probes carry a valid email: since 2 Dec 2026 the route requires
    // one (400 without), and this test measures the LIMITER — accepted
    // requests are what it counts.
    const res = await api('POST', '/api/tutor-requests', { body: { parentName: `Limiter Probe ${i}`, phone: '08030000000', email: `limiter.probe.${i}@example.com` } });
    lastStatus = res.status;
    if (i < 30) assert.equal(res.status, 200, `request ${i + 1} should be accepted`);
  }
  assert.equal(lastStatus, 429, 'the 31st request inside the window must be limited');
});

// ---------- source scans ----------
test('source: CSP script-src has no unsafe-inline and pins the JSON-LD hash', () => {
  const serverSrc = readSrc('server/server.js');
  const scriptLine = serverSrc.split('\n').find(l => l.includes('scriptSrc'));
  assert.ok(scriptLine, 'scriptSrc directive must exist');
  assert.ok(!scriptLine.includes("'unsafe-inline'"), 'script-src must not allow unsafe-inline');
  assert.ok(scriptLine.includes("'sha256-"), 'script-src must allow-list the JSON-LD block by hash');
  // The pinned hash must match the JSON-LD block that actually ships.
  const html = readSrc('index.html');
  const block = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(block, 'index.html must contain the JSON-LD block');
  const hash = crypto.createHash('sha256').update(block[1]).digest('base64');
  assert.ok(scriptLine.includes(`'sha256-${hash}'`), 'CSP hash must match the shipped JSON-LD content');
});

test('source: Academy client ships no quiz questions, answers or local grading', () => {
  const src = readSrc('src/components/Academy.jsx');
  for (const leak of ['single source of truth', 'Speeds up internet latency', 'options[0]']) {
    assert.ok(!src.includes(leak), `Academy.jsx must not contain: ${leak}`);
  }
  // The quiz submit handler itself must neither grade locally nor fall
  // back to minting completion in localStorage.
  const submitFn = src.slice(src.indexOf('const handleQuizSubmit'), src.indexOf('const handleNextModule'));
  assert.ok(!submitFn.includes('localStorage'), 'quiz submission must not write local progress');
  assert.ok(!submitFn.includes('isCorrect'), 'quiz submission must not grade locally');
  assert.ok(submitFn.includes('/academy/submit-quiz'), 'quiz submission must go to the server');
  assert.ok(src.includes('/academy/modules'), 'client must fetch quiz content from the API');
  assert.ok(src.includes('MODULE_OVERVIEW'), 'client keeps only the public overview');
});

test('source: 500 responses no longer leak err.message to clients', () => {
  const serverSrc = readSrc('server/server.js');
  assert.ok(!serverSrc.includes('error: err.message'), 'server.js must not return err.message in responses');
  assert.ok(!serverSrc.includes('" + err.message'), 'server.js must not concatenate err.message into responses');
  const paymentsSrc = readSrc('server/routes/payments.js');
  assert.ok(!paymentsSrc.includes('error: err.message'), 'payments.js must not return err.message in responses');
});
