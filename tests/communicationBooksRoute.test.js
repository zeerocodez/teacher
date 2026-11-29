// Regression test: GET /api/communication-books used to call
// `db.findAll(...)`, which does not exist on the db API (server/db.js
// exposes find/findOne/insert/update/delete) — the route 500'd for every
// parent and teacher. It now uses db.find; this test pins the behaviour.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'commbooks-route-test-secret';
process.env.DB_ENCRYPTION_KEY = 'commbooks-route-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `cbr${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const STRANGER = `${RUN}_stranger`;

let server;
let base;
const api = async (method, url, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('communication_books', {
    id: `${RUN}_cb_1`, sessionId: `${RUN}_sess_1`, parentId: PARENT, teacherId: TEACHER,
    teacherName: 'Route Teacher', studentName: 'Route Kid', subject: 'Chemistry',
    isPlaceholder: false, classSummary: 'Covered titration curves.', homework: 'Q1-4',
    topicsCovered: 'Titration', studentEngagement: '', nextFocus: 'Indicators',
  });
  // A session whose embedded book has no standalone record — the route
  // merges these in, which is the second former findAll call site.
  await db.insert('sessions', {
    id: `${RUN}_sess_embedded`, parentId: PARENT, teacherId: TEACHER, teacherName: 'Route Teacher',
    studentName: 'Route Kid', subject: 'Biology', status: 'Completed', clockLog: [],
    communicationBook: {
      id: `${RUN}_cb_embedded`, sessionId: `${RUN}_sess_embedded`, parentId: PARENT, teacherId: TEACHER,
      studentName: 'Route Kid', subject: 'Biology', isPlaceholder: false,
      classSummary: 'Embedded-only entry.', homework: '', topicsCovered: 'Cells', studentEngagement: '', nextFocus: '',
      createdAt: new Date().toISOString(),
    },
  });
  // Someone else's entry — must never leak into the caller's list.
  await db.insert('communication_books', {
    id: `${RUN}_cb_other`, sessionId: `${RUN}_sess_other`, parentId: STRANGER, teacherId: STRANGER,
    studentName: 'Other Kid', subject: 'Art', isPlaceholder: false,
    classSummary: 'Not yours.', homework: '', topicsCovered: '', studentEngagement: '', nextFocus: '',
  });
});

after(() => { if (server) server.close(); });

test('GET /api/communication-books returns 200 with the parent’s entries (no findAll crash)', async () => {
  const res = await api('GET', '/api/communication-books', { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  const ids = res.json.entries.map(e => e.id);
  assert.ok(ids.includes(`${RUN}_cb_1`), 'standalone entry is returned');
  assert.ok(ids.includes(`${RUN}_cb_embedded`), 'session-embedded entry is merged in');
  assert.ok(!ids.includes(`${RUN}_cb_other`), 'another family’s entry is not leaked');
});

test('GET /api/communication-books works for the teacher and requires auth', async () => {
  const teacherRes = await api('GET', '/api/communication-books', { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(teacherRes.status, 200);
  assert.ok(teacherRes.json.entries.some(e => e.id === `${RUN}_cb_1`));

  const anon = await api('GET', '/api/communication-books', {});
  assert.equal(anon.status, 401);
});
