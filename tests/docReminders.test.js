// Teacher documentation reminder email tests.
//
// Contract under test:
//   - Missing items are computed from DIRECT field presence on the teacher
//     record: an uploaded document counts as done even before admin
//     verification (the reminder is about what the TEACHER still has to
//     do); blob:/data: placeholders never count as uploaded.
//   - Only teacher-actionable items are listed — never admin-side states.
//   - Seed/demo fixture accounts and rejected teachers never get reminders.
//   - One reminder per teacher per 7 days (lastDocReminderAt stamp); an
//     admin force run bypasses the cooldown but never the mail check.
//   - With no mail provider configured, nothing is sent and the summary
//     says so (skippedNoProvider).
//   - The admin trigger endpoint requires an Admin token.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'doc-reminders-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const {
  computeMissingDocItems,
  hasSocialLink,
  runDocReminders,
  maybeRunDocReminders,
  DOC_REMINDER_COOLDOWN_DAYS,
} = await import('../server/lib/docReminders.js');
const { sendTransactionalEmail, readSentEmails } = await import('../server/services/email.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const NOW = new Date('2026-11-30T06:00:00.000Z');
const LONG_BIO = 'I teach mathematics and physics to secondary school students.';

const completeTeacher = {
  id: 't_complete', uid: 'u_complete', name: 'Complete Teacher', status: 'pending_approval', verified: false,
  govIdUrl: 'https://files.example/id.pdf', degreeUrl: 'https://files.example/degree.pdf', cvUrl: 'https://files.example/cv.pdf',
  linkedin: 'https://www.linkedin.com/in/complete', socialLinks: { linkedin: 'https://www.linkedin.com/in/complete' },
  photoStandardMet: true, videoUrl: 'https://files.example/intro.mp4',
  bio: LONG_BIO, subjects: ['Mathematics'], rate: 500000,
};

const incompleteTeacher = {
  id: 't_inc', uid: 'u_inc', name: 'Incomplete Teacher', status: 'pending_approval', verified: false,
  govIdUrl: '', degreeUrl: 'https://files.example/degree.pdf', cvUrl: '',
  linkedin: '', socialLinks: {},
  photoStandardMet: true, videoUrl: 'https://files.example/intro.mp4',
  bio: LONG_BIO, subjects: ['Physics'], rate: 400000,
};

const userFor = (teacher, email) => ({ uid: teacher.uid, email, displayName: teacher.name, role: 'Teacher' });

const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
  update: async (name, id, updates) => {
    const rows = collections[name] || [];
    const idx = rows.findIndex((r) => r.id === id || r.uid === id);
    if (idx === -1) return null;
    rows[idx] = { ...rows[idx], ...updates };
    return rows[idx];
  },
});

// ── Missing-items computation ───────────────────────────────────────────────
test('missing items: a fully documented teacher has nothing outstanding', () => {
  assert.deepEqual(computeMissingDocItems(completeTeacher), []);
});

test('missing items: uploaded-but-unverified documents count as done', () => {
  // completeTeacher is pending_approval and verified:false — every document
  // is uploaded but NOT admin-verified. None may be reported missing: the
  // reminder lists only what the teacher can still do themselves.
  const missing = computeMissingDocItems(completeTeacher);
  assert.ok(!missing.includes('Government ID'));
  assert.ok(!missing.includes('Degree / qualification'));
  assert.ok(!missing.includes('CV'));
});

test('missing items: missing ID + CV + social link are listed exactly', () => {
  assert.deepEqual(computeMissingDocItems(incompleteTeacher), [
    'Government ID',
    'CV',
    'A social or professional profile link (e.g. LinkedIn)',
  ]);
});

test('missing items: blob: placeholders never count as uploaded documents', () => {
  const t = { ...completeTeacher, govIdUrl: 'blob:https://eduvistar.com/abc', cvUrl: 'data:application/pdf;base64,xx' };
  const missing = computeMissingDocItems(t);
  assert.ok(missing.includes('Government ID'), 'blob: ID must count as missing');
  assert.ok(missing.includes('CV'), 'data: CV must count as missing');
});

test('missing items: legacy field names (govId / degree) are honoured', () => {
  const t = { ...completeTeacher, govIdUrl: undefined, govId: 'https://files.example/id.pdf', degreeUrl: undefined, degree: 'https://files.example/deg.pdf' };
  assert.deepEqual(computeMissingDocItems(t), []);
});

test('social link: any one non-empty profile satisfies the requirement', () => {
  assert.equal(hasSocialLink({ linkedin: 'https://www.linkedin.com/in/x', socialLinks: {} }), true);
  assert.equal(hasSocialLink({ linkedin: '', socialLinks: { instagram: 'https://instagram.com/x' } }), true);
  assert.equal(hasSocialLink({ linkedin: '', socialLinks: {} }), false);
  assert.equal(hasSocialLink({ linkedin: '  ', socialLinks: { linkedin: '' } }), false);
  assert.equal(hasSocialLink({}), false);
});

// ── Sweep behaviour ─────────────────────────────────────────────────────────
test('sweep: complete teacher is not eligible and receives nothing', async () => {
  const calls = [];
  const db = fakeDb({ teachers: [completeTeacher], users: [userFor(completeTeacher, 'complete@gmail.com')] });
  const summary = await runDocReminders({ db, now: NOW, mailConfigured: true, sendEmail: async (args) => { calls.push(args); return true; } });
  assert.equal(summary.considered, 1);
  assert.equal(summary.eligible, 0);
  assert.equal(summary.sent, 0);
  assert.equal(calls.length, 0);
});

test('sweep: incomplete teacher is emailed their exact missing items and stamped', async () => {
  const teacher = { ...incompleteTeacher };
  const collections = { teachers: [teacher], users: [userFor(teacher, 'incomplete@gmail.com')] };
  const calls = [];
  const db = fakeDb(collections);
  const summary = await runDocReminders({ db, now: NOW, mailConfigured: true, sendEmail: async (args) => { calls.push(args); return true; } });
  assert.equal(summary.eligible, 1);
  assert.equal(summary.sent, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, 'incomplete@gmail.com');
  assert.deepEqual(calls[0].missingItems, ['Government ID', 'CV', 'A social or professional profile link (e.g. LinkedIn)']);
  assert.equal(collections.teachers[0].lastDocReminderAt, NOW.toISOString(), 'a successful send stamps the cooldown on the stored record');
});

test('sweep: cooldown skips a recently reminded teacher; force bypasses it', async () => {
  const recent = new Date(NOW.getTime() - 1 * 24 * 3600 * 1000).toISOString(); // 1 day ago < 7-day cooldown
  const teacher = { ...incompleteTeacher, lastDocReminderAt: recent };
  const collections = { teachers: [teacher], users: [userFor(teacher, 'incomplete@gmail.com')] };
  const db = fakeDb(collections);
  const calls = [];
  const sendEmail = async (args) => { calls.push(args); return true; };

  const cooled = await runDocReminders({ db, now: NOW, mailConfigured: true, sendEmail });
  assert.equal(cooled.skippedCooldown, 1);
  assert.equal(cooled.sent, 0);
  assert.equal(calls.length, 0);
  assert.equal(collections.teachers[0].lastDocReminderAt, recent, 'a skipped teacher keeps their original stamp');

  const forced = await runDocReminders({ db, now: NOW, force: true, mailConfigured: true, sendEmail });
  assert.equal(forced.sent, 1, 'force bypasses the cooldown');
  assert.equal(calls.length, 1);
  assert.equal(collections.teachers[0].lastDocReminderAt, NOW.toISOString());
  assert.equal(DOC_REMINDER_COOLDOWN_DAYS, 7);
});

test('sweep: an old stamp (past the cooldown) does not skip', async () => {
  const old = new Date(NOW.getTime() - 8 * 24 * 3600 * 1000).toISOString();
  const teacher = { ...incompleteTeacher, lastDocReminderAt: old };
  const db = fakeDb({ teachers: [teacher], users: [userFor(teacher, 'incomplete@gmail.com')] });
  const summary = await runDocReminders({ db, now: NOW, mailConfigured: true, sendEmail: async () => true });
  assert.equal(summary.sent, 1);
  assert.equal(summary.skippedCooldown, 0);
});

test('sweep: no mail provider → zero sends, counted as skippedNoProvider', async () => {
  const teacher = { ...incompleteTeacher };
  const db = fakeDb({ teachers: [teacher], users: [userFor(teacher, 'incomplete@gmail.com')] });
  let sendCalls = 0;
  const summary = await runDocReminders({
    db, now: NOW, mailConfigured: false,
    sendEmail: async () => { sendCalls += 1; return true; },
  });
  assert.equal(summary.eligible, 1);
  assert.equal(summary.skippedNoProvider, 1);
  assert.equal(summary.sent, 0);
  assert.equal(sendCalls, 0, 'the mailer must not even be invoked without a provider');
  assert.equal(teacher.lastDocReminderAt, undefined, 'no stamp is written when nothing was sent');
});

test('sweep: fixture and rejected teachers are never emailed', async () => {
  const fixture = { ...incompleteTeacher, id: 'fx1', uid: 'teacher_1' };
  const rejected = { ...incompleteTeacher, id: 'rj1', uid: 'u_rejected', status: 'rejected' };
  const calls = [];
  const db = fakeDb({
    teachers: [fixture, rejected],
    users: [userFor(fixture, 'fixture@gmail.com'), userFor(rejected, 'rejected@gmail.com')],
  });
  const summary = await runDocReminders({ db, now: NOW, mailConfigured: true, sendEmail: async (a) => { calls.push(a); return true; } });
  assert.equal(summary.eligible, 0);
  assert.equal(summary.sent, 0);
  assert.equal(calls.length, 0);
});

test('sweep: a teacher with no reachable email is counted, not crashed on', async () => {
  const teacher = { ...incompleteTeacher };
  const db = fakeDb({ teachers: [teacher], users: [] });
  const summary = await runDocReminders({ db, now: NOW, mailConfigured: true, sendEmail: async () => true });
  assert.equal(summary.eligible, 1);
  assert.equal(summary.skippedNoEmail, 1);
  assert.equal(summary.sent, 0);
  assert.equal(summary.errors, 0);
});

test('cron gate: maybeRunDocReminders runs the sweep and reports ran:true', async () => {
  const db = fakeDb({ teachers: [], users: [] });
  const result = await maybeRunDocReminders({ db, now: NOW, mailConfigured: true, sendEmail: async () => true });
  assert.equal(result.ran, true);
  assert.equal(result.considered, 0);
});

// ── Email template ──────────────────────────────────────────────────────────
test('template: docs_incomplete lists the teacher\'s own missing items honestly', () => {
  const to = `docrem_${Date.now().toString(36)}@test.local`;
  const record = sendTransactionalEmail(to, 'Complete your EduVistar teacher documentation', 'docs_incomplete', {
    displayName: 'Incomplete Teacher',
    missingItems: ['Government ID', 'CV'],
  });
  assert.equal(record.template, 'docs_incomplete');
  assert.equal(record.status, 'not_sent_no_provider', 'no provider in this test process — the log must say so');
  assert.match(record.body, /Incomplete Teacher/);
  assert.match(record.body, /- Government ID/);
  assert.match(record.body, /- CV/);
  assert.match(record.body, /Provisional/, 'must state the current standing plainly');
  assert.match(record.body, /Grade B/, 'must name what completing the items leads to');
  assert.match(record.body, /\/dashboard/, 'must link the dashboard');
  assert.ok(!/urgent|act now|limited time/i.test(record.body), 'no fake urgency');
  const logged = readSentEmails().filter((e) => e.to === to && e.template === 'docs_incomplete');
  assert.equal(logged.length, 1, 'the send is recorded in the mailer log');
});

// ── Admin endpoint ──────────────────────────────────────────────────────────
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

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('endpoint: POST /api/admin/doc-reminders/run rejects anonymous and non-admin callers', async () => {
  const anon = await post('/api/admin/doc-reminders/run', {});
  assert.equal(anon.status, 401, anon.text);

  const teacherToken = jwt.sign({ uid: 'docrem_teacher', role: 'Teacher', email: 't@test.local' }, process.env.JWT_SECRET);
  const asTeacher = await post('/api/admin/doc-reminders/run', {}, { token: teacherToken });
  assert.equal(asTeacher.status, 403, asTeacher.text);
});

test('endpoint: an Admin can run the sweep and gets the summary', async () => {
  const adminToken = jwt.sign({ uid: 'docrem_admin', role: 'Admin', email: 'a@test.local' }, process.env.JWT_SECRET);
  const r = await post('/api/admin/doc-reminders/run', {}, { token: adminToken });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.success, true);
  for (const key of ['considered', 'eligible', 'sent', 'skippedCooldown', 'skippedNoProvider', 'skippedNoEmail', 'errors']) {
    assert.equal(typeof r.json[key], 'number', `summary must include numeric ${key}`);
  }
  assert.equal(r.json.sent, 0, 'no mail provider is configured in this test process, so nothing may be sent');
});
