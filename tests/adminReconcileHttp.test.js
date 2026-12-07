// Single Reconciliation Point — HTTP surface (7 Dec 2026).
//
// GET /api/admin/reconcile is admin-only and read-only. These tests
// pin the auth contract on the real server: no token → 401, a
// non-admin token → 403, an admin token → 200 with the reconciliation
// shape (accounts, external block, the five checks). Paystack runs on
// the test-key simulated client (NODE_ENV=test), so no network is
// touched and nothing is written — the endpoint has no write path.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'admin-reconcile-http-test-secret';
process.env.DB_ENCRYPTION_KEY = 'admin-reconcile-http-test-key';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_admin_reconcile';
delete process.env.PAYSTACK_WEBHOOK_SECRET;
delete process.env.GEMINI_API_KEY;

const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `recon${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const adminToken = tokenFor(`${RUN}admin`, 'Admin');
const parentToken = tokenFor(`${RUN}parent`, 'Parent');

let server;
let baseUrl;

before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('no token → 401', async () => {
  const res = await fetch(`${baseUrl}/api/admin/reconcile`);
  assert.equal(res.status, 401);
});

test('non-admin token → 403', async () => {
  const res = await fetch(`${baseUrl}/api/admin/reconcile`, {
    headers: { Authorization: `Bearer ${parentToken}` },
  });
  assert.equal(res.status, 403);
});

test('admin token → 200 with the reconciliation shape', async () => {
  const res = await fetch(`${baseUrl}/api/admin/reconcile`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.accounts, 'accounts block present');
  assert.ok(body.external, 'external block present');
  assert.ok(Array.isArray(body.checks), 'checks array present');
  assert.deepEqual(
    body.checks.map((c) => c.id).sort(),
    ['commission_truth', 'conservation', 'no_orphans', 'paid_means_paid', 'processing_fresh'],
  );
  for (const check of body.checks) {
    assert.ok(['pass', 'fail', 'unverified'].includes(check.status), `${check.id} carries an honest status`);
  }
  assert.ok(['pass', 'fail', 'unverified'].includes(body.overall));
  // The Flutterwave manual-confirmation line is always present and
  // always labelled as manual — never dressed up as an API read.
  assert.ok(body.accounts.flutterwaveCommissionAccount);
  assert.match(body.accounts.flutterwaveCommissionAccount.note, /manual/i);
});
