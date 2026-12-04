// Decline Request (Emmanuel, 4 Dec 2026: "Decline the Gghh request
// itself — build that action").
//
// The home-lessons gate (tests/homeMatchApproval.test.js) decides a
// proposed MATCH; it cannot close a REQUEST — an unassigned request
// had no decline path at all. What this pins:
//   1. PATCH { requestDecision: 'decline', requestDecisionReason }
//      declines a request still awaiting its match ('Pending Match'
//      or 'Contacted'): status becomes the terminal 'Declined', the
//      decision (admin, reason, timestamp) is appended to
//      requestDecisionLog, and the request leaves the working queue.
//   2. A reason is REQUIRED — missing or blank is refused and changes
//      nothing (mirrors Disapprove Match).
//   3. A pending proposal is cleared by the decline, and its tutor is
//      NOT notified (under the gate they were never told about it).
//   4. The requester IS notified, on the platform's existing channels:
//      in-app (when registered) + email to the intake address. The
//      copy is the courteous platform message — the internal reason
//      never appears in either.
//   5. The parent's /mine view keeps the request, shown as Declined.
//   6. Guards: a 'Matched' request cannot be declined; an already-
//      Declined one cannot be declined again; non-admins are refused;
//      unknown decisions are refused; 'Declined' cannot be set or
//      escaped through the generic status path.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['decline', 'request', 'test', 'key'].join('-');
process.env.JWT_SECRET = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'decline-request-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SIGNING_KEY, { expiresIn: '1h' });

const {
  buildTutorRequestDeclinedData,
  sendTutorRequestDeclined,
  TUTOR_REQUEST_DECLINED_SUBJECT,
  TUTOR_REQUEST_DECLINED_TEMPLATE,
} = await import('../server/lib/tutorRequestEmail.js');
const { sendTransactionalEmail, readSentEmails } = await import('../server/services/email.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `drq${Date.now().toString(36)}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const adminSource = read('src/components/AdminDashboard.jsx');
const parentSource = read('src/components/ParentDashboard.jsx');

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
const REQ_OPEN = `${RUN}_req_open`;
const REQ_PROPOSED = `${RUN}_req_proposed`;
const REQ_MATCHED = `${RUN}_req_matched`;
const REQ_CONTACTED = `${RUN}_req_contacted`;
const INTERNAL_REASON = 'No tutor coverage in that area this term';

const adminToken = tokenFor(ADMIN, 'Admin');
const parentToken = tokenFor(PARENT, 'Parent');

const baseRequest = (extra = {}) => ({
  parentName: 'Decline Parent',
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
  await db.insert('users', { uid: PARENT, email: PARENT_EMAIL, displayName: 'Decline Parent', role: 'Parent', status: 'active', phone: '08030001122' });
  await db.insert('teachers', { uid: TEACHER, username: `${RUN}-teacher`, name: 'Decline Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['Mathematics'], bio: 'Experienced mathematics tutor.' });

  await db.insert('tutor_requests', baseRequest({ id: REQ_OPEN, lessonMode: 'Online Tutoring (Global)' }));
  await db.insert('tutor_requests', baseRequest({ id: REQ_PROPOSED, lessonMode: 'Home Tutoring (In-Person)' }));
  await db.insert('tutor_requests', baseRequest({ id: REQ_MATCHED, lessonMode: 'Online Tutoring (Global)' }));
  await db.insert('tutor_requests', baseRequest({ id: REQ_CONTACTED, lessonMode: 'Online Tutoring (Global)', status: 'Contacted' }));
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

const stored = (id) => db.findOne('tutor_requests', r => r.id === id);
const declineNotifsForParent = () => db.find('notifications', n => n.userId === PARENT && n.type === 'tutor_request' && /Update on Your Tutor Request/.test(n.title || ''));
const assignmentNotifsFor = (uid) => db.find('notifications', n => n.userId === uid && n.type === 'tutor_request' && /New Tutor Assignment|Tutor Assigned/.test(n.title || ''));

async function waitForDeclineEmail(timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = readSentEmails().filter((e) => e.to === PARENT_EMAIL && e.template === TUTOR_REQUEST_DECLINED_TEMPLATE);
    if (found.length > 0) return found;
    await new Promise((r) => setTimeout(r, 150));
  }
  return [];
}

// ── Email builder / sender (unit) ─────────────────────────────────────────
test('decline email data carries the request line and never an internal reason', () => {
  const data = buildTutorRequestDeclinedData({ ...baseRequest(), requestDecisionLog: [{ action: 'declined', reason: INTERNAL_REASON }] });
  assert.equal(data.parentName, 'Decline Parent');
  assert.equal(data.subjectsLabel, 'Mathematics');
  assert.equal(data.studentClass, 'Primary (Ages 6-11)');
  assert.equal(data.locationCity, 'Lagos');
  assert.ok(!JSON.stringify(data).includes(INTERNAL_REASON), 'the internal reason is not part of the parent-facing data');
});

test('decline sender: subject + template fixed; unusable addresses send nothing', () => {
  const calls = [];
  const sendEmail = (args) => { calls.push(args); return true; };
  assert.equal(sendTutorRequestDeclined({ request: baseRequest(), sendEmail }), true);
  assert.equal(calls[0].to, PARENT_EMAIL);
  assert.equal(calls[0].subject, TUTOR_REQUEST_DECLINED_SUBJECT);
  assert.equal(calls[0].templateName, TUTOR_REQUEST_DECLINED_TEMPLATE);
  assert.equal(sendTutorRequestDeclined({ request: { ...baseRequest(), email: '' }, sendEmail }), false);
  assert.equal(sendTutorRequestDeclined({ request: { ...baseRequest(), email: 'not-an-email' }, sendEmail }), false);
  assert.equal(calls.length, 1, 'no send attempted for unusable addresses');
});

test('decline email rendering: courteous copy, invitation to re-request, no internal reason', () => {
  const data = buildTutorRequestDeclinedData(baseRequest());
  // A render-only address, so this record never pollutes the endpoint
  // test's per-address email count below.
  const record = sendTransactionalEmail(`${RUN}_render@test.local`, TUTOR_REQUEST_DECLINED_SUBJECT, TUTOR_REQUEST_DECLINED_TEMPLATE, data);
  assert.equal(record.template, TUTOR_REQUEST_DECLINED_TEMPLATE);
  assert.match(record.body, /unable to take on this request at this time/);
  assert.match(record.body, /submit a new request with adjusted details/);
  assert.doesNotMatch(record.body, new RegExp(INTERNAL_REASON.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

// ── The decision endpoint ─────────────────────────────────────────────────
test('decline requires a reason — missing or blank is refused and changes nothing', async () => {
  const noReason = await api('PATCH', `/api/tutor-requests/${REQ_OPEN}`, {
    token: adminToken,
    body: { requestDecision: 'decline' },
  });
  assert.equal(noReason.status, 400, noReason.text);

  const blankReason = await api('PATCH', `/api/tutor-requests/${REQ_OPEN}`, {
    token: adminToken,
    body: { requestDecision: 'decline', requestDecisionReason: '   ' },
  });
  assert.equal(blankReason.status, 400, blankReason.text);

  const record = stored(REQ_OPEN);
  assert.equal(record.status, 'Pending Match', 'a refused decline changes nothing');
  assert.ok(!Array.isArray(record.requestDecisionLog) || record.requestDecisionLog.length === 0, 'no decision is logged for a refused decline');
});

test('unknown request decisions are refused; non-admins are refused', async () => {
  const bogus = await api('PATCH', `/api/tutor-requests/${REQ_OPEN}`, {
    token: adminToken,
    body: { requestDecision: 'archive', requestDecisionReason: 'x' },
  });
  assert.equal(bogus.status, 400, 'unknown decisions are refused');

  const asParent = await api('PATCH', `/api/tutor-requests/${REQ_OPEN}`, {
    token: parentToken,
    body: { requestDecision: 'decline', requestDecisionReason: INTERNAL_REASON },
  });
  assert.equal(asParent.status, 403, 'the PATCH endpoint is admin-only');
  assert.equal(stored(REQ_OPEN).status, 'Pending Match');
});

test('decline from unassigned: terminal status, audit entry, requester notified in-app + email', async () => {
  const res = await api('PATCH', `/api/tutor-requests/${REQ_OPEN}`, {
    token: adminToken,
    body: { requestDecision: 'decline', requestDecisionReason: INTERNAL_REASON },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.request.status, 'Declined');

  const record = stored(REQ_OPEN);
  assert.equal(record.status, 'Declined');
  assert.equal(record.assignedTeacherId, null);
  assert.ok(Array.isArray(record.requestDecisionLog) && record.requestDecisionLog.length === 1, 'the decision is audit-logged on the record');
  const entry = record.requestDecisionLog[0];
  assert.equal(entry.action, 'declined');
  assert.equal(entry.reason, INTERNAL_REASON, 'the internal reason is on the audit entry');
  assert.equal(entry.byUid, ADMIN, 'the deciding admin is on the audit entry');
  assert.equal(entry.byEmail, `${ADMIN}@test.local`);
  assert.ok(entry.at, 'the decision timestamp is recorded');

  const notifs = declineNotifsForParent();
  assert.equal(notifs.length, 1, 'the registered requester gets exactly one in-app decline notification');
  assert.match(notifs[0].body, /unable to take on this request at this time/);
  assert.ok(!notifs[0].body.includes(INTERNAL_REASON), 'the in-app copy never carries the internal reason');

  const emails = await waitForDeclineEmail();
  assert.equal(emails.length, 1, 'exactly one decline email to the intake address');
  assert.equal(emails[0].subject, TUTOR_REQUEST_DECLINED_SUBJECT);
  assert.match(emails[0].body, /unable to take on this request at this time/);
  assert.ok(!emails[0].body.includes(INTERNAL_REASON), 'the email never carries the internal reason');
});

test("the parent's /mine view keeps the declined request, shown as Declined", async () => {
  const mine = await api('GET', '/api/tutor-requests/mine', { token: parentToken });
  assert.equal(mine.status, 200);
  const myReq = mine.json.find(r => r.id === REQ_OPEN);
  assert.ok(myReq, 'a declined request does not silently vanish from the parent view');
  assert.equal(myReq.status, 'Declined');
  assert.equal(myReq.assignedTeacherId, null);
});

test('an already-declined request cannot be declined again or moved by the generic status path', async () => {
  const again = await api('PATCH', `/api/tutor-requests/${REQ_OPEN}`, {
    token: adminToken,
    body: { requestDecision: 'decline', requestDecisionReason: 'again' },
  });
  assert.equal(again.status, 400, 'declining a declined request is a no-op refusal');

  const resurrect = await api('PATCH', `/api/tutor-requests/${REQ_OPEN}`, {
    token: adminToken,
    body: { status: 'Pending Match' },
  });
  assert.equal(resurrect.status, 400, 'the generic status path cannot move a declined request');
  assert.equal(stored(REQ_OPEN).status, 'Declined');
  assert.equal(stored(REQ_OPEN).requestDecisionLog.length, 1, 'no second decision was logged');
});

test("'Declined' cannot be set through the generic status path", async () => {
  const flip = await api('PATCH', `/api/tutor-requests/${REQ_CONTACTED}`, {
    token: adminToken,
    body: { status: 'Declined' },
  });
  assert.equal(flip.status, 400, flip.text);
  assert.equal(stored(REQ_CONTACTED).status, 'Contacted', 'the guarded action is the only road to Declined');
});

test('decline with a proposal pending: proposal cleared, tutor never notified, decision names the tutor', async () => {
  const propose = await api('PATCH', `/api/tutor-requests/${REQ_PROPOSED}`, {
    token: adminToken,
    body: { assignedTeacherId: TEACHER, status: 'Matched' },
  });
  assert.equal(propose.status, 200, propose.text);
  assert.equal(propose.json.request.matchApprovalStatus, 'Awaiting Approval');
  assert.equal(assignmentNotifsFor(TEACHER).length, 0, 'the proposal itself notified nobody');

  const res = await api('PATCH', `/api/tutor-requests/${REQ_PROPOSED}`, {
    token: adminToken,
    body: { requestDecision: 'decline', requestDecisionReason: INTERNAL_REASON },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.request.status, 'Declined');
  assert.equal(res.json.request.assignedTeacherId, null);
  assert.equal(res.json.request.matchApprovalStatus, null);

  const record = stored(REQ_PROPOSED);
  assert.equal(record.status, 'Declined');
  assert.equal(record.assignedTeacherId, null, 'the pending proposal is cleared');
  assert.equal(record.assignedAt, null);
  assert.equal(record.matchApprovalStatus, null);
  const entry = record.requestDecisionLog[record.requestDecisionLog.length - 1];
  assert.equal(entry.action, 'declined');
  assert.equal(entry.teacherId, TEACHER, 'the cleared proposal tutor is named on the audit entry');
  assert.equal(entry.teacherName, 'Decline Teacher');
  assert.equal(assignmentNotifsFor(TEACHER).length, 0, 'the proposed tutor is never notified — not of the proposal, not of the decline');
});

test("a 'Contacted' request is still awaiting its match and can be declined", async () => {
  const res = await api('PATCH', `/api/tutor-requests/${REQ_CONTACTED}`, {
    token: adminToken,
    body: { requestDecision: 'decline', requestDecisionReason: INTERNAL_REASON },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(stored(REQ_CONTACTED).status, 'Declined');
});

test("a 'Matched' request cannot be declined", async () => {
  const assign = await api('PATCH', `/api/tutor-requests/${REQ_MATCHED}`, {
    token: adminToken,
    body: { assignedTeacherId: TEACHER, status: 'Matched' },
  });
  assert.equal(assign.status, 200, assign.text);
  assert.equal(stored(REQ_MATCHED).status, 'Matched');

  const res = await api('PATCH', `/api/tutor-requests/${REQ_MATCHED}`, {
    token: adminToken,
    body: { requestDecision: 'decline', requestDecisionReason: INTERNAL_REASON },
  });
  assert.equal(res.status, 400, res.text);
  assert.equal(stored(REQ_MATCHED).status, 'Matched', 'a live match is untouched by a refused decline');
  assert.equal(stored(REQ_MATCHED).assignedTeacherId, TEACHER);
});

// ── UI pins ────────────────────────────────────────────────────────────────
test('admin UI carries Decline Request: control, reason box, audit display, counters exclude Declined', () => {
  assert.match(adminSource, /Decline Request/, 'the decline action renders on the card');
  assert.match(adminSource, /requestDecision/, 'the UI sends requestDecision to the PATCH endpoint');
  assert.match(adminSource, /requestDecisionReason/, 'the UI sends the decline reason');
  assert.match(adminSource, /A reason is required to decline a request/, 'the UI enforces the reason before sending');
  assert.match(adminSource, /requestDecisionLog/, 'the card surfaces the decline record');
  const unassignedLine = adminSource.split('\n').find(l => l.includes('const unassignedRequests'));
  assert.ok(unassignedLine && unassignedLine.includes("r.status !== 'Declined'"), 'the unassigned counter excludes declined requests');
  const unassignedOnlyLine = adminSource.split('\n').find(l => l.includes('const unassignedOnlyRequests'));
  assert.ok(unassignedOnlyLine && unassignedOnlyLine.includes("r.status !== 'Declined'"), 'the unassigned-only counter excludes declined requests');
  const overdueLine = adminSource.split('\n').find(l => l.includes('const overdue ='));
  assert.ok(overdueLine && overdueLine.includes("req.status !== 'Declined'"), 'the overdue flag excludes declined requests');
});

test("parent UI shows a declined request as Declined with the courteous line", () => {
  assert.match(parentSource, /r\.status === 'Declined'/, 'the parent tracker has a Declined stage');
  assert.match(parentSource, /unable to take on this request at this time/, 'the courteous explanation renders under the request');
});
