// tests/whatsappNotifications.test.js
//
// Phase 1 — WhatsApp notifications (env-gated dark, Dojah-style).
// Pins:
//   - DISABLED (the production default): notifyWhatsApp is a pure
//     no-op — zero provider attempts, zero log rows, and full user
//     flows (booking) behave exactly as before.
//   - ENABLED: every event sends exactly once, to the phone on the
//     user's record, with the right template and parameters; repeated
//     firing of the same event dedupes on its key; a provider failure
//     is logged 'failed', NEVER propagates into the booking/payout
//     flows, and the same key may retry later (failed rows don't
//     block).
//   - Skip rules: no phone on record -> logged 'skipped_no_phone';
//     per-user opt-out flag -> logged 'skipped_opt_out'; in both
//     cases zero provider attempts for that recipient.
//   - The provider is fully mocked through the __setHttpForTests
//     seam; no real WhatsApp send can happen from this suite.
//   - The retired legacy sender's claim-carrying templates are gone
//     from the codebase (source pin).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<MASKED_SECRET_001>';
process.env.DB_ENCRYPTION_KEY = 'whatsapp-notifications-test-key';
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;
delete process.env.PAYSTACK_SECRET_KEY;
delete process.env.WHATSAPP_NOTIFY_ENABLED;
delete process.env.WHATSAPP_PHONE_NUMBER_ID;
delete process.env.WHATSAPP_ACCESS_TOKEN;

// ---------- provider fake (installed before any send can happen) ----------
const providerCalls = [];
let providerHandler = () => ({ status: 200, body: { messages: [{ id: 'wamid.test.1' }] } });
const fakeHttp = async (url, opts) => {
  providerCalls.push({ url, ...opts });
  return providerHandler(url, opts);
};

const provider = await import('../server/lib/whatsapp/provider.js');
provider.__setHttpForTests(fakeHttp);
const { notifyWhatsApp, WHATSAPP_LOG_COLLECTION } = await import('../server/lib/whatsapp/notify.js');
const { runLessonReminders, maybeRunLessonReminders, selectSessionsForReminder } = await import('../server/lib/lessonReminders.js');
const { grantAcademyEnrollment } = await import('../server/lib/academyPayment.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { processSuccessfulCharge } = await import('../server/routes/payments.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');

const RUN = `wa_${Date.now()}`;
const PARENT = `${RUN}_parent`;
const PARENT_EMAIL = `${RUN}_parent@test.local`;
const PARENT_PHONE_FORMATTED = '2348012345678';
const NOPHONE_PARENT = `${RUN}_parent_nophone`;
const OPTOUT_PARENT = `${RUN}_parent_optout`;
const TEACHER = `${RUN}_teacher`;
const TEACHER_EMAIL = `${RUN}_teacher@test.local`;
const TEACHER_PHONE_FORMATTED = '2348098765432';
const ADMIN = `${RUN}_admin`;
const RATE = 500000; // ₦5,000 in kobo

const authFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, process.env.JWT_SECRET, { expiresIn: '1h' });

let server;
let baseUrl;
const api = async (method, p, { auth, body } = {}) => {
  const res = await fetch(`${baseUrl}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep raw */ }
  return { status: res.status, json, text };
};

const enableWhatsApp = () => {
  process.env.WHATSAPP_NOTIFY_ENABLED = 'true';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-access-token';
};
const disableWhatsApp = () => {
  delete process.env.WHATSAPP_NOTIFY_ENABLED;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.WHATSAPP_ACCESS_TOKEN;
};

const callsFor = (template) => providerCalls.filter((c) => c.body?.template?.name === template);
const logRows = (event) => db.find(WHATSAPP_LOG_COLLECTION, (r) => r.event === event);
const logRow = (dedupeKey) => db.findOne(WHATSAPP_LOG_COLLECTION, (r) => r.dedupeKey === dedupeKey);

before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  // Trigger the one-time db initialization (and its cache load) NOW,
  // before any seeding — see the note above.
  await fetch(`${baseUrl}/api/health`).catch(() => {});

  const seedUser = (u) => db.insert('users', { emailVerified: true, isActive: true, status: 'active', createdAt: new Date().toISOString(), ...u });
  seedUser({ id: PARENT, uid: PARENT, email: PARENT_EMAIL, displayName: 'WhatsApp Parent', role: 'Parent', phone: '08012345678' });
  seedUser({ id: NOPHONE_PARENT, uid: NOPHONE_PARENT, email: `${RUN}_nophone@test.local`, displayName: 'No Phone Parent', role: 'Parent' });
  seedUser({ id: OPTOUT_PARENT, uid: OPTOUT_PARENT, email: `${RUN}_optout@test.local`, displayName: 'Opted Out Parent', role: 'Parent', phone: '08033334444', whatsappOptOut: true });
  seedUser({ id: TEACHER, uid: TEACHER, email: TEACHER_EMAIL, displayName: 'Ada Teacher', role: 'Teacher', phone: '08098765432' });
  seedUser({ id: ADMIN, uid: ADMIN, email: `${RUN}_admin@test.local`, displayName: 'Admin', role: 'Admin' });

  await db.insert('teachers', {
    id: TEACHER, uid: TEACHER, name: 'Ada Teacher', email: TEACHER_EMAIL,
    status: 'verified', verified: true, isApproved: true, rate: RATE,
    subjects: ['Mathematics'], areas: ['Lagos'], languages: ['English'],
    whatsapp: '08098765432',
  });
  for (const uid of [PARENT, NOPHONE_PARENT, OPTOUT_PARENT]) {
    await db.insert('wallets', { id: `wallet_${uid}`, uid, balance: 10000000, escrowBalance: 0, createdAt: new Date().toISOString() });
  }
});

after(async () => {
  disableWhatsApp();
  if (server) await new Promise((r) => server.close(r));
});

// ---------- disabled mode: pure no-op ----------
test('disabled: notifyWhatsApp attempts nothing and logs nothing', async () => {
  disableWhatsApp();
  const before = providerCalls.length;
  const res = await notifyWhatsApp({
    event: 'payout_sent', dedupeKey: `${RUN}:disabled_probe`, userId: TEACHER,
    context: { formattedAmount: '₦1,000' },
  });
  assert.equal(res.outcome, 'disabled');
  assert.equal(providerCalls.length, before, 'zero provider attempts while disabled');
  assert.ok(!logRow(`${RUN}:disabled_probe`), 'zero log rows while disabled');

  const sweep = await maybeRunLessonReminders({ db });
  assert.deepEqual(sweep, { ran: false, reason: 'whatsapp_disabled' }, 'reminder sweep is a clean no-op while disabled');
});

test('disabled: a full wallet booking behaves exactly as before (no calls, no logs)', async () => {
  disableWhatsApp();
  const callsBefore = providerCalls.length;
  const res = await api('POST', '/api/sessions/book', {
    auth: authFor(PARENT, 'Parent'),
    body: {
      teacherId: TEACHER, teacherName: 'Ada Teacher', parentId: PARENT, studentName: 'Kid',
      subject: 'Mathematics',
      slots: [{ day: 'Mon, Feb 1, 2027', dateString: '2027-02-01', time: '9:00 AM' }],
    },
  });
  assert.equal(res.status, 200, `booking succeeds while disabled (got ${res.status}: ${res.text})`);
  assert.equal(providerCalls.length, callsBefore, 'zero provider attempts');
  // Scoped to THIS booking's dedupe keys: the local JSON fallback
  // lazy-loads rows persisted by earlier suite runs, so a whole-
  // collection count is not a stable thing to assert on.
  const session = db.findOne('sessions', (s) => s.parentId === PARENT && s.slot?.dateString === '2027-02-01');
  assert.ok(session, 'the disabled-mode booking still created its session');
  assert.ok(!logRow(`booking_confirmed_parent:${session.id}`), 'zero log rows for the parent event');
  assert.ok(!logRow(`booking_confirmed_teacher:${session.id}`), 'zero log rows for the teacher event');
});

// ---------- enabled: engine semantics ----------
test('enabled: one send per event, right recipient/template/params, logged sent with provider id', async () => {
  enableWhatsApp();
  const res = await notifyWhatsApp({
    event: 'payout_sent', dedupeKey: `${RUN}:unit_payout`, userId: TEACHER, teacherId: TEACHER,
    context: { formattedAmount: '₦12,500' },
  });
  assert.equal(res.outcome, 'sent');
  assert.equal(res.providerMessageId, 'wamid.test.1');

  const calls = callsFor('payout_sent');
  assert.equal(calls.length, 1, 'exactly one provider call');
  const [call] = calls;
  assert.ok(call.url.endsWith('/v21.0/1234567890/messages'), `Cloud API URL (got ${call.url})`);
  assert.equal(call.headers.Authorization, 'Bearer test-access-token');
  assert.equal(call.body.messaging_product, 'whatsapp');
  assert.equal(call.body.to, TEACHER_PHONE_FORMATTED, 'local 080… number formatted to international');
  assert.equal(call.body.template.language.code, 'en');
  const params = call.body.template.components[0].parameters.map((p) => p.text);
  assert.deepEqual(params, ['₦12,500']);

  const row = logRow(`${RUN}:unit_payout`);
  assert.ok(row, 'send is logged');
  assert.equal(row.status, 'sent');
  assert.equal(row.providerMessageId, 'wamid.test.1');
  assert.equal(row.recipientPhone, TEACHER_PHONE_FORMATTED);
  assert.equal(row.template, 'payout_sent');
});

test('dedupe: firing the same event twice sends once', async () => {
  const callsBefore = callsFor('payout_sent').length;
  const again = await notifyWhatsApp({
    event: 'payout_sent', dedupeKey: `${RUN}:unit_payout`, userId: TEACHER, teacherId: TEACHER,
    context: { formattedAmount: '₦12,500' },
  });
  assert.equal(again.outcome, 'duplicate');
  assert.equal(callsFor('payout_sent').length, callsBefore, 'no second provider call');
  assert.equal(db.find(WHATSAPP_LOG_COLLECTION, (r) => r.dedupeKey === `${RUN}:unit_payout`).length, 1, 'still exactly one log row');
});

test('failure: provider error is logged failed, never throws, and the same key may retry', async () => {
  providerHandler = () => ({ status: 500, body: { error: { message: 'boom' } } });
  const failed = await notifyWhatsApp({
    event: 'payout_sent', dedupeKey: `${RUN}:flaky`, userId: TEACHER, teacherId: TEACHER,
    context: { formattedAmount: '₦2,000' },
  });
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.reasonCode, 'PROVIDER_UNAVAILABLE');
  assert.equal(logRow(`${RUN}:flaky`).status, 'failed');
  assert.equal(logRow(`${RUN}:flaky`).reasonCode, 'PROVIDER_UNAVAILABLE');

  providerHandler = () => ({ status: 200, body: { messages: [{ id: 'wamid.retry.1' }] } });
  const retried = await notifyWhatsApp({
    event: 'payout_sent', dedupeKey: `${RUN}:flaky`, userId: TEACHER, teacherId: TEACHER,
    context: { formattedAmount: '₦2,000' },
  });
  assert.equal(retried.outcome, 'sent', 'a failed send does not block a later retry of the same event');
  assert.equal(logRow(`${RUN}:flaky`).status, 'sent');
  assert.equal(db.find(WHATSAPP_LOG_COLLECTION, (r) => r.dedupeKey === `${RUN}:flaky`).length, 1, 'retry reuses the same log row');
  providerHandler = () => ({ status: 200, body: { messages: [{ id: 'wamid.test.1' }] } });
});

test('skips: no phone on record and opt-out are logged, never attempted', async () => {
  const callsBefore = providerCalls.length;
  const noPhone = await notifyWhatsApp({
    event: 'booking_accepted', dedupeKey: `${RUN}:nophone`, userId: NOPHONE_PARENT,
    context: { session: { teacherName: 'Ada Teacher', subject: 'Mathematics', slot: { dateString: '2027-02-01', time: '9:00 AM' } } },
  });
  assert.equal(noPhone.outcome, 'skipped_no_phone');
  assert.equal(logRow(`${RUN}:nophone`).status, 'skipped_no_phone');

  const optedOut = await notifyWhatsApp({
    event: 'booking_accepted', dedupeKey: `${RUN}:optout`, userId: OPTOUT_PARENT,
    context: { session: { teacherName: 'Ada Teacher', subject: 'Mathematics', slot: { dateString: '2027-02-01', time: '9:00 AM' } } },
  });
  assert.equal(optedOut.outcome, 'skipped_opt_out');
  assert.equal(logRow(`${RUN}:optout`).status, 'skipped_opt_out');

  assert.equal(providerCalls.length, callsBefore, 'zero provider attempts for skipped recipients');
});

// ---------- enabled: tutor request events ----------
test('tutor request: received + matched fire once each to the request phone', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Request Parent', phone: '08055551111', email: `${RUN}_req@test.local`,
      subjects: ['Mathematics'], studentClass: 'SS1', lessonMode: 'Online',
    },
  });
  assert.equal(res.status, 200, `request accepted (got ${res.status}: ${res.text})`);
  const received = callsFor('tutor_request_received');
  assert.equal(received.length, 1);
  assert.equal(received[0].body.to, '2348055551111');
  const matched = callsFor('tutor_request_matched');
  assert.equal(matched.length, 1, 'a matching teacher exists, so the matched message fires');
  assert.equal(matched[0].body.to, '2348055551111');
});

test('tutor request: the matched message fires iff the request stored matches', async () => {
  const matchedBefore = callsFor('tutor_request_matched').length;
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Request Parent', phone: '08055552222', email: `${RUN}_req2@test.local`,
      subjects: ['German Language'], studentClass: 'SS1', lessonMode: 'Online',
    },
  });
  assert.equal(res.status, 200);
  assert.equal(callsFor('tutor_request_received').length, 2, 'received fires for every request');
  const stored = db.findOne('tutor_requests', (r) => r.email === `${RUN}_req2@test.local`);
  assert.ok(stored, 'request stored');
  const hasMatches = Array.isArray(stored.matches) && stored.matches.length > 0;
  assert.equal(
    callsFor('tutor_request_matched').length,
    matchedBefore + (hasMatches ? 1 : 0),
    'matched message fires exactly once when matches exist, never when none do',
  );
  assert.equal(Boolean(logRow(`tutor_request_matched:${stored.id}`)), hasMatches, 'log row mirrors the stored matches');
});

// ---------- enabled: booking lifecycle ----------
let acceptedSessionId;
test('wallet booking: booking_confirmed fires to parent and teacher exactly once', async () => {
  const res = await api('POST', '/api/sessions/book', {
    auth: authFor(PARENT, 'Parent'),
    body: {
      teacherId: TEACHER, teacherName: 'Ada Teacher', parentId: PARENT, studentName: 'Kid',
      subject: 'Mathematics',
      slots: [{ day: 'Tue, Feb 2, 2027', dateString: '2027-02-02', time: '10:00 AM' }],
    },
  });
  assert.equal(res.status, 200, `booking succeeds (got ${res.status}: ${res.text})`);
  const session = db.findOne('sessions', (s) => s.parentId === PARENT && s.slot?.dateString === '2027-02-02');
  assert.ok(session, 'session created');
  acceptedSessionId = session.id;

  const toParent = callsFor('booking_confirmed_parent').filter((c) => logRow(`booking_confirmed_parent:${session.id}`));
  assert.equal(toParent.length, 1, 'one parent confirmation');
  const parentCall = callsFor('booking_confirmed_parent').at(-1);
  assert.equal(parentCall.body.to, PARENT_PHONE_FORMATTED);
  const params = parentCall.body.template.components[0].parameters.map((p) => p.text);
  assert.deepEqual(params, ['WhatsApp Parent', 'Ada Teacher', 'Mathematics', '2027-02-02', '10:00 AM']);

  const teacherCall = callsFor('booking_confirmed_teacher').at(-1);
  assert.equal(teacherCall.body.to, TEACHER_PHONE_FORMATTED);
  assert.equal(logRow(`booking_confirmed_parent:${session.id}`).status, 'sent');
  assert.equal(logRow(`booking_confirmed_teacher:${session.id}`).status, 'sent');
});

test('booking accepted: teacher Confirm notifies the parent once', async () => {
  const res = await api('POST', '/api/sessions/respond', {
    auth: authFor(TEACHER, 'Teacher'),
    body: { sessionId: acceptedSessionId, action: 'Confirm' },
  });
  assert.equal(res.status, 200, `confirm succeeds (got ${res.status}: ${res.text})`);
  const calls = callsFor('booking_accepted');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.to, PARENT_PHONE_FORMATTED);
});

test('booking declined: teacher Reject notifies the parent once', async () => {
  const book = await api('POST', '/api/sessions/book', {
    auth: authFor(PARENT, 'Parent'),
    body: {
      teacherId: TEACHER, teacherName: 'Ada Teacher', parentId: PARENT, studentName: 'Kid',
      subject: 'Mathematics',
      slots: [{ day: 'Wed, Feb 3, 2027', dateString: '2027-02-03', time: '10:00 AM' }],
    },
  });
  assert.equal(book.status, 200);
  const session = db.findOne('sessions', (s) => s.parentId === PARENT && s.slot?.dateString === '2027-02-03');
  const res = await api('POST', '/api/sessions/respond', {
    auth: authFor(TEACHER, 'Teacher'),
    body: { sessionId: session.id, action: 'Reject' },
  });
  assert.equal(res.status, 200, `reject succeeds (got ${res.status}: ${res.text})`);
  const calls = callsFor('booking_declined');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.to, PARENT_PHONE_FORMATTED);
});

test('card booking: processSuccessfulCharge notifies both parties; re-delivery adds nothing', async () => {
  const parentBefore = callsFor('booking_confirmed_parent').length;
  const teacherBefore = callsFor('booking_confirmed_teacher').length;
  const args = {
    reference: `${RUN}_card_ref`,
    parentId: PARENT,
    paymentType: 'session_booking',
    amountNgnMinor: RATE,
    customerEmail: PARENT_EMAIL,
    metadata: {
      teacherId: TEACHER, teacherName: 'Ada Teacher', subject: 'Mathematics', studentName: 'Kid',
      slots: [{ day: 'Fri, Feb 5, 2027', dateString: '2027-02-05', time: '11:00 AM' }],
    },
  };
  const first = await processSuccessfulCharge(args);
  assert.equal(first.outcome, 'booked');
  assert.equal(callsFor('booking_confirmed_parent').length, parentBefore + 1, 'parent notified once');
  assert.equal(callsFor('booking_confirmed_teacher').length, teacherBefore + 1, 'teacher notified once');

  const second = await processSuccessfulCharge(args);
  assert.equal(second.outcome, 'already_processed');
  assert.equal(callsFor('booking_confirmed_parent').length, parentBefore + 1, 're-delivery sends nothing more');
  assert.equal(callsFor('booking_confirmed_teacher').length, teacherBefore + 1);
});

// ---------- enabled: lesson lifecycle ----------
test('lesson report: completion notifies the parent; the teacher book write dedupes', async () => {
  const sessionId = `${RUN}_report_session`;
  await db.insert('sessions', {
    id: sessionId, parentId: PARENT, parentEmail: PARENT_EMAIL, teacherId: TEACHER,
    teacherName: 'Ada Teacher', studentId: `${RUN}_student`, studentName: 'Kid',
    subject: 'Mathematics', status: 'Scheduled', cost: RATE,
    slot: { day: 'Mon, Nov 30, 2026', dateString: '2026-11-30', time: '9:00 AM' },
    createdAt: new Date().toISOString(),
  });
  const complete = await api('POST', `/api/sessions/${sessionId}/complete`, {
    auth: authFor(TEACHER, 'Teacher'),
    body: { classSummary: 'Covered quadratic equations.', homework: 'Exercises 4.1', topicsCovered: 'Quadratics', studentEngagement: 'High', nextFocus: 'Word problems' },
  });
  assert.equal(complete.status, 200, `completion succeeds (got ${complete.status}: ${complete.text})`);
  assert.equal(callsFor('lesson_report_ready').length, 1, 'parent told the report is ready');
  assert.equal(callsFor('lesson_report_ready')[0].body.to, PARENT_PHONE_FORMATTED);

  const bookWrite = await api('POST', `/api/sessions/${sessionId}/communication-book`, {
    auth: authFor(TEACHER, 'Teacher'),
    body: { classSummary: 'Covered quadratic equations (edited).', homework: 'Exercises 4.1' },
  });
  assert.equal(bookWrite.status, 200, `book write succeeds (got ${bookWrite.status}: ${bookWrite.text})`);
  assert.equal(callsFor('lesson_report_ready').length, 1, 'second write updates the diary without re-messaging the parent');
});

test('sign-off: teacher ending the lesson prompts the parent on WhatsApp', async () => {
  const sessionId = `${RUN}_signoff_session`;
  await db.insert('sessions', {
    id: sessionId, parentId: PARENT, parentEmail: PARENT_EMAIL, teacherId: TEACHER,
    teacherName: 'Ada Teacher', studentId: `${RUN}_student`, studentName: 'Kid',
    subject: 'Mathematics', status: 'Scheduled', cost: RATE,
    slot: { day: 'Mon, Nov 30, 2026', dateString: '2026-11-30', time: '8:00 AM' },
    createdAt: new Date().toISOString(),
  });
  const res = await api('POST', `/api/sessions/${sessionId}/end`, { auth: authFor(TEACHER, 'Teacher'), body: {} });
  assert.equal(res.status, 200, `end succeeds (got ${res.status}: ${res.text})`);
  const calls = callsFor('signoff_needed');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.to, PARENT_PHONE_FORMATTED);
});

test('lesson arrival: teacher clock-in notifies the parent (no PIN in the message)', async () => {
  const sessionId = `${RUN}_arrival_session`;
  const today = new Date();
  const iso = today.toISOString().slice(0, 10);
  await db.insert('sessions', {
    id: sessionId, parentId: PARENT, parentEmail: PARENT_EMAIL, teacherId: TEACHER,
    teacherName: 'Ada Teacher', studentId: `${RUN}_student`, studentName: 'Kid',
    subject: 'Mathematics', status: 'Scheduled', cost: RATE, arrivalPin: '4321',
    slot: { day: iso, dateString: iso, time: '12:00 AM' },
    createdAt: new Date().toISOString(),
  });
  const res = await api('POST', `/api/sessions/${sessionId}/handshake/verify`, {
    auth: authFor(TEACHER, 'Teacher'),
    body: { pin: '4321' },
  });
  assert.equal(res.status, 200, `handshake succeeds (got ${res.status}: ${res.text})`);
  const calls = callsFor('lesson_arrival');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.to, PARENT_PHONE_FORMATTED);
  assert.ok(!JSON.stringify(calls[0].body).includes('4321'), 'the arrival PIN is never a message parameter');
});

// ---------- enabled: payout + academy ----------
test('payout: admin approval notifies the teacher the money is on its way', async () => {
  const payoutId = `${RUN}_payout`;
  await db.insert('payout_requests', {
    id: payoutId, teacherId: TEACHER, amount: 1250000, status: 'pending',
    bankDetails: { accountNumber: '0123456789', bankCode: '058', accountName: 'Ada Teacher' },
    createdAt: new Date().toISOString(),
  });
  const res = await api('POST', `/api/admin/payouts/${payoutId}/respond`, {
    auth: authFor(ADMIN, 'Admin'),
    body: { action: 'approve' },
  });
  assert.equal(res.status, 200, `payout approval succeeds (got ${res.status}: ${res.text})`);
  const mine = callsFor('payout_sent').filter((c) => c.body.to === TEACHER_PHONE_FORMATTED);
  assert.ok(mine.length >= 1, 'teacher notified');
  const row = logRow(`payout_sent:${payoutId}`);
  assert.ok(row && row.status === 'sent', 'payout send logged');
  const params = mine.at(-1).body.template.components[0].parameters.map((p) => p.text);
  assert.deepEqual(params, ['₦12,500']);
});

test('academy: a granted enrolment confirms to the teacher on WhatsApp', async () => {
  const record = {
    id: `${RUN}_academy_payment`, reference: `${RUN}_academy_ref`, teacherId: TEACHER,
    teacherRecordId: TEACHER, method: 'wallet', status: 'reserved',
    walletPortionMinor: 5000000, cardPortionMinor: 0, totalMinor: 5000000,
    createdAt: new Date().toISOString(),
  };
  await db.insert('academy_payments', record);
  const teacher = db.findOne('teachers', (t) => t.id === TEACHER);
  const settled = await grantAcademyEnrollment(db, { record, teacher });
  assert.ok(settled, 'grant settles');
  const calls = callsFor('academy_enrolment_confirmed');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.to, TEACHER_PHONE_FORMATTED);
  assert.equal(logRow(`academy_enrolment_confirmed:${record.reference}`).status, 'sent');
});

// ---------- reminders ----------
test('reminders: only tomorrow\'s Scheduled lessons, both parties, deduped on re-run', async () => {
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  // The reminder sweep selects in the Africa/Lagos frame (time-anchor
  // fix, 4 Dec 2026), so today/tomorrow here are Lagos calendar
  // dates. Lagos has no DST: +24h advances the Lagos date by exactly
  // one day, at any hour the suite happens to run.
  const lagosYmd = (d) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(d);
    const v = {};
    for (const p of parts) if (p.type !== 'literal') v[p.type] = p.value;
    return `${v.year}-${v.month}-${v.day}`;
  };
  const today = lagosYmd(now);
  const tomorrow = lagosYmd(new Date(now.getTime() + dayMs));
  const mk = (id, status, dateString) => ({
    id, parentId: PARENT, teacherId: TEACHER, teacherName: 'Ada Teacher',
    studentName: 'Kid', subject: 'Mathematics', status, cost: RATE,
    slot: { day: dateString, dateString, time: '10:00 AM' }, createdAt: new Date().toISOString(),
  });
  await db.insert('sessions', mk(`${RUN}_remind_ok`, 'Scheduled', tomorrow));
  await db.insert('sessions', mk(`${RUN}_remind_pending`, 'Pending Confirmation', tomorrow));
  await db.insert('sessions', mk(`${RUN}_remind_today`, 'Scheduled', today));

  const selected = selectSessionsForReminder(db.find('sessions', () => true), now);
  assert.ok(selected.some((s) => s.id === `${RUN}_remind_ok`), 'tomorrow Scheduled selected');
  assert.ok(!selected.some((s) => s.id === `${RUN}_remind_pending`), 'unconfirmed booking not reminded');
  assert.ok(!selected.some((s) => s.id === `${RUN}_remind_today`), 'today\'s lesson not reminded by the day-before sweep');

  const result = await runLessonReminders({ db, now });
  assert.equal(result.ran, true);
  const parentRow = logRow(`lesson_reminder:parent:${RUN}_remind_ok`);
  const teacherRow = logRow(`lesson_reminder:teacher:${RUN}_remind_ok`);
  assert.ok(parentRow && parentRow.status === 'sent', 'parent reminded');
  assert.ok(teacherRow && teacherRow.status === 'sent', 'teacher reminded');
  assert.equal(parentRow.recipientPhone, PARENT_PHONE_FORMATTED);
  assert.equal(teacherRow.recipientPhone, TEACHER_PHONE_FORMATTED);
  assert.ok(!logRow(`lesson_reminder:parent:${RUN}_remind_pending`), 'unconfirmed booking never reminded');
  assert.ok(!logRow(`lesson_reminder:parent:${RUN}_remind_today`), 'today\'s lesson never reminded by the day-before sweep');

  await runLessonReminders({ db, now });
  assert.equal(db.find(WHATSAPP_LOG_COLLECTION, (r) => r.dedupeKey === `lesson_reminder:parent:${RUN}_remind_ok`).length, 1, 're-running the sweep the same day sends nothing twice');
  assert.equal(db.find(WHATSAPP_LOG_COLLECTION, (r) => r.dedupeKey === `lesson_reminder:teacher:${RUN}_remind_ok`).length, 1);
});

// ---------- failure isolation across a real flow ----------
test('failure isolation: a dead provider never fails a booking', async () => {
  providerHandler = () => ({ status: 503, body: {} });
  const res = await api('POST', '/api/sessions/book', {
    auth: authFor(PARENT, 'Parent'),
    body: {
      teacherId: TEACHER, teacherName: 'Ada Teacher', parentId: PARENT, studentName: 'Kid',
      subject: 'Mathematics',
      slots: [{ day: 'Thu, Feb 4, 2027', dateString: '2027-02-04', time: '10:00 AM' }],
    },
  });
  assert.equal(res.status, 200, `booking succeeds despite provider failure (got ${res.status}: ${res.text})`);
  const session = db.findOne('sessions', (s) => s.parentId === PARENT && s.slot?.dateString === '2027-02-04');
  assert.equal(logRow(`booking_confirmed_parent:${session.id}`).status, 'failed', 'failure is on the log, not on the parent');
  providerHandler = () => ({ status: 200, body: { messages: [{ id: 'wamid.test.1' }] } });
});

// ---------- hygiene + source pins ----------
test('hygiene: no parameter of any send ever rendered "undefined"', () => {
  for (const call of providerCalls) {
    assert.ok(!JSON.stringify(call.body).includes('undefined'), `no undefined in ${call.body.template.name} payload`);
  }
});

test('source pins: cron wiring present; legacy claim templates retired', () => {
  assert.ok(SERVER_JS.includes('maybeRunLessonReminders({ db })'), 'daily cron runs the reminder sweep');
  const legacy = fs.readFileSync(path.join(__dirname, '..', 'server', 'services', 'whatsapp.js'), 'utf8');
  assert.ok(!legacy.includes('Tutor Fit Guarantee'), 'banned claim gone from the WhatsApp service');
  assert.ok(!legacy.includes('TERMII'), 'retired Termii free-text sender is gone');
  const notifySrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'lib', 'whatsapp', 'notify.js'), 'utf8');
  assert.ok(notifySrc.includes("WHATSAPP_LOG_COLLECTION = 'whatsapp_notifications'"), 'send log collection is the pinned one');
});
