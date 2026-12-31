// Same-account, both-functions tests (parent ⇄ tutor on ONE account).
//
// Covers: capability derivation (legacy records without a `roles` array),
// a Parent completing teacher onboarding (teachers record created, Teacher
// capability granted + persisted, fresh authToken issued), a Teacher using
// parent functions (add child, book another teacher, parent dashboard
// lazy-create), the self-booking guards on BOTH booking paths (wallet +
// Paystack checkout), the tutor-request self-match exclusion, duplicate
// -email registration still rejected, and single-role behaviour unchanged.
//
// The HTTP tests boot the real Express app against a throwaway data dir
// (VERCEL=1 redirects db files + uploads to /tmp) with a test JWT secret.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'same-account-test-secret';
process.env.DB_ENCRYPTION_KEY = 'same-account-test-key';

const { db } = await import('../server/db.js');
const { capabilitiesFor, hasCapability } = await import('../server/lib/auth.js');
const { matchTutorsForRequest } = await import('../server/lib/matching.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `sa${Date.now().toString(36)}`;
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

// ---------- fixtures ----------
const PARENT = `${RUN}_parent`;       // legacy Parent record, NO roles array
const PARENT2 = `${RUN}_parent2`;     // parent who never onboards
const TEACHER = `${RUN}_teacher`;     // legacy Teacher record, NO roles array
const TEACHER2 = `${RUN}_teacher2`;   // approved, bookable, matchable
const TEACHER3 = `${RUN}_teacher3`;   // teacher with NO parents record
const STUDENT = `${RUN}_student`;
const LONG_BIO = 'Experienced educator with a complete professional biography for parents to read.';

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  // Legacy-shape user records: primary role only, no `roles` field — the
  // exact shape every production account has today.
  await db.insert('users', { uid: PARENT, email: `${RUN}_parent@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: 0 });

  await db.insert('users', { uid: PARENT2, email: `${RUN}_parent2@test.local`, displayName: 'Paul Parent', role: 'Parent', status: 'active' });
  await db.insert('users', { uid: STUDENT, email: `${RUN}_student@test.local`, displayName: 'Sam Student', role: 'Student', status: 'active' });

  await db.insert('users', { uid: TEACHER, email: `${RUN}_teacher@test.local`, displayName: 'Tess Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER, name: 'Tess Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['Physics'], yearsExperience: 5 });
  await db.insert('wallets', { uid: TEACHER, balance: 10000000, escrow: 0 });

  await db.insert('users', { uid: TEACHER2, email: `${RUN}_teacher2@test.local`, displayName: 'Tayo Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', {
    uid: TEACHER2, name: 'Tayo Teacher', status: 'verified', verified: true,
    subjects: ['Mathematics'], curricula: ['WAEC', 'Primary (Ages 6-11)'],
    rate: 600000, rating: 4.8, reviewsCount: 15,
    lessonModes: ['home', 'online'], cities: ['Lagos', 'Online'],
    neighborhoods: ['Lekki Phase 1'], location: 'Lagos, Nigeria',
    availability: { Monday: ['9:00 AM'] }, bio: LONG_BIO,
    avatar: 'https://lh3.googleusercontent.com/a/teacher=s400-c',
  });
  await db.insert('wallets', { uid: TEACHER2, balance: 0, escrow: 0 });

  await db.insert('users', { uid: TEACHER3, email: `${RUN}_teacher3@test.local`, displayName: 'Tobi Teacher', role: 'Teacher', status: 'active' });
  await db.insert('wallets', { uid: TEACHER3, balance: 0, escrow: 0 });
});

after(() => { if (server) server.close(); });

// ---------- unit: capability derivation ----------
test('capabilities: legacy records derive from primary role (no migration needed)', () => {
  assert.deepEqual(capabilitiesFor({ role: 'Teacher' }), ['Teacher', 'Parent']);
  assert.deepEqual(capabilitiesFor({ role: 'Parent' }), ['Parent']);
  assert.deepEqual(capabilitiesFor({ role: 'Student' }), ['Student']);
  assert.deepEqual(capabilitiesFor({ role: 'Admin' }), ['Admin']);
  assert.equal(hasCapability({ role: 'Teacher' }, 'Parent'), true);
  assert.equal(hasCapability({ role: 'Parent' }, 'Teacher'), false);
});

test('capabilities: a stored roles array is honoured and the primary role is always included', () => {
  assert.deepEqual(capabilitiesFor({ role: 'Parent', roles: ['Parent', 'Teacher'] }), ['Parent', 'Teacher']);
  assert.deepEqual(capabilitiesFor({ role: 'Parent', roles: ['Teacher'] }), ['Parent', 'Teacher']);
  // Teacher-primary with a stale stored array still gains Parent.
  assert.deepEqual(capabilitiesFor({ role: 'Teacher', roles: ['Teacher'] }), ['Teacher', 'Parent']);
  assert.deepEqual(capabilitiesFor(null), []);
});

// ---------- registration shape + duplicate guard ----------
test('register: a new Parent record carries roles [Parent]; a new Teacher carries [Teacher, Parent]', async () => {
  const p = await api('POST', '/api/auth/register', {
    body: { email: `${RUN}_newparent@test.local`, displayName: 'New Parent', role: 'Parent', password: 'password123' },
  });
  assert.equal(p.status, 200, p.text);
  assert.deepEqual(p.json.roles, ['Parent']);
  const pRecord = db.findOne('users', u => u.email === `${RUN}_newparent@test.local`);
  assert.deepEqual(pRecord.roles, ['Parent']);

  const t = await api('POST', '/api/auth/register', {
    body: {
      email: `${RUN}_newteacher@test.local`, displayName: 'New Teacher', role: 'Teacher', password: 'password123',
      username: `${RUN}newteach`, socialLinks: { linkedin: 'https://linkedin.com/in/newteach' }, yearsExperience: 4,
    },
  });
  assert.equal(t.status, 200, t.text);
  assert.deepEqual(t.json.roles, ['Teacher', 'Parent']);
});

test('register: duplicate email is still rejected, whichever role asks', async () => {
  const res = await api('POST', '/api/auth/register', {
    body: { email: `${RUN}_parent@test.local`, displayName: 'Copy Cat', role: 'Teacher', password: 'password123', username: `${RUN}copycat`, socialLinks: { linkedin: 'https://linkedin.com/in/copy' } },
  });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /could not create an account/);
});

// ---------- parent → tutor (onboarding grant) ----------
test('onboard: a Parent can complete teacher onboarding — profile created, capability granted, fresh token issued', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(PARENT, 'Parent'),
    body: {
      uid: PARENT, name: 'Pat Parent', bio: LONG_BIO,
      subjects: ['Mathematics'], curricula: ['WAEC'], languages: ['English'], yearsExperience: 4,
      rate: 500000, availability: { Monday: ['9:00 AM'] },
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.status, 'pending_approval');

  const profile = db.findOne('teachers', t => t.uid === PARENT);
  assert.ok(profile, 'a teachers record must be created for the onboarding parent');
  assert.equal(profile.status, 'pending_approval');

  const user = db.findOne('users', u => u.uid === PARENT);
  assert.equal(user.role, 'Parent', 'primary role is NOT replaced');
  assert.ok(user.roles.includes('Teacher') && user.roles.includes('Parent'), 'Teacher capability persisted alongside Parent');

  assert.ok(res.json.user, 'response carries the refreshed user');
  assert.ok(res.json.user.roles.includes('Teacher'));
  assert.equal(typeof res.json.authToken, 'string', 'a freshly signed token rides along');

  // The fresh token passes a Teacher gate immediately…
  const academy = await api('GET', `/api/academy/status/${PARENT}`, { token: res.json.authToken });
  assert.equal(academy.status, 200, academy.text);
  // …and since the 11 Dec 2026 hardening the pre-grant token passes
  // too: role/capabilities refresh from the live record on every
  // request, so grants (and demotions/suspensions) apply immediately
  // instead of at token expiry.
  const stale = await api('GET', `/api/academy/status/${PARENT}`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(stale.status, 200, stale.text);
});

test('onboard: a Student still cannot onboard as a teacher', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(STUDENT, 'Student'),
    body: { uid: STUDENT, name: 'Sam Student', bio: LONG_BIO },
  });
  assert.equal(res.status, 403, res.text);
  assert.equal(db.findOne('teachers', t => t.uid === STUDENT), null);
});

test('single-role behaviour unchanged: a parent who never onboarded is still refused by teacher-only endpoints', async () => {
  const res = await api('POST', '/api/teachers/profile', {
    token: tokenFor(PARENT2, 'Parent'),
    body: { uid: PARENT2, bio: LONG_BIO },
  });
  assert.equal(res.status, 403, res.text);
});

// ---------- tutor → parent functions ----------
test('teacher as parent: can add a child', async () => {
  const res = await api('POST', '/api/parents/students/add', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { parentId: TEACHER, name: `${RUN} Kid`, subjects: ['Mathematics'] },
  });
  assert.equal(res.status, 200, res.text);
  const student = db.findOne('students', s => s.parentUid === TEACHER && s.name === `${RUN} Kid`);
  assert.ok(student, 'student record created under the teacher’s uid');
});

test('teacher as parent: can book ANOTHER teacher — escrow moves in their one wallet', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: {
      teacherId: TEACHER2, teacherName: 'Tayo Teacher', parentId: TEACHER,
      studentName: `${RUN} Kid`,
      slots: [{ day: 'Wednesday', time: '3:00 PM', dateString: '2027-02-04' }],
    },
  });
  assert.equal(res.status, 200, res.text);
  const wallet = db.findOne('wallets', w => w.uid === TEACHER);
  assert.equal(wallet.escrow, 600000, 'one session at TEACHER2’s rate locked in escrow');
  assert.equal(wallet.balance, 10000000 - 600000);
  const session = db.findOne('sessions', s => s.teacherId === TEACHER2 && s.parentId === TEACHER);
  assert.ok(session, 'session recorded with the teacher acting as parent');
});

test('teacher as parent: parent dashboard lazy-creates their parent record', async () => {
  assert.equal(db.findOne('parents', p => p.uid === TEACHER3), null);
  const res = await api('GET', `/api/parents/dashboard/${TEACHER3}`, { token: tokenFor(TEACHER3, 'Teacher') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.parent.uid, TEACHER3);
  assert.ok(db.findOne('parents', p => p.uid === TEACHER3), 'parents record created on first parent-function use');
});

// ---------- self-booking guards ----------
test('self-booking: wallet booking path rejects booking your own profile and moves no money', async () => {
  const beforeWallet = db.findOne('wallets', w => w.uid === TEACHER);
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: {
      teacherId: TEACHER, teacherName: 'Tess Teacher', parentId: TEACHER,
      studentName: `${RUN} Kid`,
      slots: [{ day: 'Thursday', time: '4:00 PM', dateString: '2027-02-05' }],
    },
  });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /yourself/);
  const afterWallet = db.findOne('wallets', w => w.uid === TEACHER);
  assert.equal(afterWallet.balance, beforeWallet.balance);
  assert.equal(afterWallet.escrow, beforeWallet.escrow);
  assert.equal(db.find('sessions', s => s.teacherId === TEACHER && s.parentId === TEACHER).length, 0);
});

test('self-booking: Paystack checkout path rejects before any charge', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: {
      parentId: TEACHER, paymentType: 'session_booking', teacherId: TEACHER,
      slots: [{ day: 'Friday', time: '5:00 PM', dateString: '2027-02-06' }],
      amount: 500000, currency: 'NGN', provider: 'paystack',
    },
  });
  // Wallet-only booking (Emmanuel, 3 Dec 2026): checkout refuses every
  // session_booking with the uniform gate — a self-booking charge is
  // refused before any charge, as this test pins; the self-booking
  // guard itself is pinned on the wallet path directly above.
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
});

// ---------- tutor-request self-match ----------
test('tutor requests: a tutor-parent is never matched to themselves', async () => {
  // Proof the fixture WOULD match if it were in the roster:
  const teacher2Profile = db.findOne('teachers', t => t.uid === TEACHER2);
  const wouldMatch = matchTutorsForRequest({
    subjects: ['Mathematics'], lessonMode: 'Home Tutoring (In-Person)',
    locationCity: 'Lagos', locationArea: 'Lekki Phase 1',
    studentClass: 'Primary (Ages 6-11)', budget: 'standard',
  }, [teacher2Profile]);
  assert.ok(wouldMatch.some(m => m.teacherId === TEACHER2), 'fixture must be matchable in isolation');

  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Tayo Teacher', phone: '08030000001', email: `${RUN}_teacher2@test.local`,
      subjects: ['Mathematics'], lessonMode: 'Home Tutoring (In-Person)',
      locationCity: 'Lagos', locationArea: 'Lekki Phase 1',
      studentClass: 'Primary (Ages 6-11)', budget: 'standard',
    },
  });
  assert.equal(res.status, 200, res.text);
  const saved = db.findOne('tutor_requests', r => r.email === `${RUN}_teacher2@test.local`);
  assert.ok(saved, 'request saved');
  assert.ok(!saved.matchedTeacherIds.includes(TEACHER2), 'own profile excluded from the shortlist');
});
