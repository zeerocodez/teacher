// Database-backed sent-email audit log.
//
// What existed: the mailer wrote its audit records to sent_emails.json
// in per-instance /tmp storage (on Vercel), and GET /api/admin/emails
// read the file back — usually on a DIFFERENT instance, so the admin
// "Sent Transactional Emails" panel was permanently empty in
// production no matter how much mail the platform sent.
//
// The fix: records live in the 'sentEmails' db collection — inserted
// when a send starts, patched by id when it resolves. These tests run
// against a throwaway SMTP server on 127.0.0.1 so the real nodemailer
// path executes end to end:
//  - a successful send is recorded and transitions to 'sent',
//  - a rejected send transitions to 'failed' with the error kept,
//  - with no provider configured the record is born
//    'not_sent_no_provider' (single insert, honest status),
//  - a logging-layer failure never breaks or blocks the send itself,
//  - GET /api/admin/emails serves the stored records to an Admin and
//    refuses everyone else.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'net';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'email-log-db-test-secret';
process.env.DB_ENCRYPTION_KEY = 'email-log-db-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;

// ── Minimal SMTP server ────────────────────────────────────────────────────
// Just enough of RFC 5321 for nodemailer: greeting, EHLO with AUTH,
// MAIL/RCPT (optionally rejecting recipients), DATA, QUIT.
const smtpState = { rejectRcpt: false, received: 0 };
const smtpServer = net.createServer((socket) => {
  socket.setEncoding('utf8');
  socket.write('220 test.local ESMTP ready\r\n');
  let buffer = '';
  let inData = false;
  let authStage = 0; // 1 = expect username line, 2 = expect password line
  socket.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\r\n')) !== -1) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (inData) {
        if (line === '.') {
          inData = false;
          smtpState.received += 1;
          socket.write('250 2.0.0 OK queued\r\n');
        }
        continue;
      }
      if (authStage === 1) { authStage = 2; socket.write('334 UGFzc3dvcmQ6\r\n'); continue; }
      if (authStage === 2) { authStage = 0; socket.write('235 2.7.0 Authentication successful\r\n'); continue; }
      const verb = line.split(' ')[0].toUpperCase();
      if (verb === 'EHLO' || verb === 'HELO') {
        socket.write('250-test.local greets\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
      } else if (verb === 'AUTH') {
        if (/^AUTH PLAIN/i.test(line)) socket.write('235 2.7.0 Authentication successful\r\n');
        else { authStage = 1; socket.write('334 VXNlcm5hbWU6\r\n'); }
      } else if (verb === 'MAIL') {
        socket.write('250 2.1.0 OK\r\n');
      } else if (verb === 'RCPT') {
        socket.write(smtpState.rejectRcpt ? '550 5.1.1 User unknown\r\n' : '250 2.1.5 OK\r\n');
      } else if (verb === 'DATA') {
        inData = true;
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
      } else if (verb === 'QUIT') {
        socket.write('221 2.0.0 Bye\r\n');
        socket.end();
      } else {
        socket.write('250 OK\r\n');
      }
    }
  });
  socket.on('error', () => { /* client went away mid-test; ignore */ });
});
await new Promise((r) => smtpServer.listen(0, '127.0.0.1', r));
const smtpPort = smtpServer.address().port;

process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = String(smtpPort);
process.env.SMTP_USER = 'resend';
process.env.SMTP_PASS = 'email-log-test-pass';
process.env.SMTP_FROM = 'EduVista Test <test@eduvistar.com>';

const { sendTransactionalEmail, readSentEmails, isMailConfigured } = await import('../server/services/email.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `el${Date.now().toString(36)}`;
const SENT_TO = `${RUN}_sent@test.local`;
const FAILED_TO = `${RUN}_failed@test.local`;
const NOPROV_TO = `${RUN}_noprov@test.local`;
const LOGFAIL_TO = `${RUN}_logfail@test.local`;

let server;
let base;
let sentRecordId = null;

const get = async (url, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

async function waitForRecordStatus(id, status, timeoutMs = 9000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const rec = readSentEmails().find((e) => e.id === id);
    if (rec && rec.status === status) return rec;
    await new Promise((r) => setTimeout(r, 120));
  }
  return readSentEmails().find((e) => e.id === id) || null;
}

async function waitFor(condition, timeoutMs = 9000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition()) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  return condition();
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  smtpServer.close();
});

test('a successful SMTP send is recorded in the db and transitions to sent', async () => {
  assert.equal(isMailConfigured(), true, 'SMTP_PASS is set in this test process');
  const record = sendTransactionalEmail(SENT_TO, 'Audit log: sent probe', 'welcome', {
    displayName: 'Sent Probe', role: 'Parent',
  });
  sentRecordId = record.id;

  const stored = await waitForRecordStatus(record.id, 'sent');
  assert.ok(stored, 'the record must be stored in the sentEmails log');
  assert.equal(stored.status, 'sent');
  assert.equal(stored.provider, 'smtp');
  assert.ok(stored.messageId, 'the SMTP message id must be kept on the record');
  // The exact record shape the admin client renders:
  assert.equal(stored.to, SENT_TO);
  assert.equal(stored.subject, 'Audit log: sent probe');
  assert.equal(stored.template, 'welcome');
  assert.ok(stored.sentAt && !Number.isNaN(Date.parse(stored.sentAt)), 'sentAt must be an ISO timestamp');
  assert.equal(typeof stored.body, 'string');
  assert.equal(stored.data.displayName, 'Sent Probe');
  // And it really is the db collection, not a side file:
  assert.ok(db.find('sentEmails', (e) => e.id === record.id).length === 1);
});

test('a rejected SMTP send transitions to failed with the error kept', async () => {
  smtpState.rejectRcpt = true;
  let stored;
  try {
    const record = sendTransactionalEmail(FAILED_TO, 'Audit log: failed probe', 'welcome', {
      displayName: 'Failed Probe', role: 'Parent',
    });
    // The rejection flag must stay up until the async SMTP conversation
    // has actually happened — resetting it right after the (synchronous)
    // send call would let the recipient through.
    stored = await waitForRecordStatus(record.id, 'failed');
  } finally {
    smtpState.rejectRcpt = false;
  }
  assert.ok(stored, 'the failed record must be stored');
  assert.equal(stored.status, 'failed');
  assert.ok(stored.error && stored.error.length > 0, 'the provider error must be kept on the record');
});

test('with no provider configured the record is born not_sent_no_provider', async () => {
  delete process.env.SMTP_PASS;
  try {
    assert.equal(isMailConfigured(), false);
    const record = sendTransactionalEmail(NOPROV_TO, 'Audit log: no-provider probe', 'welcome', {
      displayName: 'No Provider Probe', role: 'Parent',
    });
    // The returned record states the outcome synchronously (callers
    // such as the doc-reminder sweep rely on this).
    assert.equal(record.status, 'not_sent_no_provider');
    assert.equal(record.provider, 'none');

    const stored = await waitForRecordStatus(record.id, 'not_sent_no_provider', 4000);
    assert.ok(stored, 'the no-provider record must still be stored for the audit trail');
    assert.equal(stored.provider, 'none');
  } finally {
    process.env.SMTP_PASS = 'email-log-test-pass';
  }
});

test('a logging-layer failure never breaks the send itself', async () => {
  const originalInsert = db.insert;
  const originalUpdate = db.update;
  db.insert = async () => { throw new Error('forced audit-log insert failure'); };
  db.update = async () => { throw new Error('forced audit-log update failure'); };
  try {
    const receivedBefore = smtpState.received;
    let record;
    assert.doesNotThrow(() => {
      record = sendTransactionalEmail(LOGFAIL_TO, 'Audit log: log-failure probe', 'welcome', {
        displayName: 'Log Failure Probe', role: 'Parent',
      });
    }, 'sendTransactionalEmail must not throw when the audit log fails');
    assert.ok(record && record.id, 'the send must still return its record');
    const arrived = await waitFor(() => smtpState.received > receivedBefore, 9000);
    assert.ok(arrived, 'the email must still reach the SMTP server when logging fails');
    // Let the fire-and-forget log chain settle: if any of it leaked an
    // unhandled rejection, this test process would die here.
    await new Promise((r) => setTimeout(r, 400));
  } finally {
    db.insert = originalInsert;
    db.update = originalUpdate;
  }
});

test('GET /api/admin/emails serves stored records to an Admin only', async () => {
  const anon = await get('/api/admin/emails');
  assert.equal(anon.status, 401, anon.text);

  const teacherToken = jwt.sign({ uid: 'emaillog_teacher', role: 'Teacher', email: 't@test.local' }, process.env.JWT_SECRET);
  const asTeacher = await get('/api/admin/emails', { token: teacherToken });
  assert.equal(asTeacher.status, 403, asTeacher.text);

  const adminToken = jwt.sign({ uid: 'emaillog_admin', role: 'Admin', email: 'a@test.local' }, process.env.JWT_SECRET);
  const asAdmin = await get('/api/admin/emails', { token: adminToken });
  assert.equal(asAdmin.status, 200, asAdmin.text);
  assert.ok(Array.isArray(asAdmin.json), 'the endpoint must return the same JSON array shape as before');
  const mine = asAdmin.json.find((e) => e.id === sentRecordId);
  assert.ok(mine, 'the record stored by the earlier send must be visible to the admin panel');
  assert.equal(mine.status, 'sent');
  assert.equal(mine.to, SENT_TO);
});
