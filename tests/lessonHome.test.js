// Lesson Home tests (Phase 2 of the pain-point programme, 3 Dec 2026):
//  - the lesson home is a VIEW over the existing session record: its
//    state derivation, participant-only access rule, class-link honesty
//    (the platform placeholder is NOT a joinable link) and report
//    honesty (auto-created placeholders are not the teacher's words)
//    live in src/utils/lessonHome.js and are unit-tested here;
//  - the endpoints the lesson home drives (link, handshake/verify,
//    departure/signoff, end) admit ONLY the session's participants —
//    verified against the real Express app, same harness as
//    tests/lessonEndTimer.test.js;
//  - both dashboards mount the lesson home (source pins).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'lesson-home-test-secret-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.DB_ENCRYPTION_KEY = 'lesson-home-test-key';
process.env.CRON_SECRET = 'lesson-home-cron-secret';

const { db } = await import('../server/db.js');
const { lessonHomeRole, deriveLessonState, hasUsableClassLink, hasRealCommBookEntry, PLACEHOLDER_CLASS_LINK } = await import('../src/utils/lessonHome.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `lh${Date.now().toString(36)}`;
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
const COST = 500000; // ₦5,000 in kobo
const PAYOUT = 425000; // 85% after the default 15% commission

const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionOf = (id) => db.findOne('sessions', s => s.id === id);

// Slots are expressed the way real bookings store them: the
// Africa/Lagos wall clock of the target instant — the frame
// slotIntervalMs / slotStartMs read since the 4 Dec 2026 time-anchor
// fix (this formatter was UTC-based before it, when the anchor was).
function lagosParts(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const v = {};
  for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
  return v;
}
const pad2 = (n) => String(n).padStart(2, '0');
function slotMinutesAgo(minutesAgo) {
  const start = new Date(Date.now() - minutesAgo * 60000);
  const v = lagosParts(start);
  const dateString = `${v.year}-${pad2(v.month)}-${pad2(v.day)}`;
  let h = v.hour % 24;
  const meridiem = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const time = `${h}:${pad2(v.minute)} ${meridiem}`;
  return { day: 'Test Day', dateString, time, durationMinutes: 60 };
}
function slotInFuture(daysAhead) {
  const start = new Date(Date.now() + daysAhead * 24 * 3600000);
  const v = lagosParts(start);
  return { day: 'Test Day', dateString: `${v.year}-${pad2(v.month)}-${pad2(v.day)}`, time: '9:00 AM', durationMinutes: 60 };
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
    slot: slotMinutesAgo(10),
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
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: COST * 10 });
  await db.insert('wallets', { uid: PARENT2, balance: 0, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER2, balance: 0, escrow: 0 });

  await seedSession('linkTarget', {});
  await seedSession('pinTarget', {});
  await seedSession('signoffTarget', { status: 'In Progress', handshakeVerified: true, clockedIn: true, clockInTime: new Date(Date.now() - 30 * 60000).toISOString() });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: access ----------
test('unit: only the two participants get a lesson-home role', () => {
  const s = { parentId: 'p1', teacherId: 't1' };
  assert.equal(lessonHomeRole(s, 'p1'), 'Parent');
  assert.equal(lessonHomeRole(s, 't1'), 'Teacher');
  assert.equal(lessonHomeRole(s, 'someone-else'), null);
  assert.equal(lessonHomeRole(s, null), null);
  assert.equal(lessonHomeRole(null, 'p1'), null);
});

// ---------- unit: class-link honesty ----------
test('unit: the platform placeholder is not a usable lesson link', () => {
  assert.equal(hasUsableClassLink({ classLink: PLACEHOLDER_CLASS_LINK }), false);
  assert.equal(hasUsableClassLink({ classLink: '' }), false);
  assert.equal(hasUsableClassLink({ classLink: null }), false);
  assert.equal(hasUsableClassLink({}), false);
  assert.equal(hasUsableClassLink({ classLink: 'not a url' }), false);
  assert.equal(hasUsableClassLink({ classLink: 'https://meet.google.com/abc-defg-hij' }), true);
  assert.equal(hasUsableClassLink({ classLink: ' https://zoom.us/j/123456 ' }), true);
});

// ---------- unit: report honesty ----------
test('unit: placeholder Communication Book entries are not real reports', () => {
  assert.equal(hasRealCommBookEntry({}), false);
  assert.equal(hasRealCommBookEntry({ communicationBook: { isPlaceholder: true, classSummary: '' } }), false);
  assert.equal(hasRealCommBookEntry({ communicationBook: { classSummary: 'Class completed successfully. Good participation and curriculum focus.' } }), false);
  assert.equal(hasRealCommBookEntry({ communicationBook: { classSummary: 'Covered quadratic equations.' } }), true);
  assert.equal(hasRealCommBookEntry({ communicationBook: { classSummary: '', homework: 'Page 42, Q1-5' } }), true);
});

// ---------- unit: state derivation ----------
test('unit: lesson state derivation is honest across the lifecycle', () => {
  const now = Date.now();
  assert.equal(deriveLessonState({ status: 'Completed', slot: slotMinutesAgo(120) }, now).key, 'completed');
  assert.equal(deriveLessonState({ status: 'Pending Confirmation', slot: slotMinutesAgo(10) }, now).key, 'pending_confirmation');
  assert.equal(deriveLessonState({ status: 'Disputed', slot: slotMinutesAgo(10) }, now).key, 'disputed');
  assert.equal(deriveLessonState({ status: 'Rejected', slot: slotMinutesAgo(10) }, now).key, 'closed');
  assert.equal(deriveLessonState({ status: 'Reschedule_Pending', slot: slotMinutesAgo(10) }, now).key, 'reschedule_pending');
  // Confirmed, start still ahead → upcoming.
  assert.equal(deriveLessonState({ status: 'Scheduled', slot: slotInFuture(1) }, now).key, 'upcoming');
  // Start reached, no clock-in → awaiting arrival.
  assert.equal(deriveLessonState({ status: 'Scheduled', slot: slotMinutesAgo(10) }, now).key, 'awaiting_arrival');
  // Clocked in and inside the hour → in progress.
  assert.equal(deriveLessonState({ status: 'In Progress', clockedIn: true, handshakeVerified: true, slot: slotMinutesAgo(20) }, now).key, 'in_progress');
  // Ended early → awaiting sign-off, whatever the stored status says.
  assert.equal(deriveLessonState({ status: 'Scheduled', lessonEnded: true, slot: slotMinutesAgo(30) }, now).key, 'ended_awaiting_signoff');
  // Never clocked in and the hour fully passed → awaiting sign-off, not "upcoming".
  assert.equal(deriveLessonState({ status: 'Scheduled', slot: slotMinutesAgo(90) }, now).key, 'ended_awaiting_signoff');
  // Clocked in but the hour fully passed → also awaiting sign-off.
  assert.equal(deriveLessonState({ status: 'In Progress', clockedIn: true, slot: slotMinutesAgo(90) }, now).key, 'ended_awaiting_signoff');
});

// ---------- server: link update access ----------
test('link: only the session\u2019s own teacher can set the lesson link', async () => {
  const asOtherTeacher = await api('POST', '/api/sessions/link', { token: tokenFor(TEACHER2, 'Teacher'), body: { sessionId: ids.linkTarget, classLink: 'https://meet.google.com/evil' } });
  assert.equal(asOtherTeacher.status, 403, asOtherTeacher.text);
  const asParent = await api('POST', '/api/sessions/link', { token: tokenFor(PARENT, 'Parent'), body: { sessionId: ids.linkTarget, classLink: 'https://meet.google.com/evil' } });
  assert.equal(asParent.status, 403, asParent.text);
  assert.equal(sessionOf(ids.linkTarget).classLink, PLACEHOLDER_CLASS_LINK, 'refused writes changed nothing');

  const asOwner = await api('POST', '/api/sessions/link', { token: tokenFor(TEACHER, 'Teacher'), body: { sessionId: ids.linkTarget, classLink: 'https://meet.google.com/real-lesson' } });
  assert.equal(asOwner.status, 200, asOwner.text);
  assert.equal(sessionOf(ids.linkTarget).classLink, 'https://meet.google.com/real-lesson');
  assert.equal(hasUsableClassLink(sessionOf(ids.linkTarget)), true);

  const missing = await api('POST', '/api/sessions/link', { token: tokenFor(TEACHER, 'Teacher'), body: { sessionId: ids.linkTarget } });
  assert.equal(missing.status, 400, missing.text);
});

// ---------- server: arrival PIN access ----------
test('pin: only the assigned teacher can verify arrival, and only with the parent\u2019s PIN', async () => {
  const asParent = await api('POST', `/api/sessions/${ids.pinTarget}/handshake/verify`, { token: tokenFor(PARENT, 'Parent'), body: { pin: '1234' } });
  assert.equal(asParent.status, 403, asParent.text);
  const asOtherTeacher = await api('POST', `/api/sessions/${ids.pinTarget}/handshake/verify`, { token: tokenFor(TEACHER2, 'Teacher'), body: { pin: '1234' } });
  assert.equal(asOtherTeacher.status, 403, asOtherTeacher.text);
  const wrongPin = await api('POST', `/api/sessions/${ids.pinTarget}/handshake/verify`, { token: tokenFor(TEACHER, 'Teacher'), body: { pin: '9999' } });
  assert.equal(wrongPin.status, 400, wrongPin.text);
  assert.equal(sessionOf(ids.pinTarget).handshakeVerified, false);

  const ok = await api('POST', `/api/sessions/${ids.pinTarget}/handshake/verify`, { token: tokenFor(TEACHER, 'Teacher'), body: { pin: '1234' } });
  assert.equal(ok.status, 200, ok.text);
  const after = sessionOf(ids.pinTarget);
  assert.equal(after.handshakeVerified, true);
  assert.equal(after.status, 'In Progress');
  assert.equal(deriveLessonState(after).key, 'in_progress');
});

// ---------- server: sign-off access + exactly-once escrow ----------
test('signoff: only the booking parent can sign off, and escrow releases exactly once', async () => {
  const asTeacher = await api('POST', `/api/sessions/${ids.signoffTarget}/departure/signoff`, { token: tokenFor(TEACHER, 'Teacher'), body: { rating: 5 } });
  assert.equal(asTeacher.status, 403, asTeacher.text);
  const asOtherParent = await api('POST', `/api/sessions/${ids.signoffTarget}/departure/signoff`, { token: tokenFor(PARENT2, 'Parent'), body: { rating: 5 } });
  assert.equal(asOtherParent.status, 403, asOtherParent.text);
  assert.equal(walletOf(TEACHER).balance, 0, 'refused sign-offs paid nothing');

  const ok = await api('POST', `/api/sessions/${ids.signoffTarget}/departure/signoff`, { token: tokenFor(PARENT, 'Parent'), body: { rating: 5, feedback: 'Great lesson' } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(sessionOf(ids.signoffTarget).status, 'Completed');
  assert.equal(walletOf(TEACHER).balance, PAYOUT, 'teacher credited 85% once');

  const again = await api('POST', `/api/sessions/${ids.signoffTarget}/departure/signoff`, { token: tokenFor(PARENT, 'Parent'), body: { rating: 5 } });
  assert.equal(again.status, 200, again.text);
  assert.equal(walletOf(TEACHER).balance, PAYOUT, 'repeat sign-off credited nothing more');
});

// ---------- source pins: both dashboards mount the lesson home ----------
test('pins: lesson home is mounted by both dashboards and carries the Recordly link', () => {
  const parent = readFileSync(new URL('../src/components/ParentDashboard.jsx', import.meta.url), 'utf8');
  const teacher = readFileSync(new URL('../src/components/TeacherDashboard.jsx', import.meta.url), 'utf8');
  const home = readFileSync(new URL('../src/components/LessonHome.jsx', import.meta.url), 'utf8');
  assert.match(parent, /import LessonHome from '\.\/LessonHome'/);
  assert.match(teacher, /import LessonHome from '\.\/LessonHome'/);
  assert.match(parent, /<LessonHome/);
  assert.match(teacher, /<LessonHome/);
  assert.match(parent, /Lesson Home/);
  assert.match(teacher, /Lesson Home/);
  assert.match(home, /deriveLessonState/);
  assert.match(home, /lessonHomeRole/);
  assert.match(home, /https:\/\/recordly\.site/);
  assert.match(home, /Record an intro or lesson recap \(free tool\)/);
  // The lesson home must never present the placeholder as a join link:
  // the join button is gated on the usable-link check.
  assert.match(home, /hasUsableClassLink/);
});
