// Teacher no-show flow (Emmanuel, 4 Dec 2026): a teacher who simply
// never appears used to leave the parent with no report path, the
// escrow locked until an admin intervened, and no mark on the
// teacher's record. Now: once the lesson's platform start
// (slotIntervalMs) + a 20-minute grace has passed with no clock-in by
// either method, the parent reports from the session card → the
// session closes as 'No Show' → the escrow hold returns to the
// parent's wallet IN FULL (no commission, exactly once) → a strike
// lands on the teacher's record → at 2 strikes new bookings pause
// until an admin reinstates (pause only, never the history).
// Verified against the real Express app, same harness as
// tests/confirmButtonClockIn.test.js, plus unit pins for the pure
// rules (server/lib/noShow.js, src/utils/lessonHome.js) and source
// pins for the surfaces and the homepage FAQ.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'no-show-test-secret-0123456789abcdef0123456789abcdef0123456789abcdef0123456789ab';
process.env.DB_ENCRYPTION_KEY = 'no-show-test-key';
process.env.CRON_SECRET = 'no-show-cron-secret';

const { db } = await import('../server/db.js');
const { teacherNoShowEligibility, computeNoShowSummary, NO_SHOW_GRACE_MS } = await import('../server/lib/noShow.js');
const { teacherNoShowState } = await import('../src/utils/lessonHome.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { runAutomatedEscrowReleaseCron } = serverModule;

const SECRET = process.env.JWT_SECRET;
const RUN = `ns${Date.now().toString(36)}`;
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
const ADMIN = `${RUN}_admin`;
const COST = 100000; // ₦1,000 in minor units
const COMMISSION = 15000; // 15% of COST
const PAYOUT = COST - COMMISSION;

const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionOf = (id) => db.findOne('sessions', s => s.id === id);
const teacherOf = (uid) => db.findOne('teachers', t => t.uid === uid);
const notificationsFor = (uid, type) => db.find('notifications', n => n.userId === uid && n.type === type);
const refundTxsFor = (sessionId) => db.find('transactions', t => t.sessionId === sessionId && t.type === 'booking_refund' && t.refundReason === 'teacher_no_show');
const releaseTxsFor = (sessionId) => db.find('transactions', t => t.sessionId === sessionId && t.type === 'escrow_release');

function slotAt(date) {
  // Expressed the way real bookings store it: the Africa/Lagos wall
  // clock of the target instant (the frame slotIntervalMs reads since
  // the 4 Dec 2026 time-anchor fix; UTC-based before it).
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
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
const slotMinutesAgo = (m) => slotAt(new Date(Date.now() - m * 60000));
const slotMinutesAhead = (m) => slotAt(new Date(Date.now() + m * 60000));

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
    classLink: 'https://eduvistar.com/classroom',
    slot: slotMinutesAgo(30),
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
    [ADMIN, 'Ann Admin', 'Admin'],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role, status: 'active' });
  }
  await db.insert('teachers', { uid: TEACHER, name: 'Ada Teacher', status: 'verified', verified: true, subjects: ['Mathematics'], rate: COST });
  await db.insert('teachers', { uid: TEACHER2, name: 'Bola Teacher', status: 'verified', verified: true, subjects: ['Mathematics'], rate: COST });
  // platform_config is seeded by the db itself: id 'default', 15%.

  // PARENT's escrow carries the four wallet-funded holds seeded below
  // (walletFlow, secondStrike, reschedPending, strikeAfterReinstate).
  await db.insert('wallets', { uid: PARENT, balance: 1111, escrow: COST * 4 });
  await db.insert('wallets', { uid: PARENT2, balance: 0, escrow: COST });
  await db.insert('wallets', { uid: TEACHER, balance: 2222, escrow: 0 });
  // TEACHER2's escrow carries the card-funded payout hold for cardFlow;
  // the admin wallet carries that booking's commission share.
  await db.insert('wallets', { uid: TEACHER2, balance: 3333, escrow: PAYOUT });
  await db.insert('wallets', { uid: ADMIN, balance: 100000 + COMMISSION, escrow: 0 });

  await seedSession('walletFlow', { slot: slotMinutesAgo(30) });
  await seedSession('early', { slot: slotMinutesAgo(10) });
  await seedSession('future', { slot: slotMinutesAhead(60) });
  await seedSession('clocked', { slot: slotMinutesAgo(30), clockedIn: true, clockInTime: new Date(Date.now() - 25 * 60000).toISOString(), handshakeVerified: true, status: 'In Progress' });
  await seedSession('unconfirmed', { slot: slotMinutesAgo(30), status: 'Pending Confirmation' });
  await seedSession('cardFlow', { teacherId: TEACHER2, teacherName: 'Bola Teacher', fundingSource: 'card', slot: slotMinutesAgo(40) });
  await seedSession('secondStrike', { slot: slotMinutesAgo(45) });
  await seedSession('reschedPending', { teacherId: TEACHER2, teacherName: 'Bola Teacher', status: 'Reschedule_Pending', slot: slotMinutesAgo(35) });
  await seedSession('strikeAfterReinstate', { slot: slotMinutesAgo(50) });
  await seedSession('suspectedOnly', { parentId: PARENT2, slot: slotMinutesAgo(55) });
});

/* ---------------- unit: the pure rules ---------------- */

test('unit: eligibility — grace, clock-in, confirmation and terminal states', () => {
  const now = Date.now();
  const baseSession = { status: 'Scheduled', clockedIn: false, handshakeVerified: false, slot: slotMinutesAgo(30) };
  assert.equal(teacherNoShowEligibility(baseSession, now).eligible, true);
  assert.equal(teacherNoShowEligibility({ ...baseSession, status: 'Reschedule_Pending' }, now).eligible, true, 'an open proposal never moved the lesson');
  assert.equal(teacherNoShowEligibility({ ...baseSession, slot: slotMinutesAgo(19) }, now).code, 'grace');
  assert.equal(teacherNoShowEligibility({ ...baseSession, slot: slotMinutesAgo(20) }, now).eligible, true, 'exactly at start + grace is reportable');
  assert.equal(teacherNoShowEligibility({ ...baseSession, slot: slotMinutesAhead(5) }, now).code, 'grace');
  assert.equal(teacherNoShowEligibility({ ...baseSession, clockedIn: true }, now).code, 'already_started');
  assert.equal(teacherNoShowEligibility({ ...baseSession, handshakeVerified: true }, now).code, 'already_started');
  assert.equal(teacherNoShowEligibility({ ...baseSession, clockInTime: new Date(now - 60000).toISOString() }, now).code, 'already_started');
  assert.equal(teacherNoShowEligibility({ ...baseSession, status: 'Pending Confirmation' }, now).code, 'unconfirmed');
  assert.equal(teacherNoShowEligibility({ ...baseSession, status: 'No Show', noShow: {} }, now).code, 'already_reported');
  assert.equal(teacherNoShowEligibility({ ...baseSession, status: 'Completed' }, now).eligible, false);
  assert.equal(teacherNoShowEligibility({ ...baseSession, slot: { day: 'Someday' } }, now).code, 'unscheduled');
  assert.equal(NO_SHOW_GRACE_MS, 20 * 60 * 1000);
});

test('unit: the client mirror agrees on the phases', () => {
  const now = Date.now();
  assert.equal(teacherNoShowState({ status: 'Scheduled', slot: slotMinutesAgo(30) }, now).canReport, true);
  assert.equal(teacherNoShowState({ status: 'Scheduled', slot: slotMinutesAgo(10) }, now).phase, 'grace');
  assert.equal(teacherNoShowState({ status: 'Scheduled', slot: slotMinutesAhead(30) }, now).phase, 'upcoming');
  assert.equal(teacherNoShowState({ status: 'Scheduled', slot: slotMinutesAgo(30), clockedIn: true }, now).phase, 'started');
  assert.equal(teacherNoShowState({ status: 'Pending Confirmation', slot: slotMinutesAgo(30) }, now).canReport, false);
  const reported = teacherNoShowState({ status: 'No Show', noShow: { amountRefunded: COST }, slot: slotMinutesAgo(30) }, now);
  assert.equal(reported.reported, true);
  assert.equal(reported.amountRefunded, COST);
});

test('unit: admin summary — reported read off the record, suspected from the clock', () => {
  const now = Date.now();
  const sessions = [
    { id: 'r1', status: 'No Show', teacherId: 't1', teacherName: 'Ada', parentId: 'p1', studentName: 'Kid', subject: 'Maths', cost: COST, noShow: { amountRefunded: COST, strikeNumber: 1, reportedAt: new Date(now - 60000).toISOString() }, slot: slotMinutesAgo(90) },
    { id: 's1', status: 'Scheduled', teacherId: 't1', teacherName: 'Ada', parentId: 'p1', studentName: 'Kid', subject: 'Maths', cost: COST, slot: slotMinutesAgo(30) },
    { id: 's2', status: 'Scheduled', teacherId: 't1', parentId: 'p1', cost: COST, clockedIn: true, slot: slotMinutesAgo(30) },
    { id: 's3', status: 'Scheduled', teacherId: 't1', parentId: 'p1', cost: COST, slot: slotMinutesAgo(10) },
    { id: 's4', status: 'Pending Confirmation', teacherId: 't1', parentId: 'p1', cost: COST, slot: slotMinutesAgo(30) },
  ];
  const users = [{ uid: 'p1', displayName: 'Pat Parent' }];
  const summary = computeNoShowSummary({ sessions, users, nowMs: now });
  assert.equal(summary.reported.count, 1);
  assert.equal(summary.reported.refundedMinor, COST);
  assert.equal(summary.reported.items[0].strikeNumber, 1);
  assert.equal(summary.reported.items[0].parentName, 'Pat Parent');
  assert.equal(summary.suspected.count, 1, 'only the past-grace unclocked confirmed session is suspected');
  assert.equal(summary.suspected.items[0].id, 's1');
  assert.equal(summary.suspected.heldMinor, COST);
});

/* ---------------- server: guards refuse, money untouched ---------------- */

test('guards: wrong parent, teacher role, unconfirmed, grace and clocked-in all refuse', async () => {
  const noAuth = await api('POST', `/api/sessions/${ids.walletFlow}/no-show/report-teacher`, { body: {} });
  assert.equal(noAuth.status, 401, noAuth.text);
  const wrongParent = await api('POST', `/api/sessions/${ids.walletFlow}/no-show/report-teacher`, { token: tokenFor(PARENT2, 'Parent'), body: {} });
  assert.equal(wrongParent.status, 403, wrongParent.text);
  const asTeacher = await api('POST', `/api/sessions/${ids.walletFlow}/no-show/report-teacher`, { token: tokenFor(TEACHER, 'Teacher'), body: {} });
  assert.equal(asTeacher.status, 403, asTeacher.text);
  const missing = await api('POST', `/api/sessions/nope/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(missing.status, 404, missing.text);

  const early = await api('POST', `/api/sessions/${ids.early}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(early.status, 400, early.text);
  assert.equal(early.json.code, 'grace');
  const future = await api('POST', `/api/sessions/${ids.future}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(future.status, 400, future.text);
  assert.equal(future.json.code, 'grace');
  const clocked = await api('POST', `/api/sessions/${ids.clocked}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(clocked.status, 400, clocked.text);
  const unconfirmed = await api('POST', `/api/sessions/${ids.unconfirmed}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(unconfirmed.status, 400, unconfirmed.text);
  assert.equal(unconfirmed.json.code, 'unconfirmed');

  // Every refusal left the world exactly as seeded.
  assert.equal(walletOf(PARENT).balance, 1111);
  assert.equal(walletOf(PARENT).escrow, COST * 4);
  assert.equal(sessionOf(ids.walletFlow).status, 'Scheduled');
  assert.equal(teacherOf(TEACHER).noShowStrikes, undefined);
});

test('admin stats before any report: six suspected, none reported', async () => {
  const res = await api('GET', '/api/admin/stats', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.noShows.reported.count, 0);
  assert.equal(res.json.noShows.reported.refundedMinor, 0);
  assert.equal(res.json.noShows.suspected.count, 6, 'walletFlow, cardFlow, secondStrike, reschedPending, strikeAfterReinstate, suspectedOnly');
  assert.equal(res.json.noShows.suspected.heldMinor, COST * 6);
  const noAuth = await api('GET', '/api/admin/stats', {});
  assert.equal(noAuth.status, 401, noAuth.text);
});

/* ---------------- server: the wallet-funded happy path ---------------- */

test('report: wallet-funded no-show refunds the full hold, exactly once, and strikes the teacher', async () => {
  const res = await api('POST', `/api/sessions/${ids.walletFlow}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.refunded, true);
  assert.equal(res.json.amountRefunded, COST);
  assert.equal(res.json.strikeNumber, 1);
  assert.equal(res.json.teacherBookingsPaused, false);
  assert.match(res.json.message, /returned to your wallet/);

  const s = sessionOf(ids.walletFlow);
  assert.equal(s.status, 'No Show');
  assert.equal(s.noShow.amountRefunded, COST);
  assert.equal(s.noShow.strikeNumber, 1);
  assert.equal(s.noShow.reportedBy, PARENT);
  assert.equal(s.autoReleaseAt, null);
  assert.ok(!s.escrowReleased, 'a refund is not a release');

  // Money: parent made whole from THEIR escrow; teacher and admin untouched.
  assert.equal(walletOf(PARENT).balance, 1111 + COST);
  assert.equal(walletOf(PARENT).escrow, COST * 3);
  assert.equal(walletOf(TEACHER).balance, 2222);
  assert.equal(walletOf(TEACHER).escrow, 0);
  assert.equal(walletOf(ADMIN).balance, 100000 + COMMISSION);

  // Ledger: exactly one refund record, commission zero.
  const txs = refundTxsFor(ids.walletFlow);
  assert.equal(txs.length, 1);
  assert.equal(txs[0].amount, COST);
  assert.equal(txs[0].commission, 0);
  assert.equal(releaseTxsFor(ids.walletFlow).length, 0);

  // Strike 1 on the teacher record; no pause yet.
  const t = teacherOf(TEACHER);
  assert.equal(t.noShowStrikes, 1);
  assert.equal(t.noShowHistory.length, 1);
  assert.equal(t.noShowHistory[0].sessionId, ids.walletFlow);
  assert.equal(t.noShowHistory[0].amountRefunded, COST);
  assert.ok(!t.bookingsPaused);

  // Both parties notified in-app; the teacher is also emailed.
  assert.equal(notificationsFor(TEACHER, 'teacher_no_show_recorded').length, 1);
  assert.equal(notificationsFor(PARENT, 'no_show_refund_issued').length, 1);
  let emailRecord = null;
  for (let i = 0; i < 20 && !emailRecord; i++) {
    emailRecord = db.findOne('sentEmails', e => e.to === `${TEACHER}@test.local` && e.template === 'teacher_no_show');
    if (!emailRecord) await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(emailRecord, 'teacher emailed about the no-show');
});

test('repeat report: the recorded outcome returns, nothing moves twice', async () => {
  const res = await api('POST', `/api/sessions/${ids.walletFlow}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.alreadyReported, true);
  assert.equal(res.json.amountRefunded, COST);
  assert.equal(walletOf(PARENT).balance, 1111 + COST);
  assert.equal(walletOf(PARENT).escrow, COST * 3);
  assert.equal(refundTxsFor(ids.walletFlow).length, 1, 'still exactly one refund');
  assert.equal(teacherOf(TEACHER).noShowStrikes, 1, 'no second strike for the same lesson');
  assert.equal(notificationsFor(TEACHER, 'teacher_no_show_recorded').length, 1, 'no duplicate teacher notice');
});

test('a no-show session refuses clock-in, sign-off and escrow approval', async () => {
  const pin = await api('POST', `/api/sessions/${ids.walletFlow}/handshake/verify`, { token: tokenFor(TEACHER, 'Teacher'), body: { pin: '1234' } });
  assert.equal(pin.status, 400, pin.text);
  assert.match(pin.json.error, /no-show/);
  const request = await api('POST', `/api/sessions/${ids.walletFlow}/handshake/request`, { token: tokenFor(TEACHER, 'Teacher'), body: {} });
  assert.equal(request.status, 400, request.text);
  const signoff = await api('POST', `/api/sessions/${ids.walletFlow}/departure/signoff`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(signoff.status, 400, signoff.text);
  const approve = await api('POST', `/api/sessions/${ids.walletFlow}/approve-escrow`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(approve.status, 400, approve.text);
  const s = sessionOf(ids.walletFlow);
  assert.equal(s.status, 'No Show');
  assert.equal(s.clockedIn, false);
  assert.equal(walletOf(TEACHER).balance, 2222, 'no route paid the teacher');
});

test('backstop pin: the 24h auto-release cron can never pay a no-show session', async () => {
  // Even with a stale release window stamped on the record, the cron
  // only ever releases Completed lessons — a no-show is not one.
  await db.update('sessions', ids.walletFlow, { autoReleaseAt: new Date(Date.now() - 60000).toISOString() });
  const result = await runAutomatedEscrowReleaseCron();
  assert.equal(result.releasedCount, 0);
  const s = sessionOf(ids.walletFlow);
  assert.equal(s.status, 'No Show');
  assert.ok(!s.escrowReleased);
  assert.equal(releaseTxsFor(ids.walletFlow).length, 0, 'no escrow_release ledger record exists');
  assert.equal(walletOf(TEACHER).balance, 2222);
  assert.equal(walletOf(PARENT).balance, 1111 + COST, 'the refund was not clawed back');
});

/* ---------------- server: the card-funded path ---------------- */

test('report: card-funded no-show unwinds the split — teacher escrow and admin commission reverse', async () => {
  const res = await api('POST', `/api/sessions/${ids.cardFlow}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.amountRefunded, COST);
  assert.equal(res.json.strikeNumber, 1, 'first strike for the second teacher');

  // The parent is credited the FULL cost even though the card split
  // had already divided it: payout out of teacher escrow, commission
  // out of the admin balance, nothing kept by anyone.
  assert.equal(walletOf(PARENT).balance, 1111 + COST * 2);
  assert.equal(walletOf(TEACHER2).escrow, 0);
  assert.equal(walletOf(TEACHER2).balance, 3333, 'the teacher was never paid');
  assert.equal(walletOf(ADMIN).balance, 100000, 'the commission share was reversed in full');
  const txs = refundTxsFor(ids.cardFlow);
  assert.equal(txs.length, 1);
  assert.equal(txs[0].commission, 0);
  assert.equal(teacherOf(TEACHER2).noShowStrikes, 1);
});

/* ---------------- server: strike limit, pause, reinstate ---------------- */

test('second strike pauses new bookings; the gate refuses the paused teacher only', async () => {
  const res = await api('POST', `/api/sessions/${ids.secondStrike}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.strikeNumber, 2);
  assert.equal(res.json.teacherBookingsPaused, true);
  const t = teacherOf(TEACHER);
  assert.equal(t.noShowStrikes, 2);
  assert.equal(t.bookingsPaused, true);
  assert.equal(t.noShowHistory.length, 2);

  const bookBody = (teacherId, teacherName) => ({
    teacherId, teacherName, studentId: `${RUN}_student`, studentName: 'Kid', parentId: PARENT,
    slots: [slotMinutesAhead(60 * 48)], subject: 'Mathematics',
  });
  const refused = await api('POST', '/api/sessions/book', { token: tokenFor(PARENT, 'Parent'), body: bookBody(TEACHER, 'Ada Teacher') });
  assert.equal(refused.status, 403, refused.text);
  assert.match(refused.json.error, /not currently taking new bookings/);

  // Control: the unpaused teacher books normally — the gate is the pause.
  const allowed = await api('POST', '/api/sessions/book', { token: tokenFor(PARENT, 'Parent'), body: bookBody(TEACHER2, 'Bola Teacher') });
  assert.equal(allowed.status, 200, allowed.text);
});

test('admin reinstate clears only the pause — the record survives, bookings reopen', async () => {
  const asParent = await api('POST', '/api/admin/teachers/x/decision', { token: tokenFor(PARENT, 'Parent'), body: { teacherUid: TEACHER, action: 'ReinstateBookings' } });
  assert.equal(asParent.status, 403, asParent.text);

  const res = await api('POST', '/api/admin/teachers/x/decision', { token: tokenFor(ADMIN, 'Admin'), body: { teacherUid: TEACHER, action: 'ReinstateBookings' } });
  assert.equal(res.status, 200, res.text);
  const t = teacherOf(TEACHER);
  assert.equal(t.bookingsPaused, false);
  assert.equal(t.noShowStrikes, 2, 'the strike count is NOT cleared');
  assert.equal(t.noShowHistory.length, 2, 'the history is NOT cleared');
  assert.ok(t.bookingsReinstatedAt);

  const allowed = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: { teacherId: TEACHER, teacherName: 'Ada Teacher', studentId: `${RUN}_student`, studentName: 'Kid', parentId: PARENT, slots: [slotMinutesAhead(60 * 49)], subject: 'Mathematics' },
  });
  assert.equal(allowed.status, 200, allowed.text);
});

test('a reschedule-pending lesson is still reportable, and a reinstated teacher re-pauses at the next strike', async () => {
  const resched = await api('POST', `/api/sessions/${ids.reschedPending}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(resched.status, 200, resched.text);
  assert.equal(resched.json.strikeNumber, 2, 'second strike for the second teacher');
  assert.equal(teacherOf(TEACHER2).bookingsPaused, true);

  const third = await api('POST', `/api/sessions/${ids.strikeAfterReinstate}/no-show/report-teacher`, { token: tokenFor(PARENT, 'Parent'), body: {} });
  assert.equal(third.status, 200, third.text);
  assert.equal(third.json.strikeNumber, 3);
  assert.equal(third.json.teacherBookingsPaused, true, 'the limit still applies after a reinstatement');
  assert.equal(teacherOf(TEACHER).noShowHistory.length, 3);
});

test('admin stats after the reports: five reported, one still suspected', async () => {
  const res = await api('GET', '/api/admin/stats', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.noShows.reported.count, 5);
  assert.equal(res.json.noShows.reported.refundedMinor, COST * 5);
  assert.equal(res.json.noShows.suspected.count, 1);
  assert.equal(res.json.noShows.suspected.items[0].id, ids.suspectedOnly);
  assert.equal(res.json.noShows.suspected.heldMinor, COST);
});

/* ---------------- source pins: surfaces + FAQ ---------------- */

test('pins: parent card, teacher banner, admin surfaces and the FAQ tell the same story', () => {
  const parent = readFileSync(new URL('../src/components/ParentDashboard.jsx', import.meta.url), 'utf8');
  const teacher = readFileSync(new URL('../src/components/TeacherDashboard.jsx', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../src/components/AdminDashboard.jsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

  // Parent: the banner, the new endpoint, the post-refund statement.
  assert.match(parent, /Your tutor hasn't arrived/);
  assert.match(parent, /no-show\/report-teacher/);
  assert.match(parent, /has been returned to your wallet/);
  assert.match(parent, /teacherNoShowState/);

  // Teacher: the plain paused notice.
  assert.match(teacher, /Bookings paused — under review/);
  assert.match(teacher, /bookingsPaused/);

  // Admin: the landing lists and the reinstate action.
  assert.match(admin, /TEACHER NO-SHOWS/);
  assert.match(admin, /Reinstate Bookings/);
  assert.match(admin, /ReinstateBookings/);

  // FAQ: the answer now describes the shipped flow — automatic full
  // refund after the grace — and no longer promises the old fiction
  // (suspension + a dispute ticket that "opens automatically").
  assert.match(app, /20 minutes after the lesson's start time/);
  assert.match(app, /goes straight back to your wallet/);
  assert.ok(!app.includes('escrow release is suspended'), 'the old suspension fiction is gone from the FAQ');
  assert.ok(!app.includes('dispute ticket opens automatically'), 'the FAQ no longer promises an automatic dispute ticket');
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});
