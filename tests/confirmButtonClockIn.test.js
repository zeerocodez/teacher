// Confirm-button clock-in (Emmanuel, 4 Dec 2026: "build the
// confirm-button version"): the teacher no longer has to ask the parent
// for the 4-digit arrival PIN as the primary flow. Instead:
//   teacher taps "I'm here"  →  POST /handshake/request
//   parent taps one button   →  POST /handshake/confirm  (performs the
//                              EXACT clock-in write a correct PIN does)
//   parent taps "hasn't arrived" → POST /handshake/decline (dismisses,
//                              starts nothing, teacher gets a notice)
// The PIN path (POST /handshake/verify) remains the fallback and must
// keep passing. Verified against the real Express app, same harness as
// tests/lessonHome.test.js, plus unit pins for the shared copy/count
// helpers and source pins for the three surfaces.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'confirm-button-test-secret-0123456789abcdef0123456789abcdef0123456789abcdef0123456789ab';
process.env.DB_ENCRYPTION_KEY = 'confirm-button-test-key';
process.env.CRON_SECRET = 'confirm-button-cron-secret';

const { db } = await import('../server/db.js');
const { hasPendingStartConfirmation, startConfirmationCopy, PLACEHOLDER_CLASS_LINK } = await import('../src/utils/lessonHome.js');
const { parentBirdsEye } = await import('../src/utils/dashboardSummary.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `cb${Date.now().toString(36)}`;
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
const PARENT2 = `${RUN}_parent2`;
const TEACHER = `${RUN}_teacher`;
const TEACHER2 = `${RUN}_teacher2`;
const COST = 500000;

const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionOf = (id) => db.findOne('sessions', s => s.id === id);
const notificationsFor = (uid, type) => db.find('notifications', n => n.userId === uid && n.type === type);
const clockEvents = (session, event) => (session.clockLog || []).filter(e => e.event === event);

function slotMinutesAgo(minutesAgo) {
  // The Africa/Lagos wall clock of the target instant — the frame
  // slotIntervalMs reads since the 4 Dec 2026 time-anchor fix (this
  // formatter was UTC-based before it, when the anchor was).
  const start = new Date(Date.now() - minutesAgo * 60000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(start);
  const v = {};
  for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
  const pad = (n) => String(n).padStart(2, '0');
  const dateString = `${v.year}-${pad(v.month)}-${pad(v.day)}`;
  let h = v.hour % 24;
  const meridiem = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const time = `${h}:${pad(v.minute)} ${meridiem}`;
  return { day: 'Test Day', dateString, time, durationMinutes: 60 };
}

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
    arrivalPin: '1234',
    handshakeVerified: false,
    clockedIn: false,
    clockLog: [],
    subject: 'Mathematics',
    curriculum: 'WAEC',
    classLink: PLACEHOLDER_CLASS_LINK,
    slot: slotMinutesAgo(5),
    ...overrides,
  });
  ids[key] = record.id;
  return record;
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, name, role] of [
    [PARENT, 'Pat Parent', 'Parent'],
    [PARENT2, 'Paul Parent', 'Parent'],
    [TEACHER, 'Ada Teacher', 'Teacher'],
    [TEACHER2, 'Bola Teacher', 'Teacher'],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role, status: 'active' });
  }
  await db.insert('wallets', { uid: PARENT, balance: 1111, escrow: COST * 10 });
  await db.insert('wallets', { uid: PARENT2, balance: 0, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER, balance: 2222, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER2, balance: 0, escrow: 0 });

  await seedSession('flow', {});
  await seedSession('noRequest', {});
  await seedSession('declineFlow', {});
  await seedSession('pinParity', {});
  await seedSession('unconfirmed', { status: 'Pending Confirmation' });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

/* ---------------- unit: helpers ---------------- */

test('unit: a start confirmation is pending only while open and unclocked', () => {
  assert.equal(hasPendingStartConfirmation({ startConfirmationRequest: { status: 'Pending' } }), true);
  assert.equal(hasPendingStartConfirmation({ startConfirmationRequest: { status: 'Pending' }, handshakeVerified: true }), false);
  assert.equal(hasPendingStartConfirmation({ startConfirmationRequest: { status: 'Pending' }, clockedIn: true }), false);
  assert.equal(hasPendingStartConfirmation({ startConfirmationRequest: { status: 'Declined' } }), false);
  assert.equal(hasPendingStartConfirmation({ startConfirmationRequest: { status: 'Confirmed' } }), false);
  assert.equal(hasPendingStartConfirmation({}), false);
  assert.equal(hasPendingStartConfirmation(null), false);
});

test('unit: copy adapts to the lesson mode the record honestly shows', () => {
  const arrival = startConfirmationCopy({ classLink: PLACEHOLDER_CLASS_LINK });
  assert.equal(arrival.mode, 'arrival');
  assert.match(arrival.teacherAction, /I'm Here/);
  assert.match(arrival.parentHeadline, /is here/);

  const online = startConfirmationCopy({ classLink: 'https://meet.google.com/abc-defg-hij' });
  assert.equal(online.mode, 'online');
  assert.match(online.teacherAction, /Start Lesson/);
  assert.match(online.parentHeadline, /ready to start/);
  assert.equal(online.parentConfirm, 'Confirm Lesson Start');
  assert.equal(arrival.parentConfirm, 'Confirm Lesson Start');
});

test('unit: the parent bird\'s-eye counts a pending start confirmation as waiting on the parent', () => {
  const money = (v) => `NGN${v}`;
  const pending = {
    id: 's-pending-start', studentName: 'Kid', teacherName: 'Ada Teacher', status: 'Scheduled',
    slot: { day: 'Sat, Dec 5, 2026', time: '11:00 AM' },
    startConfirmationRequest: { status: 'Pending' }
  };
  const cards = parentBirdsEye({ sessions: [pending], students: [{}], walletBalance: 100, escrowBalance: 0, currentUserUid: PARENT, formatMoney: money });
  const actions = cards.find(c => c.id === 'actions');
  assert.equal(actions.headline, '1');
  assert.equal(actions.highlight, true);
  assert.match(actions.detail, /1 lesson start to confirm/);

  const settled = { ...pending, id: 's-settled', startConfirmationRequest: { status: 'Confirmed' }, handshakeVerified: true };
  const cards2 = parentBirdsEye({ sessions: [settled], students: [{}], walletBalance: 100, escrowBalance: 0, currentUserUid: PARENT, formatMoney: money });
  assert.equal(cards2.find(c => c.id === 'actions').headline, '0');
});

/* ---------------- server: request guards ---------------- */

test('request: only the session\'s own teacher can request, and only for a confirmed booking', async () => {
  const asParent = await api('POST', `/api/sessions/${ids.flow}/handshake/request`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(asParent.status, 403, asParent.text);
  const asOtherTeacher = await api('POST', `/api/sessions/${ids.flow}/handshake/request`, { token: tokenFor(TEACHER2, 'Teacher') });
  assert.equal(asOtherTeacher.status, 403, asOtherTeacher.text);
  const unconfirmed = await api('POST', `/api/sessions/${ids.unconfirmed}/handshake/request`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(unconfirmed.status, 400, unconfirmed.text);
  const missing = await api('POST', `/api/sessions/nope/handshake/request`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(missing.status, 404, missing.text);
  assert.equal(sessionOf(ids.flow).startConfirmationRequest, undefined, 'refused requests recorded nothing');
});

/* ---------------- server: the happy path ---------------- */

test('request → confirm performs exactly the clock-in a correct PIN performs', async () => {
  const req1 = await api('POST', `/api/sessions/${ids.flow}/handshake/request`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(req1.status, 200, req1.text);
  let s = sessionOf(ids.flow);
  assert.equal(s.startConfirmationRequest.status, 'Pending');
  assert.equal(s.startConfirmationRequest.requestedBy, TEACHER);
  assert.equal(s.handshakeVerified, false, 'requesting alone starts nothing');
  assert.equal(s.clockedIn, false);
  assert.equal(s.status, 'Scheduled');
  assert.equal(clockEvents(s, 'start_confirmation_requested').length, 1);
  assert.equal(notificationsFor(PARENT, 'lesson_start_confirmation_requested').length, 1, 'parent notified in-app');

  // The parent is also emailed, mirroring the other session events.
  let emailRecord = null;
  for (let i = 0; i < 20 && !emailRecord; i++) {
    emailRecord = db.findOne('sentEmails', e => e.to === `${PARENT}@test.local` && e.subject === 'EduVista: Confirm Your Lesson Start');
    if (!emailRecord) await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(emailRecord, 'parent emailed about the confirmation request');

  // Double-tap by the teacher: idempotent, no duplicate notification.
  const req2 = await api('POST', `/api/sessions/${ids.flow}/handshake/request`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(req2.status, 200, req2.text);
  s = sessionOf(ids.flow);
  assert.equal(s.startConfirmationRequest.requestedAt, req1.json.startConfirmationRequest.requestedAt, 'the open request is unchanged');
  assert.equal(notificationsFor(PARENT, 'lesson_start_confirmation_requested').length, 1, 'no duplicate notification');

  // Confirm: wrong parent and the teacher are refused; nothing changes.
  const wrongParent = await api('POST', `/api/sessions/${ids.flow}/handshake/confirm`, { token: tokenFor(PARENT2, 'Parent') });
  assert.equal(wrongParent.status, 403, wrongParent.text);
  const asTeacher = await api('POST', `/api/sessions/${ids.flow}/handshake/confirm`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(asTeacher.status, 403, asTeacher.text);
  assert.equal(sessionOf(ids.flow).handshakeVerified, false, 'refused confirms changed nothing');

  const ok = await api('POST', `/api/sessions/${ids.flow}/handshake/confirm`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(ok.status, 200, ok.text);
  s = sessionOf(ids.flow);
  // The exact state the PIN path sets:
  assert.equal(s.handshakeVerified, true);
  assert.equal(s.clockedIn, true);
  assert.ok(s.clockInTime, 'clock-in time recorded');
  assert.equal(s.status, 'In Progress');
  // The request resolved with its audit fields:
  assert.equal(s.startConfirmationRequest.status, 'Confirmed');
  assert.equal(s.startConfirmationRequest.method, 'parent_button');
  assert.equal(s.startConfirmationRequest.resolvedBy, PARENT);
  assert.ok(s.startConfirmationRequest.resolvedAt);
  // The audit trail records method + actor + the confirm event:
  const clockIns = clockEvents(s, 'handshake_clock_in');
  assert.equal(clockIns.length, 1);
  assert.equal(clockIns[0].method, 'parent_button');
  assert.equal(clockIns[0].actorUid, PARENT);
  assert.ok(clockIns[0].timestamp);
  assert.equal(clockEvents(s, 'start_confirmation_confirmed').length, 1);
  assert.equal(notificationsFor(TEACHER, 'lesson_start_confirmed').length, 1, 'teacher told the lesson started');

  // Double-tap by the parent: still a success, still ONE clock-in.
  const again = await api('POST', `/api/sessions/${ids.flow}/handshake/confirm`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(again.status, 200, again.text);
  assert.equal(clockEvents(sessionOf(ids.flow), 'handshake_clock_in').length, 1, 'no second clock-in recorded');

  // No money moved anywhere in the flow.
  assert.equal(walletOf(PARENT).balance, 1111);
  assert.equal(walletOf(TEACHER).balance, 2222);
});

test('confirm without a request is refused — the teacher must ask first', async () => {
  const res = await api('POST', `/api/sessions/${ids.noRequest}/handshake/confirm`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 400, res.text);
  const s = sessionOf(ids.noRequest);
  assert.equal(s.handshakeVerified, false);
  assert.equal(s.status, 'Scheduled');
});

/* ---------------- server: decline path ---------------- */

test('decline: "hasn\'t arrived" dismisses the request, starts nothing, and the teacher can ask again', async () => {
  const req = await api('POST', `/api/sessions/${ids.declineFlow}/handshake/request`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(req.status, 200, req.text);

  const noReqDecline = await api('POST', `/api/sessions/${ids.noRequest}/handshake/decline`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(noReqDecline.status, 400, noReqDecline.text);
  const wrongParent = await api('POST', `/api/sessions/${ids.declineFlow}/handshake/decline`, { token: tokenFor(PARENT2, 'Parent') });
  assert.equal(wrongParent.status, 403, wrongParent.text);

  const ok = await api('POST', `/api/sessions/${ids.declineFlow}/handshake/decline`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(ok.status, 200, ok.text);
  let s = sessionOf(ids.declineFlow);
  assert.equal(s.handshakeVerified, false, 'a decline never clocks in');
  assert.equal(s.clockedIn, false);
  assert.equal(s.status, 'Scheduled');
  assert.equal(s.startConfirmationRequest.status, 'Declined');
  assert.equal(s.startConfirmationRequest.resolvedBy, PARENT);
  assert.equal(clockEvents(s, 'start_confirmation_declined').length, 1);
  assert.equal(clockEvents(s, 'handshake_clock_in').length, 0);
  assert.equal(notificationsFor(TEACHER, 'lesson_start_declined').length, 1, 'teacher got the plain notice');

  // Repeating the same response is idempotent.
  const again = await api('POST', `/api/sessions/${ids.declineFlow}/handshake/decline`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(again.status, 200, again.text);
  assert.equal(notificationsFor(TEACHER, 'lesson_start_declined').length, 1, 'no duplicate notice');

  // The teacher, once actually there, can request again.
  const reReq = await api('POST', `/api/sessions/${ids.declineFlow}/handshake/request`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(reReq.status, 200, reReq.text);
  s = sessionOf(ids.declineFlow);
  assert.equal(s.startConfirmationRequest.status, 'Pending');
  assert.notEqual(s.startConfirmationRequest.id, req.json.startConfirmationRequest.id, 'a fresh request replaced the declined one');
});

/* ---------------- server: PIN fallback parity ---------------- */

test('pin fallback: unchanged behaviour, and its clock-in is audited as method "pin"', async () => {
  const wrong = await api('POST', `/api/sessions/${ids.pinParity}/handshake/verify`, { token: tokenFor(TEACHER, 'Teacher'), body: { pin: '9999' } });
  assert.equal(wrong.status, 400, wrong.text);
  assert.equal(sessionOf(ids.pinParity).handshakeVerified, false);

  const ok = await api('POST', `/api/sessions/${ids.pinParity}/handshake/verify`, { token: tokenFor(TEACHER, 'Teacher'), body: { pin: '1234' } });
  assert.equal(ok.status, 200, ok.text);
  const s = sessionOf(ids.pinParity);
  assert.equal(s.handshakeVerified, true);
  assert.equal(s.clockedIn, true);
  assert.ok(s.clockInTime);
  assert.equal(s.status, 'In Progress');
  const clockIns = clockEvents(s, 'handshake_clock_in');
  assert.equal(clockIns.length, 1);
  assert.equal(clockIns[0].method, 'pin');
  assert.equal(clockIns[0].actorUid, TEACHER);

  // A clocked-in lesson refuses a confirmation request.
  const lateReq = await api('POST', `/api/sessions/${ids.pinParity}/handshake/request`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(lateReq.status, 400, lateReq.text);
});

/* ---------------- source pins: the three surfaces ---------------- */

test('pins: teacher asks, parent confirms, PIN stays — on every surface', () => {
  const teacher = readFileSync(new URL('../src/components/TeacherDashboard.jsx', import.meta.url), 'utf8');
  const parent = readFileSync(new URL('../src/components/ParentDashboard.jsx', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/components/LessonHome.jsx', import.meta.url), 'utf8');

  // Teacher: the request is the primary action; the PIN is the fallback.
  assert.match(teacher, /handshake\/request/);
  assert.match(teacher, /hasPendingStartConfirmation/);
  assert.match(teacher, /Waiting for Parent to Confirm/);
  assert.match(teacher, /Use PIN Instead/);
  assert.match(teacher, /handshake\/verify/, 'the PIN fallback endpoint is still wired');

  // Parent: the prompt with both responses.
  assert.match(parent, /hasPendingStartConfirmation/);
  assert.match(parent, /handleRespondStartConfirmation/);
  assert.match(parent, /Tutor Hasn't Arrived/);
  assert.match(parent, /startConfirmationCopy\(session\)\.parentConfirm/);

  // Lesson home: same flow for both roles.
  assert.match(home, /handleConfirmStart/);
  assert.match(home, /handleDeclineStart/);
  assert.match(home, /handleRequestStart/);
  assert.match(home, /handshake\/verify/, 'lesson home keeps the PIN fallback');
});
