// Admin announcement tests.
//
// Contract under test:
//   - Audiences: approved_teachers (the admin-stats definition: verified
//     flag or status verified/active), all_teachers, parents (union of
//     Parent-role users and parents-collection rows, as in
//     GET /api/admin/parents).
//   - Hygiene is the doc-reminder sweep's: fixture teacher uids,
//     rejected/deleted/suspended teachers, @eduvista.com fixture
//     mailboxes — plus @test.com / @eduvistar.com test patterns — never
//     receive announcements.
//   - Each recipient gets an in-app notification in the exact shape the
//     shared createNotification helper writes ({ userId, type, title,
//     body, read: false }) and — when a mail provider is configured — an
//     email whose body carries THEIR first name and THEIR page URL.
//   - With no mail provider configured the mailer is never invoked
//     (skippedNoProvider), but notifications are still created.
//   - Per-recipient failures are isolated; an identical re-send within
//     10 minutes returns the prior result with duplicate:true.
//   - The endpoints require an Admin token.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'admin-announcements-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const {
  ANNOUNCEMENT_AUDIENCES,
  resolveAnnouncementRecipients,
  personaliseBody,
  sendAnnouncement,
  clearAnnouncementDuplicateGuard,
} = await import('../server/lib/announcements.js');
const { sendTransactionalEmail, readSentEmails } = await import('../server/services/email.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

// ── Fixtures ────────────────────────────────────────────────────────────────
const approvedTeacher = { id: 't_a', uid: 'u_a', name: 'Adaeze Okafor', username: 'adaeze', status: 'verified', verified: true };
const flagApprovedTeacher = { id: 't_b', uid: 'u_b', name: 'Bello Musa', username: 'bello', status: 'pending_approval', verified: true };
const pendingTeacher = { id: 't_c', uid: 'u_c', name: 'Pending Pat', username: 'pat', status: 'pending_approval', verified: false };
const rejectedTeacher = { id: 't_d', uid: 'u_d', name: 'Rejected Rob', username: 'rob', status: 'rejected', verified: false };
const suspendedTeacher = { id: 't_e', uid: 'u_e', name: 'Suspended Sue', username: 'sue', status: 'suspended', verified: false };
const fixtureUidTeacher = { id: 't_f', uid: 'teacher_1', name: 'Seed One', username: 'seed', status: 'verified', verified: true };
const fixtureMailTeacher = { id: 't_g', uid: 'u_g', name: 'Fixture Mail', username: 'fixmail', status: 'verified', verified: true };
const testMailTeacher = { id: 't_h', uid: 'u_h', name: 'Test Mail', username: 'testmail', status: 'verified', verified: true };
const noEmailTeacher = { id: 't_i', uid: 'u_i', name: 'No Email', username: 'noemail', status: 'verified', verified: true };

const userFor = (teacher, email) => ({ uid: teacher.uid, email, displayName: teacher.name, role: 'Teacher' });

const allTeachers = [
  approvedTeacher, flagApprovedTeacher, pendingTeacher, rejectedTeacher,
  suspendedTeacher, fixtureUidTeacher, fixtureMailTeacher, testMailTeacher, noEmailTeacher,
];
const allUsers = [
  userFor(approvedTeacher, 'adaeze@gmail.com'),
  userFor(flagApprovedTeacher, 'bello@gmail.com'),
  userFor(pendingTeacher, 'pat@gmail.com'),
  userFor(rejectedTeacher, 'rob@gmail.com'),
  userFor(suspendedTeacher, 'sue@gmail.com'),
  userFor(fixtureUidTeacher, 'seed@gmail.com'),
  userFor(fixtureMailTeacher, 'fixture@eduvista.com'),
  userFor(testMailTeacher, 'testy@test.com'),
  // noEmailTeacher deliberately has no user record and no teacher.email
  { uid: 'p_1', email: 'parent@gmail.com', displayName: 'Pat Parent', role: 'Parent' },
  { uid: 'p_3', email: 'parent@eduvista.com', displayName: 'Fixture Parent', role: 'Parent' },
  { uid: 'p_4', email: 'dual@gmail.com', displayName: 'Dual Dee', role: 'Teacher' },
];
const allParents = [
  { uid: 'p_2', email: 'rowparent@gmail.com', name: 'Row Parent' },
  { uid: 'p_1', email: 'parent@gmail.com', name: 'Pat Parent' },
];

const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
  insert: async (name, doc) => {
    const rows = collections[name] || (collections[name] = []);
    const rec = { id: doc.id || `id_${name}_${rows.length + 1}`, createdAt: new Date().toISOString(), ...doc };
    rows.push(rec);
    return rec;
  },
  update: async () => null,
});

const baseDb = () => fakeDb({
  teachers: allTeachers.map((t) => ({ ...t })),
  users: allUsers.map((u) => ({ ...u })),
  parents: allParents.map((p) => ({ ...p })),
  notifications: [],
});

// ── Audience resolution ─────────────────────────────────────────────────────
test('audiences: the three v1 audiences are exactly as specified', () => {
  assert.deepEqual(ANNOUNCEMENT_AUDIENCES, ['approved_teachers', 'all_teachers', 'parents']);
});

test('resolution: approved_teachers uses the admin-stats definition and full hygiene', () => {
  const recipients = resolveAnnouncementRecipients({ db: baseDb(), audience: 'approved_teachers' });
  const uids = recipients.map((r) => r.userId).sort();
  // u_a (status verified), u_b (verified flag despite pending status),
  // u_i (verified, no email — still a recipient, notification-only).
  // Excluded: pending u_c, rejected u_d, suspended u_e, fixture uid
  // teacher_1, fixture mailbox u_g, test mailbox u_h.
  assert.deepEqual(uids, ['u_a', 'u_b', 'u_i']);
  const adaeze = recipients.find((r) => r.userId === 'u_a');
  assert.equal(adaeze.email, 'adaeze@gmail.com');
  assert.equal(adaeze.firstName, 'Adaeze');
  assert.equal(adaeze.pageUrl, 'https://eduvistar.com/teacher/adaeze', 'page URL comes from the share-kit origin helper');
  const noEmail = recipients.find((r) => r.userId === 'u_i');
  assert.equal(noEmail.email, '', 'no reachable address is an empty email, not a crash');
});

test('resolution: all_teachers adds pending teachers but keeps hygiene', () => {
  const recipients = resolveAnnouncementRecipients({ db: baseDb(), audience: 'all_teachers' });
  assert.deepEqual(recipients.map((r) => r.userId).sort(), ['u_a', 'u_b', 'u_c', 'u_i']);
});

test('resolution: parents is the union of Parent users and parents rows, fixtures excluded', () => {
  const recipients = resolveAnnouncementRecipients({ db: baseDb(), audience: 'parents' });
  assert.deepEqual(recipients.map((r) => r.userId).sort(), ['p_1', 'p_2']);
  const row = recipients.find((r) => r.userId === 'p_2');
  assert.equal(row.email, 'rowparent@gmail.com');
  assert.equal(row.firstName, 'Row');
  assert.equal(row.pageUrl, '', 'parents have no teacher page URL');
});

test('resolution: an unknown audience throws', () => {
  assert.throws(() => resolveAnnouncementRecipients({ db: baseDb(), audience: 'everyone' }), /Unknown announcement audience/);
});

test('personaliseBody substitutes first name and page URL everywhere', () => {
  const out = personaliseBody('Hello {firstName}, see {pageUrl} — yes, {pageUrl}', { firstName: 'Adaeze', pageUrl: 'https://eduvistar.com/teacher/adaeze' });
  assert.equal(out, 'Hello Adaeze, see https://eduvistar.com/teacher/adaeze — yes, https://eduvistar.com/teacher/adaeze');
});

// ── Fan-out ─────────────────────────────────────────────────────────────────
test('fan-out: emails carry each teacher their own name and page URL; notifications use the exact helper shape', async () => {
  clearAnnouncementDuplicateGuard();
  const collections = { teachers: allTeachers.map((t) => ({ ...t })), users: allUsers.map((u) => ({ ...u })), parents: [], notifications: [] };
  const db = fakeDb(collections);
  const emailCalls = [];
  const result = await sendAnnouncement({
    db,
    audience: 'approved_teachers',
    subject: 'Your EduVistar page is live — share it and get booked',
    body: 'Hello {firstName},\n\nYour page: {pageUrl}',
    notificationText: 'Your public page is live.',
    mailConfigured: true,
    sendEmail: async (args) => { emailCalls.push(args); return true; },
  });
  assert.equal(result.recipients, 3);
  assert.equal(result.emailsSent, 2, 'two recipients have reachable addresses');
  assert.equal(result.emailsFailed, 0);
  assert.equal(result.skippedNoEmail, 1);
  assert.equal(result.notificationsCreated, 3);

  const adaezeMail = emailCalls.find((c) => c.to === 'adaeze@gmail.com');
  assert.match(adaezeMail.body, /Hello Adaeze,/);
  assert.match(adaezeMail.body, /https:\/\/eduvistar\.com\/teacher\/adaeze/);
  const belloMail = emailCalls.find((c) => c.to === 'bello@gmail.com');
  assert.match(belloMail.body, /Hello Bello,/);
  assert.match(belloMail.body, /teacher\/bello/);

  assert.equal(collections.notifications.length, 3, 'one notification per recipient, written through db.insert');
  const notif = collections.notifications.find((n) => n.userId === 'u_a');
  assert.deepEqual(
    { userId: notif.userId, type: notif.type, title: notif.title, body: notif.body, read: notif.read },
    {
      userId: 'u_a',
      type: 'announcement',
      title: 'Your EduVistar page is live — share it and get booked',
      body: 'Your public page is live.',
      read: false,
    },
    'notification record matches the createNotification helper shape the bell renderer reads (title/body/type/read)'
  );
});

test('fan-out: notification text falls back to the subject when not provided', async () => {
  clearAnnouncementDuplicateGuard();
  const collections = { teachers: [{ ...approvedTeacher }], users: [userFor(approvedTeacher, 'adaeze@gmail.com')], parents: [], notifications: [] };
  const db = fakeDb(collections);
  await sendAnnouncement({
    db, audience: 'approved_teachers', subject: 'Fallback Subject', body: 'Body',
    mailConfigured: true, sendEmail: async () => true,
  });
  assert.equal(collections.notifications[0].body, 'Fallback Subject');
});

test('fan-out: one failing email never stops the rest', async () => {
  clearAnnouncementDuplicateGuard();
  const db = baseDb();
  const result = await sendAnnouncement({
    db,
    audience: 'approved_teachers',
    subject: 'Isolation check',
    body: 'Hello {firstName}',
    mailConfigured: true,
    sendEmail: async ({ to }) => {
      if (to === 'adaeze@gmail.com') throw new Error('SMTP exploded');
      return true;
    },
  });
  assert.equal(result.emailsFailed, 1);
  assert.equal(result.emailsSent, 1, 'the other addressed recipient still got their email');
  assert.equal(result.notificationsCreated, 3, 'notifications are unaffected by email failures');
});

test('fan-out: no mail provider → mailer never invoked, notifications still created', async () => {
  clearAnnouncementDuplicateGuard();
  const collections = { teachers: allTeachers.map((t) => ({ ...t })), users: allUsers.map((u) => ({ ...u })), parents: [], notifications: [] };
  const db = fakeDb(collections);
  let sendCalls = 0;
  const result = await sendAnnouncement({
    db,
    audience: 'approved_teachers',
    subject: 'No provider check',
    body: 'Hello {firstName}',
    mailConfigured: false,
    sendEmail: async () => { sendCalls += 1; return true; },
  });
  assert.equal(sendCalls, 0, 'the mailer must not even be invoked without a provider');
  assert.equal(result.emailsSent, 0);
  assert.equal(result.skippedNoProvider, 2, 'both addressed recipients are counted as skipped for no provider');
  assert.equal(result.skippedNoEmail, 1);
  assert.equal(result.notificationsCreated, 3, 'dashboards still receive the announcement');
});

test('fan-out: an injected createNotification (the server.js helper signature) is honoured', async () => {
  clearAnnouncementDuplicateGuard();
  const db = baseDb();
  const created = [];
  const result = await sendAnnouncement({
    db,
    audience: 'approved_teachers',
    subject: 'Helper signature',
    body: 'Body',
    mailConfigured: true,
    sendEmail: async () => true,
    createNotification: async (userId, type, title, body) => {
      const rec = { userId, type, title, body, read: false };
      created.push(rec);
      return rec;
    },
  });
  assert.equal(result.notificationsCreated, 3);
  assert.equal(created.length, 3);
  assert.equal(created[0].type, 'announcement');
});

test('duplicate guard: an identical re-send within 10 minutes returns the prior result', async () => {
  clearAnnouncementDuplicateGuard();
  const db = baseDb();
  let sendCalls = 0;
  const args = {
    db, audience: 'approved_teachers', subject: 'Dup subject', body: 'Dup body',
    mailConfigured: true, sendEmail: async () => { sendCalls += 1; return true; },
    now: new Date('2026-12-01T10:00:00.000Z'),
  };
  const first = await sendAnnouncement(args);
  assert.equal(first.duplicate, false);
  const callsAfterFirst = sendCalls;

  const second = await sendAnnouncement({ ...args, now: new Date('2026-12-01T10:05:00.000Z') });
  assert.equal(second.duplicate, true);
  assert.equal(second.recipients, first.recipients);
  assert.equal(sendCalls, callsAfterFirst, 'no email is re-sent for a duplicate');

  const different = await sendAnnouncement({ ...args, body: 'A different body', now: new Date('2026-12-01T10:06:00.000Z') });
  assert.equal(different.duplicate, false, 'different content is a new announcement');

  const later = await sendAnnouncement({ ...args, now: new Date('2026-12-01T10:11:00.000Z') });
  assert.equal(later.duplicate, false, 'after the 10-minute window the same send runs again');
});

// ── Email template ──────────────────────────────────────────────────────────
test('template: announcement renders the personalised body and the recipient page link', () => {
  const to = `announce_${Date.now().toString(36)}@test.local`;
  const record = sendTransactionalEmail(to, 'Your EduVistar page is live — share it and get booked', 'announcement', {
    displayName: 'Adaeze Okafor',
    firstName: 'Adaeze',
    body: 'Hello Adaeze,\n\nYour page: https://eduvistar.com/teacher/adaeze\n\n— The EduVista Africa team',
    pageUrl: 'https://eduvistar.com/teacher/adaeze',
  });
  assert.equal(record.template, 'announcement');
  assert.equal(record.status, 'not_sent_no_provider', 'no provider in this test process — the log must say so');
  assert.match(record.body, /Hello Adaeze,/);
  assert.match(record.body, /https:\/\/eduvistar\.com\/teacher\/adaeze/);
  assert.match(record.htmlBody, /View Your Page/);
  assert.match(record.htmlBody, /https:\/\/eduvistar\.com\/teacher\/adaeze/);
  const logged = readSentEmails().filter((e) => e.to === to && e.template === 'announcement');
  assert.equal(logged.length, 1, 'the send is recorded in the mailer log (and so appears in the admin email log)');
});

// ── Endpoints ───────────────────────────────────────────────────────────────
let server;
let base;
const post = async (url, body, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};
const get = async (url, { token } = {}) => {
  const res = await fetch(`${base}${url}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

const adminToken = () => jwt.sign({ uid: 'announce_admin', role: 'Admin', email: 'a@test.local' }, process.env.JWT_SECRET);
const teacherToken = () => jwt.sign({ uid: 'announce_teacher', role: 'Teacher', email: 't@test.local' }, process.env.JWT_SECRET);

test('endpoint: announcements reject anonymous and non-admin callers', async () => {
  const anon = await post('/api/admin/announcements', { subject: 'x', body: 'y' });
  assert.equal(anon.status, 401, anon.text);
  const asTeacher = await post('/api/admin/announcements', { subject: 'x', body: 'y' }, { token: teacherToken() });
  assert.equal(asTeacher.status, 403, asTeacher.text);
  const countAnon = await get('/api/admin/announcements/count');
  assert.equal(countAnon.status, 401, countAnon.text);
});

test('endpoint: validation — unknown audience and missing subject/body are 400s', async () => {
  const badAudience = await post('/api/admin/announcements', { audience: 'everyone', subject: 'x', body: 'y' }, { token: adminToken() });
  assert.equal(badAudience.status, 400, badAudience.text);
  const missing = await post('/api/admin/announcements', { audience: 'parents' }, { token: adminToken() });
  assert.equal(missing.status, 400, missing.text);
  const badCount = await get('/api/admin/announcements/count?audience=everyone', { token: adminToken() });
  assert.equal(badCount.status, 400, badCount.text);
});

test('endpoint: count preview and a real send agree; no provider means zero emails but full notifications', async () => {
  const count = await get('/api/admin/announcements/count?audience=approved_teachers', { token: adminToken() });
  assert.equal(count.status, 200, count.text);
  assert.equal(typeof count.json.recipients, 'number');

  const subject = `Share kit launch (endpoint test ${Date.now().toString(36)})`;
  const sent = await post('/api/admin/announcements', {
    audience: 'approved_teachers',
    subject,
    body: 'Hello {firstName},\n\nYour page: {pageUrl}',
    notificationText: 'Your public page is live.',
  }, { token: adminToken() });
  assert.equal(sent.status, 200, sent.text);
  assert.equal(sent.json.success, true);
  assert.equal(sent.json.recipients, count.json.recipients, 'the send reaches exactly the previewed audience');
  assert.equal(sent.json.notificationsCreated, sent.json.recipients, 'every recipient gets an in-app notification');
  assert.equal(sent.json.emailsSent, 0, 'no mail provider is configured in this test process, so nothing may be sent');
  assert.equal(sent.json.duplicate, false);

  const again = await post('/api/admin/announcements', {
    audience: 'approved_teachers',
    subject,
    body: 'Hello {firstName},\n\nYour page: {pageUrl}',
    notificationText: 'Your public page is live.',
  }, { token: adminToken() });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.duplicate, true, 'an immediate identical re-send is reported as a duplicate, not re-sent');
});
