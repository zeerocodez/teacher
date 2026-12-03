// Retired legacy report download (Emmanuel, 3 Dec 2026: "retire the
// old download"):
//  - GET /api/reports/download/:studentId is GONE — it answers 404 for
//    the owning parent, for Admin, and anonymously. The retired
//    generator invented an "80" average and "100%" attendance when a
//    learner had no data, plus a hard-coded parent name; nothing may
//    serve those figures again.
//  - No executable source references the retired route (route
//    registrations or client URL usages) anywhere under server/ or
//    src/ — no dead links left behind.
//  - The P5 Progress Passport download — the honest replacement —
//    still serves the same learner.
//
// Boots the real Express app against a throwaway data dir, same
// harness as tests/progressPassport.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'retire-old-report-test-secret';
process.env.DB_ENCRYPTION_KEY = 'retire-old-report-test-key';
process.env.CRON_SECRET = 'retire-old-report-test-cron';

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `rr${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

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

const PARENT = `${RUN}_parent`;
const ADMIN = `${RUN}_admin`;
const CHILD = `${RUN}_child`;
const CHILD_NAME = `Tunde ${RUN}`;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Pat', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [CHILD_NAME], paymentMethods: [], preferredCurrency: 'NGN' });
  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
  // A learner with NO lessons, NO sessions, NO graded work — exactly
  // the case the retired generator fabricated figures for.
  await db.insert('students', { uid: CHILD, parentUid: PARENT, name: CHILD_NAME, subjects: ['Mathematics'], xp: 0, badges: [] });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('the retired route answers 404 — for the owner, for Admin, anonymously', async () => {
  const owner = await api('GET', `/api/reports/download/${CHILD}`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(owner.status, 404);
  assert.ok(!owner.text.includes('Official Progress Report'), 'the retired generator must never render');
  assert.ok(!owner.text.includes('80%'), 'no invented average may be served');
  assert.ok(!owner.text.includes('100%'), 'no invented attendance may be served');

  const admin = await api('GET', `/api/reports/download/${CHILD}`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(admin.status, 404);

  const anon = await api('GET', `/api/reports/download/${CHILD}`, {});
  assert.equal(anon.status, 404);
});

test('source pin: no executable reference to the retired route remains', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        walk(full);
      } else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        // The URL-path form (route definitions and client calls both
        // carry the trailing segment). A historical comment in
        // server/lib/progressPassport.js names the retired route in
        // prose — no trailing path segment, not a link — and is the
        // only tolerated mention.
        if (text.includes('reports/download/')) offenders.push(path.relative(root, full));
      }
    }
  };
  walk(path.join(root, 'server'));
  walk(path.join(root, 'src'));
  assert.deepEqual(offenders, [], `retired route still referenced by: ${offenders.join(', ')}`);

  const serverSource = fs.readFileSync(path.join(root, 'server', 'server.js'), 'utf8');
  assert.ok(!serverSource.includes("'/api/reports/download"), 'route registration must be gone');
  assert.ok(!serverSource.includes('Official Progress Report'), 'the retired generator template must be gone');
  assert.ok(!serverSource.includes('AI Academic Insights'), 'the retired generator’s canned insight section must be gone');
  assert.ok(!serverSource.includes('Earned Student XP'), 'the retired generator’s stat cards must be gone');
});

test('the P5 passport download — the honest replacement — still serves the same learner', async () => {
  const res = await api('GET', `/api/parents/students/${CHILD}/passport/download`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 200);
  assert.match(res.text, /Progress Passport/);
  assert.match(res.text, new RegExp(CHILD_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  // The same data-less learner the legacy route fabricated an 80/100
  // for gets an honestly empty passport instead.
  assert.ok(!res.text.includes('80%'), 'passport must not invent an average');
});
