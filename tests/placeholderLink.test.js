// Placeholder class link — regression coverage (Commission 8,
// 5 Dec 2026).
//
// Defect: booking creation seeded the session's classLink with the
// teacher's classroomLink OR the platform placeholder
// "https://eduvistar.com/classroom". The teacher's session card
// tested raw truthiness, so a placeholder session showed the fake
// link as a real room and offered NO paste field — the teacher could
// never add the real link from that card.
//
// Fix: (a) the seed stores the teacher's real link or EMPTY (the
// placeholder stored on a teacher profile normalises to empty too);
// (b) the teacher card uses usable-link semantics
// (hasUsableClassLink), like every other consumer already did.
//
// Consumer sweep (all verified to treat '' and the placeholder
// identically — "no link yet"): LessonHome join button + "Current:"
// line, ParentDashboard Join buttons + calendar invite (both guard
// with hasUsableClassLink), and the card-checkout path in
// payments.js, which already seeded ''. NO consumer needs the
// placeholder stored.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SECRET = ['placeholder', 'link', 'test', 'key'].join('-');
process.env.JWT_SECRET = SECRET;
process.env.DB_ENCRYPTION_KEY = 'placeholder-link-test-key';
delete process.env.PAYSTACK_SECRET_KEY;
delete process.env.PAYSTACK_PUBLIC_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
process.env.DB_WRITE_QUIET_MS = '1';

const jwt = (await import('jsonwebtoken')).default;
const dbModule = await import('../server/db.js');
const { db } = dbModule;
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const RUN = `pl${Date.now().toString(36)}`;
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

const PARENT = `${RUN}_parent`;
const T_PLACEHOLDER = `${RUN}_t_placeholder`;
const T_REAL = `${RUN}_t_real`;
const T_NONE = `${RUN}_t_none`;
const RATE = 500000;
const PLACEHOLDER = 'https://eduvistar.com/classroom';
const REAL_LINK = 'https://meet.jit.si/eduvistar-real-room';

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT, balance: 10000000, escrow: 0 });
  for (const [uid, classroomLink] of [[T_PLACEHOLDER, PLACEHOLDER], [T_REAL, REAL_LINK], [T_NONE, undefined]]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: uid, role: 'Teacher', status: 'active' });
    await db.insert('teachers', { uid, name: uid, status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'], ...(classroomLink ? { classroomLink } : {}) });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  }
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

const book = (teacherId, dateString) => api('POST', '/api/sessions/book', {
  token: tokenFor(PARENT, 'Parent'),
  body: { teacherId, teacherName: 'Teacher', parentId: PARENT, studentName: 'Kid', slots: [{ day: 'Some Day', dateString, time: '9:00 AM' }] },
});

test('a teacher whose stored link is the placeholder books a session with classLink EMPTY', async () => {
  const res = await book(T_PLACEHOLDER, '2027-03-02');
  assert.equal(res.status, 200, res.text);
  const session = db.findOne('sessions', (s) => s.teacherId === T_PLACEHOLDER);
  assert.equal(session.classLink, '', 'the placeholder is never stored on a session');
});

test('a teacher with a real link books a session seeded with that link verbatim', async () => {
  const res = await book(T_REAL, '2027-03-03');
  assert.equal(res.status, 200, res.text);
  const session = db.findOne('sessions', (s) => s.teacherId === T_REAL);
  assert.equal(session.classLink, REAL_LINK);
});

test('a teacher with no link books a session with classLink EMPTY', async () => {
  const res = await book(T_NONE, '2027-03-04');
  assert.equal(res.status, 200, res.text);
  const session = db.findOne('sessions', (s) => s.teacherId === T_NONE);
  assert.equal(session.classLink, '');
});

test('the teacher session card uses usable-link semantics (placeholder shows the paste field)', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(src, /!hasUsableClassLink\(session\) && session\.status !== 'Completed'/, 'the paste field appears whenever there is no usable link');
  assert.doesNotMatch(src, /\(!session\.classLink &&/, 'raw truthiness is gone from the card');
  const server = readSrc('server/server.js');
  assert.doesNotMatch(server, /classroomLink && teacherProfile\.classroomLink\.trim\(\)\) \|\| "https:\/\/eduvistar\.com\/classroom"/, 'the placeholder fallback seed is gone');
});
