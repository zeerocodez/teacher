// Admin system-health line tests (gap audit A6, Emmanuel,
// 4 Dec 2026).
//
// Contract under test:
//   - 'cron_runs' is a registered collection (its records must survive
//     restarts like every other collection's).
//   - recordEscrowCronRun upserts ONE record for the escrow-release
//     job — repeated runs update it, never pile up — and
//     readEscrowCronRun returns it (null before the first run: the
//     honest "no run recorded yet" state).
//   - The scheduled cron endpoint and the admin manual trigger both
//     write the record, with their source distinguished.
//   - GET /api/admin/stats carries systemHealth { backend, escrowCron }
//     — the backend's own name from getActiveBackend, never a label
//     invented client-side.
//   - The AdminDashboard renders the one-line health strip.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['admin','health','test','secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'admin-system-health-test-key';
delete process.env.GEMINI_API_KEY;
process.env.CRON_SECRET = ['admin','health','cron','secret'].join('-');

const { db, collections, getActiveBackend } = await import('../server/db.js');
const { recordEscrowCronRun, readEscrowCronRun, ESCROW_CRON_RUN_ID } = await import('../server/lib/cronRuns.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `hl${Date.now().toString(36)}`;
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

test('registry: cron_runs is a registered collection', () => {
  assert.ok(collections.includes('cron_runs'));
});

test('run record: upserts a single record and reads it back', async () => {
  await recordEscrowCronRun(db, { source: 'cron', status: 'ok', releasedCount: 2, checkedAt: '2026-12-04T05:00:00.000Z' });
  const first = readEscrowCronRun(db);
  assert.equal(first.id, ESCROW_CRON_RUN_ID);
  assert.equal(first.source, 'cron');
  assert.equal(first.releasedCount, 2);
  assert.ok(first.lastRunAt);

  await recordEscrowCronRun(db, { source: 'manual', status: 'ok', releasedCount: 0, checkedAt: '2026-12-04T06:00:00.000Z' });
  const all = db.find('cron_runs', r => r.id === ESCROW_CRON_RUN_ID);
  assert.equal(all.length, 1, 'still one record — runs update it, never pile up');
  assert.equal(all[0].source, 'manual');
  assert.equal(all[0].releasedCount, 0);
});

test('endpoint: the scheduled cron writes its run record', async () => {
  const res = await fetch(`${base}/api/cron/escrow-release`, {
    method: 'POST',
    headers: { 'x-cron-secret': process.env.CRON_SECRET },
  });
  assert.equal(res.status, 200);
  const record = readEscrowCronRun(db);
  assert.equal(record.source, 'cron');
  assert.equal(record.status, 'ok');
  assert.equal(typeof record.releasedCount, 'number');
});

test('endpoint: stats carries systemHealth with the real backend name and the cron record', async () => {
  const res = await fetch(`${base}/api/admin/stats`, { headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'Admin')}` } });
  assert.equal(res.status, 200);
  const stats = await res.json();
  assert.ok(stats.systemHealth, 'systemHealth block present');
  assert.equal(stats.systemHealth.backend, getActiveBackend());
  assert.ok(stats.systemHealth.escrowCron, 'the recorded run rides along');
  assert.equal(stats.systemHealth.escrowCron.id, ESCROW_CRON_RUN_ID);
  assert.equal(stats.systemHealth.escrowCron.source, 'cron');
});

test('dashboard: the health line renders backend + cron state, including the never-run wording', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.match(src, /System — Database:/);
  assert.match(src, /Escrow-release cron:/);
  assert.match(src, /no run recorded yet/);
  assert.match(src, /adminStats\.systemHealth\.backend/);
});
