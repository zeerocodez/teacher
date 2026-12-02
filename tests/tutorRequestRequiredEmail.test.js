// Required parent email on the tutor-request flow (Emmanuel, 2 Dec 2026:
// "parents email should not be optional... we need it for transactional
// emails").
//
// Contract under test:
//   - POST /api/tutor-requests rejects a missing, blank or malformed
//     email with a 400 naming email — nothing is stored, nothing sent.
//     (Before this change the route accepted email-less requests and the
//     E2 acknowledgement simply went nowhere.)
//   - A valid request still succeeds end to end: stored with the
//     (trimmed) address and the E2 acknowledgement email is sent to it.
//   - The Request a Tutor modal matches the server: the field is
//     labelled required (no "(Optional)"), the input is `required`,
//     and submit validates the format with an inline error.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'tutor-request-required-email-test-secret';
process.env.DB_ENCRYPTION_KEY = 'tutor-request-required-email-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { readSentEmails } = await import('../server/services/email.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `req${Date.now().toString(36)}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const modalSource = fs.readFileSync(path.join(root, 'src/components/RequestTutorModal.jsx'), 'utf8');

let server;
let base;
const api = async (method, url, { body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json };
};

async function waitForEmail(to, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = readSentEmails().filter((e) => e.to === to && e.template === 'tutor_request_matches');
    if (found.length > 0) return found;
    await new Promise((r) => setTimeout(r, 150));
  }
  return [];
}

const baseBody = (overrides = {}) => ({
  parentName: 'Required Email Parent',
  phone: `0803${RUN}`,
  studentClass: 'Primary (Ages 6-11)',
  subjects: ['Mathematics'],
  lessonMode: 'Online Tutoring (Global)',
  locationCity: 'Lagos',
  budget: 'standard',
  ...overrides,
});

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { if (server) server.close(); });

// ── Server: rejection matrix ────────────────────────────────────────────────
test('POST /api/tutor-requests without an email field → 400, nothing stored', async () => {
  const phone = `noemail_${RUN}`;
  const res = await api('POST', '/api/tutor-requests', { body: baseBody({ phone }) });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /email/i);
  assert.equal(db.find('tutor_requests', (r) => r.phone === phone).length, 0);
});

test('POST /api/tutor-requests with a blank or whitespace email → 400', async () => {
  for (const email of ['', '   ']) {
    const res = await api('POST', '/api/tutor-requests', { body: baseBody({ email }) });
    assert.equal(res.status, 400, `email ${JSON.stringify(email)} must be rejected`);
    assert.match(res.json.error, /email/i);
  }
});

test('POST /api/tutor-requests with a malformed email → 400', async () => {
  for (const email of ['not-an-email', 'parent@nodot', 'two words@example.com', '@example.com', 'parent@.com']) {
    const res = await api('POST', '/api/tutor-requests', { body: baseBody({ email }) });
    assert.equal(res.status, 400, `email ${JSON.stringify(email)} must be rejected`);
    assert.match(res.json.error, /email/i);
  }
});

// ── Server: the valid path still works end to end ───────────────────────────
test('POST /api/tutor-requests with a valid email succeeds, stores it trimmed, and emails it', async () => {
  const email = `${RUN}_valid@test.local`;
  const res = await api('POST', '/api/tutor-requests', {
    body: baseBody({ email: `  ${email}  ` }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  assert.ok(res.json.requestId);

  const stored = db.find('tutor_requests', (r) => r.id === res.json.requestId);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].email, email, 'stored address is the trimmed email');

  const records = await waitForEmail(email);
  assert.equal(records.length, 1, 'exactly one E2 acknowledgement email to the supplied address');
});

// ── Client: the modal enforces the same rule ────────────────────────────────
test('modal: email field is labelled required — "(Optional)" is gone', () => {
  assert.ok(!modalSource.includes('Email Address (Optional)'), 'email must not be labelled optional');
  assert.ok(modalSource.includes('Email Address *'), 'email label must carry the required marker like name/phone');
});

test('modal: the email input itself is required', () => {
  const start = modalSource.indexOf('type="email"');
  assert.ok(start >= 0, 'email input missing');
  const tag = modalSource.slice(modalSource.lastIndexOf('<input', start), modalSource.indexOf('/>', start));
  assert.ok(tag.includes('required'), 'email input must carry the required attribute');
});

test('modal: submit validates the email format and surfaces an inline error', () => {
  assert.ok(modalSource.includes('setEmailError'), 'modal must hold inline email-error state');
  assert.ok(
    modalSource.includes('[^\\s@]+@[^\\s@]+\\.[^\\s@]+'),
    'modal must validate the address format before submitting'
  );
  assert.ok(
    modalSource.includes('Please enter a valid email address'),
    'modal must explain the requirement inline when the email is missing/malformed'
  );
  assert.ok(modalSource.includes('{emailError &&'), 'the inline error must render by the email field');
});
