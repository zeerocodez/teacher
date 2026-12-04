// Admin landing completions tests (gap audit A1 breakout + A2 ₦ +
// A5 deltas, Emmanuel, 4 Dec 2026).
//
// Contract under test:
//   - GET /api/admin/stats carries newTeachersThisWeek /
//     newParentsThisWeek: records whose own createdAt falls inside the
//     current Africa/Lagos Monday-start week — the same window the
//     money view resolves — beside the honest totals.
//   - The AdminDashboard decision queue breaks match approvals out of
//     the combined requests backlog: two disjoint sets (nobody
//     assigned yet / awaiting the admin's match decision) that sum to
//     the combined count, each with its own strip card and
//     "What needs you" row.
//   - Payouts Waiting carries the ₦ sum of the pending requests, from
//     the same payouts feed — not a second source.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['admin','landing','test','secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'admin-landing-completions-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const { resolveMoneyPeriod } = await import('../server/lib/adminMoney.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `lc${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let server;
let base;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('endpoint: stats growth deltas count only this Lagos week’s sign-ups', async () => {
  const now = new Date();
  const old = new Date(Date.now() - 30 * 86400000).toISOString();
  await db.insert('teachers', { id: `${RUN}-t-new`, uid: `${RUN}-t-new`, status: 'onboarding', createdAt: now.toISOString() });
  await db.insert('teachers', { id: `${RUN}-t-old`, uid: `${RUN}-t-old`, status: 'onboarding', createdAt: old });
  await db.insert('users', { uid: `${RUN}-p-new`, role: 'Parent', email: `${RUN}p@test.local`, createdAt: now.toISOString() });
  await db.insert('users', { uid: `${RUN}-p-old`, role: 'Parent', email: `${RUN}po@test.local`, createdAt: old });

  const res = await fetch(`${base}/api/admin/stats`, { headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'Admin')}` } });
  assert.equal(res.status, 200);
  const stats = await res.json();

  // Expectations computed from the collections with the endpoint's own
  // window definition — the seeded old records must NOT be counted.
  const week = resolveMoneyPeriod({ period: 'week' }, new Date());
  const inWeek = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) && t >= week.startMs && t < week.endMs; };
  const expectedTeachers = db.find('teachers').filter(t => inWeek(t.createdAt)).length;
  const expectedParents = db.find('users').filter(u => u.role === 'Parent' && inWeek(u.createdAt)).length;
  assert.equal(stats.newTeachersThisWeek, expectedTeachers);
  assert.equal(stats.newParentsThisWeek, expectedParents);
  assert.ok(stats.newTeachersThisWeek >= 1, 'the fresh teacher is counted');
});

test('dashboard: match approvals are broken out as their own queue, disjoint from unassigned', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  // Re-pinned 4 Dec 2026 (Decline Request build): both queues also
  // exclude 'Declined' — a declined request has no assignment and no
  // awaiting approval, so without the exclusion it would leak into
  // the unassigned queue. Disjointness intent unchanged.
  assert.match(src, /const matchApprovalRequests = tutorRequests\.filter\(r => r\.matchApprovalStatus === 'Awaiting Approval' && r\.status !== 'Closed' && r\.status !== 'Matched' && r\.status !== 'Declined'\)/);
  assert.match(src, /const unassignedOnlyRequests = tutorRequests\.filter\(r => !r\.assignedTeacherId && r\.matchApprovalStatus !== 'Awaiting Approval' && r\.status !== 'Closed' && r\.status !== 'Matched' && r\.status !== 'Declined'\)/);
  assert.match(src, />Match Approvals</);
  assert.match(src, /title: 'Match approvals awaiting decision'/);
  assert.match(src, /count: unassignedOnlyRequests\.length/);
});

test('dashboard: payouts waiting carries the ₦ sum from the same feed', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.match(src, /const pendingPayoutsTotal = pendingPayouts\.reduce\(\(sum, p\) => sum \+ \(Number\(p\.amount\) \|\| 0\), 0\)/);
  assert.match(src, /convertMinor\(pendingPayoutsTotal, selectedCurrency\)/);
});

test('dashboard: the overview header line carries the this-week growth deltas', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.match(src, /adminStats\.newTeachersThisWeek/);
  assert.match(src, /adminStats\.newParentsThisWeek/);
  assert.match(src, /parents this week/);
});
