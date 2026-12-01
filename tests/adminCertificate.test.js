// Admin Academy certificate tests.
//
// Emmanuel's ruling (1 Dec 2026): viewing/downloading a teacher's Academy
// certificate is an ADMIN function — the teacher dashboard's permanently
// disabled "Download Certificate PDF" button and its fabricated
// "completed 3 of 6" copy were removed, and the Academy tab now carries
// honest pre-launch framing (the Academy is not yet active).
//
// These tests pin:
//  - GET /api/admin/teachers/:id/certificate is Admin-only.
//  - A certificate is issued ONLY when the server's own academy_progress
//    records verify completion of all 6 modules — the teacher record's
//    academyCompleted flag alone, or the badge-ai-cert badge alone (which
//    an admin Grade A approval grants manually), must NOT mint one.
//  - The issued certificate's name / completion date / reference match
//    the record exactly, and the reference is deterministic.
//  - GET /api/academy/status/:userId now also serves the real curriculum
//    structure + server-derived certification state the dashboard tab
//    renders (no client-hardcoded titles or progress).
//  - Source pins: the fabricated teacher-side artefacts are gone and the
//    admin surface wires the certificate endpoint.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<MASKED_SECRET_002>';
process.env.DB_ENCRYPTION_KEY = 'admin-cert-test-key';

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

const ADMIN = `${RUN}_admin`;
const CERTIFIED_AT = '2026-11-20T10:30:00.000Z';
const RECORDS_ONLY_LAST = '2026-10-05T09:00:00.000Z';

const T_FLAGGED = `${RUN}_cert_flagged`;       // flag + academyCompletedAt + all 6 records
const T_RECORDS_ONLY = `${RUN}_cert_records`;  // all 6 records, NO flag on the teacher record
const T_FLAG_ONLY = `${RUN}_flag_only`;        // flag set, only 5 records
const T_BADGE_ONLY = `${RUN}_badge_only`;      // badge-ai-cert, no records
const T_PARTIAL = `${RUN}_partial`;            // 3 records

async function seedProgress(uid, moduleIds, lastCompletedAt) {
  for (const moduleId of moduleIds) {
    await db.insert('academy_progress', {
      userId: uid,
      moduleId,
      status: 'Completed',
      score: 100,
      completedAt: moduleId === Math.max(...moduleIds) ? lastCompletedAt : '2026-09-01T08:00:00.000Z'
    });
  }
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${RUN}_admin@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });

  await db.insert('teachers', { uid: T_FLAGGED, name: 'Certified Flagged Teacher', status: 'verified', verified: true, academyEnrolled: true, academyCompleted: true, academyCompletedAt: CERTIFIED_AT, badges: ['badge-ai-cert', 'badge-academy-grad'] });
  await seedProgress(T_FLAGGED, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], CERTIFIED_AT);

  await db.insert('teachers', { uid: T_RECORDS_ONLY, name: 'Records Only Teacher', status: 'verified', verified: true, academyEnrolled: true, badges: [] });
  await seedProgress(T_RECORDS_ONLY, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], RECORDS_ONLY_LAST);

  await db.insert('teachers', { uid: T_FLAG_ONLY, name: 'Flag Only Teacher', status: 'verified', verified: true, academyEnrolled: true, academyCompleted: true, academyCompletedAt: CERTIFIED_AT, badges: [] });
  await seedProgress(T_FLAG_ONLY, [1, 2, 3, 4, 5], CERTIFIED_AT);

  await db.insert('teachers', { uid: T_BADGE_ONLY, name: 'Badge Only Teacher', status: 'verified', verified: true, tier: 'Grade A', badges: ['badge-verified', 'badge-grade-a', 'badge-ai-cert'] });

  await db.insert('teachers', { uid: T_PARTIAL, name: 'Partial Teacher', status: 'verified', verified: true, academyEnrolled: true, badges: [] });
  await seedProgress(T_PARTIAL, [1, 2, 3], '2026-09-02T08:00:00.000Z');
});

after(() => { if (server) server.close(); });

// ---------- certificate endpoint: access control ----------
test('certificate endpoint: unauthenticated → 401, non-admin roles → 403', async () => {
  const anon = await api('GET', `/api/admin/teachers/${T_FLAGGED}/certificate`);
  assert.equal(anon.status, 401);
  const teacher = await api('GET', `/api/admin/teachers/${T_FLAGGED}/certificate`, { token: tokenFor(T_FLAGGED, 'Teacher') });
  assert.equal(teacher.status, 403, 'even the certificate owner (a teacher) cannot use the admin path');
  const parent = await api('GET', `/api/admin/teachers/${T_FLAGGED}/certificate`, { token: tokenFor(`${RUN}_parent`, 'Parent') });
  assert.equal(parent.status, 403);
});

// ---------- certificate endpoint: issuance rules ----------
test('certificate: certified teacher (flag + records) → certificate matches the record exactly', async () => {
  const res = await api('GET', `/api/admin/teachers/${T_FLAGGED}/certificate`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200);
  const cert = res.json.certificate;
  assert.equal(cert.teacherName, 'Certified Flagged Teacher');
  assert.equal(cert.teacherUid, T_FLAGGED);
  assert.equal(cert.programme, 'EduVistar Academy');
  assert.equal(cert.totalModules, 12);
  assert.equal(cert.modules.length, 12);
  assert.deepEqual(cert.modules.map(m => m.title), [
    'Professional Conduct & the EduVistar Standard',
    'Child Safeguarding',
    'Data Privacy & Confidentiality',
    'Lesson Preparation',
    'Time Management & Reliability',
    'Digital Tools & Virtual Classrooms',
    'Online Teaching Skills',
    'Home Tutoring Professionalism',
    'Classroom Management',
    'Student Engagement',
    'Communication with Parents',
    'Assessment & Reporting'
  ]);
  assert.equal(cert.completedAt, CERTIFIED_AT, 'completion date is the one recorded on the teacher record');
  const expectedRef = 'EVA-' + crypto.createHash('sha256').update(`${T_FLAGGED}|${CERTIFIED_AT}`).digest('hex').slice(0, 12).toUpperCase();
  assert.equal(cert.reference, expectedRef, 'reference is derived from uid + completion date');

  const again = await api('GET', `/api/admin/teachers/${T_FLAGGED}/certificate`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(again.json.certificate.reference, expectedRef, 'reference is deterministic across calls');
});

test('certificate: verified progress records alone certify (teacher flag not required)', async () => {
  const res = await api('GET', `/api/admin/teachers/${T_RECORDS_ONLY}/certificate`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200);
  assert.equal(res.json.certificate.teacherName, 'Records Only Teacher');
  assert.equal(res.json.certificate.completedAt, RECORDS_ONLY_LAST, 'date derives from the latest verified progress record');
});

test('certificate: academyCompleted flag WITHOUT full progress records → 404 (no fabrication)', async () => {
  const res = await api('GET', `/api/admin/teachers/${T_FLAG_ONLY}/certificate`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 404);
});

test('certificate: badge-ai-cert WITHOUT progress records → 404 (admin-granted badge is not certification)', async () => {
  const res = await api('GET', `/api/admin/teachers/${T_BADGE_ONLY}/certificate`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 404);
});

test('certificate: partial progress (3 of 12 modules) → 404', async () => {
  const res = await api('GET', `/api/admin/teachers/${T_PARTIAL}/certificate`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 404);
});

test('certificate: unknown teacher id → 404', async () => {
  const res = await api('GET', `/api/admin/teachers/${RUN}_nobody/certificate`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 404);
});

// ---------- academy status: server-derived structure + certification ----------
test('academy status: serves real curriculum structure and certified=false for partial progress', async () => {
  const res = await api('GET', `/api/academy/status/${T_PARTIAL}`, { token: tokenFor(T_PARTIAL, 'Teacher') });
  assert.equal(res.status, 200);
  assert.equal(res.json.totalModules, 12);
  assert.equal(res.json.modules.length, 12);
  assert.equal(res.json.modules[0].title, 'Professional Conduct & the EduVistar Standard');
  assert.equal(res.json.modules[11].title, 'Assessment & Reporting');
  assert.deepEqual(res.json.completedModules.sort(), [1, 2, 3]);
  assert.equal(res.json.certified, false);
  assert.equal(res.json.completedAt, null);
});

test('academy status: certified=true with the recorded completion date once all 12 modules are verified', async () => {
  const res = await api('GET', `/api/academy/status/${T_FLAGGED}`, { token: tokenFor(T_FLAGGED, 'Teacher') });
  assert.equal(res.status, 200);
  assert.equal(res.json.certified, true);
  assert.equal(res.json.completedAt, CERTIFIED_AT);
});

// ---------- source pins: honest teacher tab, wired admin surface ----------
const teacherDashSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/TeacherDashboard.jsx'), 'utf8');
const adminDashSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminDashboard.jsx'), 'utf8');

test('teacher Academy tab: fabricated artefacts are gone, pre-launch framing is in', () => {
  assert.ok(!teacherDashSrc.includes('Download Certificate PDF'), 'teacher side has no certificate download button');
  assert.ok(!teacherDashSrc.includes('3 of 6 training levels'), 'fabricated "completed 3 of 6" copy is gone');
  assert.ok(!teacherDashSrc.includes('Platform Billing & Escrow Rules'), 'fake module titles are gone');
  assert.ok(!teacherDashSrc.includes('Capstone Roleplay'), 'fake capstone copy is gone');
  assert.ok(!teacherDashSrc.includes('receive certificate credentials'), 'no implication certification is earnable today');
  assert.ok(teacherDashSrc.includes('The Academy is not yet active'), 'pre-launch framing is shown');
  assert.ok(teacherDashSrc.includes('/academy/status/'), 'tab renders server-served curriculum + certification state');
});

test('admin dashboard: certificate endpoint is wired with View + Download actions', () => {
  assert.ok(adminDashSrc.includes('/certificate'), 'admin fetches the admin-only certificate endpoint');
  assert.ok(adminDashSrc.includes('View Certificate'));
  assert.ok(adminDashSrc.includes('Download Certificate PDF'));
  assert.ok(adminDashSrc.includes('academy-certificate-print'), 'certificate renders in a print-isolated node for the PDF');
});
