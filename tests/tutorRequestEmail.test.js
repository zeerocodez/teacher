// Funnel E2 — tutor-request lead email tests.
//
// Contract under test:
//   - POST /api/tutor-requests now also emails the requester at the
//     address captured in the request (previously: in-app ack only, and
//     only for registered accounts). The response shape is unchanged.
//   - The email renders the SAME match results computed at submission:
//     teacher name, matched subjects, city, rate, grade label and a
//     profile link — nothing invented, nothing re-matched.
//   - The no-match case is honest: still searching, an advisor follows
//     up (the existing human flow). No teacher is fabricated.
//   - Requests without a usable email address still succeed and simply
//     send nothing. (Sender-level contract only — since 2 Dec 2026 the
//     ROUTE rejects requests without a valid email with a 400; see
//     tests/tutorRequestRequiredEmail.test.js.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'tutor-request-email-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const {
  buildTutorRequestEmailData,
  sendTutorRequestAcknowledgement,
  teacherDisplayCity,
  TUTOR_REQUEST_SUBJECT_MATCHES,
  TUTOR_REQUEST_SUBJECT_NO_MATCH,
} = await import('../server/lib/tutorRequestEmail.js');
const { sendTransactionalEmail, readSentEmails } = await import('../server/services/email.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `tre${Date.now().toString(36)}`;
const UNIQUE_SUBJECT = `Subj${RUN}`;

// ── Builder ─────────────────────────────────────────────────────────────────
const request = {
  parentName: 'Funke Requester',
  email: 'funke@example.com',
  studentClass: 'Primary (Ages 6-11)',
  subjects: ['Mathematics'],
  lessonMode: 'Home Tutoring (In-Person)',
  locationCity: 'Lagos',
};

const teacherRecord = {
  uid: 't_1',
  name: 'Matchable Teacher',
  username: `${RUN}-tutor`,
  subjects: ['Mathematics', 'English Language'],
  cities: ['Lagos', 'Online'],
  location: 'Lekki, Lagos',
};

const match = {
  teacherId: 't_1',
  name: 'Matchable Teacher',
  username: `${RUN}-tutor`,
  grade: 'Grade B',
  gradeLabel: 'Grade B — Verified Professional',
  rate: 6000,
  matchedSubjects: ['Mathematics'],
  reasons: [],
};

test('builder: a match renders name, matched subjects, city, rate, grade and username', () => {
  const data = buildTutorRequestEmailData(request, [match], { t_1: teacherRecord });
  assert.equal(data.hasMatches, true);
  assert.equal(data.matchCount, 1);
  assert.equal(data.parentName, 'Funke Requester');
  assert.equal(data.subjectsLabel, 'Mathematics');
  const m = data.matches[0];
  assert.equal(m.name, 'Matchable Teacher');
  assert.equal(m.subjectsLine, 'Mathematics');
  assert.equal(m.city, 'Lagos');
  assert.equal(m.formattedRate, '₦6,000/hr');
  assert.equal(m.gradeLabel, 'Grade B — Verified Professional');
  assert.equal(m.username, `${RUN}-tutor`);
});

test('builder: city comes from the teacher record — online-only teachers show none', () => {
  assert.equal(teacherDisplayCity({ cities: ['Online'], location: 'Online' }), '');
  assert.equal(teacherDisplayCity({ cities: [], location: 'Abuja, Nigeria' }), 'Abuja');
  assert.equal(teacherDisplayCity({ cities: ['Online', 'Uyo'] }), 'Uyo');
  assert.equal(teacherDisplayCity(null), '');
  // Teacher missing from the lookup: no city, but the match still renders.
  const data = buildTutorRequestEmailData(request, [match], {});
  assert.equal(data.matches[0].city, '');
  assert.equal(data.matches[0].name, 'Matchable Teacher');
});

test('builder: no matches is an honest empty shortlist', () => {
  const data = buildTutorRequestEmailData(request, [], {});
  assert.equal(data.hasMatches, false);
  assert.equal(data.matchCount, 0);
  assert.deepEqual(data.matches, []);
  const dataNull = buildTutorRequestEmailData(request, null, {});
  assert.equal(dataNull.hasMatches, false);
});

test('builder: a match without a rate shows no rate rather than inventing one', () => {
  const data = buildTutorRequestEmailData(request, [{ ...match, rate: null }], { t_1: teacherRecord });
  assert.equal(data.matches[0].formattedRate, '');
});

// ── Sender (injected) ───────────────────────────────────────────────────────
test('sender: subject follows the match outcome; bad addresses send nothing', () => {
  const calls = [];
  const sendEmail = (args) => { calls.push(args); return true; };

  assert.equal(sendTutorRequestAcknowledgement({ request, matches: [match], teachersById: { t_1: teacherRecord }, sendEmail }), true);
  assert.equal(calls[0].subject, TUTOR_REQUEST_SUBJECT_MATCHES);
  assert.equal(calls[0].to, 'funke@example.com');

  assert.equal(sendTutorRequestAcknowledgement({ request, matches: [], teachersById: {}, sendEmail }), true);
  assert.equal(calls[1].subject, TUTOR_REQUEST_SUBJECT_NO_MATCH);

  assert.equal(sendTutorRequestAcknowledgement({ request: { ...request, email: '' }, matches: [match], sendEmail }), false);
  assert.equal(sendTutorRequestAcknowledgement({ request: { ...request, email: 'not-an-email' }, matches: [match], sendEmail }), false);
  assert.equal(calls.length, 2, 'no send attempted for unusable addresses');
});

// ── Rendering through the real mailer (no provider configured) ──────────────
test('rendering: the email body carries the matched teacher, rate and profile link', () => {
  const data = buildTutorRequestEmailData(request, [match], { t_1: teacherRecord });
  const record = sendTransactionalEmail('funke@example.com', TUTOR_REQUEST_SUBJECT_MATCHES, 'tutor_request_matches', data);
  assert.equal(record.template, 'tutor_request_matches');
  assert.equal(record.status, 'not_sent_no_provider', 'no provider in this test process — stated honestly');
  assert.match(record.body, /Matchable Teacher/);
  assert.match(record.body, /₦6,000\/hr/);
  assert.match(record.body, new RegExp(`/teacher/${RUN}-tutor`));
  assert.match(record.body, /Mathematics/);
  assert.match(record.body, /advisor will review this shortlist/);
});

test('rendering: the no-match email promises a search and an advisor — never a teacher', () => {
  const data = buildTutorRequestEmailData(request, [], {});
  const record = sendTransactionalEmail('funke@example.com', TUTOR_REQUEST_SUBJECT_NO_MATCH, 'tutor_request_matches', data);
  assert.match(record.body, /searching our teacher network/);
  assert.match(record.body, /advisor will review your request/);
  assert.doesNotMatch(record.body, /Matchable Teacher/);
  assert.doesNotMatch(record.body, /View profile/);
});

// ── HTTP: the route emails the requester and keeps its response shape ───────
let server;
let base;
const api = async (method, url, { body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json };
};

async function waitForEmail(to, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = readSentEmails().filter((e) => e.to === to && e.template === 'tutor_request_matches');
    if (found.length > 0) return found;
    await new Promise((r) => setTimeout(r, 150));
  }
  return [];
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('teachers', {
    id: `${RUN}_teacher`,
    uid: `${RUN}_teacher`,
    name: 'Matchable Teacher',
    username: `${RUN}-tutor`,
    subjects: [UNIQUE_SUBJECT],
    curricula: ['Primary (Ages 6-11)'],
    rate: 600000,
    rating: 4.8,
    reviewsCount: 3,
    verified: true,
    status: 'verified',
    lessonModes: ['online'],
    cities: ['Lagos', 'Online'],
    location: 'Lagos, Nigeria',
    availability: { Monday: ['9:00 AM'] },
    bio: 'Experienced teacher with a long, complete professional biography.',
  });
});

after(() => { if (server) server.close(); });

test('POST /api/tutor-requests emails the requester their matches; response shape unchanged', async () => {
  const email = `${RUN}_lead@test.local`;
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Lead Parent',
      phone: '08030001111',
      email,
      studentClass: 'Primary (Ages 6-11)',
      subjects: [UNIQUE_SUBJECT],
      lessonMode: 'Online Tutoring (Global)',
      locationCity: 'Lagos',
      budget: 'standard',
    },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.json).sort(), ['matchCount', 'message', 'requestId', 'success']);
  assert.equal(res.json.success, true);
  assert.ok(res.json.matchCount >= 1);

  const records = await waitForEmail(email);
  assert.equal(records.length, 1, 'exactly one acknowledgement email to the requester');
  assert.equal(records[0].subject, TUTOR_REQUEST_SUBJECT_MATCHES);
  assert.match(records[0].body, /Matchable Teacher/);
  assert.match(records[0].body, new RegExp(`/teacher/${RUN}-tutor`));
});

test('POST /api/tutor-requests with no matching teacher sends the honest no-match email', async () => {
  const email = `${RUN}_nomatch@test.local`;
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Nomatch Parent',
      phone: '08030002222',
      email,
      studentClass: 'Primary (Ages 6-11)',
      subjects: [`NoTeacherTeaches${RUN}`],
      lessonMode: 'Online Tutoring (Global)',
      locationCity: 'Lagos',
      budget: 'standard',
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.matchCount, 0);

  const records = await waitForEmail(email);
  assert.equal(records.length, 1);
  assert.equal(records[0].subject, TUTOR_REQUEST_SUBJECT_NO_MATCH);
  assert.match(records[0].body, /searching our teacher network/);
});

test('POST /api/tutor-requests without an email is now REJECTED (400) — Emmanuel, 2 Dec 2026', async () => {
  // NOTE (reversed 2 Dec 2026): this route previously accepted requests
  // with no email and simply sent nothing. Emmanuel directed the
  // opposite — verbatim: "parents email should not be optional... we
  // need it for transactional emails" — so a missing/invalid email is a
  // 400 and nothing is stored or sent. Full matrix in
  // tests/tutorRequestRequiredEmail.test.js.
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'No Email Parent',
      phone: '08030003333',
      studentClass: 'Primary (Ages 6-11)',
      subjects: [UNIQUE_SUBJECT],
      lessonMode: 'Online Tutoring (Global)',
      locationCity: 'Lagos',
      budget: 'standard',
    },
  });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /email/i);
  const stored = db.find('tutor_requests', (r) => r.phone === '08030003333');
  assert.equal(stored.length, 0, 'a rejected request must not be stored');
  const stray = readSentEmails().filter((e) => e.template === 'tutor_request_matches' && (!e.to || e.to === ''));
  assert.equal(stray.length, 0);
});
