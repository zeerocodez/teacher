// Funnel E2 — parent activation drip, cron wiring test.
//
// The lib contract is pinned in parentActivation.test.js; this file pins
// the production wiring: the daily /api/cron/escrow-release route runs
// the activation sweep alongside the escrow release, digest and
// doc-reminder sweeps, reports it in the response, the email lands in
// the sentEmails log, and the touch is stamped on the user record so a
// second cron run the same day sends nothing more.
//
// This process configures SMTP_PASS (a dummy) so the mailer counts as
// configured and the sweep actually dispatches; delivery itself goes
// nowhere in the sandbox — the audit-log record is the observable.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'parent-activation-cron-test-key';
process.env.CRON_SECRET = '<redacted>';
process.env.SMTP_PASS = 'parent-activation-cron-dummy-pass';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;

const { readSentEmails } = await import('../server/services/email.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `pac${Date.now().toString(36)}`;
const PARENT_UID = `${RUN}_parent`;
const PARENT_EMAIL = `${RUN}_parent@test.local`;
const DAY = 24 * 3600 * 1000;

let server;
let base;

const callCron = async () => {
  const res = await fetch(`${base}/api/cron/escrow-release`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json };
};

const activationEmailsFor = (email) =>
  readSentEmails().filter((e) => e.to === email && e.template === 'parent_activation');

async function waitForActivationEmail(email, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = activationEmailsFor(email);
    if (found.length > 0) return found;
    await new Promise((r) => setTimeout(r, 150));
  }
  return [];
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  // A never-booked parent who registered 3 days ago: touch 1 is due.
  await db.insert('users', {
    uid: PARENT_UID,
    email: PARENT_EMAIL,
    displayName: 'Cron Parent',
    role: 'Parent',
    status: 'active',
    createdAt: new Date(Date.now() - 3 * DAY).toISOString(),
  });
});

after(() => { if (server) server.close(); });

test('the daily cron runs the activation sweep, emails touch 1 and stamps the record', async () => {
  const res = await callCron();
  assert.equal(res.status, 200);
  assert.ok(res.json.parentActivation, 'cron response reports the activation sweep');
  assert.equal(res.json.parentActivation.ran, true);

  const records = await waitForActivationEmail(PARENT_EMAIL);
  assert.equal(records.length, 1, 'exactly one activation email to the never-booked parent');
  assert.match(records[0].body, /held safely in escrow/, 'touch 1 explains the escrow mechanic');
  assert.equal(records[0].data.touch, 1);

  const user = db.findOne('users', (u) => u.uid === PARENT_UID);
  assert.ok(user.parentActivation?.sent?.touch1At, 'touch 1 stamped on the user record');

  // A second cron run the same day must not resend touch 1 (and touch 2
  // is not due until day 5), so the parent's inbox count stays at one.
  const res2 = await callCron();
  assert.equal(res2.status, 200);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(activationEmailsFor(PARENT_EMAIL).length, 1, 're-run sends nothing more');
});

test('the cron route still rejects callers without the secret', async () => {
  const res = await fetch(`${base}/api/cron/escrow-release`, { method: 'POST' });
  assert.equal(res.status, 401);
});
