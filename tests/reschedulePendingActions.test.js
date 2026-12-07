// Reschedule pending actions (Emmanuel, 4 Dec 2026, 17:52 + 18:03):
// a booking with a pending reschedule showed the teacher only the raw
// status string "✓ RESCHEDULE_PENDING" on the classroom card — no
// proposed time, no explanation, no action — while the dashboard's
// summary surfaces (the "0 PENDING CONFIRM" header and the bird's-eye
// band) counted nothing waiting. This build:
//   • gives the teacher's classroom card a pending panel — proposed
//     vs current slot, Accept New Time / Decline wired to the existing
//     respond endpoint, errors surfaced like the booking-respond ones;
//   • gives the proposer a way back: POST /reschedule/cancel
//     (proposer-only) restores the exact pre-proposal status, and the
//     parent card mirrors the state ("waiting for your tutor to
//     respond" + Cancel Request);
//   • refuses a second proposal while one is open (it used to silently
//     overwrite the proposal the other side was deciding on);
//   • humanises the status everywhere it renders (no raw enum, no
//     misleading ✓ on a pending state);
//   • counts the booking in the teacher band's "Needs your response"
//     card and in the teacher dashboard's escrow/session tallies —
//     both used to drop a Reschedule_Pending session entirely, so a
//     paid ₦10 booking read ₦0 in escrow while its proposal waited;
//   • and the escrow figure itself is the GROSS amount locked (18:07
//     escalation): the same ₦ the parent's wallet.escrow and the
//     admin Money total carry — upcoming paid bookings plus delivered
//     lessons awaiting release, with a count of holds alongside.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'reschedule-pending-actions-test-secret';
process.env.DB_ENCRYPTION_KEY = 'reschedule-pending-actions-test-key';
process.env.CRON_SECRET = 'reschedule-pending-actions-cron';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { teacherBirdsEye } = await import('../src/utils/dashboardSummary.js');

/* ---------------- teacher card: panel, actions, human status -------- */

const teacherDash = readSrc('src/components/TeacherDashboard.jsx');

test('teacher dashboard: reschedule respond + cancel handlers call the real endpoints and surface errors', () => {
  const respondStart = teacherDash.indexOf('const handleRescheduleRespond = async');
  assert.notEqual(respondStart, -1, 'handleRescheduleRespond must exist');
  const respondBody = teacherDash.slice(respondStart, teacherDash.indexOf('const handleRescheduleCancel', respondStart));
  assert.match(respondBody, /\/reschedule\/respond/);
  assert.match(respondBody, /alert\(data\.error \|\|/);
  // Refresh happens only in the ok branch (the booking-respond pattern).
  const okAt = respondBody.indexOf('if (response.ok) {');
  const elseAt = respondBody.indexOf('} else {');
  const fetchAt = respondBody.indexOf('fetchData();');
  assert.ok(okAt !== -1 && elseAt !== -1 && fetchAt > okAt && fetchAt < elseAt,
    'fetchData must sit inside the ok branch, before the else');

  const cancelStart = teacherDash.indexOf('const handleRescheduleCancel = async');
  assert.notEqual(cancelStart, -1, 'handleRescheduleCancel must exist');
  const cancelBody = teacherDash.slice(cancelStart, teacherDash.indexOf('const toggleSubject', cancelStart));
  assert.match(cancelBody, /\/reschedule\/cancel/);
  assert.match(cancelBody, /alert\(data\.error \|\|/);
});

test('teacher card: the pending panel shows the proposal and both actions', () => {
  assert.match(teacherDash, /proposed a new time/);
  assert.match(teacherDash, /rescheduleRequest\.proposedSlot\?\.day/);
  assert.match(teacherDash, /\(currently \{session\.slot\.day\} at \{session\.slot\.time\}\)/);
  assert.match(teacherDash, /onClick=\{\(\) => handleRescheduleRespond\(session\.id, 'Accept'\)\}/);
  assert.match(teacherDash, /onClick=\{\(\) => handleRescheduleRespond\(session\.id, 'Decline'\)\}/);
  assert.match(teacherDash, /Accept New Time/);
  // The teacher's own proposal offers withdrawal, not self-answering.
  assert.match(teacherDash, /You proposed a new time/);
  assert.match(teacherDash, /onClick=\{\(\) => handleRescheduleCancel\(session\.id\)\}/);
  assert.match(teacherDash, /Cancel Request/);
});

test('teacher card: no raw enum and no misleading ✓ on the pending status line', () => {
  // Re-pinned 7 Dec 2026 (CI-green fix): this test originally pinned
  // the inline ternary in TeacherDashboard.jsx. Commit 48e2ead
  // (Emmanuel, 5 Dec 2026) deliberately factored the status pill into
  // the shared sessionStatusPillLabel helper (utils/lessonHome) so
  // the teacher card and LessonTimer render one derivation; the
  // dashboard now renders {sessionStatusPillLabel(session)}. The
  // rule itself is unchanged and is pinned where it now lives: the
  // Reschedule_Pending branch returns '⏳ Reschedule pending' BEFORE
  // the `✓ ${session.status}` fallback, so a pending lesson never
  // gets a ✓ and never shows the raw enum.
  const lessonHome = readSrc('src/utils/lessonHome.js');
  assert.match(teacherDash, /sessionStatusPillLabel\(session\)/);
  assert.match(lessonHome, /session\.status === 'Reschedule_Pending'\) return '⏳ Reschedule pending'/);
  assert.ok(
    lessonHome.indexOf("'⏳ Reschedule pending'") < lessonHome.indexOf('✓ ${session.status}'),
    'the pending branch must precede the ✓ fallback so a pending lesson never gets a ✓'
  );
  assert.doesNotMatch(teacherDash, /✓ \{session\.status\}/);
  assert.doesNotMatch(teacherDash, /RESCHEDULE_PENDING/);
});

/* ---------------- parent mirror + human labels ---------------------- */

const parentDash = readSrc('src/components/ParentDashboard.jsx');

test('parent card: the proposer sees the waiting state and can withdraw', () => {
  assert.match(parentDash, /You proposed moving to:/);
  assert.match(parentDash, /waiting for your tutor to respond/);
  assert.match(parentDash, /onClick=\{\(\) => handleCancelReschedule\(session\.id\)\}/);
  assert.match(parentDash, /Cancel Request/);
  const cancelStart = parentDash.indexOf('const handleCancelReschedule = async');
  assert.notEqual(cancelStart, -1, 'handleCancelReschedule must exist');
  const cancelBody = parentDash.slice(cancelStart, parentDash.indexOf('const openReviewForSession', cancelStart));
  assert.match(cancelBody, /\/reschedule\/cancel/);
  assert.match(cancelBody, /fetchDashboard\(\);/);
});

test('parent + student surfaces render the pending state in human words', () => {
  assert.match(parentDash, /session\.status === 'Reschedule_Pending' \? 'Reschedule Pending' : session\.status/);
  assert.doesNotMatch(parentDash, /RESCHEDULE_PENDING/);
  const portal = readSrc('src/components/StudentPortal.jsx');
  assert.match(portal, /s\.status === 'Reschedule_Pending'/);
  assert.match(portal, /'Reschedule requested'/);
});

/* ---------------- bird's-eye band: reschedules count ---------------- */

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0); // Thu 4 Dec 2026, midday UTC
const money = (v) => `NGN${v}`;
const SLOT = { day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time: '11:00 AM', durationMinutes: 60 };

function awaitingSession(proposedBy) {
  return {
    id: 's-await', teacherId: 't1', studentName: 'Tunde', status: 'Reschedule_Pending',
    slot: SLOT, cost: 1000,
    rescheduleRequest: {
      status: 'Pending_Approval', proposedBy,
      proposedSlot: { day: 'Thu, Dec 10, 2026', dateString: '2026-12-10', time: '10:00 AM' }
    }
  };
}

test('band: a confirmed booking with a reschedule awaiting the teacher counts as needing a response', () => {
  const cards = teacherBirdsEye({
    bookingRequests: [],
    activeSessions: [awaitingSession('parent-1')],
    nowMs: NOW,
    formatMoney: money
  });
  const card = cards.find(c => c.id === 'requests');
  assert.equal(card.label, 'Needs your response');
  assert.equal(card.headline, '1');
  assert.equal(card.detail, '1 reschedule · 0 new requests');
  assert.equal(card.highlight, true);
  // The tap lands on the classrooms section, where the panel lives.
  assert.deepEqual(card.target, { kind: 'scroll', anchor: 'teacher-active-classrooms' });
});

test('band: the teacher’s own proposal and resolved proposals do not count', () => {
  const own = teacherBirdsEye({
    bookingRequests: [],
    activeSessions: [awaitingSession('t1')], // proposedBy === the session's teacher
    nowMs: NOW,
    formatMoney: money
  });
  const ownCard = own.find(c => c.id === 'requests');
  assert.equal(ownCard.headline, '0');
  assert.equal(ownCard.detail, 'All caught up');
  assert.equal(ownCard.highlight, false);

  const resolved = awaitingSession('parent-1');
  resolved.rescheduleRequest = { ...resolved.rescheduleRequest, status: 'Accepted' };
  resolved.status = 'Scheduled';
  const plain = { id: 's-plain', teacherId: 't1', studentName: 'Ada', status: 'Scheduled', slot: SLOT, cost: 1000 };
  const cards = teacherBirdsEye({
    bookingRequests: [],
    activeSessions: [resolved, plain],
    nowMs: NOW,
    formatMoney: money
  });
  assert.equal(cards.find(c => c.id === 'requests').headline, '0');
});

test('band: new requests and reschedules combine with an honest breakdown', () => {
  const cards = teacherBirdsEye({
    bookingRequests: [{ id: 'r1' }, { id: 'r2' }],
    activeSessions: [awaitingSession('parent-1')],
    nowMs: NOW,
    formatMoney: money
  });
  const card = cards.find(c => c.id === 'requests');
  assert.equal(card.headline, '3');
  assert.equal(card.detail, '1 reschedule · 2 new requests');
  assert.deepEqual(card.target, { kind: 'scroll', anchor: 'teacher-active-classrooms' });

  const requestsOnly = teacherBirdsEye({
    bookingRequests: [{ id: 'r1' }],
    activeSessions: [],
    nowMs: NOW,
    formatMoney: money
  });
  const onlyCard = requestsOnly.find(c => c.id === 'requests');
  assert.equal(onlyCard.headline, '1');
  assert.equal(onlyCard.detail, '0 reschedules · 1 new request');
  assert.deepEqual(onlyCard.target, { kind: 'scroll', anchor: 'teacher-booking-requests' });
});

/* ---------------- endpoints: withdraw, guard, escrow ---------------- */

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const SECRET = process.env.JWT_SECRET;
const RUN = `rpa${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const PARENT = `${RUN}_parent`;
const TEACHER_UID = `${RUN}_teacher`;
const SLOT_A = { day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time: '11:00 AM', durationMinutes: 60 };

let server;
let base;
let sessionA;
let sessionB;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, json };
};
const propose = (sessionId) => api('POST', `/api/sessions/${sessionId}/reschedule/request`, {
  token: tokenFor(PARENT, 'Parent'),
  body: { proposedSlot: { day: 'Wednesday, Nov 26', time: '4:00 PM - 5:00 PM WAT' }, reason: 'Family schedule clash' },
});

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  await db.insert('users', { uid: TEACHER_UID, email: `${TEACHER_UID}@test.local`, displayName: 'Tess Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_UID, name: 'Tess Teacher', timezone: 'Africa/Lagos' });

  const a = await db.insert('sessions', {
    teacherId: TEACHER_UID, teacherName: 'Tess Teacher', parentId: PARENT, studentName: 'Tunde',
    slot: SLOT_A, durationMinutes: 60, timezone: 'Africa/Lagos', status: 'Scheduled', cost: 1000,
  });
  sessionA = a.id;
  const b = await db.insert('sessions', {
    teacherId: TEACHER_UID, teacherName: 'Tess Teacher', parentId: PARENT, studentName: 'Tunde',
    slot: SLOT_A, durationMinutes: 60, timezone: 'Africa/Lagos', status: 'Pending Confirmation', cost: 2000,
  });
  sessionB = b.id;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('endpoint: while a proposal waits, the booking still counts in the teacher’s escrow + session tallies', async () => {
  const proposal = await propose(sessionA);
  assert.equal(proposal.status, 200);
  const stored = db.findOne('sessions', s => s.id === sessionA);
  assert.equal(stored.status, 'Reschedule_Pending');
  assert.equal(stored.rescheduleRequest.previousStatus, 'Scheduled');

  const dash = await api('GET', `/api/teachers/dashboard/${TEACHER_UID}`, { token: tokenFor(TEACHER_UID, 'Teacher') });
  assert.equal(dash.status, 200);
  // Escrow is the GROSS amount locked — A ₦10 + B ₦20 (Pending
  // Confirmation) = ₦30 held, 2 holds. (Net-of-commission understated
  // every hold: the 85/15 split happens at release, not while the
  // money waits.) A must not vanish for having an open reschedule.
  assert.equal(dash.json.escrowBalance, 1000 + 2000);
  assert.equal(dash.json.escrowCount, 2);
  assert.equal(dash.json.sessionsCount, 2);
});

test('endpoint: a second proposal cannot silently overwrite the waiting one', async () => {
  const again = await propose(sessionA);
  assert.equal(again.status, 400);
  assert.match(again.json.error, /already waiting for a response/);
  const stored = db.findOne('sessions', s => s.id === sessionA);
  assert.equal(stored.rescheduleRequest.reason, 'Family schedule clash');
});

test('endpoint: only the proposer can withdraw — and withdrawal restores the exact prior status', async () => {
  const byTeacher = await api('POST', `/api/sessions/${sessionA}/reschedule/cancel`, {
    token: tokenFor(TEACHER_UID, 'Teacher'), body: {},
  });
  assert.equal(byTeacher.status, 403);

  const byParent = await api('POST', `/api/sessions/${sessionA}/reschedule/cancel`, {
    token: tokenFor(PARENT, 'Parent'), body: {},
  });
  assert.equal(byParent.status, 200);

  const stored = db.findOne('sessions', s => s.id === sessionA);
  assert.equal(stored.status, 'Scheduled');
  assert.equal(stored.rescheduleRequest.status, 'Cancelled');
  assert.equal(stored.rescheduleHistory.length, 1);
  assert.equal(stored.rescheduleHistory[0].status, 'Cancelled');

  // Nothing pending any more: respond and a second cancel both refuse.
  const respond = await api('POST', `/api/sessions/${sessionA}/reschedule/respond`, {
    token: tokenFor(TEACHER_UID, 'Teacher'), body: { action: 'Accept' },
  });
  assert.equal(respond.status, 400);
  const cancelAgain = await api('POST', `/api/sessions/${sessionA}/reschedule/cancel`, {
    token: tokenFor(PARENT, 'Parent'), body: {},
  });
  assert.equal(cancelAgain.status, 400);
});

test('endpoint: withdrawing a proposal made before confirmation does not confirm the booking', async () => {
  const proposal = await propose(sessionB);
  assert.equal(proposal.status, 200);
  const cancel = await api('POST', `/api/sessions/${sessionB}/reschedule/cancel`, {
    token: tokenFor(PARENT, 'Parent'), body: {},
  });
  assert.equal(cancel.status, 200);
  const stored = db.findOne('sessions', s => s.id === sessionB);
  assert.equal(stored.status, 'Pending Confirmation');
});

test('endpoint: cancel requires auth', async () => {
  const res = await api('POST', `/api/sessions/${sessionA}/reschedule/cancel`, { body: {} });
  assert.equal(res.status, 401);
});

/* ------------- escrow: gross holds, count, and release ------------- */

test('escrow: confirmed + awaiting-release holds count gross; sign-off release moves the money out', async () => {
  // Ledger truth for the seeds below: the parent's wallet escrow holds
  // C (₦30, taught, awaiting sign-off) + D (₦5, completed, awaiting
  // release). E was already released, so nothing of it is held.
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: 3500 });
  await db.insert('wallets', { uid: TEACHER_UID, balance: 0, escrow: 0 });

  // A slot 35 minutes in the past, expressed on the Africa/Lagos
  // wall clock — the frame slotIntervalMs reads since the 4 Dec 2026
  // time-anchor fix (UTC-based before it, when the anchor was).
  const start = new Date(Date.now() - 35 * 60000);
  const lagosParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(start);
  const lv = {};
  for (const p of lagosParts) if (p.type !== 'literal') lv[p.type] = Number(p.value);
  const pad = (n) => String(n).padStart(2, '0');
  let h = lv.hour % 24;
  const meridiem = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const pastSlot = {
    day: 'Test Day', dateString: `${lv.year}-${pad(lv.month)}-${pad(lv.day)}`,
    time: `${h}:${pad(lv.minute)} ${meridiem}`, durationMinutes: 60,
  };
  const baseSeed = {
    teacherId: TEACHER_UID, teacherName: 'Tess Teacher', parentId: PARENT, studentName: 'Tunde',
    studentId: `${RUN}_student`, slot: SLOT_A, durationMinutes: 60, timezone: 'Africa/Lagos',
    fundingSource: 'wallet', arrivalPin: '1234', handshakeVerified: false, clockedIn: false, clockLog: [],
  };
  const c = await db.insert('sessions', {
    ...baseSeed, slot: pastSlot, status: 'Scheduled', cost: 3000,
    lessonEnded: true, endedAt: new Date().toISOString(),
  });
  await db.insert('sessions', { ...baseSeed, status: 'Completed', cost: 500, escrowReleased: false });
  await db.insert('sessions', { ...baseSeed, status: 'Completed', cost: 700, escrowReleased: true });

  const dash = () => api('GET', `/api/teachers/dashboard/${TEACHER_UID}`, { token: tokenFor(TEACHER_UID, 'Teacher') });

  const before = await dash();
  assert.equal(before.status, 200);
  // A ₦10 + B ₦20 (upcoming) + C ₦30 (taught, awaiting sign-off)
  // + D ₦5 (completed, awaiting release) = ₦65 across 4 holds;
  // E contributes nothing — its escrow already left.
  assert.equal(before.json.escrowBalance, 6500);
  assert.equal(before.json.escrowCount, 4);

  const signoff = await api('POST', `/api/sessions/${c.id}/departure/signoff`, {
    token: tokenFor(PARENT, 'Parent'), body: { rating: 5, feedback: 'Great lesson' },
  });
  assert.equal(signoff.status, 200, JSON.stringify(signoff.json));

  const after = await dash();
  // C's ₦30 left escrow; the teacher's settled balance gained the
  // 85% share (₦25.50) exactly once — escrow never double-counts
  // against earned/paid figures.
  assert.equal(after.json.escrowBalance, 3500);
  assert.equal(after.json.escrowCount, 3);
  assert.equal(after.json.walletBalance, 2550);
  const parentWallet = db.findOne('wallets', w => w.uid === PARENT);
  assert.equal(parentWallet.escrow, 500, 'only D remains locked in the parent wallet');
});

test('surfaces: the escrow count renders on the teacher card and in the band detail', () => {
  assert.match(teacherDash, /escrowCount: data\.escrowCount \|\| 0/);
  assert.match(teacherDash, /`\$\{wallet\.escrowCount\} in escrow`/);
  const summarySrc = readSrc('src/utils/dashboardSummary.js');
  assert.match(summarySrc, /wallet\.escrowCount/);
  assert.match(summarySrc, /in escrow \(pending release\)/);

  const cards = teacherBirdsEye({
    bookingRequests: [], activeSessions: [],
    wallet: { balance: 0, escrow: 1000, escrowCount: 1 },
    formatMoney: (v) => `₦${v / 100}`,
  });
  const money = cards.find(c => c.id === 'money');
  assert.equal(money.detail, '₦10 in escrow (pending release) · 1 booking held');
});
