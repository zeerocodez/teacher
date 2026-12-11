// Security hardening (11 Dec 2026, Emmanuel: "Harden all endpoints from
// exploits"). Regression pins for the fixes in
// ~/workspace/teacher-fixes/SECURITY_HARDENING_REPORT.md:
//  - public-display gate on leaderboard / reviews / group classes
//    (classLink never public), mass-assignment on teacher profile,
//  - IDOR matrix (parent/teacher/admin cross-access),
//  - Paystack webhook forgery + concurrent-duplicate exactly-once,
//    checkout paymentType allowlist, non-charge events ignored,
//  - reviews only for own completed lessons, duplicate disputes,
//  - upload magic bytes + rate limit, dangerous body keys,
//  - sibling discount verified server-side, auth input types.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'security-hardening-test-secret';
process.env.DB_ENCRYPTION_KEY = 'security-hardening-test-key';
process.env.CRON_SECRET = 'security-hardening-cron';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_security_hardening_stub';
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { db } = await import('../server/db.js');
const { findDangerousKey, uploadMagicOk, isApprovedTeacherRecord } = await import('../server/lib/security.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `sec${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body, headers = {} } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const PARENT = `${RUN}_parent`;
const PARENT2 = `${RUN}_parent2`;
const TEACHER = `${RUN}_teacher`;
const HIDDEN = `${RUN}_hidden_teacher`;
const ADMIN = `${RUN}_admin`;
const CHILD = `${RUN}_child`;
const COST = 400000;

const teacherRecord = (uid, name, overrides = {}) => ({
  uid, name, username: uid, location: 'Lagos, Nigeria',
  subjects: ['Mathematics'],
  subjectQualifications: { Mathematics: 'Degree in Mathematics and years teaching it' },
  whatsapp: '08030000000', cities: ['Lagos'], lessonModes: ['online'],
  yearsExperience: 6, qualification: 'B.Sc Mathematics',
  qualificationInstitution: 'University of Lagos',
  availability: { Monday: ['9:00 AM'] },
  interviewAnswer: 'I started tutoring after helping a struggling student find confidence in mathematics through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
  examBodies: ['WAEC'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  photoStandardMet: true, curricula: ['WAEC'], rate: COST,
  rating: null, reviewsCount: 0, badges: [],
  bio: 'A qualified mathematics teacher with years of classroom experience.',
  avatar: '', online: true, languages: ['English'],
  verified: true, status: 'verified',
  ...overrides,
});

const ids = {};
before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, name, role] of [
    [PARENT, 'Pat Parent', 'Parent'], [PARENT2, 'Paul Parent', 'Parent'],
    [TEACHER, 'Tina Teacher', 'Teacher'], [HIDDEN, 'Hana Hidden', 'Teacher'],
    [ADMIN, 'Ada Admin', 'Admin'],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role, status: 'active' });
  }
  await db.insert('teachers', teacherRecord(TEACHER, 'Tina Teacher'));
  await db.insert('teachers', teacherRecord(HIDDEN, 'Hana Hidden', { hiddenByAdmin: true }));
  await db.insert('students', { uid: CHILD, parentUid: PARENT, name: 'Kid One', xp: 10 });
  await db.insert('wallets', { uid: PARENT, balance: COST * 10, escrow: 0 });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });

  const completed = await db.insert('sessions', {
    teacherId: TEACHER, teacherName: 'Tina Teacher', parentId: PARENT,
    studentId: CHILD, studentName: 'Kid One', subject: 'Mathematics',
    cost: COST, status: 'Completed', completedAt: new Date().toISOString(),
    slot: { day: 'Monday', time: '9:00 AM', durationMinutes: 60 },
  });
  ids.completed = completed.id;
  const scheduled = await db.insert('sessions', {
    teacherId: TEACHER, teacherName: 'Tina Teacher', parentId: PARENT,
    studentId: CHILD, studentName: 'Kid One', subject: 'Mathematics',
    cost: COST, status: 'Scheduled',
    slot: { day: 'Tuesday', time: '10:00 AM', durationMinutes: 60 },
  });
  ids.scheduled = scheduled.id;

  const future = new Date(Date.now() + 7 * 86400000);
  const gc = await db.insert('group_classes', {
    teacherId: TEACHER, teacherName: 'Tina Teacher', subject: 'Mathematics',
    level: 'Primary', status: 'open', pricePerSeat: 100000,
    minSeats: 1, maxSeats: 6, classLink: 'https://meet.example.com/secret-room',
    slot: {
      day: future.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
      dateString: future.toISOString().slice(0, 10), time: '9:00 AM', durationMinutes: 60,
    },
  });
  ids.groupClass = gc.id;
});
after(async () => { if (server) await new Promise(r => server.close(r)); });

// ---------- unit ----------
test('unit: dangerous body keys are detected at any depth', () => {
  assert.equal(findDangerousKey(JSON.parse('{"a":{"__proto__":{"x":1}}}')), '__proto__');
  assert.equal(findDangerousKey({ $where: '1' }), '$where');
  assert.equal(findDangerousKey({ a: [{ constructor: 1 }] }), 'constructor');
  assert.equal(findDangerousKey({ email: 'a@b.c', nested: { ok: [1, 2] } }), null);
});

test('unit: upload magic bytes must match the extension', () => {
  assert.equal(uploadMagicOk('.mp4', Buffer.from('<html>evil</html>')), false);
  assert.equal(uploadMagicOk('.gif', Buffer.from('GIF89a....')), true);
  assert.equal(uploadMagicOk('.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0])), true);
  assert.equal(uploadMagicOk('.txt', Buffer.from([65, 0, 66])), false);
  assert.equal(uploadMagicOk('.svg', Buffer.from('<svg/>')), false);
});

test('unit: a suspended teacher is never approved, even with verified=true', () => {
  assert.equal(isApprovedTeacherRecord({ status: 'suspended', verified: true }), false);
  assert.equal(isApprovedTeacherRecord({ status: 'verified', verified: true }), true);
});

// ---------- public gate ----------
test('api: leaderboard and reviews honour the admin-hide gate', async () => {
  const board = await api('GET', '/api/leaderboard');
  assert.equal(board.status, 200);
  assert.ok(board.json.some(t => t.uid === TEACHER));
  assert.ok(!board.json.some(t => t.uid === HIDDEN), 'hidden teacher must not be listed');
  assert.ok(board.json.every(t => t.hiddenByAdmin === undefined && t.whatsapp === undefined));

  const reviews = await api('GET', `/api/teachers/${HIDDEN}/reviews`);
  assert.deepEqual(reviews.json.reviews, []);
  const profile = await api('GET', `/api/teachers/${HIDDEN}`);
  assert.equal(profile.status, 404);
});

test('api: public group-class view never carries the meeting link', async () => {
  const res = await api('GET', `/api/group-classes/${ids.groupClass}`);
  assert.equal(res.status, 200);
  assert.equal(res.json.class.classLink, undefined);
  assert.ok(!res.text.includes('secret-room'));
});

// ---------- mass assignment ----------
test('api: teacher profile save cannot flip hidden/status/verified', async () => {
  const res = await api('POST', '/api/teachers/profile', {
    token: tokenFor(HIDDEN, 'Teacher'),
    body: {
      uid: HIDDEN, name: 'Hana Hidden', yearsExperience: 6,
      hiddenByAdmin: false, status: 'verified', verified: true,
      featured: true, tier: 'Grade A', rate: -500,
    },
  });
  // Negative rate is refused outright; either way nothing flips.
  assert.equal(res.status, 400);
  const res2 = await api('POST', '/api/teachers/profile', {
    token: tokenFor(HIDDEN, 'Teacher'),
    body: { uid: HIDDEN, name: 'Hana Hidden', yearsExperience: 6, hiddenByAdmin: false, status: 'suspended', verified: false },
  });
  assert.equal(res2.status, 200);
  const record = db.findOne('teachers', t => t.uid === HIDDEN);
  assert.equal(record.hiddenByAdmin, true, 'admin hide survives self-edit');
  assert.equal(record.status, 'verified', 'status is not client-writable');
  assert.equal(record.verified, true);
});

// ---------- IDOR matrix ----------
test('api: IDOR — cross-account access is refused', async () => {
  const other = tokenFor(PARENT2, 'Parent');
  assert.equal((await api('GET', `/api/messages/${ids.scheduled}`, { token: other })).status, 403);
  assert.equal((await api('GET', `/api/notifications/${PARENT}`, { token: other })).status, 403);
  assert.equal((await api('GET', `/api/parents/students/${CHILD}/passport`, { token: other })).status, 403);
  assert.equal((await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: other })).status, 403);
  assert.equal((await api('GET', `/api/parents/dashboard/${PARENT}`, { token: other })).status, 403);
  assert.equal((await api('POST', `/api/admin/teachers/${TEACHER}/visibility`, { token: other, body: { hidden: true } })).status, 403);
  assert.equal((await api('POST', '/api/payout/request', { token: other, body: { amount: 1000 } })).status, 403);
  assert.equal((await api('GET', '/api/admin/users', { token: tokenFor(TEACHER, 'Teacher') })).status, 403);
  assert.equal((await api('GET', `/api/users/${PARENT}`, { token: other })).status, 403);
});

// ---------- payments ----------
const signWebhook = (bodyObj) => crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
  .update(JSON.stringify(bodyObj)).digest('hex');

test('api: forged webhook signature is refused; non-charge events never credit', async () => {
  const body = {
    event: 'charge.success',
    data: {
      status: 'success', reference: `${RUN}_forged`, amount: 99999900, currency: 'NGN',
      customer: { email: `${PARENT}@test.local` },
      metadata: { parentId: PARENT, paymentType: 'wallet_topup' },
    },
  };
  const forged = await api('POST', '/api/payments/webhook', {
    body, headers: { 'x-paystack-signature': 'deadbeef'.repeat(16) },
  });
  assert.equal(forged.status, 401);

  const transferEvent = { ...body, event: 'transfer.success', data: { ...body.data, reference: `${RUN}_transfer` } };
  const before = db.findOne('wallets', w => w.uid === PARENT).balance;
  const ignored = await api('POST', '/api/payments/webhook', {
    body: transferEvent, headers: { 'x-paystack-signature': signWebhook(transferEvent) },
  });
  assert.equal(ignored.status, 200);
  assert.equal(db.findOne('wallets', w => w.uid === PARENT).balance, before);
});

test('api: concurrent duplicate webhooks credit exactly once', async () => {
  const reference = `${RUN}_topup_once`;
  const body = {
    event: 'charge.success',
    data: {
      status: 'success', reference, amount: 50000, currency: 'NGN',
      customer: { email: `${PARENT}@test.local` },
      metadata: { parentId: PARENT, paymentType: 'wallet_topup' },
    },
  };
  const before = db.findOne('wallets', w => w.uid === PARENT).balance;
  const results = await Promise.all(Array.from({ length: 5 }, () =>
    api('POST', '/api/payments/webhook', { body, headers: { 'x-paystack-signature': signWebhook(body) } })));
  assert.ok(results.every(r => r.status === 200));
  assert.equal(db.findOne('wallets', w => w.uid === PARENT).balance, before + 50000);
  const credits = db.find('transactions', t => t.paymentReference === reference && t.type === 'wallet_topup');
  assert.equal(credits.length, 1);
});

test('api: checkout refuses client-chosen payment types', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: tokenFor(PARENT, 'Parent'),
    body: { amount: 10000, currency: 'NGN', provider: 'paystack', paymentType: 'academy_enrollment' },
  });
  assert.equal(res.status, 400);
});

// ---------- reviews / disputes ----------
test('api: reviews require an own completed lesson', async () => {
  const parent = tokenFor(PARENT, 'Parent');
  assert.equal((await api('POST', '/api/reviews', {
    token: parent, body: { teacherId: TEACHER, rating: 5, comment: 'No lesson!' },
  })).status, 400);
  assert.equal((await api('POST', '/api/reviews', {
    token: tokenFor(PARENT2, 'Parent'),
    body: { teacherId: TEACHER, sessionId: ids.completed, rating: 1, comment: 'Not mine' },
  })).status, 403);
  assert.equal((await api('POST', '/api/reviews', {
    token: parent, body: { teacherId: TEACHER, sessionId: ids.scheduled, rating: 5 },
  })).status, 409);
  const ok = await api('POST', '/api/reviews', {
    token: parent, body: { teacherId: TEACHER, sessionId: ids.completed, rating: 5, comment: 'Great lesson.' },
  });
  assert.equal(ok.status, 200);
});

test('api: duplicate dispute on one lesson is refused', async () => {
  const parent = tokenFor(PARENT, 'Parent');
  const first = await api('POST', '/api/disputes/create', {
    token: parent, body: { sessionId: ids.scheduled, reason: 'Teacher did not show' },
  });
  assert.equal(first.status, 200);
  const second = await api('POST', '/api/disputes/create', {
    token: parent, body: { sessionId: ids.scheduled, reason: 'Again' },
  });
  assert.equal(second.status, 409);
});

// ---------- booking / session link ----------
test('api: sibling discount is not self-declared; javascript class link refused', async () => {
  const future = new Date(Date.now() + 9 * 86400000);
  const slot = {
    day: future.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
    dateString: future.toISOString().slice(0, 10), time: '11:00 AM', durationMinutes: 60,
  };
  const before = db.findOne('wallets', w => w.uid === PARENT).balance;
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: {
      teacherId: TEACHER, parentId: PARENT, studentId: CHILD, studentName: 'Kid One',
      subject: 'Mathematics', slots: [slot], isSiblingBundle: true,
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(db.findOne('wallets', w => w.uid === PARENT).balance, before - COST,
    'full price charged: one child on the account, no sibling discount');

  const link = await api('POST', '/api/sessions/link', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { sessionId: ids.scheduled, classLink: 'javascript:alert(1)' },
  });
  assert.equal(link.status, 400);
});

// ---------- input hygiene ----------
test('api: dangerous keys and object-typed auth fields are refused', async () => {
  const proto = await api('POST', '/api/support/message', {
    body: JSON.parse('{"message":"hi","__proto__":{"polluted":true}}'),
  });
  assert.equal(proto.status, 400);
  assert.equal({}.polluted, undefined);
  assert.equal((await api('POST', '/api/auth/login', {
    body: { email: { $ne: null }, password: 'whatever1' },
  })).status, 400);
  assert.equal((await api('POST', '/api/auth/register', {
    body: { email: 'not-an-email', displayName: 'X Y', role: 'Parent', password: 'password123' },
  })).status, 400);
});

// ---------- upload ----------
test('api: upload rejects disguised files and is rate limited', async () => {
  const parent = tokenFor(PARENT, 'Parent');
  const svg = await api('POST', '/api/upload', {
    token: parent,
    body: { fileName: 'evil.svg', fileType: 'image/svg+xml', fileData: Buffer.from('<svg onload=alert(1)>').toString('base64') },
  });
  assert.equal(svg.status, 400);
  const fakeMp4 = await api('POST', '/api/upload', {
    token: parent,
    body: { fileName: 'lesson.mp4', fileType: 'video/mp4', fileData: Buffer.from('<html>not a video</html>').toString('base64') },
  });
  assert.equal(fakeMp4.status, 400);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const ok = await api('POST', '/api/upload', {
    token: parent,
    body: { fileName: 'photo.png', fileType: 'image/png', fileData: png.toString('base64') },
  });
  assert.equal(ok.status, 200);

  let limited = false;
  for (let i = 0; i < 40 && !limited; i += 1) {
    const r = await api('POST', '/api/upload', {
      token: parent,
      body: { fileName: 'photo.png', fileType: 'image/png', fileData: png.toString('base64') },
    });
    if (r.status === 429) limited = true;
  }
  assert.ok(limited, 'upload rate limiter eventually refuses');
});
