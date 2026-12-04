// Pre-lesson context tests (gap audit T2, Emmanuel, 4 Dec 2026).
//
// Contract under test:
//   - resolveStudentLevelSnapshot (server/lib/studentLevel.js)
//     captures the child's level at booking time ONLY from data that
//     already exists: the student record's own level fields (ownership
//     verified), else the family's concierge intake studentClass
//     (matched by the account's email or phone digits, most recent
//     wins). No source → null, and both booking paths (wallet book +
//     card checkout) store the snapshot only when one resolved.
//   - previousLessonContext (src/utils/dashboardSummary.js) finds the
//     latest earlier comm-book note for the same child and returns it
//     for the next session's card; the TeacherDashboard card renders
//     the level chip and the "Last time with…" strip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveStudentLevelSnapshot } from '../server/lib/studentLevel.js';
import { previousLessonContext } from '../src/utils/dashboardSummary.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

// Minimal db fake with the two read shapes the resolver uses.
const fakeDb = (tables) => ({
  findOne: (col, fn) => (tables[col] || []).find(fn) || null,
  find: (col, fn) => (tables[col] || []).filter(fn),
});

/* ---------------- level snapshot ---------------- */

test('snapshot: the student record’s own level wins, ownership verified', () => {
  const db = fakeDb({
    students: [
      { uid: 'stu_1', parentUid: 'parent_1', name: 'Tunde', studentClass: 'Junior Secondary (JSS 1–3)' },
      { uid: 'stu_2', parentUid: 'someone_else', name: 'Other', studentClass: 'Primary (Ages 6–11)' },
    ],
    users: [{ uid: 'parent_1', email: 'a@test.local' }],
    tutor_requests: [],
  });
  assert.equal(resolveStudentLevelSnapshot(db, { parentId: 'parent_1', studentId: 'stu_1' }), 'Junior Secondary (JSS 1–3)');
  // Another family's record is never read, even when addressed directly.
  assert.equal(resolveStudentLevelSnapshot(db, { parentId: 'parent_1', studentId: 'stu_2' }), null);
});

test('snapshot: falls back to the family’s most recent concierge intake, matched by email', () => {
  const db = fakeDb({
    students: [{ uid: 'stu_1', parentUid: 'parent_1', name: 'Tunde' }],
    users: [{ uid: 'parent_1', email: 'Parent@Test.local', phone: '' }],
    tutor_requests: [
      { email: 'parent@test.local', studentClass: 'Primary (Ages 6–11)', createdAt: '2026-11-01T10:00:00.000Z' },
      { email: 'parent@test.local', studentClass: 'Senior Secondary (SSS 1–3)', createdAt: '2026-12-01T10:00:00.000Z' },
      { email: 'stranger@test.local', studentClass: 'Cambridge IGCSE', createdAt: '2026-12-02T10:00:00.000Z' },
    ],
  });
  assert.equal(resolveStudentLevelSnapshot(db, { parentId: 'parent_1', studentId: 'stu_1' }), 'Senior Secondary (SSS 1–3)');
});

test('snapshot: phone digits match when the account has no usable email on the request', () => {
  const db = fakeDb({
    students: [],
    users: [{ uid: 'parent_1', email: '', phone: '+234 801 234 5678' }],
    tutor_requests: [
      { email: '', phone: '08012345678', studentClass: 'Primary (Ages 6–11)', createdAt: '2026-11-20T10:00:00.000Z' },
    ],
  });
  // The request's local-format number and the account's international
  // format share their trailing digits only partially — 08012345678
  // vs 2348012345678 do NOT match digit-for-digit, so no snapshot.
  assert.equal(resolveStudentLevelSnapshot(db, { parentId: 'parent_1', studentId: 'stu_x' }), null);
  const db2 = fakeDb({
    students: [],
    users: [{ uid: 'parent_1', email: '', phone: '08012345678' }],
    tutor_requests: [
      { email: '', phone: '0801 234 5678', studentClass: 'Primary (Ages 6–11)', createdAt: '2026-11-20T10:00:00.000Z' },
    ],
  });
  assert.equal(resolveStudentLevelSnapshot(db2, { parentId: 'parent_1', studentId: 'stu_x' }), 'Primary (Ages 6–11)');
});

test('snapshot: no source anywhere → null (the card will omit the level)', () => {
  const db = fakeDb({
    students: [{ uid: 'stu_1', parentUid: 'parent_1', name: 'Tunde' }],
    users: [{ uid: 'parent_1', email: 'a@test.local', phone: '123' }],
    tutor_requests: [{ email: 'other@test.local', studentClass: 'Primary (Ages 6–11)', createdAt: '2026-11-01T10:00:00.000Z' }],
  });
  assert.equal(resolveStudentLevelSnapshot(db, { parentId: 'parent_1', studentId: 'stu_1' }), null);
  assert.equal(resolveStudentLevelSnapshot(db, {}), null);
  assert.equal(resolveStudentLevelSnapshot(null, { parentId: 'parent_1' }), null);
});

test('booking paths: both session-creation paths store the snapshot only when resolved', () => {
  const server = readSrc('server/server.js');
  assert.match(server, /resolveStudentLevelSnapshot\(db, \{ parentId, studentId \}\)/);
  assert.match(server, /\.\.\.\(studentClassSnapshot \? \{ studentClass: studentClassSnapshot \} : \{\}\)/);
  const payments = readSrc('server/routes/payments.js');
  assert.match(payments, /resolveStudentLevelSnapshot\(db, \{ parentId: effectiveParentId, studentId \}\)/);
  assert.match(payments, /\.\.\.\(studentClassSnapshot \? \{ studentClass: studentClassSnapshot \} : \{\}\)/);
});

/* ---------------- previous lesson context ---------------- */

const lesson = (id, day, extra = {}) => ({
  id, studentId: 'stu_1', studentName: 'Tunde', teacherId: 't1', status: 'Scheduled',
  slot: { day, time: '11:00 AM' }, ...extra,
});
const noted = (summary) => ({ communicationBook: { classSummary: summary, topicsCovered: 'Fractions', nextFocus: 'Decimals', homework: 'Ex 4' } });

test('previous context: the latest earlier note for the same child surfaces on the next card', () => {
  const next = lesson('s3', 'Sat, Dec 12, 2026');
  const sessions = [
    lesson('s1', 'Sat, Nov 28, 2026', { status: 'Completed', ...noted('First lesson note') }),
    lesson('s2', 'Sat, Dec 5, 2026', { status: 'Completed', ...noted('Second lesson note') }),
    next,
    lesson('sX', 'Sat, Dec 5, 2026', { studentId: 'stu_2', studentName: 'Ada', status: 'Completed', ...noted('Another child') }),
  ];
  const ctx = previousLessonContext(sessions, next, NOW);
  assert.equal(ctx.sessionId, 's2');
  assert.equal(ctx.classSummary, 'Second lesson note');
  assert.equal(ctx.topicsCovered, 'Fractions');
  assert.equal(ctx.nextFocus, 'Decimals');
  assert.equal(ctx.dateLabel, 'Sat, Dec 5, 2026');
});

test('previous context: first lesson, or no earlier note, → null', () => {
  const first = lesson('s1', 'Sat, Dec 5, 2026');
  assert.equal(previousLessonContext([first], first, NOW), null);
  const next = lesson('s2', 'Sat, Dec 12, 2026');
  const bare = lesson('s1', 'Sat, Dec 5, 2026', { status: 'Completed' });
  assert.equal(previousLessonContext([bare, next], next, NOW), null);
  // A LATER lesson's note never poses as the previous one.
  const later = lesson('s3', 'Sat, Dec 19, 2026', { status: 'Completed', ...noted('Future note') });
  assert.equal(previousLessonContext([next, later], next, NOW), null);
});

test('dashboard: the card renders the level chip and the last-time strip', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(src, /Level: \{levelLabel\(session\.studentClass\)\}/);
  assert.match(src, /previousLessonContext\(activeSessions, session\)/);
  assert.match(src, /Last time with \{session\.studentName\}/);
});
