// Self-learner email branching — the "For Myself" follow-on flagged by
// FOR_MYSELF_REPORT.md.
//
// Contract under test:
//   - Accounts and requests carrying learnerType 'self' (the value the
//     "For Myself" fork stores on the parents record and on tutor
//     requests) receive lifecycle email copy addressed to the learner
//     themselves — no "your child", no "Add your children".
//   - learnerType 'child', unset, legacy or any unrecognised value
//     renders the ORIGINAL copy byte-identically (proven here by strict
//     equality across the absent/'child'/junk renders, with the child
//     phrases of the shipped copy asserted present).
//   - The branch changes wording only: subjects for touches 1 and 3,
//     send timing, recipients, exactly-once stamps and response shapes
//     are unchanged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'self-learner-email-test-secret';
process.env.DB_ENCRYPTION_KEY = 'self-learner-email-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { sendTransactionalEmail, readSentEmails } = await import('../server/services/email.js');
const {
  runParentActivation,
  parentActivationSubject,
  PARENT_ACTIVATION_SUBJECTS,
  PARENT_ACTIVATION_SUBJECTS_SELF,
} = await import('../server/lib/parentActivation.js');
const {
  buildTutorRequestEmailData,
  sendTutorRequestAcknowledgement,
} = await import('../server/lib/tutorRequestEmail.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `sle${Date.now().toString(36)}`;
const CHILD_PHRASES = [/your child/i, /your children/i, /add your children/i, /suits your family/i];

const assertNoChildPhrases = (record, label) => {
  for (const re of CHILD_PHRASES) {
    assert.doesNotMatch(record.body, re, `${label}: text body must not match ${re}`);
    assert.doesNotMatch(record.htmlBody, re, `${label}: html body must not match ${re}`);
  }
  assert.doesNotMatch(record.body, /undefined/, `${label}: text body must not render "undefined"`);
  assert.doesNotMatch(record.htmlBody, /undefined/, `${label}: html body must not render "undefined"`);
};

// ── Welcome template ────────────────────────────────────────────────────────
const welcomeData = (learnerType) => {
  const data = { displayName: 'Adaeze Learner', role: 'Parent' };
  if (learnerType !== undefined) data.learnerType = learnerType;
  return data;
};

test('welcome: child, unset and junk learnerType render byte-identically', () => {
  const absent = sendTransactionalEmail('a@test.local', 'Welcome to EduVista Africa!', 'welcome', welcomeData(undefined));
  const child = sendTransactionalEmail('a@test.local', 'Welcome to EduVista Africa!', 'welcome', welcomeData('child'));
  const junk = sendTransactionalEmail('a@test.local', 'Welcome to EduVista Africa!', 'welcome', welcomeData('junk-value'));
  assert.equal(child.body, absent.body);
  assert.equal(child.htmlBody, absent.htmlBody);
  assert.equal(junk.body, absent.body);
  assert.equal(junk.htmlBody, absent.htmlBody);
  // …and that shared render IS the shipped parent copy:
  assert.match(absent.body, /Your parent account is ready/);
  assert.match(absent.body, /Add your children/);
  assert.match(absent.body, /add each child and the subjects they need help with/);
  assert.match(absent.body, /how your child did/);
  assert.match(absent.body, /your child's actual lessons and reports/);
});

test('welcome: self-learner variant addresses the learner, with zero child phrases', () => {
  const self = sendTransactionalEmail('a@test.local', 'Welcome to EduVista Africa!', 'welcome', welcomeData('self'));
  assert.match(self.body, /Your account is ready/);
  assert.match(self.body, /for your own learning/);
  assert.match(self.body, /3\. Your learner profile/);
  assert.match(self.body, /Your own learner profile is already set up on your account/);
  assert.match(self.body, /how you did, and the homework set/);
  assert.match(self.body, /built from your actual lessons and reports/);
  assert.match(self.htmlBody, /Learner Portal/);
  assertNoChildPhrases(self, 'welcome:self');
  // Shared mechanics survive the branch:
  assert.match(self.body, /Communication Book/);
  assert.match(self.body, /escrow/);
});

// ── Parent activation: subjects ─────────────────────────────────────────────
test('activation subjects: only touch 2 branches; the child list is untouched', () => {
  assert.deepEqual(PARENT_ACTIVATION_SUBJECTS, [
    'Welcome to EduVistar — here is how it works',
    'Finding the right teacher for your child',
    'Your first EduVistar lesson is a few minutes away',
  ]);
  assert.equal(parentActivationSubject(2, 'self'), 'Finding the right teacher for you');
  assert.equal(parentActivationSubject(2, 'child'), 'Finding the right teacher for your child');
  assert.equal(parentActivationSubject(2, undefined), 'Finding the right teacher for your child');
  assert.equal(parentActivationSubject(2, 'junk'), 'Finding the right teacher for your child');
  for (const touch of [1, 3]) {
    assert.equal(parentActivationSubject(touch, 'self'), PARENT_ACTIVATION_SUBJECTS[touch - 1]);
    assert.equal(PARENT_ACTIVATION_SUBJECTS_SELF[touch - 1], PARENT_ACTIVATION_SUBJECTS[touch - 1]);
  }
});

// ── Parent activation: template renders ─────────────────────────────────────
const activationData = (touch, learnerType) => {
  const data = { displayName: 'Adaeze Learner', touch };
  if (learnerType !== undefined) data.learnerType = learnerType;
  return data;
};

for (const touch of [1, 2, 3]) {
  test(`activation touch ${touch}: child and unset render byte-identically`, () => {
    const absent = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(touch, undefined));
    const child = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(touch, 'child'));
    assert.equal(child.body, absent.body);
    assert.equal(child.htmlBody, absent.htmlBody);
  });
}

test('activation touch 1 (self): connects YOU, at a time that suits YOU', () => {
  const self = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(1, 'self'));
  assert.match(self.body, /EduVistar connects you with verified private teachers/);
  assert.match(self.body, /Pick a time that suits you and book/);
  assertNoChildPhrases(self, 'activation t1:self');
  const child = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(1, 'child'));
  assert.match(child.body, /EduVistar connects your child with verified private teachers/);
  assert.match(child.body, /Pick a time that suits your family and book/);
});

test('activation touch 2 (self): the right teacher for yourself', () => {
  const self = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(2, 'self'));
  assert.match(self.body, /Still looking for the right teacher for yourself\? Here is how learners find one/);
  assert.match(self.body, /French and IELTS preparation to piano, coding and professional exams/);
  assertNoChildPhrases(self, 'activation t2:self');
  const child = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(2, 'child'));
  assert.match(child.body, /Still looking for the right teacher for your child\? Here is how parents find one/);
  assert.match(child.body, /Primary and Common Entrance to WAEC, JAMB and IGCSE/);
});

test('activation touch 3 (self): a time that suits you; escrow copy shared', () => {
  const self = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(3, 'self'));
  assert.match(self.body, /Choose your teacher and a time that suits you\./);
  assert.match(self.body, /held in escrow, never sent straight to the teacher/);
  assertNoChildPhrases(self, 'activation t3:self');
  const child = sendTransactionalEmail('a@test.local', 'S', 'parent_activation', activationData(3, 'child'));
  assert.match(child.body, /Choose your teacher and a time that suits your family\./);
});

// ── Parent activation: sweep wiring (learnerType read from parents) ────────
const DAY = 24 * 3600 * 1000;
const T0 = new Date('2026-11-28T06:00:00.000Z');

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

const mkUser = (uid, email) => ({
  id: uid, uid, email, displayName: 'Adaeze Learner', role: 'Parent',
  status: 'active', createdAt: T0.toISOString(),
});

test('activation sweep: learnerType comes from the parents record, defaulting to child', async () => {
  const users = [
    mkUser('u_self', 'self@example.com'),
    mkUser('u_child', 'child@example.com'),
    mkUser('u_orphan', 'orphan@example.com'), // no parents record at all
  ];
  const parents = [
    { id: 'par_self', uid: 'u_self', learnerType: 'self' },
    { id: 'par_child', uid: 'u_child', learnerType: 'child' },
  ];
  const sent = [];
  const summary = await runParentActivation({
    db: fakeDb({ users, parents, sessions: [] }),
    now: new Date(T0.getTime() + 3 * DAY), // touch 1 due for everyone
    mailConfigured: true,
    sendEmail: (args) => { sent.push(args); return true; },
  });
  assert.equal(summary.sent, 3);
  const byTo = Object.fromEntries(sent.map((s) => [s.to, s]));
  assert.equal(byTo['self@example.com'].learnerType, 'self');
  assert.equal(byTo['child@example.com'].learnerType, 'child');
  assert.equal(byTo['orphan@example.com'].learnerType, 'child', 'no parents record → original copy');
  // Exactly-once stamping is unchanged by the branch:
  assert.ok(users[0].parentActivation.sent.touch1At);
  assert.ok(users[1].parentActivation.sent.touch1At);
});

// ── Tutor-request acknowledgement ───────────────────────────────────────────
const baseRequest = {
  parentName: 'Funke Requester',
  email: 'funke@example.com',
  studentClass: 'Adult (18+)',
  subjects: ['French Language'],
  lessonMode: 'Online',
  locationCity: 'Lagos',
};

test('tutor request: builder carries learnerType from the request record', () => {
  assert.equal(buildTutorRequestEmailData({ ...baseRequest, learnerType: 'self' }, [], {}).learnerType, 'self');
  assert.equal(buildTutorRequestEmailData({ ...baseRequest, learnerType: 'child' }, [], {}).learnerType, 'child');
  assert.equal(buildTutorRequestEmailData({ ...baseRequest }, [], {}).learnerType, 'child', 'legacy request without the field → child');
  assert.equal(buildTutorRequestEmailData({ ...baseRequest, learnerType: 'junk' }, [], {}).learnerType, 'child');
});

test('tutor request no-match: self asks for a fit for YOU; child copy byte-identical', () => {
  const selfData = buildTutorRequestEmailData({ ...baseRequest, learnerType: 'self' }, [], {});
  const self = sendTransactionalEmail('funke@example.com', 'S', 'tutor_request_matches', selfData);
  assert.match(self.body, /right fit for you\./);
  assertNoChildPhrases(self, 'tutor-request:self');

  const absentData = buildTutorRequestEmailData({ ...baseRequest }, [], {});
  const absent = sendTransactionalEmail('funke@example.com', 'S', 'tutor_request_matches', absentData);
  const childData = buildTutorRequestEmailData({ ...baseRequest, learnerType: 'child' }, [], {});
  const child = sendTransactionalEmail('funke@example.com', 'S', 'tutor_request_matches', childData);
  assert.equal(child.body, absent.body);
  assert.equal(child.htmlBody, absent.htmlBody);
  assert.match(absent.body, /right fit for your child\./);
});

test('tutor request: the sender passes the branched data through', () => {
  const calls = [];
  const ok = sendTutorRequestAcknowledgement({
    request: { ...baseRequest, learnerType: 'self' },
    matches: [],
    teachersById: {},
    sendEmail: (args) => { calls.push(args); return true; },
  });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].data.learnerType, 'self');
});

// ── HTTP wiring: registration paths stamp learnerType into the welcome ─────
let server;
let base;
const post = async (url, body) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const welcomeRecordsFor = (email) =>
  readSentEmails().filter((e) => e.to === email && e.template === 'welcome');

async function waitForWelcome(email, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = welcomeRecordsFor(email);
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
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('register (self): the welcome email is the learner variant', async () => {
  const email = `${RUN}_self@test.local`;
  const r = await post('/api/auth/register', {
    email, displayName: 'Self Learner', role: 'Parent', password: 'test-password-123', learnerType: 'self',
  });
  assert.equal(r.status, 200, r.text);
  const records = await waitForWelcome(email);
  assert.equal(records.length, 1);
  assert.equal(records[0].data.learnerType, 'self');
  assertNoChildPhrases(records[0], 'register welcome:self');
  assert.match(records[0].body, /Your learner profile/);
});

test('register (no fork answer): the welcome email is the original parent copy', async () => {
  const email = `${RUN}_child@test.local`;
  const r = await post('/api/auth/register', {
    email, displayName: 'Child Parent', role: 'Parent', password: 'test-password-123',
  });
  assert.equal(r.status, 200, r.text);
  const records = await waitForWelcome(email);
  assert.equal(records.length, 1);
  assert.equal(records[0].data.learnerType, 'child');
  assert.match(records[0].body, /Add your children/);
  assert.match(records[0].body, /how your child did/);
});

test('google sign-up (self): the welcome email is the learner variant', async () => {
  const email = `${RUN}_gself@test.local`;
  const r = await post('/api/auth/google', {
    email, displayName: 'Google Self', uid: `${RUN}_gself_uid`, role: 'Parent', learnerType: 'self',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.isNewUser, true);
  const records = await waitForWelcome(email);
  assert.equal(records.length, 1);
  assert.equal(records[0].data.learnerType, 'self');
  assertNoChildPhrases(records[0], 'google welcome:self');
});
