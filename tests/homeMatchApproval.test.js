// Home-lessons match approval gate (Emmanuel, 4 Dec 2026: "we should be
// able to approve or disapprove a match for home lessons").
//
// What this pins:
//   1. Assigning a tutor to a HOME lessons request only PROPOSES the
//      match: status stays 'Pending Match', matchApprovalStatus is
//      'Awaiting Approval', the proposal is audit-logged, and NEITHER
//      the teacher nor the parent is notified — even when the caller
//      sends the admin UI's usual { assignedTeacherId, status:
//      'Matched' } payload.
//   2. The parent's own view (/api/tutor-requests/mine) does not expose
//      the proposed tutor while approval is pending.
//   3. A bare status flip to 'Matched' cannot bypass the gate.
//   4. Disapprove REQUIRES a reason; with one, the tutor is unassigned,
//      the request returns to 'Pending Match', and the decision
//      (admin, tutor, reason, timestamp) is in matchApprovalLog.
//   5. Approve finalises: status 'Matched', matchApprovalStatus
//      'Approved', and the assignment notifications fire THEN — the
//      same notifications an online assignment fires at assignment.
//   6. A decision with nothing awaiting approval is refused (400).
//   7. ONLINE requests are untouched: assignment is the match.
//   8. Rider — request strings stored entity-encoded ("2 Days
//      &amp;#x2F; Week") are served decoded on the admin list, the
//      parent view and PATCH responses (decode-on-read; the stored
//      record is NOT rewritten), and new intake stores them clean.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['home', 'match', 'approval', 'test', 'key'].join('-');
process.env.JWT_SECRET = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'home-match-approval-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SIGNING_KEY, { expiresIn: '1h' });

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `hma${Date.now().toString(36)}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const adminSource = read('src/components/AdminDashboard.jsx');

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
const PARENT_EMAIL = `${RUN}_parent@test.local`;
const TEACHER = `${RUN}_teacher`;
const REQ_HOME = `${RUN}_req_home`;
const REQ_HYBRID = `${RUN}_req_hybrid`;
const REQ_ONLINE = `${RUN}_req_online`;

const adminToken = tokenFor(ADMIN, 'Admin');
const parentToken = tokenFor(PARENT, 'Parent');

const baseRequest = (extra = {}) => ({
  parentName: 'Gate Parent',
  phone: '08030001122',
  email: PARENT_EMAIL,
  studentClass: 'Primary (Ages 6-11)',
  subjects: ['Mathematics'],
  locationCity: 'Lagos',
  locationArea: 'Lekki',
  frequency: '2 Days / Week',
  status: 'Pending Match',
  createdAt: new Date().toISOString(),
  submittedAt: new Date().toISOString(),
  matches: [],
  matchedTeacherIds: [],
  ...extra,
});

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
  await db.insert('users', { uid: PARENT, email: PARENT_EMAIL, displayName: 'Gate Parent', role: 'Parent', status: 'active', phone: '08030001122' });
  await db.insert('teachers', { uid: TEACHER, username: `${RUN}-teacher`, name: 'Gate Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['Mathematics'], bio: 'Experienced mathematics tutor.' });

  // The home request also carries the rider's corrupted strings, exactly
  // as stored by the old encoder: single-encoded class, double-encoded
  // frequency.
  await db.insert('tutor_requests', baseRequest({
    id: REQ_HOME,
    lessonMode: 'Home Tutoring (In-Person)',
    studentClass: 'Senior Secondary (SSS 1-3 &#x2F; WAEC &#x2F; JAMB)',
    frequency: '2 Days &amp;#x2F; Week',
  }));
  await db.insert('tutor_requests', baseRequest({ id: REQ_HYBRID, lessonMode: 'Home or Online' }));
  await db.insert('tutor_requests', baseRequest({ id: REQ_ONLINE, lessonMode: 'Online Tutoring (Global)' }));
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

const stored = (id) => db.findOne('tutor_requests', r => r.id === id);
const assignmentNotifsFor = (uid) => db.find('notifications', n => n.userId === uid && n.type === 'tutor_request' && /New Tutor Assignment|Tutor Assigned/.test(n.title || ''));

// ── The home-lessons gate, end to end ─────────────────────────────────────
test('home assignment proposes only: no Matched, no notifications, parent sees no tutor', async () => {
  // The exact payload the admin UI's Assign button sends today.
  const patch = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { assignedTeacherId: TEACHER, status: 'Matched' },
  });
  assert.equal(patch.status, 200, patch.text);
  assert.equal(patch.json.request.assignedTeacherId, TEACHER, 'proposed tutor is recorded');
  assert.equal(patch.json.request.matchApprovalStatus, 'Awaiting Approval');
  assert.equal(patch.json.request.status, 'Pending Match', 'the gate holds the status back from Matched');

  const record = stored(REQ_HOME);
  assert.equal(record.status, 'Pending Match');
  assert.equal(record.matchApprovalStatus, 'Awaiting Approval');
  assert.ok(Array.isArray(record.matchApprovalLog) && record.matchApprovalLog.length === 1, 'proposal is audit-logged');
  assert.equal(record.matchApprovalLog[0].action, 'proposed');
  assert.equal(record.matchApprovalLog[0].teacherId, TEACHER);
  assert.equal(record.matchApprovalLog[0].byUid, ADMIN);

  assert.equal(assignmentNotifsFor(TEACHER).length, 0, 'teacher NOT notified of a mere proposal');
  assert.equal(assignmentNotifsFor(PARENT).length, 0, 'parent NOT notified of a mere proposal');

  const mine = await api('GET', '/api/tutor-requests/mine', { token: parentToken });
  assert.equal(mine.status, 200);
  const myReq = mine.json.find(r => r.id === REQ_HOME);
  assert.ok(myReq, 'parent sees their own request');
  assert.equal(myReq.assignedTeacherId, null, 'parent cannot see the proposed tutor');
  assert.equal(myReq.assignedTeacherName, null);
  assert.equal(myReq.assignedAt, null);
  assert.equal(myReq.status, 'Pending Match');
});

test('a bare Matched status flip cannot bypass the gate', async () => {
  const patch = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { status: 'Matched' },
  });
  assert.equal(patch.status, 400, patch.text);
  assert.equal(stored(REQ_HOME).status, 'Pending Match');
  assert.equal(stored(REQ_HOME).matchApprovalStatus, 'Awaiting Approval');
});

test('disapprove requires a reason; with one it unassigns, resets and audits', async () => {
  const noReason = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { matchDecision: 'disapprove' },
  });
  assert.equal(noReason.status, 400, noReason.text);
  assert.equal(stored(REQ_HOME).assignedTeacherId, TEACHER, 'a refused disapproval changes nothing');

  const blankReason = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { matchDecision: 'disapprove', matchDecisionReason: '   ' },
  });
  assert.equal(blankReason.status, 400, blankReason.text);

  const res = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { matchDecision: 'disapprove', matchDecisionReason: 'Tutor lives too far from Lekki for home visits' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.request.assignedTeacherId, null);
  assert.equal(res.json.request.status, 'Pending Match');
  assert.equal(res.json.request.matchApprovalStatus, null);

  const record = stored(REQ_HOME);
  assert.equal(record.assignedTeacherId, null, 'tutor unassigned');
  assert.equal(record.assignedAt, null);
  const entry = record.matchApprovalLog[record.matchApprovalLog.length - 1];
  assert.equal(entry.action, 'disapproved');
  assert.equal(entry.reason, 'Tutor lives too far from Lekki for home visits');
  assert.equal(entry.teacherId, TEACHER, 'the rejected tutor is on the audit entry');
  assert.equal(entry.teacherName, 'Gate Teacher');
  assert.equal(entry.byUid, ADMIN, 'the deciding admin is on the audit entry');
  assert.ok(entry.at, 'the decision timestamp is recorded');
  assert.equal(assignmentNotifsFor(TEACHER).length, 0, 'a disapproved tutor is never notified');
});

test('approve after re-proposal finalises: Matched, notifications fire, parent sees the tutor', async () => {
  const propose = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { assignedTeacherId: TEACHER, status: 'Matched' },
  });
  assert.equal(propose.status, 200, propose.text);
  assert.equal(propose.json.request.matchApprovalStatus, 'Awaiting Approval');
  assert.equal(assignmentNotifsFor(TEACHER).length, 0, 'still silent before the decision');

  const approve = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { matchDecision: 'approve' },
  });
  assert.equal(approve.status, 200, approve.text);
  assert.equal(approve.json.request.status, 'Matched');
  assert.equal(approve.json.request.matchApprovalStatus, 'Approved');
  assert.equal(approve.json.request.matchApprovedBy, ADMIN);

  const record = stored(REQ_HOME);
  const entry = record.matchApprovalLog[record.matchApprovalLog.length - 1];
  assert.equal(entry.action, 'approved');
  assert.equal(entry.teacherId, TEACHER);
  assert.equal(entry.byUid, ADMIN);

  const teacherNotifs = assignmentNotifsFor(TEACHER);
  assert.ok(teacherNotifs.some(n => /New Tutor Assignment/.test(n.title)), 'teacher notified on approval');
  const parentNotifs = assignmentNotifsFor(PARENT);
  assert.ok(parentNotifs.some(n => /Tutor Assigned/.test(n.title)), 'parent notified on approval');

  const mine = await api('GET', '/api/tutor-requests/mine', { token: parentToken });
  const myReq = mine.json.find(r => r.id === REQ_HOME);
  assert.equal(myReq.assignedTeacherId, TEACHER, 'parent sees the tutor once approved');
  assert.equal(myReq.assignedTeacherName, 'Gate Teacher');
  assert.equal(myReq.status, 'Matched');
});

test('a decision with nothing awaiting approval is refused', async () => {
  const again = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { matchDecision: 'approve' },
  });
  assert.equal(again.status, 400, 'an already-approved match cannot be approved twice');

  const online = await api('PATCH', `/api/tutor-requests/${REQ_ONLINE}`, {
    token: adminToken,
    body: { matchDecision: 'disapprove', matchDecisionReason: 'n/a' },
  });
  assert.equal(online.status, 400, 'online requests have no approval gate to decide on');

  const bogus = await api('PATCH', `/api/tutor-requests/${REQ_HOME}`, {
    token: adminToken,
    body: { matchDecision: 'maybe' },
  });
  assert.equal(bogus.status, 400, 'unknown decisions are refused');
});

test("'Home or Online' is gated too — a home visit is possible", async () => {
  const patch = await api('PATCH', `/api/tutor-requests/${REQ_HYBRID}`, {
    token: adminToken,
    body: { assignedTeacherId: TEACHER, status: 'Matched' },
  });
  assert.equal(patch.status, 200, patch.text);
  assert.equal(patch.json.request.matchApprovalStatus, 'Awaiting Approval');
  assert.equal(patch.json.request.status, 'Pending Match');
});

test('online assignment is unchanged: assignment IS the match, notified at once', async () => {
  const before = assignmentNotifsFor(TEACHER).length;
  const patch = await api('PATCH', `/api/tutor-requests/${REQ_ONLINE}`, {
    token: adminToken,
    body: { assignedTeacherId: TEACHER, status: 'Matched' },
  });
  assert.equal(patch.status, 200, patch.text);
  assert.equal(patch.json.request.status, 'Matched');
  assert.ok(!patch.json.request.matchApprovalStatus, 'no approval state on an online match');
  assert.equal(stored(REQ_ONLINE).status, 'Matched');
  assert.ok(assignmentNotifsFor(TEACHER).length > before, 'teacher notified immediately, as before');
});

// ── Rider: entity-encoded request strings ─────────────────────────────────
test('stored encoded strings are served decoded (admin list + parent view); storage untouched', async () => {
  const list = await api('GET', '/api/tutor-requests', { token: adminToken });
  assert.equal(list.status, 200);
  const home = list.json.find(r => r.id === REQ_HOME);
  assert.equal(home.frequency, '2 Days / Week', 'double-encoded frequency decodes fully');
  assert.equal(home.studentClass, 'Senior Secondary (SSS 1-3 / WAEC / JAMB)');
  assert.ok(!/&#|&amp;/.test(home.frequency + home.studentClass), 'no entity residue in served strings');

  const mine = await api('GET', '/api/tutor-requests/mine', { token: parentToken });
  const myReq = mine.json.find(r => r.id === REQ_HOME);
  assert.equal(myReq.studentClass, 'Senior Secondary (SSS 1-3 / WAEC / JAMB)', 'parent view decodes too');

  const raw = stored(REQ_HOME);
  assert.equal(raw.frequency, '2 Days &amp;#x2F; Week', 'decode is a read-path repair — the stored record is not rewritten');
});

test('new intake stores request strings clean (write-path repair)', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Encoding Parent',
      phone: '08039998877',
      email: `${RUN}_enc@test.local`,
      studentClass: 'Senior Secondary (SSS 1-3 &#x2F; WAEC)',
      subjects: ['Mathematics'],
      lessonMode: 'Online Tutoring (Global)',
      frequency: '2 Days &amp;#x2F; Week',
    },
  });
  assert.equal(res.status, 200, res.text);
  const record = stored(res.json.requestId);
  assert.equal(record.frequency, '2 Days / Week');
  assert.equal(record.studentClass, 'Senior Secondary (SSS 1-3 / WAEC)');
});

// ── UI pins ────────────────────────────────────────────────────────────────
test('admin UI carries the approval gate: panel, both decisions, reason box', () => {
  assert.match(adminSource, /Home Lessons Match — Approval Required/, 'the approval panel renders');
  assert.match(adminSource, /Approve Match/, 'approve action present');
  assert.match(adminSource, /Disapprove Match/, 'disapprove action present');
  assert.match(adminSource, /matchDecision/, 'the UI sends matchDecision to the PATCH endpoint');
  assert.match(adminSource, /matchDecisionReason/, 'the UI sends the disapproval reason');
  assert.match(adminSource, /A reason is required to disapprove a match/, 'the UI enforces the reason before sending');
  assert.match(adminSource, /Awaiting Approval/, 'the awaiting state is surfaced on the card');
  assert.match(adminSource, /matchApprovalLog/, 'the card surfaces the decision history');
});
