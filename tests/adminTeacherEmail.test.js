// Admin → one teacher direct email + WhatsApp hand-off tests.
//
// Contract under test:
//   - A teacher's signup email resolves exactly like the announcement
//     recipients do: the linked users record (by uid) is authoritative,
//     the teacher record's own email field is the fallback.
//   - The email appears ONLY in admin payloads (GET /api/admin/teachers).
//     Public teacher payloads (GET /api/teachers, GET /api/teachers/:uid)
//     stay email-free — sanitizePublicTeacher strips it, pinned here.
//   - POST /api/admin/teachers/:id/email is Admin-only, validates
//     subject/message (non-empty, capped), 404s unknown teachers, 422s a
//     teacher with no email on file, and sends through the shared mailer
//     so the send is recorded in 'sentEmails' under the
//     'admin_direct_email' template. Unlike announcements there is NO
//     fixture/test-pattern exclusion and NO duplicate guard: the admin is
//     writing to one specific teacher.
//   - With no mail provider configured the mailer records
//     not_sent_no_provider and the endpoint reports sent:false honestly.
//   - The WhatsApp action is a wa.me hand-off built by
//     src/utils/whatsappLink.js: digits-only normalization (the same the
//     dossier always inlined), URL-encoded message, plain open-chat link
//     for an empty message, '' when no phone is on file. Nothing is
//     logged for the hand-off.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'admin-teacher-email-test-secret';
process.env.DB_ENCRYPTION_KEY = 'admin-teacher-email-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const {
  resolveTeacherSignupEmail,
  sendAdminTeacherEmail,
  SUBJECT_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
} = await import('../server/lib/adminTeacherContact.js');
const { buildWhatsAppLink, normalizeWhatsAppNumber } = await import('../src/utils/whatsappLink.js');
const { readSentEmails } = await import('../server/services/email.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

// ── Lib: signup email resolution (fake db, announcements-style) ────────────
const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
  insert: async (name, doc) => {
    const rows = collections[name] || (collections[name] = []);
    const rec = { id: doc.id || `id_${name}_${rows.length + 1}`, ...doc };
    rows.push(rec);
    return rec;
  },
  update: async () => null,
});

test('resolution: users record wins over the teacher record email', () => {
  const db = fakeDb({
    teachers: [{ uid: 'u_1', email: 'stale@teacher.example' }],
    users: [{ uid: 'u_1', email: 'signup@gmail.com' }],
  });
  assert.equal(resolveTeacherSignupEmail({ db, teacher: { uid: 'u_1', email: 'stale@teacher.example' } }), 'signup@gmail.com');
});

test('resolution: falls back to the teacher record email when no user record', () => {
  const db = fakeDb({ teachers: [], users: [] });
  assert.equal(resolveTeacherSignupEmail({ db, teacher: { uid: 'u_2', email: 'only@gmail.com' } }), 'only@gmail.com');
});

test('resolution: empty string when neither record carries an email', () => {
  const db = fakeDb({ teachers: [], users: [{ uid: 'u_3', email: '' }] });
  assert.equal(resolveTeacherSignupEmail({ db, teacher: { uid: 'u_3' } }), '');
  assert.equal(resolveTeacherSignupEmail({ db, teacher: null }), '');
});

// ── Lib: direct send ────────────────────────────────────────────────────────
const sendDb = () => fakeDb({
  teachers: [
    { uid: 'u_a', id: 't_a', name: 'Adaeze Okafor', status: 'verified' },
    { uid: 'u_b', id: 't_b', name: 'Bello Musa', status: 'verified', email: 'bello-record@gmail.com' },
    { uid: 'u_c', id: 't_c', name: 'No Email', status: 'verified' },
  ],
  users: [
    { uid: 'u_a', email: 'adaeze@test.com', role: 'Teacher' },
    { uid: 'u_b', email: '', role: 'Teacher' },
  ],
});

test('send: happy path mails the resolved signup address with the admin copy', async () => {
  const calls = [];
  const result = await sendAdminTeacherEmail({
    db: sendDb(),
    teacherId: 'u_a',
    subject: '  Your documents  ',
    message: '  Please re-upload your degree.  ',
    sendEmail: async (args) => { calls.push(args); return { status: 'sent', template: 'admin_direct_email' }; },
  });
  assert.equal(calls.length, 1);
  // A test-pattern address is NOT excluded here — deliberate admin send.
  assert.equal(calls[0].to, 'adaeze@test.com');
  assert.equal(calls[0].subject, 'Your documents', 'subject is trimmed');
  assert.equal(calls[0].message, 'Please re-upload your degree.', 'message is trimmed');
  assert.equal(calls[0].displayName, 'Adaeze Okafor');
  assert.equal(result.to, 'adaeze@test.com');
  assert.equal(result.teacherId, 'u_a');
});

test('send: teacher-record email is used when the user record has none', async () => {
  const calls = [];
  await sendAdminTeacherEmail({
    db: sendDb(), teacherId: 't_b', subject: 'Hi', message: 'Hello',
    sendEmail: async (args) => { calls.push(args); return { status: 'sent' }; },
  });
  assert.equal(calls[0].to, 'bello-record@gmail.com');
});

test('send: unknown teacher is a TEACHER_NOT_FOUND coded error', async () => {
  await assert.rejects(
    () => sendAdminTeacherEmail({ db: sendDb(), teacherId: 'nope', subject: 'Hi', message: 'Hello', sendEmail: async () => ({}) }),
    (err) => err.code === 'TEACHER_NOT_FOUND'
  );
});

test('send: teacher with no email on file is a NO_EMAIL_ON_FILE coded error and never sends', async () => {
  let calls = 0;
  await assert.rejects(
    () => sendAdminTeacherEmail({ db: sendDb(), teacherId: 'u_c', subject: 'Hi', message: 'Hello', sendEmail: async () => { calls += 1; return {}; } }),
    (err) => err.code === 'NO_EMAIL_ON_FILE'
  );
  assert.equal(calls, 0, 'no send is attempted without an address');
});

test('send: validation — empty or over-cap subject/message are VALIDATION errors', async () => {
  const db = sendDb();
  const sendEmail = async () => ({});
  await assert.rejects(() => sendAdminTeacherEmail({ db, teacherId: 'u_a', subject: '  ', message: 'x', sendEmail }), (e) => e.code === 'VALIDATION');
  await assert.rejects(() => sendAdminTeacherEmail({ db, teacherId: 'u_a', subject: 'x', message: '', sendEmail }), (e) => e.code === 'VALIDATION');
  await assert.rejects(() => sendAdminTeacherEmail({ db, teacherId: 'u_a', subject: 's'.repeat(SUBJECT_MAX_LENGTH + 1), message: 'x', sendEmail }), (e) => e.code === 'VALIDATION');
  await assert.rejects(() => sendAdminTeacherEmail({ db, teacherId: 'u_a', subject: 'x', message: 'm'.repeat(MESSAGE_MAX_LENGTH + 1), sendEmail }), (e) => e.code === 'VALIDATION');
});

// ── WhatsApp link construction ──────────────────────────────────────────────
test('whatsapp: number normalization yields full international digits', () => {
  assert.equal(normalizeWhatsAppNumber('+234 813 645 1607'), '2348136451607');
  assert.equal(normalizeWhatsAppNumber('2348136451607'), '2348136451607');
  assert.equal(normalizeWhatsAppNumber('00234 813 645 1607'), '2348136451607');
  assert.equal(normalizeWhatsAppNumber(''), '');
  assert.equal(normalizeWhatsAppNumber(undefined), '');
});

// Regression (Emmanuel, 22 Dec 2026): a teacher stored in Nigerian local
// form produced https://wa.me/08035551234, which WhatsApp cannot resolve
// to a chat — the app opened on the previous conversation, so clicking a
// second teacher landed back on the first teacher's WhatsApp profile.
test('whatsapp: Nigerian local forms convert to +234 international', () => {
  assert.equal(normalizeWhatsAppNumber('(0803) 555-1234'), '2348035551234');
  assert.equal(normalizeWhatsAppNumber('08035551234'), '2348035551234');
  assert.equal(normalizeWhatsAppNumber('8035551234'), '2348035551234');
  assert.equal(normalizeWhatsAppNumber('+234 0803 555 1234'), '2348035551234');
  assert.equal(buildWhatsAppLink('0803 555 1234'), 'https://wa.me/2348035551234');
});

test('whatsapp: two teachers in different stored formats get distinct resolvable links', () => {
  const first = buildWhatsAppLink('+234 813 645 1607');
  const second = buildWhatsAppLink('0803 555 1234');
  assert.equal(first, 'https://wa.me/2348136451607');
  assert.equal(second, 'https://wa.me/2348035551234');
  assert.notEqual(first, second);
  // The same number stored two ways is the same chat, not two teachers.
  assert.equal(buildWhatsAppLink('0813 645 1607'), first);
});

test('whatsapp: unresolvable numbers yield no link instead of a wrong-chat link', () => {
  assert.equal(buildWhatsAppLink('234567345'), ''); // truncated entry
  assert.equal(buildWhatsAppLink('0712345678'), ''); // non-Nigerian local form, no country code
  assert.equal(buildWhatsAppLink('12345'), '');
});

test('whatsapp: empty message is the plain open-chat link (the old WhatsApp Direct behaviour)', () => {
  assert.equal(buildWhatsAppLink('+234 813 645 1607'), 'https://wa.me/2348136451607');
  assert.equal(buildWhatsAppLink('2348136451607', '   '), 'https://wa.me/2348136451607');
});

test('whatsapp: a typed message is trimmed and URL-encoded', () => {
  const link = buildWhatsAppLink('2348136451607', '  Hello Adaeze & Bello?\nSee you at 4pm.  ');
  assert.equal(link, `https://wa.me/2348136451607?text=${encodeURIComponent('Hello Adaeze & Bello?\nSee you at 4pm.')}`);
  assert.ok(!link.includes(' '), 'no raw spaces in the link');
});

test('whatsapp: no phone on file yields no link', () => {
  assert.equal(buildWhatsAppLink('', 'Hello'), '');
  assert.equal(buildWhatsAppLink(null, 'Hello'), '');
  assert.equal(buildWhatsAppLink('no digits here', 'Hello'), '');
});

// ── Endpoints (real app, seeded test db) ────────────────────────────────────
const RUN = `ate${Date.now().toString(36)}`;
const T_JOINED = `${RUN}_joined`;   // email only on the users record
const T_RECORD = `${RUN}_record`;   // email only on the teacher record
const T_NOEMAIL = `${RUN}_noemail`; // no email anywhere
const JOINED_EMAIL = `${RUN}-signup@gmail.com`;
const RECORD_EMAIL = `${RUN}-record@gmail.com`;

let server;
let base;
const adminToken = () => jwt.sign({ uid: `${RUN}_admin`, role: 'Admin', email: 'a@test.local' }, process.env.JWT_SECRET);
const teacherToken = () => jwt.sign({ uid: T_JOINED, role: 'Teacher', email: 't@test.local' }, process.env.JWT_SECRET);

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
  const completeProfile = {
    status: 'verified', verified: true,
    bio: 'Experienced mathematics tutor for WAEC and JAMB candidates in Lagos.',
    subjects: ['Mathematics'], rate: 400000, location: 'Lagos, Nigeria',
    // Fixture completion (5 Dec 2026 verification redesign): the public
    // pool features only teachers whose staged application is complete,
    // and the public-payload test below requires the seeded teacher to
    // be publicly listed — so the profile carries every application
    // field, not just the old verified-flag fields.
    whatsapp: '+2348000000000',
    cities: ['Lagos'], lessonModes: ['online'],
    photoStandardMet: true,
    yearsExperience: 6,
    qualification: 'B.Ed Mathematics', qualificationInstitution: 'University of Lagos',
    subjectQualifications: { Mathematics: 'B.Ed in Mathematics, six years teaching it' },
    languages: ['English'],
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'A student joined my class certain that mathematics was not for her. I began every lesson with a problem she could solve, then built from that confidence week after week. She finished the term volunteering answers. That experience shapes how I inspire every struggling student I teach.',
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  };
  await db.insert('users', { uid: T_JOINED, role: 'Teacher', email: JOINED_EMAIL, displayName: 'Joined Teacher' });
  await db.insert('teachers', { uid: T_JOINED, name: 'Joined Teacher', username: `${RUN}joined`, ...completeProfile });
  await db.insert('users', { uid: T_RECORD, role: 'Teacher', email: '', displayName: 'Record Teacher' });
  await db.insert('teachers', { uid: T_RECORD, name: 'Record Teacher', username: `${RUN}record`, email: RECORD_EMAIL, ...completeProfile });
  await db.insert('teachers', { uid: T_NOEMAIL, name: 'Noemail Teacher', username: `${RUN}noemail`, ...completeProfile });

  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('endpoint: admin teachers payload carries the signup email (users record joined in)', async () => {
  const res = await get('/api/admin/teachers', { token: adminToken() });
  assert.equal(res.status, 200, res.text);
  const joined = res.json.find((t) => t.uid === T_JOINED);
  assert.equal(joined.email, JOINED_EMAIL, 'email comes from the linked users record when the teacher record has none');
  const record = res.json.find((t) => t.uid === T_RECORD);
  assert.equal(record.email, RECORD_EMAIL, 'teacher-record email is the fallback');
  const noemail = res.json.find((t) => t.uid === T_NOEMAIL);
  assert.equal(noemail.email, '', 'no email anywhere stays empty, not a crash');
});

test('endpoint: public teacher payloads never carry the signup email', async () => {
  const list = await get('/api/teachers');
  assert.equal(list.status, 200, list.text);
  const pub = list.json.find((t) => (t.uid || t.id) === T_JOINED);
  assert.ok(pub, 'the seeded verified teacher is publicly listed');
  assert.ok(!('email' in pub), 'public list object has no email field');
  assert.ok(!list.text.includes(JOINED_EMAIL), 'the signup email appears nowhere in the public list response');

  const single = await get(`/api/teachers/${T_JOINED}`);
  assert.equal(single.status, 200, single.text);
  assert.ok(!('email' in single.json), 'public single-profile object has no email field');
  assert.ok(!single.text.includes(JOINED_EMAIL), 'the signup email appears nowhere in the public profile response');
});

test('endpoint: direct email rejects anonymous and non-admin callers', async () => {
  const anon = await post(`/api/admin/teachers/${T_JOINED}/email`, { subject: 'x', message: 'y' });
  assert.equal(anon.status, 401, anon.text);
  const asTeacher = await post(`/api/admin/teachers/${T_JOINED}/email`, { subject: 'x', message: 'y' }, { token: teacherToken() });
  assert.equal(asTeacher.status, 403, asTeacher.text);
});

test('endpoint: direct email validation and lookup failures', async () => {
  const missing = await post(`/api/admin/teachers/${T_JOINED}/email`, { subject: '', message: 'y' }, { token: adminToken() });
  assert.equal(missing.status, 400, missing.text);
  const missingBody = await post(`/api/admin/teachers/${T_JOINED}/email`, { subject: 'x' }, { token: adminToken() });
  assert.equal(missingBody.status, 400, missingBody.text);
  const unknown = await post('/api/admin/teachers/no_such_teacher/email', { subject: 'x', message: 'y' }, { token: adminToken() });
  assert.equal(unknown.status, 404, unknown.text);
  const noEmail = await post(`/api/admin/teachers/${T_NOEMAIL}/email`, { subject: 'x', message: 'y' }, { token: adminToken() });
  assert.equal(noEmail.status, 422, noEmail.text);
  assert.match(noEmail.json.error, /no email/i);
});

test('endpoint: happy path sends via the mailer and writes the sentEmails record', async () => {
  const subject = `Direct admin email (${RUN})`;
  const res = await post(`/api/admin/teachers/${T_JOINED}/email`, {
    subject,
    message: 'Please re-upload your degree certificate.',
  }, { token: adminToken() });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);
  assert.equal(res.json.to, JOINED_EMAIL, 'sent to the signup address from the users record');
  assert.equal(res.json.sent, false, 'no mail provider in this test process — reported honestly, not as sent');
  assert.equal(res.json.status, 'not_sent_no_provider');

  // The mailer logs fire-and-forget; poll the audit log briefly.
  let logged = null;
  for (let i = 0; i < 40 && !logged; i += 1) {
    const rows = await readSentEmails();
    logged = rows.find((r) => r.to === JOINED_EMAIL && r.subject === subject) || null;
    if (!logged) await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(logged, 'the send is recorded in the sentEmails audit log');
  assert.equal(logged.template, 'admin_direct_email', 'the log entry is marked as a direct admin email');
  assert.equal(logged.status, 'not_sent_no_provider');
  assert.match(logged.body, /re-upload your degree/);
});
