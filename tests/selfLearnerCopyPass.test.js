// Self-learner email copy pass — the follow-on to SELF_LEARNER_EMAIL_
// REPORT.md (the morning branching build, a992cf1). That build branched
// the welcome email, the E2 activation drip and the tutor-request
// acknowledgement. This pass closes the two parent-facing email paths
// its audit had not covered:
//
//   1. The review nudge (server/lib/reviewNudge.js + the 'review_nudge'
//      template): a self-learner who completed a lesson was told their
//      review would "help other parents choose with confidence" — the
//      recipient is a learner, not a parent choosing for a child. The
//      sweep now carries learnerType from the parents record (the same
//      lookup the activation sweep uses) and the template branches its
//      one audience word.
//   2. The admin welcome resend (POST /api/admin/emails/send-welcome):
//      the endpoint passed an optional learnerType through, but the
//      admin UI's resend button never sends one — so a resent welcome
//      to a self-learner rendered the child copy. The endpoint now
//      resolves the account's stored fork value when the request does
//      not carry an explicit 'self'.
//
// Contract (identical to the morning build): only the exact value
// 'self' selects the learner variant; 'child', unset, legacy or junk
// renders the ORIGINAL copy byte-identically (strict equality across
// the absent/'child' renders, child phrases asserted present).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'self-learner-copy-pass-test-secret';
process.env.DB_ENCRYPTION_KEY = 'self-learner-copy-pass-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { sendTransactionalEmail } = await import('../server/services/email.js');
const { buildReviewNudgeData, runReviewNudge } = await import('../server/lib/reviewNudge.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `slcp${Date.now().toString(36)}`;

// ── Review nudge: data builder ──────────────────────────────────────────────
const mkSession = (overrides = {}) => ({
  id: 's_1',
  parentId: 'p_1',
  teacherId: 't_1',
  teacherName: 'Uma Unrated',
  subject: 'French',
  status: 'Completed',
  completedAt: new Date(Date.now() - 26 * 3600 * 1000).toISOString(),
  slot: { day: 'Tuesday', time: '10:00 AM' },
  ...overrides,
});
const mkParent = { displayName: 'Pat Parent' };

test('nudge builder: learner_type is self only for the exact self value', () => {
  assert.equal(buildReviewNudgeData({ parent: mkParent, session: mkSession(), learnerType: 'self' }).learner_type, 'self');
  assert.equal(buildReviewNudgeData({ parent: mkParent, session: mkSession(), learnerType: 'child' }).learner_type, 'child');
  assert.equal(buildReviewNudgeData({ parent: mkParent, session: mkSession() }).learner_type, 'child', 'absent → original audience');
  assert.equal(buildReviewNudgeData({ parent: mkParent, session: mkSession(), learnerType: 'junk' }).learner_type, 'child');
});

// ── Review nudge: template render ───────────────────────────────────────────
const nudgeRecord = (learnerType) => {
  const data = buildReviewNudgeData({ parent: mkParent, session: mkSession(), learnerType });
  return sendTransactionalEmail('pat@example.com', 'How was your lesson with Uma Unrated?', 'review_nudge', data);
};

test('nudge render: child and unset render byte-identically, with the shipped phrase', () => {
  const absent = nudgeRecord(undefined);
  const child = nudgeRecord('child');
  assert.equal(child.body, absent.body);
  assert.equal(child.htmlBody, absent.htmlBody);
  assert.match(absent.body, /help other parents choose with confidence/);
  assert.match(absent.htmlBody, /help other parents choose with confidence/);
});

test('nudge render: self addresses a learner, never a parent', () => {
  const self = nudgeRecord('self');
  assert.match(self.body, /help other learners choose with confidence/);
  assert.match(self.htmlBody, /help other learners choose with confidence/);
  assert.doesNotMatch(self.body, /help other parents/);
  assert.doesNotMatch(self.htmlBody, /help other parents/);
  assert.doesNotMatch(self.body, /undefined/);
  assert.doesNotMatch(self.htmlBody, /undefined/);
  // The rest of the nudge is shared verbatim:
  assert.match(self.body, /Your French lesson with Uma Unrated/);
  assert.match(self.body, /Leave a Review/);
});

// ── Review nudge: sweep wiring (learnerType read from parents) ─────────────
const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
  update: async (name, id, updates) => {
    const rows = collections[name] || [];
    const idx = rows.findIndex((r) => r.id === id || r.uid === id);
    if (idx === -1) return null;
    rows[idx] = { ...rows[idx], ...updates };
    return rows[idx];
  },
});

test('nudge sweep: learnerType comes from the parents record, defaulting to child', async () => {
  const NOW = new Date();
  const mkUser = (uid, email) => ({ id: uid, uid, email, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  const collections = {
    users: [mkUser('p_self', 'self@example.com'), mkUser('p_child', 'child@example.com'), mkUser('p_orphan', 'orphan@example.com')],
    parents: [
      { id: 'par_self', uid: 'p_self', learnerType: 'self' },
      { id: 'par_child', uid: 'p_child', learnerType: 'child' },
    ],
    sessions: [
      mkSession({ id: 's_self', parentId: 'p_self' }),
      mkSession({ id: 's_child', parentId: 'p_child' }),
      mkSession({ id: 's_orphan', parentId: 'p_orphan' }),
    ],
    reviews: [],
  };
  const sent = [];
  const summary = await runReviewNudge({
    db: fakeDb(collections),
    now: NOW,
    mailConfigured: true,
    sendEmail: (args) => { sent.push(args); return true; },
  });
  assert.equal(summary.sent, 3);
  const byTo = Object.fromEntries(sent.map((s) => [s.to, s]));
  assert.equal(byTo['self@example.com'].learnerType, 'self');
  assert.equal(byTo['child@example.com'].learnerType, 'child');
  assert.equal(byTo['orphan@example.com'].learnerType, 'child', 'no parents record → original copy');
});

// ── Admin welcome resend (HTTP, real app) ───────────────────────────────────
let server;
let base;
const adminToken = () => jwt.sign({ uid: `${RUN}_admin`, role: 'Admin', email: 'a@test.local' }, process.env.JWT_SECRET);

const post = async (url, body, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

// Registers a parent account (which also stores its parents record with
// the fork value), then resends the welcome exactly the way the admin
// UI does: { email, displayName, role } and NO learnerType.
const registerAndResend = async (label, registerBody) => {
  const email = `${RUN}_${label}@test.local`;
  const reg = await post('/api/auth/register', { email, displayName: 'Resend Target', role: 'Parent', password: 'test-password-123', ...registerBody });
  assert.equal(reg.status, 200, reg.text);
  const resend = await post('/api/admin/emails/send-welcome', { email, displayName: 'Resend Target', role: 'Parent' }, { token: adminToken() });
  assert.equal(resend.status, 200, resend.text);
  return resend.json.email;
};

test('resend: a self-learner account gets the learner variant without the caller passing learnerType', async () => {
  const record = await registerAndResend('selfacct', { learnerType: 'self' });
  assert.equal(record.data.learnerType, 'self');
  assert.match(record.body, /Your learner profile/);
  assert.match(record.htmlBody, /Learner Portal/);
  assert.doesNotMatch(record.body, /Add your children/);
  assert.doesNotMatch(record.body, /how your child did/);
});

test('resend: a child account still gets the original parent copy', async () => {
  const record = await registerAndResend('childacct', {});
  assert.notEqual(record.data.learnerType, 'self');
  assert.match(record.body, /Your parent account is ready/);
  assert.match(record.body, /Add your children/);
  assert.match(record.body, /how your child did/);
  assert.match(record.htmlBody, /Parent Portal/);
});

test('resend: an explicit learnerType in the request still wins (morning contract)', async () => {
  const email = `${RUN}_override@test.local`;
  const reg = await post('/api/auth/register', { email, displayName: 'Override Target', role: 'Parent', password: 'test-password-123' });
  assert.equal(reg.status, 200, reg.text);
  const resend = await post('/api/admin/emails/send-welcome', { email, displayName: 'Override Target', role: 'Parent', learnerType: 'self' }, { token: adminToken() });
  assert.equal(resend.status, 200, resend.text);
  assert.equal(resend.json.email.data.learnerType, 'self');
  assert.match(resend.json.email.body, /Your learner profile/);
});

test('resend: an unknown email renders the original copy and never crashes', async () => {
  const resend = await post('/api/admin/emails/send-welcome', { email: `${RUN}_ghost@test.local`, displayName: 'Ghost', role: 'Parent' }, { token: adminToken() });
  assert.equal(resend.status, 200, resend.text);
  assert.notEqual(resend.json.email.data.learnerType, 'self');
  assert.match(resend.json.email.body, /Add your children/);
});
