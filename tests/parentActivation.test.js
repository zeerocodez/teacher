// Funnel E2 — parent activation drip tests.
//
// Contract under test:
//   - Audience: primary-role Parent accounts with ZERO session records.
//     Any booking (any status) removes a parent permanently — the check
//     is re-run fresh on every sweep (stop-on-booking).
//   - Schedule: touch 1 at ~day 2, touch 2 at ~day 5, touch 3 at ~day 10
//     after registration (user.createdAt); nothing before day 2, nothing
//     after touch 3.
//   - Idempotency: sent touches are stamped on the user record
//     (parentActivation.sent.touch<N>At) — re-runs never resend a touch,
//     even across restarts (the stamp lives on the record, not in memory).
//   - At most one touch per parent per run (earliest due unsent touch).
//   - Fixture mailboxes (@eduvista.com), teachers, inactive accounts and
//     records with no registration timestamp are never emailed.
//   - With no mail provider configured, nothing is sent and nothing is
//     stamped — the summary reports skippedNoProvider.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'parent-activation-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const {
  runParentActivation,
  maybeRunParentActivation,
  dueActivationTouch,
  parentAccountAgeDays,
  PARENT_ACTIVATION_TOUCH_DAYS,
} = await import('../server/lib/parentActivation.js');

const DAY = 24 * 3600 * 1000;
const T0 = new Date('2026-11-28T06:00:00.000Z'); // registration moment
const at = (days) => new Date(T0.getTime() + days * DAY);

const mkParent = (overrides = {}) => ({
  id: 'p_1',
  uid: 'p_1',
  email: 'adaeze.parent@example.com',
  displayName: 'Adaeze Parent',
  role: 'Parent',
  status: 'active',
  createdAt: T0.toISOString(),
  ...overrides,
});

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

const captureSender = (sent) => ({ to, displayName, touch }) => {
  sent.push({ to, displayName, touch });
  return true;
};

// ── Pure helpers ────────────────────────────────────────────────────────────
test('account age: whole days from createdAt; unusable timestamps give null', () => {
  assert.equal(parentAccountAgeDays(mkParent(), at(0)), 0);
  assert.equal(parentAccountAgeDays(mkParent(), at(2)), 2);
  assert.equal(parentAccountAgeDays(mkParent(), at(10)), 10);
  assert.equal(parentAccountAgeDays(mkParent({ createdAt: undefined }), at(5)), null);
  assert.equal(parentAccountAgeDays(mkParent({ createdAt: 'not-a-date' }), at(5)), null);
  assert.equal(parentAccountAgeDays(null, at(5)), null);
});

test('due touch: thresholds are day 2 / 5 / 10 and sent touches are skipped', () => {
  assert.deepEqual(PARENT_ACTIVATION_TOUCH_DAYS, [2, 5, 10]);
  const fresh = mkParent();
  assert.equal(dueActivationTouch(fresh, at(0)), 0);
  assert.equal(dueActivationTouch(fresh, at(1)), 0);
  assert.equal(dueActivationTouch(fresh, at(2)), 1);
  assert.equal(dueActivationTouch(fresh, at(4)), 1);
  const after1 = mkParent({ parentActivation: { sent: { touch1At: at(2).toISOString() } } });
  assert.equal(dueActivationTouch(after1, at(4)), 0);
  assert.equal(dueActivationTouch(after1, at(5)), 2);
  const after2 = mkParent({ parentActivation: { sent: { touch1At: at(2).toISOString(), touch2At: at(5).toISOString() } } });
  assert.equal(dueActivationTouch(after2, at(9)), 0);
  assert.equal(dueActivationTouch(after2, at(10)), 3);
  const done = mkParent({
    parentActivation: {
      sent: { touch1At: at(2).toISOString(), touch2At: at(5).toISOString(), touch3At: at(10).toISOString() },
    },
  });
  assert.equal(dueActivationTouch(done, at(30)), 0);
});

// ── Sweep: the full day-window journey ──────────────────────────────────────
test('sweep: touches land on days 2, 5 and 10 only, each exactly once', async () => {
  const parent = mkParent();
  const collections = { users: [parent], sessions: [] };
  const db = fakeDb(collections);
  const sent = [];
  const sendEmail = captureSender(sent);
  const run = (now) => runParentActivation({ db, now, sendEmail, mailConfigured: true });

  let s = await run(at(1));
  assert.equal(s.sent, 0, 'nothing before day 2');

  s = await run(at(2));
  assert.equal(s.sent, 1, 'touch 1 on day 2');
  assert.deepEqual(sent.map((m) => m.touch), [1]);

  s = await run(at(2));
  assert.equal(s.sent, 0, 'same-day re-run resends nothing (stamp idempotency)');
  s = await run(at(4));
  assert.equal(s.sent, 0, 'touch 2 is not due before day 5');

  s = await run(at(5));
  assert.equal(s.sent, 1, 'touch 2 on day 5');
  s = await run(at(9));
  assert.equal(s.sent, 0, 'touch 3 is not due before day 10');

  s = await run(at(10));
  assert.equal(s.sent, 1, 'touch 3 on day 10');
  assert.deepEqual(sent.map((m) => m.touch), [1, 2, 3]);

  s = await run(at(25));
  assert.equal(s.sent, 0, 'nothing ever fires after the day-10 touch');
  assert.equal(sent.length, 3);

  const stored = collections.users[0];
  assert.ok(stored.parentActivation.sent.touch1At, 'touch 1 stamped on the record');
  assert.ok(stored.parentActivation.sent.touch2At, 'touch 2 stamped on the record');
  assert.ok(stored.parentActivation.sent.touch3At, 'touch 3 stamped on the record');
});

// ── Stop-on-booking ─────────────────────────────────────────────────────────
test('sweep: a first booking stops the sequence permanently', async () => {
  const parent = mkParent();
  const collections = { users: [parent], sessions: [] };
  const db = fakeDb(collections);
  const sent = [];
  const sendEmail = captureSender(sent);
  const run = (now) => runParentActivation({ db, now, sendEmail, mailConfigured: true });

  let s = await run(at(2));
  assert.equal(s.sent, 1, 'touch 1 sent while never-booked');

  // The parent books (a session record appears — even a cancelled one
  // counts: they have booked, so they leave the never-booked audience).
  collections.sessions.push({ id: 'sess_1', parentId: 'p_1', status: 'Cancelled' });

  s = await run(at(5));
  assert.equal(s.sent, 0, 'touch 2 suppressed after the first booking');
  s = await run(at(10));
  assert.equal(s.sent, 0, 'touch 3 suppressed after the first booking');
  assert.equal(sent.length, 1);
});

test('sweep: a parent who booked before the drip starts is never emailed', async () => {
  const parent = mkParent();
  const collections = {
    users: [parent],
    sessions: [{ id: 'sess_0', parentId: 'p_1', status: 'Completed' }],
  };
  const db = fakeDb(collections);
  const sent = [];
  const s = await runParentActivation({ db, now: at(10), sendEmail: captureSender(sent), mailConfigured: true });
  assert.equal(s.sent, 0);
  assert.equal(s.eligible, 0, 'booked parents are not even eligible');
  assert.equal(sent.length, 0);
});

// ── Eligibility hygiene ─────────────────────────────────────────────────────
test('sweep: teachers, fixture mailboxes, inactive and unstamped accounts are skipped', async () => {
  const collections = {
    users: [
      mkParent({ id: 't_1', uid: 't_1', email: 'teacher@example.com', role: 'Teacher' }),
      mkParent({ id: 'fx', uid: 'fx', email: 'parent@eduvista.com' }),
      mkParent({ id: 'sus', uid: 'sus', email: 'suspended@example.com', status: 'suspended' }),
      mkParent({ id: 'nots', uid: 'nots', email: 'nostamp@example.com', createdAt: undefined }),
      mkParent({ id: 'ok', uid: 'ok', email: 'real@example.com' }),
    ],
    sessions: [],
  };
  const db = fakeDb(collections);
  const sent = [];
  const s = await runParentActivation({ db, now: at(3), sendEmail: captureSender(sent), mailConfigured: true });
  assert.equal(s.sent, 1);
  assert.deepEqual(sent.map((m) => m.to), ['real@example.com']);
});

test('sweep: a parent with no usable email is counted, not emailed', async () => {
  const collections = { users: [mkParent({ email: '' })], sessions: [] };
  const db = fakeDb(collections);
  const sent = [];
  const s = await runParentActivation({ db, now: at(3), sendEmail: captureSender(sent), mailConfigured: true });
  assert.equal(s.sent, 0);
  assert.equal(s.skippedNoEmail, 1);
  assert.equal(sent.length, 0);
});

// ── Provider gate ───────────────────────────────────────────────────────────
test('sweep: with no mail provider nothing is sent or stamped, and a later run still delivers', async () => {
  const parent = mkParent();
  const collections = { users: [parent], sessions: [] };
  const db = fakeDb(collections);
  const sent = [];
  const sendEmail = captureSender(sent);

  let s = await runParentActivation({ db, now: at(2), sendEmail, mailConfigured: false });
  assert.equal(s.sent, 0);
  assert.equal(s.skippedNoProvider, 1);
  assert.equal(sent.length, 0);
  assert.equal(collections.users[0].parentActivation, undefined, 'no stamp burned while unconfigured');

  s = await runParentActivation({ db, now: at(2), sendEmail, mailConfigured: true });
  assert.equal(s.sent, 1, 'the touch still goes out once mail is configured');
  assert.deepEqual(sent.map((m) => m.touch), [1]);
});

test('sweep: default wiring with no provider configured reports skippedNoProvider', async () => {
  const collections = { users: [mkParent()], sessions: [] };
  const db = fakeDb(collections);
  // No sendEmail / mailConfigured injected: the real isMailConfigured()
  // check runs, and this test process has no mail keys on purpose.
  const s = await runParentActivation({ db, now: at(2) });
  assert.equal(s.sent, 0);
  assert.equal(s.skippedNoProvider, 1);
});

// ── Catch-up behaviour ──────────────────────────────────────────────────────
test('sweep: a parent first swept late gets one touch per run, earliest first', async () => {
  const parent = mkParent();
  const collections = { users: [parent], sessions: [] };
  const db = fakeDb(collections);
  const sent = [];
  const sendEmail = captureSender(sent);

  let s = await runParentActivation({ db, now: at(7), sendEmail, mailConfigured: true });
  assert.equal(s.sent, 1);
  assert.deepEqual(sent.map((m) => m.touch), [1], 'day 7 first contact is touch 1, not a bundle');

  s = await runParentActivation({ db, now: at(8), sendEmail, mailConfigured: true });
  assert.equal(s.sent, 1);
  assert.deepEqual(sent.map((m) => m.touch), [1, 2], 'the next run delivers touch 2');
});

// ── Cron gate ───────────────────────────────────────────────────────────────
test('maybeRunParentActivation runs the sweep and reports ran: true', async () => {
  const collections = { users: [mkParent()], sessions: [] };
  const db = fakeDb(collections);
  const sent = [];
  const s = await maybeRunParentActivation({ db, now: at(2), sendEmail: captureSender(sent), mailConfigured: true });
  assert.equal(s.ran, true);
  assert.equal(s.sent, 1);
});
