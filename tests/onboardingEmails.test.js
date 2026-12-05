// Onboarding welcome-email audit + fixes.
//
// What existed: POST /api/auth/register fired the 'welcome' template
// for Teacher and Parent (rich teacher copy; a thin generic parent
// text). What was missing: POST /api/auth/google — the Google
// sign-in path that auto-creates Teacher/Parent accounts — sent NO
// welcome email at all. And with no mail keys configured, the mailer
// attempted an SMTP send with empty credentials and left records in
// a vague state instead of stating plainly that nothing was sent.
//
// These tests run with NO mail provider configured on purpose:
//  - registration still succeeds (mail is best-effort, never blocking),
//  - the welcome email IS triggered on every account-creation path,
//    observable in the mailer's own sent-emails log,
//  - the record honestly says not_sent_no_provider,
//  - the parent welcome carries the real product story (grades,
//    escrow, Communication Book) with no fabricated claims.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'onboarding-emails-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { readSentEmails, sendTransactionalEmail, isMailConfigured } = await import('../server/services/email.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `oe${Date.now().toString(36)}`;
const PARENT_EMAIL = `${RUN}_parent@test.local`;
const TEACHER_EMAIL = `${RUN}_teacher@test.local`;
const GOOGLE_PARENT_EMAIL = `${RUN}_googleparent@test.local`;
const GOOGLE_TEACHER_EMAIL = `${RUN}_googleteacher@test.local`;

let server;
let base;
const post = async (url, body, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const welcomeRecordsFor = (email) =>
  readSentEmails().filter(e => e.to === email && e.template === 'welcome');

async function waitForWelcome(email, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = welcomeRecordsFor(email);
    if (found.length > 0) return found;
    await new Promise(r => setTimeout(r, 150));
  }
  return [];
}

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('mailer reports itself unconfigured and does not pretend to send', () => {
  assert.equal(isMailConfigured(), false);
  const record = sendTransactionalEmail(`${RUN}_unit@test.local`, 'Unit probe', 'welcome', {
    displayName: 'Unit Probe', role: 'Parent',
  });
  assert.equal(record.status, 'not_sent_no_provider');
  assert.equal(record.provider, 'none');
});

test('parent registration succeeds without mail keys AND triggers the welcome email', async () => {
  const r = await post('/api/auth/register', {
    email: PARENT_EMAIL, displayName: 'Test Parent', role: 'Parent', password: 'test-password-123',
  });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.token, 'registration must return a session even though mail cannot send');

  const records = await waitForWelcome(PARENT_EMAIL);
  assert.equal(records.length, 1, 'exactly one welcome email must be triggered');
  assert.equal(records[0].status, 'not_sent_no_provider', 'log must honestly show it was not sent (no provider)');
});

test('parent welcome content: real product story, no fabricated claims', async () => {
  const records = await waitForWelcome(PARENT_EMAIL);
  assert.equal(records.length, 1);
  const body = records[0].body;
  assert.match(body, /Teacher Grade|public grade/i, 'must explain the public grade system');
  assert.match(body, /Grade B/, 'must name the grades');
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.match(body, /Grade A/, 'must name Grade A as the Academy-certified grade');
  assert.match(body, /application is not complete is not listed/, 'must explain that a teacher whose application is not complete is not listed');
  assert.match(body, /escrow/i, 'must explain escrow');
  assert.match(body, /Communication Book/, 'must explain the Communication Book');
  assert.match(body, /intro video/i, 'must point parents at intro videos');
  assert.ok(!body.includes('Matched in 4h'), 'must not promise matching in 4h');
  assert.ok(!/verify your email/i.test(body), 'must not push a verification link nothing validates');
});

test('teacher registration succeeds without mail keys AND triggers the welcome email', async () => {
  const r = await post('/api/auth/register', {
    email: TEACHER_EMAIL, displayName: 'Test Teacher', role: 'Teacher', password: 'test-password-123',
    username: `${RUN}-teacher`,
    socialLinks: { linkedin: 'https://www.linkedin.com/in/test-teacher' }, yearsExperience: 6,
  });
  assert.equal(r.status, 200, r.text);

  const records = await waitForWelcome(TEACHER_EMAIL);
  assert.equal(records.length, 1);
  assert.match(records[0].body, /Communication Book/, 'teacher welcome must carry the Communication Book duty');
  assert.match(records[0].body, /Teacher Grade/, 'teacher welcome must explain the grade system');
  assert.equal(records[0].status, 'not_sent_no_provider');
});

test('google sign-up (parent) triggers the welcome email — the path that used to send none', async () => {
  const r = await post('/api/auth/google', {
    email: GOOGLE_PARENT_EMAIL, displayName: 'Google Parent', uid: `${RUN}_gparent_uid`, role: 'Parent',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.isNewUser, true);

  const records = await waitForWelcome(GOOGLE_PARENT_EMAIL);
  assert.equal(records.length, 1, 'google-created parent must get the welcome email');
  assert.match(records[0].body, /Communication Book/);
});

test('google sign-up (teacher) triggers the welcome email', async () => {
  const r = await post('/api/auth/google', {
    email: GOOGLE_TEACHER_EMAIL, displayName: 'Google Teacher', uid: `${RUN}_gteacher_uid`, role: 'Teacher',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.isNewUser, true);

  const records = await waitForWelcome(GOOGLE_TEACHER_EMAIL);
  assert.equal(records.length, 1, 'google-created teacher must get the welcome email');
  assert.match(records[0].body, /Teacher Grade/);
});

test('returning google sign-in does NOT re-send the welcome email', async () => {
  const r = await post('/api/auth/google', {
    email: GOOGLE_PARENT_EMAIL, displayName: 'Google Parent', uid: `${RUN}_gparent_uid`, role: 'Parent',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.isNewUser, false);
  // Sample over a window: the sent-emails log is a shared file other
  // test processes also append to, so a single read can catch it
  // mid-write (parsed as empty). A genuine duplicate send would show
  // up persistently as 2; a torn read shows up once as 0.
  const counts = [];
  for (let i = 0; i < 10; i++) {
    counts.push(welcomeRecordsFor(GOOGLE_PARENT_EMAIL).length);
    await new Promise(res => setTimeout(res, 200));
  }
  assert.ok(counts.some(c => c === 1), `welcome record must still be there (samples: ${counts})`);
  assert.ok(counts.every(c => c <= 1), `welcome must fire once, at account creation only (samples: ${counts})`);
});
