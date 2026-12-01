// Admin stats honesty tests.
//
// Contract under test (GET /api/admin/stats + the AdminDashboard stat
// cards), following the STATS_PENDING_DIAGNOSIS verdict:
//   - The endpoint reports only measured values. approvedTeachers is the
//     real count (no Math.max(…, 12) floor); pendingTeachers uses the
//     vetting pipeline's two-status definition (pending_approval +
//     onboarding — needs_revision / info_requested are already-decided
//     applications the pipeline counts separately); approvalRate is null
//     when nothing has been processed (never a placeholder 88);
//     avgDecisionTime is null because the data model records no decision
//     timestamp (never the literal 14).
//   - The client initialises adminStats to null (no invented placeholder
//     object) and the Pending Vetting card renders the pipeline's own
//     pendingApps count, so a real 0 displays as 0.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'admin-stats-honesty-test-secret';
process.env.DB_ENCRYPTION_KEY = 'admin-stats-honesty-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `sh${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;
const TEACHER = `${RUN}teacher`;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let server;
let base;
const getStats = async (token) => {
  const res = await fetch(`${base}/api/admin/stats`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

// The honest expectations, computed from the collection itself with the
// definitions the endpoint is contracted to use.
const expectedFromCollection = () => {
  const teachers = db.find('teachers');
  const approvedTeachers = teachers.filter(t => t.verified === true || t.status === 'verified' || t.status === 'active').length;
  const pendingTeachers = teachers.filter(t => t.status === 'pending_approval' || t.status === 'onboarding').length;
  const totalProcessed = approvedTeachers + teachers.filter(t => t.status === 'rejected').length;
  const approvalRate = totalProcessed > 0 ? Math.round((approvedTeachers / totalProcessed) * 100) : null;
  return { approvedTeachers, pendingTeachers, totalTeachers: teachers.length, totalProcessed, approvalRate };
};

let baseline = null;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

// ── Auth ────────────────────────────────────────────────────────────────────
test('endpoint: admin stats rejects anonymous and non-admin callers', async () => {
  const anon = await getStats(null);
  assert.equal(anon.status, 401, JSON.stringify(anon.json));
  const asTeacher = await getStats(tokenFor(TEACHER, 'Teacher'));
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));
});

// ── Honest values over the live collection ──────────────────────────────────
test('stats: every figure matches the collection, computed with the honest definitions', async () => {
  const res = await getStats(tokenFor(ADMIN, 'Admin'));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const expected = expectedFromCollection();
  baseline = { stats: res.json, expected };
  assert.equal(res.json.approvedTeachers, expected.approvedTeachers, 'approvedTeachers is the real count');
  assert.equal(res.json.pendingTeachers, expected.pendingTeachers, 'pendingTeachers uses the two-status pipeline definition');
  assert.equal(res.json.totalTeachers, expected.totalTeachers);
  assert.equal(res.json.approvalRate, expected.approvalRate, 'approvalRate is computed from real processed counts');
  assert.equal(res.json.avgDecisionTime, null, 'avgDecisionTime is null — the data model records no decision timestamp');
});

// ── The pending definition, proven by deltas ────────────────────────────────
test('stats: needs_revision and info_requested do NOT count as pending vetting', async () => {
  assert.ok(baseline, 'baseline captured by the previous test');
  const fixtures = [
    { uid: `${RUN}_pend1`, status: 'pending_approval' },
    { uid: `${RUN}_pend2`, status: 'pending_approval' },
    { uid: `${RUN}_onb1`, status: 'onboarding' },
    { uid: `${RUN}_rev1`, status: 'needs_revision' },
    { uid: `${RUN}_rev2`, status: 'needs_revision' },
    { uid: `${RUN}_info1`, status: 'info_requested' },
    { uid: `${RUN}_rej1`, status: 'rejected' },
    { uid: `${RUN}_ver1`, status: 'verified', verified: true },
  ];
  for (const f of fixtures) {
    await db.insert('teachers', { id: f.uid, name: `Stats Fixture ${f.uid}`, ...f });
  }
  const res = await getStats(tokenFor(ADMIN, 'Admin'));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  // +3 pending (2 pending_approval + 1 onboarding); the old four-status
  // definition would have produced +6.
  assert.equal(res.json.pendingTeachers - baseline.stats.pendingTeachers, 3,
    'pending delta counts only pending_approval + onboarding');
  assert.equal(res.json.approvedTeachers - baseline.stats.approvedTeachers, 1, 'approved delta is the one new verified teacher');
  assert.equal(res.json.totalTeachers - baseline.stats.totalTeachers, fixtures.length);
  const expected = expectedFromCollection();
  assert.equal(res.json.approvalRate, expected.approvalRate, 'approvalRate recomputed honestly after the fixture inserts');
  assert.equal(res.json.avgDecisionTime, null);
});

// ── No floor, no placeholder rate — needs a near-empty collection ───────────
// Destructive by design, so it runs last: it clears the teachers collection
// (seed + fixtures) inside this test process only.
test('stats: no approved-teachers floor and no placeholder rate when nothing is processed', async () => {
  for (const t of [...db.find('teachers')]) {
    await db.delete('teachers', t.id || t.uid);
  }
  assert.equal(db.find('teachers').length, 0, 'collection cleared for the floor test');

  await db.insert('teachers', { id: `${RUN}_only1`, uid: `${RUN}_only1`, name: 'Stats Only Pending', status: 'pending_approval' });
  await db.insert('teachers', { id: `${RUN}_only2`, uid: `${RUN}_only2`, name: 'Stats Only Onboarding', status: 'onboarding' });

  const res = await getStats(tokenFor(ADMIN, 'Admin'));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.approvedTeachers, 0, 'approvedTeachers reports the real 0 — the Math.max(…, 12) floor is gone');
  assert.equal(res.json.pendingTeachers, 2);
  assert.equal(res.json.totalTeachers, 2);
  assert.equal(res.json.approvalRate, null, 'approvalRate is null when totalProcessed = 0 — never a placeholder 88');
  assert.equal(res.json.avgDecisionTime, null, 'avgDecisionTime is null — never the literal 14');

  for (const t of [...db.find('teachers')]) {
    await db.delete('teachers', t.id || t.uid);
  }
  const empty = await getStats(tokenFor(ADMIN, 'Admin'));
  assert.equal(empty.status, 200, JSON.stringify(empty.json));
  assert.equal(empty.json.pendingTeachers, 0, 'a real zero pending count is reported as 0');
  assert.equal(empty.json.totalTeachers, 0);
  assert.equal(empty.json.approvalRate, null);
});

// ── Source pins: the fabrications stay out ──────────────────────────────────
test('source: the stats route carries no hardcoded fallback values', () => {
  const src = readSrc('server/server.js');
  const start = src.indexOf("app.get('/api/admin/stats'");
  const end = src.indexOf("app.get('/api/admin/parents'", start);
  assert.ok(start !== -1 && end !== -1 && end > start, 'stats route located');
  const route = src.slice(start, end);
  assert.ok(!route.includes('Math.max(approvedTeachers'), 'no approved-teachers floor in the stats route');
  assert.ok(!route.includes('avgDecisionTime: 14'), 'no literal avgDecisionTime in the stats route');
  assert.ok(route.includes('avgDecisionTime: null'), 'stats route reports avgDecisionTime as null');
  assert.ok(!/: 88\b/.test(route), 'no placeholder 88 approval rate in the stats route');
  const pendingLine = route.split('\n').find(l => l.includes('const pendingTeachers'));
  assert.ok(pendingLine, 'pendingTeachers computation located');
  assert.ok(pendingLine.includes("'pending_approval'") && pendingLine.includes("'onboarding'"),
    'pendingTeachers counts pending_approval + onboarding');
  assert.ok(!pendingLine.includes('needs_revision') && !pendingLine.includes('info_requested'),
    'pendingTeachers excludes the already-decided statuses');
});

test('source: the dashboard holds no invented stats and the Pending Vetting card uses the pipeline count', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.ok(src.includes('const [adminStats, setAdminStats] = useState(null);'),
    'adminStats initialises to null — no invented placeholder object');
  assert.ok(!src.includes('pendingTeachers: 6'), 'the invented pending figure is gone');
  assert.ok(!src.includes('approvedTeachers: 14'), 'the invented approved figure is gone');
  assert.ok(!src.includes('adminStats.approvalRate || 88'), 'approval-rate card has no 88 fallback');
  assert.ok(!src.includes('adminStats.avgDecisionTime || 14'), 'decision-time card has no 14h fallback');
  assert.ok(!src.includes('|| adminStats.pendingTeachers || 0'),
    'Pending Vetting card no longer falls through a || chain that hides a real 0');
  assert.ok(src.includes('{pendingApps.length}'),
    'Pending Vetting card renders the pipeline pendingApps count');
});
