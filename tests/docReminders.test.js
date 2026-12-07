// Teacher application reminder email tests.
//
// Contract under test:
//   - Missing items are the UNMET STAGES of the staged teacher
//     application (src/utils/teacherApplication.js), rendered as
//     'Label — hint' strings: only what the TEACHER still has to do.
//     Document vetting is retired (5 Dec 2026 verification redesign) —
//     ID / degree / CV uploads, under current or legacy field names,
//     count for nothing here, and blob:/data: placeholders never
//     satisfy a stage.
//   - A teacher with a complete application has NO missing items, even
//     before admin approval — approval is an admin-side state and is
//     never listed.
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
  DOC_REMINDER_SUBJECT,
} = await import('../server/lib/docReminders.js');
const { sendTransactionalEmail, readSentEmails } = await import('../server/services/email.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const NOW = new Date('2026-11-30T06:00:00.000Z');
const LONG_BIO = 'I teach mathematics and physics to secondary school students.';
const LONG_ANSWER = 'When a student joined my class she had decided mathematics was not for her. I started every lesson with one problem she could solve, then built from there. By the end of the term she was volunteering answers in front of the class. That is how I teach every struggling student.';

// The exact missing-item strings for the two stages the incomplete
// fixture below is missing: '<stage label> — <stage hint>', in
// application order, as worded by src/utils/teacherApplication.js.
const STAGE_INTERVIEW = 'Interview answer — Your written answer to the interview question.';
const STAGE_VIDEO = 'Intro video — Your intro video, up to 2 minutes — a YouTube link, or the video file uploaded through the application.';

// A teacher whose staged application is fully complete (every field the
// application derivation reads). Still pending_approval / verified:false
// on purpose: admin approval is not a teacher-actionable item.
const completeTeacher = {
  id: 't_complete', uid: 'u_complete', name: 'Complete Teacher', status: 'pending_approval', verified: false,
  whatsapp: '+2348000000000', languages: ['English'],
  location: 'Lagos, Nigeria', cities: ['Lagos'], lessonModes: ['online'],
  photoStandardMet: true,
  yearsExperience: 6, qualification: 'B.Ed Mathematics', qualificationInstitution: 'University of Lagos',
  examBodies: ['WAEC'], curricula: ['Nigerian (NERDC)'],
  subjects: ['Mathematics'], subjectQualifications: { Mathematics: 'B.Ed in Mathematics, six years teaching it' },
  bio: LONG_BIO, rate: 500000, availability: { Monday: ['9:00 AM'] },
  interviewAnswer: LONG_ANSWER,
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

// The same complete application with exactly two stages unmet: the
// written interview answer and the YouTube intro video.
const incompleteTeacher = {
  ...completeTeacher,
  id: 't_inc', uid: 'u_inc', name: 'Incomplete Teacher',
  interviewAnswer: '',
  introVideoYoutubeUrl: '',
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
test('missing items: a teacher with a complete application has nothing outstanding', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.deepEqual(computeMissingDocItems(completeTeacher), []);
});

test('missing items: a complete application counts even before admin approval', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // completeTeacher is pending_approval and verified:false — the
  // application itself is complete, so nothing may be reported missing:
  // the reminder lists only what the teacher can still do themselves,
  // and admin approval is not one of those things.
  assert.deepEqual(computeMissingDocItems(completeTeacher), []);
});

test('missing items: the unmet application stages are listed exactly', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.deepEqual(computeMissingDocItems(incompleteTeacher), [
    STAGE_INTERVIEW,
    STAGE_VIDEO,
  ]);
});

test('missing items: blob:/data: placeholders never satisfy the intro-video stage', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // The old pin was blob:/data: document uploads; the placeholder rule
  // now bites on the video stage, whose validator rejects both schemes
  // outright — and a legacy uploaded file in videoUrl does not count
  // either: since 7 Dec 2026 an upload counts only through the
  // application's own upload fields, with a verified duration, and a
  // legacy file carries neither.
  for (const bad of ['blob:https://eduvistar.com/abc', 'data:video/mp4;base64,xx']) {
    const t = { ...completeTeacher, introVideoYoutubeUrl: bad };
    assert.deepEqual(computeMissingDocItems(t), [STAGE_VIDEO], `${bad} must count as no video`);
  }
  const legacy = { ...completeTeacher, introVideoYoutubeUrl: '', videoUrl: 'https://files.example/intro.mp4' };
  assert.deepEqual(computeMissingDocItems(legacy), [STAGE_VIDEO], 'a legacy uploaded video file without a verified duration must not satisfy the video stage');
});

test('missing items: legacy document fields count for nothing in the new model', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // The old pin honoured govId/degree field names as document uploads.
  // Documents are retired: stored IDs/degrees/CVs — under current OR
  // legacy field names — complete no application stage, so the missing
  // list for a teacher holding all of them is unchanged.
  const t = {
    ...incompleteTeacher,
    govIdUrl: 'https://files.example/id.pdf', degreeUrl: 'https://files.example/degree.pdf', cvUrl: 'https://files.example/cv.pdf',
    govId: 'https://files.example/id.pdf', degree: 'https://files.example/deg.pdf',
  };
  assert.deepEqual(computeMissingDocItems(t), [STAGE_INTERVIEW, STAGE_VIDEO]);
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
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.deepEqual(calls[0].missingItems, [STAGE_INTERVIEW, STAGE_VIDEO]);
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
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.equal(DOC_REMINDER_SUBJECT, 'Complete your EduVistar teacher application');
  const record = sendTransactionalEmail(to, DOC_REMINDER_SUBJECT, 'docs_incomplete', {
    displayName: 'Incomplete Teacher',
    missingItems: [STAGE_INTERVIEW, STAGE_VIDEO],
  });
  assert.equal(record.template, 'docs_incomplete');
  assert.equal(record.status, 'not_sent_no_provider', 'no provider in this test process — the log must say so');
  assert.match(record.body, /Incomplete Teacher/);
  assert.match(record.body, /- Interview answer/);
  assert.match(record.body, /- Intro video — Your intro video, up to 2 minutes/);
  assert.match(record.body, /not complete yet/, 'must state the current standing plainly');
  assert.match(record.body, /not featured in the directory/, 'must state the featuring consequence plainly');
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
