// "For Myself" self-learner tests (Emmanuel, 2 Dec 2026: "some users
// are not parents. they want private home lessons / online coaching
// for themselves").
//
// Contract under test:
//   - NO new role: a self-learner's account is a Parent account. The
//     "Who are the lessons for?" fork is stored as learnerType on the
//     parents record (register + Google creation paths) and on tutor
//     requests.
//   - Choosing 'self' auto-creates ONE learner (students) record that
//     IS the account holder — flagged isSelf, named from the account —
//     so booking/escrow/invoices/reports work unchanged. Creation is
//     idempotent (POST /api/parents/students/add-self).
//   - A self-learner books end-to-end against their self record, and
//     the record's isSelf flag is what distinguishes the booking in
//     admin/session data.
//   - Child flows are untouched: learnerType defaults to 'child', no
//     self profile is created, and the dashboard keeps its exact
//     child wording (source-pinned alongside the new self wording).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'for-myself-test-secret';
process.env.DB_ENCRYPTION_KEY = 'for-myself-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `fm${Date.now().toString(36)}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const authModalSource = read('src/components/AuthModal.jsx');
const requestModalSource = read('src/components/RequestTutorModal.jsx');
const parentDashboardSource = read('src/components/ParentDashboard.jsx');
const appSource = read('src/App.jsx');
const bookingModalSource = read('src/components/BookingModal.jsx');
const serverSource = read('server/server.js');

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

const registerParent = async (suffix, overrides = {}) => {
  const res = await api('POST', '/api/auth/register', {
    body: {
      email: `${RUN}_${suffix}@test.local`,
      displayName: `Learner ${suffix}`,
      role: 'Parent',
      country: 'Nigeria',
      password: 'long-enough-1',
      ...overrides,
    },
  });
  assert.equal(res.status, 200, `register ${suffix} succeeds (got ${res.status}: ${res.text})`);
  return res.json;
};

const selfStudentsOf = (uid) => db.find('students', (s) => s.parentUid === uid && s.isSelf === true);
const allStudentsOf = (uid) => db.find('students', (s) => s.parentUid === uid);

const TEACHER = `${RUN}_teacher`;
const RATE = 500000;

let selfAccount;
let childAccount;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  selfAccount = await registerParent('self', { learnerType: 'self' });
  childAccount = await registerParent('child', { learnerType: 'child' });

  await db.insert('users', { uid: TEACHER, email: `${RUN}_teacher@test.local`, displayName: 'Ada Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER, name: 'Ada Teacher', status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'] });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

// ── Signup fork ─────────────────────────────────────────────────────────────
test('register with learnerType=self stores the fork and auto-creates the self learner', async () => {
  const parent = db.findOne('parents', (p) => p.uid === selfAccount.uid);
  assert.ok(parent, 'parents record exists');
  assert.equal(parent.learnerType, 'self');

  const selves = selfStudentsOf(selfAccount.uid);
  assert.equal(selves.length, 1, 'exactly one self learner profile');
  assert.equal(selves[0].name, 'Learner self', 'profile carries the account holder name');
  assert.equal(selves[0].uid, `student_self_${selfAccount.uid}`, 'deterministic self learner uid');
});

test('register with learnerType=child (or absent) creates NO self profile and defaults the fork', async () => {
  const parent = db.findOne('parents', (p) => p.uid === childAccount.uid);
  assert.equal(parent.learnerType, 'child');
  assert.equal(allStudentsOf(childAccount.uid).length, 0, 'child accounts start with no learners');

  const defaulted = await registerParent('plain', {});
  const defaultParent = db.findOne('parents', (p) => p.uid === defaulted.uid);
  assert.equal(defaultParent.learnerType, 'child', 'absent fork defaults to child');
  assert.equal(allStudentsOf(defaulted.uid).length, 0);
});

test('register with a junk learnerType falls back to child', async () => {
  const junk = await registerParent('junk', { learnerType: 'banana' });
  const parent = db.findOne('parents', (p) => p.uid === junk.uid);
  assert.equal(parent.learnerType, 'child');
  assert.equal(selfStudentsOf(junk.uid).length, 0);
});

// ── add-self endpoint: creation + idempotency ───────────────────────────────
test('add-self creates the profile for an existing account and marks the account self', async () => {
  const res = await api('POST', '/api/parents/students/add-self', {
    token: childAccount.token,
    body: { parentId: childAccount.uid },
  });
  assert.equal(res.status, 200, `add-self succeeds (got ${res.status}: ${res.text})`);
  assert.equal(res.json.student.isSelf, true);
  assert.equal(res.json.student.name, 'Learner child');

  const parent = db.findOne('parents', (p) => p.uid === childAccount.uid);
  assert.equal(parent.learnerType, 'self', 'a learner-less account that adds itself becomes a self account');
});

test('add-self is idempotent — repeat calls return the same single profile', async () => {
  const first = selfStudentsOf(childAccount.uid)[0];
  for (let i = 0; i < 2; i++) {
    const res = await api('POST', '/api/parents/students/add-self', {
      token: childAccount.token,
      body: { parentId: childAccount.uid },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.student.uid, first.uid, 'same profile returned every time');
  }
  assert.equal(selfStudentsOf(childAccount.uid).length, 1, 'still exactly one self profile');

  // And for the signup-created profile: add-self must not duplicate it.
  const res = await api('POST', '/api/parents/students/add-self', {
    token: selfAccount.token,
    body: { parentId: selfAccount.uid },
  });
  assert.equal(res.status, 200);
  assert.equal(selfStudentsOf(selfAccount.uid).length, 1);
});

test('add-self on an account WITH a child does not relabel the account', async () => {
  const mixed = await registerParent('mixed', { learnerType: 'child' });
  const addChild = await api('POST', '/api/parents/students/add', {
    token: mixed.token,
    body: { parentId: mixed.uid, name: 'Mixed Kid', subjects: ['Mathematics'] },
  });
  assert.equal(addChild.status, 200);

  const res = await api('POST', '/api/parents/students/add-self', {
    token: mixed.token,
    body: { parentId: mixed.uid },
  });
  assert.equal(res.status, 200);
  assert.equal(selfStudentsOf(mixed.uid).length, 1, 'self profile exists alongside the child');
  const parent = db.findOne('parents', (p) => p.uid === mixed.uid);
  assert.equal(parent.learnerType, 'child', 'mixed accounts keep their declared type');
});

// ── Tutor request fork ──────────────────────────────────────────────────────
test('tutor request stores learnerType=self; absent fork defaults to child', async () => {
  const baseBody = {
    parentName: 'Fork Requester',
    phone: `0803${RUN}`,
    email: `${RUN}_req@test.local`,
    studentClass: 'Adult Education / Languages',
    subjects: ['Mathematics'],
    lessonMode: 'Online Tutoring (Global)',
    locationCity: 'Lagos',
    budget: 'standard',
  };
  const selfRes = await api('POST', '/api/tutor-requests', { body: { ...baseBody, learnerType: 'self' } });
  assert.equal(selfRes.status, 200, `self request succeeds (got ${selfRes.status}: ${selfRes.text})`);
  const storedSelf = db.findOne('tutor_requests', (r) => r.id === selfRes.json.requestId);
  assert.equal(storedSelf.learnerType, 'self');

  const childRes = await api('POST', '/api/tutor-requests', { body: { ...baseBody, phone: `0804${RUN}` } });
  assert.equal(childRes.status, 200);
  const storedChild = db.findOne('tutor_requests', (r) => r.id === childRes.json.requestId);
  assert.equal(storedChild.learnerType, 'child');
});

// ── Self booking, end to end ────────────────────────────────────────────────
test('self-learner books a lesson against their self record (wallet path)', async () => {
  const wallet = db.findOne('wallets', (w) => w.uid === selfAccount.uid);
  await db.update('wallets', wallet.id, { balance: 10000000 });

  const selfStudent = selfStudentsOf(selfAccount.uid)[0];
  const res = await api('POST', '/api/sessions/book', {
    token: selfAccount.token,
    body: {
      teacherId: TEACHER,
      teacherName: 'Ada Teacher',
      parentId: selfAccount.uid,
      studentId: selfStudent.uid,
      studentName: selfStudent.name,
      subject: 'Mathematics',
      slots: [{ day: 'Mon, Feb 1, 2027', dateString: '2027-02-01', time: '9:00 AM' }],
    },
  });
  assert.equal(res.status, 200, `self booking succeeds (got ${res.status}: ${res.text})`);

  const sessions = db.find('sessions', (s) => s.parentId === selfAccount.uid && s.studentId === selfStudent.uid);
  assert.equal(sessions.length, 1, 'the lesson is booked against the self learner record');
  // Admin distinguishability: the session's learner resolves to the
  // isSelf-flagged record.
  const learner = db.findOne('students', (s) => s.uid === sessions[0].studentId);
  assert.equal(learner.isSelf, true);
});

// ── Client source pins ──────────────────────────────────────────────────────
test('signup: AuthModal asks the fork for Parent accounts and sends learnerType', () => {
  assert.ok(authModalSource.includes('Who are the lessons for?'), 'fork question rendered');
  assert.ok(authModalSource.includes('renderLearnerFork'), 'shared fork component used by both signup forms');
  assert.ok(authModalSource.includes("learnerType: role === 'Parent' ? learnerType : undefined"), 'register payloads carry the fork for Parent accounts only');
  assert.ok(authModalSource.includes('Myself'), 'self option offered');
});

test('request modal: fork offered, persisted, sent; self labels adapt; child labels intact', () => {
  assert.ok(requestModalSource.includes('Who are the lessons for?'), 'fork question on step 1');
  assert.ok(requestModalSource.includes('learnerType,'), 'payload + draft carry learnerType');
  assert.ok(requestModalSource.includes("'Your Full Name *'"), 'self name label');
  assert.ok(requestModalSource.includes('Parent / Guardian Full Name *'), 'child name label unchanged');
  assert.ok(requestModalSource.includes('"What does your child need help with?"'), 'child step-1 heading unchanged');
  assert.ok(requestModalSource.includes('"What do you need help with?"'), 'self step-1 heading present');
  assert.ok(requestModalSource.includes('{!isSelfRequest && ('), 'sibling bundle hidden for self requests');
});

test('dashboard: one-tap self prompt exists and the guide adapts for self accounts only', () => {
  assert.ok(parentDashboardSource.includes('Learning for yourself?'), 'prompt heading');
  assert.ok(parentDashboardSource.includes('Add myself as the learner'), 'one-tap action');
  assert.ok(parentDashboardSource.includes('/parents/students/add-self'), 'prompt calls the add-self endpoint');
  assert.ok(parentDashboardSource.includes("'Your learner profile'"), 'self guide step 1 title');
  assert.ok(parentDashboardSource.includes('pick a time that suits you'), 'self guide step 3 line');
  // Child wording byte-preserved for everyone else:
  assert.ok(parentDashboardSource.includes("'Add your child'"), 'child guide step 1 title unchanged');
  assert.ok(parentDashboardSource.includes('pick a time that suits your family'), 'child guide step 3 line unchanged');
  assert.ok(parentDashboardSource.includes('sortSelfFirst'), 'self learner sorts first in learner lists');
});

test('booking: App resolves the self learner and BookingModal drops sibling framing for self', () => {
  assert.ok(appSource.includes('resolveBookingStudent'), 'booking student resolution helper');
  assert.ok(appSource.includes('st.isSelf === true'), 'resolution prefers the isSelf record');
  assert.ok(appSource.includes('isSelfLearner='), 'App passes the self flag into the booking modal');
  assert.ok(bookingModalSource.includes('{!isSelfLearner && ('), 'sibling toggle hidden for self learners');
});

test('server: booking role gate and Student role are untouched by this build', () => {
  assert.ok(serverSource.includes("app.post('/api/sessions/book', authenticateToken, bookingRateLimiter, requireRole(['Parent'])"), 'booking remains Parent-role only — self-learners book AS Parent accounts');
  assert.ok(serverSource.includes('ensureSelfLearner'), 'single creation path for self profiles');
});
