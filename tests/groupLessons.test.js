// Group Lessons (8 Dec 2026): the money and privacy pins for
// teacher-opened classes. A seat is an ordinary session with
// groupClassId set, so every assertion here runs through the REAL
// booking/escrow/sign-off/report endpoints — the group layer only
// adds class creation, the confirmation cutoff, and per-seat
// cancellation on top. Same harness as tests/bookingIntegrity.test.js.
//
// Pinned rules:
//  - escrow releases exactly once per seat, and only on THAT seat's
//    sign-off (a sibling seat's sign-off moves nothing);
//  - the lesson report never gates a seat's escrow release;
//  - the cutoff has NO minimum (the owner's final rule, 8 Dec 2026):
//    two or more seats at the 24h cutoff confirm the class as a group
//    even below the teacher's stated minimum, with escrow untouched
//    and re-running the sweep a no-op — no low-number auto-cancel
//    path exists;
//  - exactly one seat at the cutoff CONVERTS: the seat detaches and
//    becomes a standalone one-to-one session at the amount already
//    in escrow (no refund, no top-up), the occurrence closes as
//    'converted', conversion is idempotent under re-settlement, and
//    occurrences in a run settle independently;
//  - min met at the cutoff → the class is confirmed and survives a
//    later single-seat cancellation;
//  - teacher cancel refunds every seat; teacher no-show refunds every
//    seat with ONE strike per occurrence, not one per seat;
//  - a parent cannot read another child's report or the roster
//    (public views carry no roster at all);
//  - series and bundle seat bookings create per-occurrence escrow
//    units;
//  - the one-to-one monthly-bundle gap found in this build: the tier
//    price is actually charged, the tier's session count is enforced,
//    and the sibling discount applies.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'group-lessons-test-secret';
process.env.DB_ENCRYPTION_KEY = 'group-lessons-test-key';
process.env.CRON_SECRET = 'group-lessons-test-cron';

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { runGroupClassCutoffSweep } = serverModule;
const { groupClassCutoffMs } = await import('../server/lib/groupLessons.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `gl${Date.now().toString(36)}`;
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

const TEACHER = `${RUN}_teacher`;
const TEACHER_RATE = 20000; // kobo (₦200/hr) — the teacher's 1:1 rate
const SEAT_PRICE = 50000;   // kobo (₦500) per group seat
const PARENT_A = `${RUN}_parent_a`;
const PARENT_B = `${RUN}_parent_b`;
const PARENT_C = `${RUN}_parent_c`;
const PARENT_D = `${RUN}_parent_d`;
const STUDENT_A = `${RUN}_student_a`;
const STUDENT_B = `${RUN}_student_b`;
const STUDENT_C = `${RUN}_student_c`;
const STUDENT_D = `${RUN}_student_d`;

const teacherToken = () => tokenFor(TEACHER, 'Teacher');
const parentToken = (uid) => tokenFor(uid, 'Parent');

const walletOf = async (uid) => (await db.findOne('wallets', w => w.uid === uid))?.balance || 0;
const sessionById = async (id) => db.findOne('sessions', s => s.id === id);
const refundTxFor = async (sessionId) => db.find('transactions', t => t.sessionId === sessionId && t.type === 'booking_refund');

const futureDateString = (daysAhead) => {
  const d = new Date(Date.now() + daysAhead * 24 * 3600 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayLabelFor = (dateString) => {
  const d = new Date(`${dateString}T12:00:00`);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${DAY_NAMES[d.getDay()]}, ${dd}/${mm}/${d.getFullYear()}`;
};

async function createClass(overrides = {}) {
  const res = await api('POST', '/api/group-classes', {
    token: teacherToken(),
    body: {
      subject: 'Mathematics',
      level: 'Primary (Ages 6–11)',
      pricePerSeat: SEAT_PRICE,
      minSeats: 3,
      maxSeats: 8,
      startDate: futureDateString(3),
      time: '4:00 PM',
      ...overrides
    }
  });
  assert.equal(res.status, 201, `class creation failed: ${res.text}`);
  return res.json.classes[0];
}

async function bookSeat(classId, parentUid, studentId, studentName) {
  return api('POST', `/api/group-classes/${classId}/book-seat`, {
    token: parentToken(parentUid),
    body: { studentId, studentName }
  });
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: TEACHER, email: `${TEACHER}@test.local`, displayName: 'Group Teacher', role: 'Teacher', status: 'active' });
  // Fixture completed 9 Dec 2026: the public-display gate (complete +
  // approved + not hidden) now governs the public class views these
  // tests read, so the fixture teacher carries a COMPLETE application
  // — every stage field deriveStages reads — alongside its verified
  // status. The escrow and cutoff behaviour under test is unchanged.
  await db.insert('teachers', { uid: TEACHER, name: 'Group Teacher', status: 'verified', verified: true, rate: TEACHER_RATE, subjects: ['Mathematics'], curricula: ['WAEC'], availability: { Monday: ['4:00 PM'] },
    whatsapp: '+2348000000000', languages: ['English'], location: 'Lagos, Nigeria', photoStandardMet: true,
    lessonModes: ['online'], cities: ['Lagos'], yearsExperience: 5,
    qualification: 'B.Ed Mathematics', qualificationInstitution: 'University of Lagos',
    examBodies: ['WAEC'], subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 5 years teaching it' },
    bio: 'I am a mathematics teacher with five years of classroom experience helping students prepare for WAEC with patience, structure and steady practice every single week.',
    interviewAnswer: 'I make mathematics concrete before it becomes abstract, I check understanding with small questions every few minutes, and I set practice that builds steadily week on week for every learner in my class.',
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });

  for (const [uid, name] of [[PARENT_A, 'Parent A'], [PARENT_B, 'Parent B'], [PARENT_C, 'Parent C'], [PARENT_D, 'Parent D']]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Parent', status: 'active' });
    await db.insert('parents', { uid, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
    await db.insert('wallets', { uid, balance: 10000000, escrow: 0 });
  }
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('group class creation: a teacher opens a class; validation refuses bad input', async () => {
  const gc = await createClass();
  assert.equal(gc.status, 'open');
  assert.equal(gc.minSeats, 3);
  assert.equal(gc.maxSeats, 8);
  assert.equal(gc.seatsBooked, 0);
  assert.equal(gc.seatsLeft, 8);
  assert.equal(gc.groupRunId, gc.id);

  const badSubject = await api('POST', '/api/group-classes', { token: teacherToken(), body: { subject: 'Not A Real Subject', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE, startDate: futureDateString(3), time: '5:00 PM' } });
  assert.equal(badSubject.status, 400);

  const badSeats = await api('POST', '/api/group-classes', { token: teacherToken(), body: { subject: 'Mathematics', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE, minSeats: 9, maxSeats: 4, startDate: futureDateString(3), time: '5:00 PM' } });
  assert.equal(badSeats.status, 400);

  const tooSoon = await api('POST', '/api/group-classes', { token: teacherToken(), body: { subject: 'Mathematics', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE, startDate: futureDateString(0), time: '11:30 PM' } });
  assert.equal(tooSoon.status, 400, 'a class starting inside 24h is refused (its cutoff would already have passed)');

  const asParent = await api('POST', '/api/group-classes', { token: parentToken(PARENT_A), body: { subject: 'Mathematics', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE, startDate: futureDateString(3), time: '5:00 PM' } });
  assert.equal(asParent.status, 403);

  const unauthenticated = await api('POST', '/api/group-classes', { body: { subject: 'Mathematics', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE, startDate: futureDateString(3), time: '5:00 PM' } });
  assert.equal(unauthenticated.status, 401);
});

test('seat booking moves the seat price from the wallet into that seat\'s own escrow', async () => {
  const gc = await createClass({ time: '5:00 PM' });
  const beforeBal = await walletOf(PARENT_A);
  const res = await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A');
  assert.equal(res.status, 201, res.text);
  const seat = res.json.seats[0];
  assert.equal(seat.groupClassId, gc.id);
  assert.equal(seat.cost, SEAT_PRICE);
  assert.equal(seat.status, 'Scheduled', 'a seat is confirmed at booking — the teacher pre-committed by opening the class');
  assert.equal(await walletOf(PARENT_A), beforeBal - SEAT_PRICE);
  const walletRec = await db.findOne('wallets', w => w.uid === PARENT_A);
  assert.ok(Number(walletRec.escrow) >= SEAT_PRICE, 'the seat price sits in escrow');

  const stored = await sessionById(seat.id);
  assert.equal(stored.escrowReleased, undefined, 'escrow is held, not released');

  // The same learner cannot take two seats in one occurrence.
  const dup = await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A');
  assert.equal(dup.status, 409);

  // The public view counts the seat but carries NO roster.
  const pub = await api('GET', `/api/group-classes/${gc.id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.class.seatsBooked, 1);
  assert.equal(pub.json.class.roster, undefined);
  assert.equal(JSON.stringify(pub.json).includes('Learner A'), false, 'public view must not leak learner names');

  // The teacher's own view DOES carry the roster (they teach these children).
  const mine = await api('GET', '/api/group-classes/mine', { token: teacherToken() });
  const mineGc = mine.json.classes.find(c => c.id === gc.id);
  assert.equal(mineGc.roster.length, 1);
  assert.equal(mineGc.roster[0].studentName, 'Learner A');
});

test('escrow releases exactly once per seat, and only on that seat\'s own sign-off', async () => {
  const gc = await createClass({ time: '6:00 PM' });
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seatB = (await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];

  // Drive seat A through the ordinary lesson lifecycle: the lesson has
  // ended, then parent A signs off — the ordinary machinery, unchanged.
  await db.update('sessions', seatA.id, { lessonEnded: true, lessonEndedAt: new Date().toISOString(), endedByRole: 'Teacher', lessonElapsedMinutes: 58 });
  const teacherBefore = await walletOf(TEACHER);
  const signoff = await api('POST', `/api/sessions/${seatA.id}/departure/signoff`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(signoff.status, 200, signoff.text);

  const aAfter = await sessionById(seatA.id);
  assert.equal(aAfter.status, 'Completed');
  assert.equal(aAfter.escrowReleased, true);
  assert.equal(await walletOf(TEACHER) - teacherBefore, Math.round(SEAT_PRICE * 0.85), 'teacher receives 85% of the seat price');

  // Seat B is untouched by A's sign-off: still held, still Scheduled.
  const bAfter = await sessionById(seatB.id);
  assert.equal(bAfter.escrowReleased, undefined);
  assert.notEqual(bAfter.status, 'Completed');

  // A second sign-off attempt cannot release twice (whatever status it
  // returns, the teacher's balance must not move again).
  const teacherAfter = await walletOf(TEACHER);
  await api('POST', `/api/sessions/${seatA.id}/departure/signoff`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(await walletOf(TEACHER), teacherAfter, 'no second payout for the same seat');
});

test('a seat\'s lesson report never gates its escrow release', async () => {
  const gc = await createClass({ time: '7:00 PM' });
  const seat = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  await db.update('sessions', seat.id, { lessonEnded: true, lessonEndedAt: new Date().toISOString(), endedByRole: 'Teacher', lessonElapsedMinutes: 60 });

  // No report exists — sign-off still releases (the Communication Book rule).
  const signoff = await api('POST', `/api/sessions/${seat.id}/departure/signoff`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(signoff.status, 200, signoff.text);
  const afterSeat = await sessionById(seat.id);
  assert.equal(afterSeat.escrowReleased, true);
  assert.equal(afterSeat.lessonReport, undefined);
});

test('reports are per child: a parent cannot read another child\'s report', async () => {
  const gc = await createClass({ time: '8:00 PM' });
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seatB = (await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];
  await db.update('sessions', seatA.id, { lessonEnded: true, lessonEndedAt: new Date().toISOString(), endedByRole: 'Teacher', lessonElapsedMinutes: 60 });
  await db.update('sessions', seatB.id, { lessonEnded: true, lessonEndedAt: new Date().toISOString(), endedByRole: 'Teacher', lessonElapsedMinutes: 60 });

  const report = await api('POST', `/api/sessions/${seatA.id}/report`, {
    token: teacherToken(),
    body: { topicsCovered: 'Fractions', strengths: 'Fast mental maths', areasToImprove: 'Word problems', homework: 'Page 12', note: '' }
  });
  assert.equal(report.status, 200, report.text);

  // Parent B's dashboard payload contains only B's own seat — A's seat
  // (and its report) never reaches B at all.
  const dashB = await api('GET', `/api/parents/dashboard/${PARENT_B}`, { token: parentToken(PARENT_B) });
  assert.equal(dashB.status, 200, dashB.text);
  const bSessions = dashB.json.sessions || [];
  const bSeat = bSessions.find(s => s.id === seatB.id);
  assert.ok(bSeat, 'parent B sees their own seat');
  assert.equal(bSeat.lessonReport, undefined);
  assert.equal(bSessions.find(s => s.id === seatA.id), undefined, "parent B never receives parent A's seat");

  // Parent A reads their own child's report on their own dashboard.
  const dashA = await api('GET', `/api/parents/dashboard/${PARENT_A}`, { token: parentToken(PARENT_A) });
  const aSeat = (dashA.json.sessions || []).find(s => s.id === seatA.id);
  assert.ok(aSeat?.lessonReport, 'parent A sees their own child\'s report');
  assert.equal(aSeat.lessonReport.topicsCovered, 'Fractions');
});

test('below the stated minimum at the cutoff: two seats still confirm and run as a group — no minimum gate', async () => {
  const gc = await createClass({ time: '9:00 AM' }); // stated minimum 3
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seatB = (await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];
  // Only 2 of the stated minimum 3 seats are booked. Under the owner's
  // final rule (no minimum at all) the class must still confirm, with
  // every seat's escrow exactly where booking left it.
  const balA = await walletOf(PARENT_A);
  const balB = await walletOf(PARENT_B);
  const stored = await db.findOne('group_classes', g => g.id === gc.id);
  const sweepNow = new Date(groupClassCutoffMs(stored) + 3600 * 1000);

  const first = await runGroupClassCutoffSweep(sweepNow);
  assert.ok(first.settledCount >= 1, 'the sweep settles the class');
  const afterClass = await db.findOne('group_classes', g => g.id === gc.id);
  assert.equal(afterClass.status, 'confirmed', 'two seats confirm the class even below the stated minimum of 3');
  for (const seat of [seatA, seatB]) {
    const s = await sessionById(seat.id);
    assert.equal(s.status, 'Scheduled', 'the seat still runs');
    assert.equal(s.groupClassId, gc.id, 'the seat stays a group seat');
    assert.equal((await refundTxFor(seat.id)).length, 0, 'no refund — nothing was cancelled');
  }
  assert.equal(await walletOf(PARENT_A), balA, 'escrow untouched: parent A balance unchanged by settlement');
  assert.equal(await walletOf(PARENT_B), balB, 'escrow untouched: parent B balance unchanged by settlement');

  // Idempotent: a second sweep settles nothing and moves nothing.
  const second = await runGroupClassCutoffSweep(new Date(sweepNow.getTime() + 3600 * 1000));
  assert.equal(second.settledCount, 0);
  for (const seat of [seatA, seatB]) {
    assert.equal((await refundTxFor(seat.id)).length, 0);
  }
});

test('no low-number auto-cancel path remains: two seats under a stated minimum of 8 settle to confirmed, escrow untouched', async () => {
  const gc = await createClass({ time: '2:00 PM', minSeats: 8, maxSeats: 12 });
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seatB = (await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];
  const balA = await walletOf(PARENT_A);
  const balB = await walletOf(PARENT_B);
  const stored = await db.findOne('group_classes', g => g.id === gc.id);
  const sweepNow = new Date(groupClassCutoffMs(stored) + 3600 * 1000);

  const sweep = await runGroupClassCutoffSweep(sweepNow);
  assert.ok(sweep.settledCount >= 1);
  const afterClass = await db.findOne('group_classes', g => g.id === gc.id);
  assert.equal(afterClass.status, 'confirmed', 'a 2-seat class under a stated minimum of 8 still runs as a group');
  assert.equal(afterClass.cancelReason, undefined, 'no cancellation was recorded');
  for (const seat of [seatA, seatB]) {
    const s = await sessionById(seat.id);
    assert.equal(s.status, 'Scheduled');
    assert.equal(s.escrowReleased, undefined, 'the seat price is still held in escrow');
    assert.equal((await refundTxFor(seat.id)).length, 0);
  }
  assert.equal(await walletOf(PARENT_A), balA);
  assert.equal(await walletOf(PARENT_B), balB);
});

test('exactly one seat at the cutoff: the booking converts to a one-to-one lesson — escrow unchanged, no refund, seat detached', async () => {
  const gc = await createClass({ time: '9:00 PM' }); // stated minimum 3, one seat booked
  const seat = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const balAfterBooking = await walletOf(PARENT_A);
  const stored = await db.findOne('group_classes', g => g.id === gc.id);
  const sweepNow = new Date(groupClassCutoffMs(stored) + 3600 * 1000);

  const first = await runGroupClassCutoffSweep(sweepNow);
  assert.ok(first.settledCount >= 1, 'the sweep settles the lone-seat class');
  const afterClass = await db.findOne('group_classes', g => g.id === gc.id);
  assert.equal(afterClass.status, 'converted', 'the occurrence closes as converted');
  assert.equal(afterClass.convertedSessionId, seat.id);

  const converted = await sessionById(seat.id);
  assert.equal(converted.groupClassId, null, 'the seat detaches from the group class');
  assert.equal(converted.convertedFromGroupClassId, gc.id, 'provenance is kept on the session');
  assert.equal(converted.status, 'Scheduled', 'the lesson still runs');
  assert.equal(converted.cost, SEAT_PRICE, 'the amount in escrow is the seat price, unchanged');
  assert.equal((await refundTxFor(seat.id)).length, 0, 'no refund — conversion is not a cancellation');
  assert.equal(await walletOf(PARENT_A), balAfterBooking, 'no money moved at conversion: no refund, no top-up');

  // The group seat-cancel surface no longer knows this booking — it is
  // an ordinary session now.
  const groupCancel = await api('POST', `/api/group-classes/seats/${seat.id}/cancel`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(groupCancel.status, 404);

  // Idempotent under re-settlement: a second sweep and a lazy settle
  // (via the public read path) both leave the converted pair alone.
  const second = await runGroupClassCutoffSweep(new Date(sweepNow.getTime() + 3600 * 1000));
  assert.equal(second.settledCount, 0);
  const pub = await api('GET', `/api/group-classes/${gc.id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.class.status, 'converted');
  const still = await sessionById(seat.id);
  assert.equal(still.groupClassId, null);
  assert.equal(still.status, 'Scheduled');
  assert.equal((await refundTxFor(seat.id)).length, 0);
  assert.equal(await walletOf(PARENT_A), balAfterBooking);

  // Thereafter it behaves as an ordinary one-to-one booking: the
  // lesson ends, the parent signs off with NO report written (a
  // report never gates release), and escrow releases exactly once.
  await db.update('sessions', seat.id, { lessonEnded: true, lessonEndedAt: new Date().toISOString(), endedByRole: 'Teacher', lessonElapsedMinutes: 60 });
  const teacherBefore = await walletOf(TEACHER);
  const signoff = await api('POST', `/api/sessions/${seat.id}/departure/signoff`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(signoff.status, 200, signoff.text);
  const done = await sessionById(seat.id);
  assert.equal(done.status, 'Completed');
  assert.equal(done.escrowReleased, true);
  assert.equal(done.lessonReport, undefined);
  assert.equal(await walletOf(TEACHER) - teacherBefore, Math.round(SEAT_PRICE * 0.85), 'teacher receives 85% of the seat price, as for any one-to-one lesson');
});

test('minimum met at the cutoff: the class confirms and survives a later single-seat cancellation', async () => {
  const gc = await createClass({ time: '10:00 AM' });
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B');
  await bookSeat(gc.id, PARENT_C, STUDENT_C, 'Learner C');
  const stored = await db.findOne('group_classes', g => g.id === gc.id);
  const sweepNow = new Date(groupClassCutoffMs(stored) + 3600 * 1000);

  const sweep = await runGroupClassCutoffSweep(sweepNow);
  assert.ok(sweep.settledCount >= 1);
  let afterClass = await db.findOne('group_classes', g => g.id === gc.id);
  assert.equal(afterClass.status, 'confirmed');

  // Parent A cancels their seat AFTER confirmation: full refund for A,
  // the class and the other seats carry on.
  const balABefore = await walletOf(PARENT_A);
  const cancel = await api('POST', `/api/group-classes/seats/${seatA.id}/cancel`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(cancel.status, 200, cancel.text);
  assert.equal(cancel.json.refundedAmount, SEAT_PRICE);
  assert.equal(await walletOf(PARENT_A), balABefore + SEAT_PRICE);
  assert.equal((await sessionById(seatA.id)).status, 'Cancelled');
  afterClass = await db.findOne('group_classes', g => g.id === gc.id);
  assert.equal(afterClass.status, 'confirmed', 'a confirmed class is not un-confirmed by a later dropout');
  const remaining = await db.find('sessions', s => s.groupClassId === gc.id);
  assert.equal(remaining.filter(s => s.status === 'Scheduled').length, 2);

  // A parent cannot cancel another parent's seat.
  const otherSeat = remaining.find(s => s.status === 'Scheduled');
  const foreign = await api('POST', `/api/group-classes/seats/${otherSeat.id}/cancel`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(foreign.status, 403);
});

test('teacher cancel refunds every seat in full', async () => {
  const gc = await createClass({ time: '11:00 AM' });
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seatB = (await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];
  const balA = await walletOf(PARENT_A);
  const balB = await walletOf(PARENT_B);

  const res = await api('POST', `/api/group-classes/${gc.id}/cancel`, { token: teacherToken(), body: {} });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.refunded, 2);
  assert.equal(await walletOf(PARENT_A), balA + SEAT_PRICE);
  assert.equal(await walletOf(PARENT_B), balB + SEAT_PRICE);
  for (const seat of [seatA, seatB]) {
    assert.equal((await sessionById(seat.id)).status, 'Cancelled');
    assert.equal((await refundTxFor(seat.id)).length, 1);
  }
  const storedClass = await db.findOne('group_classes', g => g.id === gc.id);
  assert.equal(storedClass.status, 'cancelled');
});

test('teacher no-show refunds every seat and records ONE strike for the occurrence', async () => {
  const gc = await createClass({ time: '12:00 PM' });
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seatB = (await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];
  // The lesson time has passed with no start.
  const pastSlot = { ...(await sessionById(seatA.id)).slot, dateString: futureDateString(-1), day: dayLabelFor(futureDateString(-1)) };
  await db.update('sessions', seatA.id, { slot: pastSlot });
  await db.update('sessions', seatB.id, { slot: pastSlot });
  const strikesBefore = Number((await db.findOne('teachers', t => t.uid === TEACHER))?.noShowStrikes) || 0;
  const balA = await walletOf(PARENT_A);
  const balB = await walletOf(PARENT_B);

  const r1 = await api('POST', `/api/sessions/${seatA.id}/no-show/report-teacher`, { token: parentToken(PARENT_A), body: {} });
  assert.equal(r1.status, 200, r1.text);
  const r2 = await api('POST', `/api/sessions/${seatB.id}/no-show/report-teacher`, { token: parentToken(PARENT_B), body: {} });
  assert.equal(r2.status, 200, r2.text);

  assert.equal(await walletOf(PARENT_A), balA + SEAT_PRICE);
  assert.equal(await walletOf(PARENT_B), balB + SEAT_PRICE);
  const strikesAfter = Number((await db.findOne('teachers', t => t.uid === TEACHER))?.noShowStrikes) || 0;
  assert.equal(strikesAfter - strikesBefore, 1, 'one missed class = one strike, however many parents report it');
});

test('attendance: the teacher marks each seat attended or absent', async () => {
  const gc = await createClass({ time: '1:00 PM' });
  const seatA = (await bookSeat(gc.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seatB = (await bookSeat(gc.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];
  await db.update('group_classes', gc.id, {
    slot: { ...gc.slot, dateString: futureDateString(-1), day: dayLabelFor(futureDateString(-1)) }
  });
  const res = await api('POST', `/api/group-classes/${gc.id}/attendance`, {
    token: teacherToken(),
    body: { marks: [{ sessionId: seatA.id, attended: true }, { sessionId: seatB.id, attended: false }] }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal((await sessionById(seatA.id)).attendance, 'attended');
  assert.equal((await sessionById(seatB.id)).attendance, 'absent');
});

test('series seats: booking the run creates one escrow unit per occurrence', async () => {
  const create = await api('POST', '/api/group-classes', {
    token: teacherToken(),
    body: {
      subject: 'Mathematics', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE,
      minSeats: 2, maxSeats: 6,
      recurrence: { startDate: futureDateString(4), time: '2:00 PM', lessons: 4 }
    }
  });
  assert.equal(create.status, 201, create.text);
  const run = create.json.classes;
  assert.equal(run.length, 4);
  const runId = create.json.groupRunId;

  const balBefore = await walletOf(PARENT_D);
  const book = await api('POST', '/api/group-classes/book-run', {
    token: parentToken(PARENT_D),
    body: { runId, startOccurrenceId: run[0].id, shape: 'series', studentId: STUDENT_D, studentName: 'Learner D' }
  });
  assert.equal(book.status, 201, book.text);
  assert.equal(book.json.seats.length, 4);
  assert.equal(await walletOf(PARENT_D), balBefore - 4 * SEAT_PRICE);
  const classIds = new Set(book.json.seats.map(s => s.groupClassId));
  assert.equal(classIds.size, 4, 'each occurrence holds its own seat');
  for (const seat of book.json.seats) {
    const stored = await sessionById(seat.id);
    assert.equal(stored.cost, SEAT_PRICE);
    assert.equal(stored.groupShape, 'series');
    assert.equal(stored.escrowReleased, undefined);
  }
});

test('bundle seats: the tier price is charged per occurrence seat; a run that cannot supply the tier is refused whole', async () => {
  const create = await api('POST', '/api/group-classes', {
    token: teacherToken(),
    body: {
      subject: 'Mathematics', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE,
      minSeats: 2, maxSeats: 6,
      recurrence: { startDate: futureDateString(5), time: '3:00 PM', lessons: 10 }
    }
  });
  assert.equal(create.status, 201, create.text);
  const run = create.json.classes;

  const balBefore = await walletOf(PARENT_D);
  const book = await api('POST', '/api/group-classes/book-run', {
    token: parentToken(PARENT_D),
    body: { runId: run[0].groupRunId, startOccurrenceId: run[0].id, shape: 'bundle', tier: 'standard', studentId: STUDENT_D, studentName: 'Learner D' }
  });
  // The standard tier needs 12 occurrences; the run has 10 — refused whole.
  assert.equal(book.status, 400, book.text);
  assert.equal(await walletOf(PARENT_D), balBefore, 'a refused bundle charges nothing');

  const starter = await api('POST', '/api/group-classes/book-run', {
    token: parentToken(PARENT_D),
    body: { runId: run[0].groupRunId, startOccurrenceId: run[0].id, shape: 'bundle', tier: 'starter', studentId: STUDENT_D, studentName: 'Learner D' }
  });
  assert.equal(starter.status, 201, starter.text);
  assert.equal(starter.json.seats.length, 8, 'the starter tier books exactly 8 occurrences');
  assert.equal(await walletOf(PARENT_D), balBefore - 8 * SEAT_PRICE, 'starter tier is full rate per seat');
  for (const seat of starter.json.seats) {
    assert.equal(seat.bundleTier, 'starter');
    assert.equal(seat.groupShape, 'bundle');
  }
});

test('per-occurrence independence: in one run, a lone-seat occurrence converts while a two-seat occurrence confirms as a group', async () => {
  const create = await api('POST', '/api/group-classes', {
    token: teacherToken(),
    body: {
      subject: 'Mathematics', level: 'Primary (Ages 6–11)', pricePerSeat: SEAT_PRICE,
      minSeats: 3, maxSeats: 6,
      recurrence: { startDate: futureDateString(4), time: '4:00 PM', lessons: 4 }
    }
  });
  assert.equal(create.status, 201, create.text);
  const run = create.json.classes;
  assert.equal(run.length, 4);
  const [occ1, occ2, occ3] = run;

  const seat1 = (await bookSeat(occ1.id, PARENT_A, STUDENT_A, 'Learner A')).json.seats[0];
  const seat2a = (await bookSeat(occ2.id, PARENT_B, STUDENT_B, 'Learner B')).json.seats[0];
  const seat2b = (await bookSeat(occ2.id, PARENT_C, STUDENT_C, 'Learner C')).json.seats[0];

  // One sweep past the SECOND occurrence's cutoff settles both of the
  // first two occurrences — each on its own seat count.
  const stored2 = await db.findOne('group_classes', g => g.id === occ2.id);
  const sweepNow = new Date(groupClassCutoffMs(stored2) + 3600 * 1000);
  const sweep = await runGroupClassCutoffSweep(sweepNow);
  assert.ok(sweep.settledCount >= 2, 'both due occurrences settle in the one sweep');

  const after1 = await db.findOne('group_classes', g => g.id === occ1.id);
  assert.equal(after1.status, 'converted', 'the lone-seat occurrence converts');
  assert.equal(after1.convertedSessionId, seat1.id);
  const s1 = await sessionById(seat1.id);
  assert.equal(s1.groupClassId, null, 'the converted seat detached');
  assert.equal(s1.convertedFromGroupClassId, occ1.id);
  assert.equal(s1.status, 'Scheduled');
  assert.equal((await refundTxFor(seat1.id)).length, 0, 'conversion refunds nothing');

  const after2 = await db.findOne('group_classes', g => g.id === occ2.id);
  assert.equal(after2.status, 'confirmed', 'the two-seat occurrence confirms as a group, below the stated minimum of 3');
  for (const seat of [seat2a, seat2b]) {
    const s = await sessionById(seat.id);
    assert.equal(s.groupClassId, occ2.id, 'group seats stay group seats');
    assert.equal(s.status, 'Scheduled');
    assert.equal((await refundTxFor(seat.id)).length, 0);
  }

  const after3 = await db.findOne('group_classes', g => g.id === occ3.id);
  assert.equal(after3.status, 'open', 'a later occurrence is untouched by its siblings settling');

  // Re-settlement is a no-op across the whole run.
  const again = await runGroupClassCutoffSweep(new Date(sweepNow.getTime() + 3600 * 1000));
  assert.equal(again.settledCount, 0);
  assert.equal((await sessionById(seat1.id)).groupClassId, null);
});

test('one-to-one monthly bundle (the gap this build closed): tier price charged, count enforced, sibling discount applies', async () => {
  // 12 distinct weekly slots for the standard tier (12 sessions, 5% off).
  const slots = [];
  for (let i = 0; i < 12; i++) {
    const dateString = futureDateString(6 + i * 7);
    slots.push({ day: dayLabelFor(dateString), dateString, time: '4:00 PM' });
  }
  const balBefore = await walletOf(PARENT_A);
  const res = await api('POST', '/api/sessions/book', {
    token: parentToken(PARENT_A),
    body: {
      teacherId: TEACHER, parentId: PARENT_A, studentId: STUDENT_A, studentName: 'Learner A',
      slots, bookingType: 'package', selectedPackage: 'standard'
    }
  });
  assert.equal(res.status, 200, res.text); // /api/sessions/book answers 200
  const perSession = Math.round(TEACHER_RATE * 0.95);
  assert.equal(await walletOf(PARENT_A), balBefore - perSession * 12, 'the 5% bundle discount is actually applied per session');
  const booked = res.json.sessions || [];
  assert.equal(booked.length, 12, `expected 12 booked sessions, got ${booked.length}`);
  for (const s of booked) {
    const stored = await sessionById(s.id);
    assert.equal(stored.cost, perSession);
    assert.equal(stored.bundleTier, 'standard');
  }

  // Wrong slot count for the tier → refused, nothing charged.
  const balBeforeBad = await walletOf(PARENT_B);
  const bad = await api('POST', '/api/sessions/book', {
    token: parentToken(PARENT_B),
    body: {
      teacherId: TEACHER, parentId: PARENT_B, studentId: STUDENT_B, studentName: 'Learner B',
      slots: slots.slice(0, 3), bookingType: 'package', selectedPackage: 'standard'
    }
  });
  assert.equal(bad.status, 400, bad.text);
  assert.equal(await walletOf(PARENT_B), balBeforeBad);

  // Sibling discount: 10% off a single lesson booked as a sibling bundle.
  // Since 11 Dec 2026 the discount is verified server-side (the account
  // must hold 2+ child learners), so give PARENT_C a second child first.
  await db.insert('students', { uid: STUDENT_C, parentUid: PARENT_C, name: 'Learner C' });
  await db.insert('students', { uid: `${STUDENT_C}_sibling`, parentUid: PARENT_C, name: 'Learner C2' });
  const balBeforeSib = await walletOf(PARENT_C);
  const sib = await api('POST', '/api/sessions/book', {
    token: parentToken(PARENT_C),
    body: {
      teacherId: TEACHER, parentId: PARENT_C, studentId: STUDENT_C, studentName: 'Learner C',
      slots: [{ day: dayLabelFor(futureDateString(30)), dateString: futureDateString(30), time: '5:00 PM' }],
      isSiblingBundle: true
    }
  });
  assert.equal(sib.status, 200, sib.text);
  assert.equal(await walletOf(PARENT_C), balBeforeSib - Math.round(TEACHER_RATE * 0.9));
});

test('a group class occupies the teacher\'s slot for one-to-one clash checks', async () => {
  const gc = await createClass({ time: '3:30 PM', startDate: futureDateString(8) });
  const clash = await api('POST', '/api/sessions/book', {
    token: parentToken(PARENT_A),
    body: {
      teacherId: TEACHER, parentId: PARENT_A, studentId: STUDENT_A, studentName: 'Learner A',
      slots: [{ day: gc.slot.day, dateString: gc.slot.dateString, time: '3:30 PM' }]
    }
  });
  assert.equal(clash.status, 409, `expected a clash refusal, got ${clash.status}: ${clash.text}`);
});
