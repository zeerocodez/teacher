// Complete-gate timezone fix (Emmanuel, 5 Dec 2026 — live defect):
// POST /api/sessions/:id/complete refused lessons that had verifiably
// happened with 409 "This lesson has not taken place yet". The old
// gate parsed the slot's dateString + 12h time with `new Date(...)` —
// the SERVER's local zone (UTC on Vercel) — instead of the session's
// timezone (Africa/Lagos, stamped at booking), so an 18:00 Lagos
// lesson read as 19:00 Lagos and completion was blocked for the first
// hour after every lesson. The gate also ignored the session's own
// facts (verified handshake / clock-in / In Progress). The fix reads
// the start through slotIntervalMs — the same helper the /end path
// uses — and treats a begun lesson as having taken place.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['completegate', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'completegate-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `cg${Date.now().toString(36)}`;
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
const TEACHER = `${RUN}_teacher`;
const teacherToken = tokenFor(TEACHER, 'Teacher');

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { if (server) server.close(); });

// The Lagos wall-clock slot (dateString + 12h time) for a UTC instant —
// the exact shape a real booking stamps for an Africa/Lagos lesson.
const lagosSlot = (utcMs) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(utcMs));
  const v = {};
  for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
  const dateString = `${v.year}-${String(v.month).padStart(2, '0')}-${String(v.day).padStart(2, '0')}`;
  const h24 = v.hour % 24;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { day: 'Test Day', dateString, time: `${h12}:${String(v.minute).padStart(2, '0')} ${ampm}` };
};

const mkSession = async (id, extra) => {
  await db.insert('sessions', {
    id, parentId: PARENT, teacherId: TEACHER, studentName: 'Kid', subject: 'Further Mathematics',
    timezone: 'Africa/Lagos', clockLog: [], ...extra,
  });
  return id;
};

test('a Lagos lesson that started 10 minutes ago (Lagos wall time) can be completed', async () => {
  // Slot start = 10 minutes ago on the Lagos wall clock. Read through
  // the old server's-zone parse on a UTC host this start sat ~50
  // minutes in the FUTURE and the completion was refused.
  const slot = lagosSlot(Date.now() - 10 * 60000);
  const id = await mkSession(`${RUN}_lagos_past`, { status: 'Scheduled', slot });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: { classSummary: 'Covered integration by parts.' } });
  assert.equal(res.status, 200, res.text);
  const saved = db.findOne('sessions', s => s.id === id);
  assert.equal(saved.status, 'Completed');
  // The escrow countdown stamping is unchanged: autoReleaseAt lands
  // ~24h after completion.
  const drift = Math.abs(new Date(saved.autoReleaseAt).getTime() - new Date(saved.completedAt).getTime() - 24 * 3600 * 1000);
  assert.ok(drift < 60 * 1000, `autoReleaseAt must be completedAt + 24h (drift ${drift}ms)`);
});

test('a lesson clocked in early (before its slot) can be completed', async () => {
  const slot = lagosSlot(Date.now() + 2 * 3600 * 1000); // starts in ~2h, Lagos wall time
  const id = await mkSession(`${RUN}_early_clockin`, {
    status: 'In Progress', slot, clockedIn: true, clockInTime: new Date().toISOString(), handshakeVerified: true,
  });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 200, res.text);
  assert.equal(db.findOne('sessions', s => s.id === id).status, 'Completed');
});

test('a handshake-verified lesson can be completed even before its slot start', async () => {
  const slot = lagosSlot(Date.now() + 2 * 3600 * 1000);
  const id = await mkSession(`${RUN}_handshake`, { status: 'Scheduled', slot, handshakeVerified: true });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 200, res.text);
});

test('an In Progress lesson can be completed even before its slot start', async () => {
  const slot = lagosSlot(Date.now() + 2 * 3600 * 1000);
  const id = await mkSession(`${RUN}_in_progress`, { status: 'In Progress', slot });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 200, res.text);
});

test('a genuinely future lesson (no clock-in, start not reached in its own zone) still 409s', async () => {
  const slot = lagosSlot(Date.now() + 2 * 3600 * 1000);
  const id = await mkSession(`${RUN}_future`, { status: 'Scheduled', slot, clockedIn: false, handshakeVerified: false });
  const res = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(res.status, 409, res.text);
  assert.equal(res.json.error, 'This lesson has not taken place yet, so it cannot be completed.');
  assert.equal(db.findOne('sessions', s => s.id === id).status, 'Scheduled');
});

test('re-completing the Lagos lesson is an idempotent no-op (the 24h clock never resets)', async () => {
  const slot = lagosSlot(Date.now() - 10 * 60000);
  const id = await mkSession(`${RUN}_lagos_idem`, { status: 'Scheduled', slot });
  const first = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: { classSummary: 'Done.' } });
  assert.equal(first.status, 200, first.text);
  const afterFirst = db.findOne('sessions', s => s.id === id);
  const second = await api('POST', `/api/sessions/${id}/complete`, { token: teacherToken, body: {} });
  assert.equal(second.status, 200);
  assert.equal(second.json.alreadyCompleted, true);
  assert.equal(db.findOne('sessions', s => s.id === id).autoReleaseAt, afterFirst.autoReleaseAt);
  assert.equal(db.find('communication_books', cb => cb.sessionId === id).length, 1, 'no duplicate Communication Book entry');
});
