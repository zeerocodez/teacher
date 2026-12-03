// AI endpoint honesty tests.
// Pins the fix for the fabrication pattern flagged by the legacy
// report-download retirement audit: POST /api/ai/progress-report used
// to default avgGrade to 85 (plus a canned "Consistently attentive and
// active." teacher note) and GET /api/parents/dashboard/:uid/ai-insight
// used to default avgGrade to 80 / attendanceRate to 95 — invented
// figures that were fed to Gemini as the child's real metrics and
// returned raw in the response JSON whenever GEMINI_API_KEY was set.
// Now every figure is computed only from real records and is null on
// EVERY path when the underlying data does not exist.
//
// The HTTP tests boot the real Express app against a throwaway data
// dir (VERCEL=1) with a test JWT secret; Gemini is stubbed at global
// fetch and every prompt it would have received is captured.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'ai-endpoints-honesty-test-key';
process.env.GEMINI_API_KEY = 'test-gemini-key';

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `aih${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

// ── Gemini stub: capture every prompt, return a canned narrative ──
const realFetch = global.fetch;
const geminiPrompts = [];
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('generativelanguage.googleapis.com')) {
    const body = JSON.parse(opts.body || '{}');
    geminiPrompts.push(body.contents?.[0]?.parts?.[0]?.text || '');
    return {
      ok: true, status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Mock Gemini narrative.' }] } }] }),
      text: async () => '',
    };
  }
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await realFetch(`${base}${url}`, {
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
const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const NO_DATA_CHILD = `${RUN} NoData Child`;
const GRADED_CHILD = `${RUN} Graded Child`;
const SESSIONS_ONLY_CHILD = `${RUN} SessionsOnly Child`;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  // Child with a record but NO assignments and NO sessions at all.
  await db.insert('students', { uid: `${RUN}_nodata`, name: NO_DATA_CHILD, parentUid: PARENT });

  // Child with real graded work (80 and 100 → true average 90), one
  // pending assignment, and 4 sessions of which 3 completed (75%).
  await db.insert('students', { uid: `${RUN}_graded`, name: GRADED_CHILD, parentUid: PARENT });
  await db.insert('assignments', { studentName: GRADED_CHILD, teacherId: TEACHER, status: 'Graded', title: 'Essay', grade: { score: 80, feedback: 'Good structure' } });
  await db.insert('assignments', { studentName: GRADED_CHILD, teacherId: TEACHER, status: 'Graded', title: 'Quiz', grade: { score: 100, feedback: 'Perfect' } });
  await db.insert('assignments', { studentName: GRADED_CHILD, teacherId: TEACHER, status: 'Pending', title: 'Homework 3' });
  for (let i = 0; i < 3; i++) {
    await db.insert('sessions', { studentName: GRADED_CHILD, teacherId: TEACHER, parentId: PARENT, status: 'Completed' });
  }
  await db.insert('sessions', { studentName: GRADED_CHILD, teacherId: TEACHER, parentId: PARENT, status: 'Cancelled' });

  // Child with sessions (2, both completed → real attendance 100) but
  // NO graded work: average must stay null while attendance is real.
  await db.insert('students', { uid: `${RUN}_sessonly`, name: SESSIONS_ONLY_CHILD, parentUid: PARENT });
  await db.insert('sessions', { studentName: SESSIONS_ONLY_CHILD, teacherId: TEACHER, parentId: PARENT, status: 'Completed' });
  await db.insert('sessions', { studentName: SESSIONS_ONLY_CHILD, teacherId: TEACHER, parentId: PARENT, status: 'Completed' });
});

after(() => { global.fetch = realFetch; if (server) server.close(); });

// ---------- (a) + (d): progress-report with no graded work ----------
test('progress-report: no graded work → avgGrade null, no Gemini call, no invented grade or canned note', async () => {
  const callsBefore = geminiPrompts.length;
  const res = await api('POST', '/api/ai/progress-report', {
    token: tokenFor(PARENT, 'Parent'),
    body: { studentName: NO_DATA_CHILD },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.avgGrade, null, 'avgGrade must be null, never the invented 85');
  assert.ok(res.json.report.includes('No graded assignments recorded yet.'), 'report must carry the honest not-enough-data state');
  assert.ok(!res.json.report.includes('85%'), 'report must not present the invented 85 as a figure');
  assert.ok(!JSON.stringify(res.json).includes('Consistently attentive'), 'canned teacher note must never appear in the response');
  assert.equal(geminiPrompts.length, callsBefore, 'Gemini must not be asked to narrate invented metrics');
});

// ---------- (c): progress-report with real graded work ----------
test('progress-report: real graded work → TRUE average computed, returned, and used in the Gemini prompt', async () => {
  const callsBefore = geminiPrompts.length;
  const res = await api('POST', '/api/ai/progress-report', {
    token: tokenFor(PARENT, 'Parent'),
    body: { studentName: GRADED_CHILD, teacherNotes: 'Real observed note: fractions improving.' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.avgGrade, 90, 'true average of 80 and 100');
  assert.equal(res.json.report, 'Mock Gemini narrative.');
  assert.equal(geminiPrompts.length, callsBefore + 1, 'Gemini is called when real metrics exist');
  const prompt = geminiPrompts[geminiPrompts.length - 1];
  assert.ok(prompt.includes('Average Grade: 90%'), 'prompt carries the true average');
  assert.ok(prompt.includes('Real observed note: fractions improving.'), 'prompt carries the real teacher note verbatim');
  assert.ok(!prompt.includes('Consistently attentive'), 'canned teacher note must never enter a prompt');
});

// ---------- (d): no teacher notes on a graded child ----------
test('progress-report: no teacher notes supplied → prompt says "None provided.", never the canned sentence', async () => {
  const res = await api('POST', '/api/ai/progress-report', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { studentName: GRADED_CHILD },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.avgGrade, 90);
  const prompt = geminiPrompts[geminiPrompts.length - 1];
  assert.ok(prompt.includes('Teacher Notes: None provided.'), 'absent notes are stated as absent');
  assert.ok(!prompt.includes('Consistently attentive and active.'), 'canned sentence must not be presented as a teacher observation');
});

// ---------- (b): ai-insight with no data at all, Gemini key SET ----------
test('ai-insight: no graded work and no sessions → nulls and INSUFFICIENT DATA on the Gemini path too', async () => {
  const callsBefore = geminiPrompts.length;
  const res = await api('GET', `/api/parents/dashboard/${PARENT}/ai-insight?studentName=${encodeURIComponent(NO_DATA_CHILD)}`, {
    token: tokenFor(PARENT, 'Parent'),
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.avgGrade, null, 'avgGrade must be null, never the invented 80');
  assert.equal(res.json.attendanceRate, null, 'attendanceRate must be null, never the invented 95');
  assert.equal(res.json.insight, null);
  assert.equal(res.json.unavailable, true);
  assert.equal(res.json.level, 'INSUFFICIENT DATA');
  assert.ok(res.json.message.includes('not yet available'), 'message states the data is not yet available');
  assert.equal(geminiPrompts.length, callsBefore, 'Gemini must not be asked to narrate invented metrics');
});

// ---------- (b) parity: ai-insight with no data, key UNSET ----------
test('ai-insight: no-key path stays honest for a data-less child (nulls, not 80/95)', async () => {
  delete process.env.GEMINI_API_KEY;
  try {
    const res = await api('GET', `/api/parents/dashboard/${PARENT}/ai-insight?studentName=${encodeURIComponent(NO_DATA_CHILD)}`, {
      token: tokenFor(PARENT, 'Parent'),
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.avgGrade, null);
    assert.equal(res.json.attendanceRate, null);
    assert.equal(res.json.level, 'INSUFFICIENT DATA');
  } finally {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
  }
});

// ---------- (c): ai-insight with real data ----------
test('ai-insight: real data → TRUE average and attendance computed, returned, and used in the prompt', async () => {
  const callsBefore = geminiPrompts.length;
  const res = await api('GET', `/api/parents/dashboard/${PARENT}/ai-insight?studentName=${encodeURIComponent(GRADED_CHILD)}`, {
    token: tokenFor(PARENT, 'Parent'),
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.avgGrade, 90, 'true average of 80 and 100');
  assert.equal(res.json.attendanceRate, 75, '3 of 4 sessions completed');
  assert.equal(res.json.level, 'EXCEPTIONAL');
  assert.equal(res.json.insight, 'Mock Gemini narrative.');
  assert.equal(geminiPrompts.length, callsBefore + 1, 'Gemini is called when real metrics exist');
  const prompt = geminiPrompts[geminiPrompts.length - 1];
  assert.ok(prompt.includes('Average assessment score of 90/100'), 'prompt carries the true average');
  assert.ok(prompt.includes('Attendance rate of 75%'), 'prompt carries the true attendance');
});

// ---------- partial data: sessions exist, no graded work ----------
test('ai-insight: sessions but no graded work → attendance real, average null, level INSUFFICIENT DATA, prompt honest about the gap', async () => {
  const res = await api('GET', `/api/parents/dashboard/${PARENT}/ai-insight?studentName=${encodeURIComponent(SESSIONS_ONLY_CHILD)}`, {
    token: tokenFor(PARENT, 'Parent'),
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.avgGrade, null, 'no graded work → no average, never the invented 80');
  assert.equal(res.json.attendanceRate, 100, 'both sessions completed — the real rate');
  assert.equal(res.json.level, 'INSUFFICIENT DATA', 'no graded work → no comprehension level may be claimed');
  const prompt = geminiPrompts[geminiPrompts.length - 1];
  assert.ok(prompt.includes('Average assessment score of not yet available (no graded assignments)'), 'prompt labels the missing average honestly');
  assert.ok(prompt.includes('Attendance rate of 100%'), 'prompt carries the real attendance');
  assert.ok(!prompt.includes('Attendance rate of 95%'), 'invented 95 must never enter a prompt');
});
