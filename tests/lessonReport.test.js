// Lesson Report tests (Communication Book, spec 7 Dec 2026):
//  - POST /api/sessions/:id/report stores a structured lessonReport on
//    the session record: topicsCovered, strengths, areasToImprove
//    (required), homework, note (optional), submittedAt/updatedAt.
//  - Teacher-owner ONLY: unauthenticated 401, parent/admin/other-teacher
//    403, unknown session 404.
//  - Validation: a missing required field is a 400 naming the field and
//    stores nothing.
//  - Writable only after the lesson ended (either ending path) or the
//    session Completed; locked once the parent signs off OR 24h after
//    the lesson ended, whichever first.
//  - The parent reads the report through the existing parent dashboard
//    session payload (the sign-off screen / history surface).
//  - HARD RULE regression pin: the report NEVER gates escrow — parent
//    sign-off (departure/signoff AND approve-escrow) releases exactly
//    once on sessions with NO report present, and writing a report moves
//    no money and changes no status.
//
// Boots the real Express app on the lessonEndTimer harness pattern.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'lesson-report-test-secret';
process.env.DB_ENCRYPTION_KEY = 'lesson-report-test-key';
process.env.CRON_SECRET = 'lesson-report-test-cron';

const { db } = await import('../server/db.js');
const {
  validateLessonReportInput,
  buildLessonReport,
  isLessonDelivered,
  isLessonReportLocked,
  lessonReportDeadlineMs,
} = await import('../server/lib/lessonReport.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `lr${Date.now().toString(36)}`;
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

const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const TEACHER2 = `${RUN}_teacher2`;
const ADMIN = `${RUN}_admin`;
const COST = 500000; // ₦5,000 in kobo
const PAYOUT = 425000; // 85% after the default 15% commission

const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionOf = (id) => db.findOne('sessions', s => s.id === id);
const isoMinutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();

const ids = {};
async function seedSession(key, overrides) {
  const record = await db.insert('sessions', {
    teacherId: TEACHER,
    teacherName: 'Ada Teacher',
    studentId: `${RUN}_student`,
    studentName: 'Kid',
    parentId: PARENT,
    cost: COST,
    durationMinutes: 60,
    fundingSource: 'wallet',
    status: 'Scheduled',
    subject: 'Mathematics',
    ...overrides,
  });
  ids[key] = record.id;
  return record;
}

const FULL_REPORT = {
  topicsCovered: 'Fractions and equivalent fractions',
  strengths: 'Quick mental maths; explained her working clearly',
  areasToImprove: 'Word problems — translating text into steps',
  homework: 'Worksheet 4, questions 1–10',
  note: 'Confident today; ready for mixed practice next lesson.',
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, name, role] of [
    [PARENT, 'Pat Parent', 'Parent'],
    [TEACHER, 'Ada Teacher', 'Teacher'],
    [TEACHER2, 'Bola Teacher', 'Teacher'],
    [ADMIN, 'Ann Admin', 'Admin'],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role, status: 'active' });
  }
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: COST * 10 });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER2, balance: 0, escrow: 0 });

  // Ended by the teacher 30 minutes ago — report writable.
  await seedSession('endedByTeacher', {
    lessonEnded: true, endedByUid: TEACHER, endedByRole: 'Teacher',
    lessonEndedAt: isoMinutesAgo(30), lessonElapsedMinutes: 45,
  });
  // Ended by the parent 20 minutes ago — the other ending path, writable.
  await seedSession('endedByParent', {
    lessonEnded: true, endedByUid: PARENT, endedByRole: 'Parent',
    lessonEndedAt: isoMinutesAgo(20), lessonElapsedMinutes: 50,
  });
  // Completed an hour ago with NO report — the sign-off regression stage.
  await seedSession('completedNoReport', {
    status: 'Completed', completedAt: isoMinutesAgo(60),
  });
  // Ended, NO report — departure sign-off regression stage.
  await seedSession('endedNoReport', {
    lessonEnded: true, endedByUid: TEACHER, endedByRole: 'Teacher',
    lessonEndedAt: isoMinutesAgo(15), lessonElapsedMinutes: 55,
  });
  // Not ended, not completed — report refused.
  await seedSession('notEnded', {});
  // Signed off already (escrow released) — locked despite a recent end.
  await seedSession('lockedBySignoff', {
    status: 'Completed', parentSignedOff: true, escrowReleased: true,
    lessonEnded: true, endedByUid: TEACHER, endedByRole: 'Teacher',
    lessonEndedAt: isoMinutesAgo(30), completedAt: isoMinutesAgo(25),
  });
  // Ended 25 hours ago, never signed off — locked by the 24h window.
  await seedSession('lockedByTime', {
    lessonEnded: true, endedByUid: TEACHER, endedByRole: 'Teacher',
    lessonEndedAt: isoMinutesAgo(25 * 60), lessonElapsedMinutes: 60,
  });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: validation ----------
test('unit: validation requires topics, strengths and areas to improve', () => {
  const bad = validateLessonReportInput({ topicsCovered: 'Fractions' });
  assert.deepEqual([...bad.errors].sort(), ['areasToImprove', 'strengths']);
  const ok = validateLessonReportInput({ ...FULL_REPORT, topicsCovered: '  Fractions  ' });
  assert.equal(ok.errors, undefined);
  assert.equal(ok.value.topicsCovered, 'Fractions', 'fields are trimmed');
  assert.equal(ok.value.homework, FULL_REPORT.homework);
  const minimal = validateLessonReportInput({
    topicsCovered: 'T', strengths: 'S', areasToImprove: 'A',
  });
  assert.equal(minimal.value.homework, '', 'homework optional, defaults empty');
  assert.equal(minimal.value.note, '', 'note optional, defaults empty');
});

test('unit: buildLessonReport stamps submittedAt once and moves updatedAt on edit', () => {
  const first = buildLessonReport(null, FULL_REPORT, '2026-12-07T10:00:00.000Z');
  assert.equal(first.submittedAt, '2026-12-07T10:00:00.000Z');
  assert.equal(first.updatedAt, '2026-12-07T10:00:00.000Z');
  const edited = buildLessonReport(first, { ...FULL_REPORT, topicsCovered: 'Decimals' }, '2026-12-07T11:00:00.000Z');
  assert.equal(edited.submittedAt, '2026-12-07T10:00:00.000Z', 'submittedAt preserved');
  assert.equal(edited.updatedAt, '2026-12-07T11:00:00.000Z');
  assert.equal(edited.topicsCovered, 'Decimals');
});

test('unit: delivered + lock rules follow the spec anchors', () => {
  assert.equal(isLessonDelivered({ lessonEnded: true }), true);
  assert.equal(isLessonDelivered({ status: 'Completed' }), true);
  assert.equal(isLessonDelivered({ status: 'Scheduled' }), false);

  const endedAt = '2026-12-07T10:00:00.000Z';
  const s = { lessonEnded: true, lessonEndedAt: endedAt };
  assert.equal(lessonReportDeadlineMs(s), Date.parse(endedAt) + 24 * 3600000);
  assert.equal(isLessonReportLocked(s, Date.parse(endedAt) + 23 * 3600000), false, 'open inside 24h');
  assert.equal(isLessonReportLocked(s, Date.parse(endedAt) + 24 * 3600000), true, 'locked at 24h');
  assert.equal(isLessonReportLocked({ ...s, parentSignedOff: true }, Date.parse(endedAt)), true, 'sign-off locks at once');
  assert.equal(isLessonReportLocked({ ...s, escrowReleased: true }, Date.parse(endedAt)), true, 'release locks at once');
  assert.equal(isLessonReportLocked({ status: 'Scheduled' }), false, 'no anchor yet — nothing to lock');
});

// ---------- endpoint: auth + ownership ----------
test('report: unauthenticated, non-teacher, non-owner and admin are all refused', async () => {
  const id = ids.endedByTeacher;
  const anon = await api('POST', `/api/sessions/${id}/report`, { body: FULL_REPORT });
  assert.equal(anon.status, 401, anon.text);
  const asParent = await api('POST', `/api/sessions/${id}/report`, { token: tokenFor(PARENT, 'Parent'), body: FULL_REPORT });
  assert.equal(asParent.status, 403, asParent.text);
  const asOtherTeacher = await api('POST', `/api/sessions/${id}/report`, { token: tokenFor(TEACHER2, 'Teacher'), body: FULL_REPORT });
  assert.equal(asOtherTeacher.status, 403, asOtherTeacher.text);
  const asAdmin = await api('POST', `/api/sessions/${id}/report`, { token: tokenFor(ADMIN, 'Admin'), body: FULL_REPORT });
  assert.equal(asAdmin.status, 403, asAdmin.text);
  const missing = await api('POST', '/api/sessions/does-not-exist/report', { token: tokenFor(TEACHER, 'Teacher'), body: FULL_REPORT });
  assert.equal(missing.status, 404, missing.text);
  assert.ok(!sessionOf(id).lessonReport, 'refused calls store nothing');
});

// ---------- endpoint: state gates ----------
test('report: a lesson that has not ended refuses the report', async () => {
  const res = await api('POST', `/api/sessions/${ids.notEnded}/report`, { token: tokenFor(TEACHER, 'Teacher'), body: FULL_REPORT });
  assert.equal(res.status, 409, res.text);
  assert.ok(!sessionOf(ids.notEnded).lessonReport);
});

test('report: locked after parent sign-off and after the 24h window', async () => {
  const signed = await api('POST', `/api/sessions/${ids.lockedBySignoff}/report`, { token: tokenFor(TEACHER, 'Teacher'), body: FULL_REPORT });
  assert.equal(signed.status, 409, signed.text);
  const stale = await api('POST', `/api/sessions/${ids.lockedByTime}/report`, { token: tokenFor(TEACHER, 'Teacher'), body: FULL_REPORT });
  assert.equal(stale.status, 409, stale.text);
  assert.ok(!sessionOf(ids.lockedBySignoff).lessonReport);
  assert.ok(!sessionOf(ids.lockedByTime).lessonReport);
});

// ---------- endpoint: validation ----------
test('report: missing required fields are a 400 naming them, storing nothing', async () => {
  const res = await api('POST', `/api/sessions/${ids.endedByTeacher}/report`, {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { topicsCovered: 'Fractions', homework: 'Worksheet 4' },
  });
  assert.equal(res.status, 400, res.text);
  assert.deepEqual([...res.json.missingFields].sort(), ['areasToImprove', 'strengths']);
  assert.ok(!sessionOf(ids.endedByTeacher).lessonReport, 'invalid submissions store nothing');
});

// ---------- endpoint: happy path + edit + parent read ----------
test('report: teacher submits, edits inside the window, parent reads it', async () => {
  const id = ids.endedByTeacher;
  const teacherBalanceBefore = walletOf(TEACHER).balance;

  const created = await api('POST', `/api/sessions/${id}/report`, { token: tokenFor(TEACHER, 'Teacher'), body: FULL_REPORT });
  assert.equal(created.status, 200, created.text);
  assert.equal(created.json.success, true);
  const stored = sessionOf(id).lessonReport;
  assert.ok(stored, 'report stored on the session record');
  assert.equal(stored.topicsCovered, FULL_REPORT.topicsCovered);
  assert.equal(stored.strengths, FULL_REPORT.strengths);
  assert.equal(stored.areasToImprove, FULL_REPORT.areasToImprove);
  assert.equal(stored.homework, FULL_REPORT.homework);
  assert.equal(stored.note, FULL_REPORT.note);
  assert.ok(stored.submittedAt && stored.updatedAt);
  // Writing a report is not a settlement event:
  assert.equal(sessionOf(id).status, 'Scheduled', 'status untouched by the report');
  assert.ok(!sessionOf(id).escrowReleased, 'escrow untouched by the report');
  assert.equal(walletOf(TEACHER).balance, teacherBalanceBefore, 'no money moved by the report');

  const edited = await api('POST', `/api/sessions/${id}/report`, {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { ...FULL_REPORT, topicsCovered: 'Fractions, then decimals' },
  });
  assert.equal(edited.status, 200, edited.text);
  const after = sessionOf(id).lessonReport;
  assert.equal(after.topicsCovered, 'Fractions, then decimals');
  assert.equal(after.submittedAt, stored.submittedAt, 'edit preserves submittedAt');
  assert.ok(after.updatedAt >= stored.updatedAt, 'edit moves updatedAt');

  // The parent reads the same report through the existing dashboard
  // session payload — the surface behind the sign-off screen + history.
  const dash = await api('GET', `/api/parents/dashboard/${PARENT}`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(dash.status, 200, dash.text);
  const seen = JSON.stringify(dash.json);
  assert.ok(seen.includes('Fractions, then decimals'), 'parent payload carries the report topics');
  assert.ok(seen.includes(FULL_REPORT.strengths), 'parent payload carries the report strengths');
});

test('report: parent-ended lessons accept a report too', async () => {
  const res = await api('POST', `/api/sessions/${ids.endedByParent}/report`, { token: tokenFor(TEACHER, 'Teacher'), body: FULL_REPORT });
  assert.equal(res.status, 200, res.text);
  assert.equal(sessionOf(ids.endedByParent).lessonReport.topicsCovered, FULL_REPORT.topicsCovered);
});

// ---------- HARD RULE: the report never gates escrow ----------
test('escrow: departure sign-off succeeds with NO report present and releases exactly once', async () => {
  const id = ids.endedNoReport;
  assert.ok(!sessionOf(id).lessonReport, 'fixture has no report');
  const parentEscrowBefore = walletOf(PARENT).escrow;

  const res = await api('POST', `/api/sessions/${id}/departure/signoff`, {
    token: tokenFor(PARENT, 'Parent'), body: {},
  });
  assert.equal(res.status, 200, res.text);
  const s = sessionOf(id);
  assert.equal(s.status, 'Completed');
  assert.equal(s.parentSignedOff, true);
  assert.equal(s.escrowReleased, true);
  assert.equal(walletOf(PARENT).escrow, parentEscrowBefore - COST, 'escrow settled exactly once, report or no report');
});

test('escrow: approve-escrow succeeds with NO report present on a completed lesson', async () => {
  const id = ids.completedNoReport;
  assert.ok(!sessionOf(id).lessonReport, 'fixture has no report');
  const teacherBalanceBefore = walletOf(TEACHER).balance;

  const res = await api('POST', `/api/sessions/${id}/approve-escrow`, {
    token: tokenFor(PARENT, 'Parent'), body: {},
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(sessionOf(id).escrowReleased, true);
  assert.equal(walletOf(TEACHER).balance, teacherBalanceBefore + PAYOUT, 'teacher credited the 85% share, report or no report');
});
