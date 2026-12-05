// L4-5 Weekly parent progress digest tests.
//
// Contract under test:
//   - Facts are counted from real records only: completed sessions in the
//     trailing 7 days, teacher-WRITTEN Communication Book entries (a
//     placeholder counts as "report pending", never as content), graded
//     assignments in the window, attendance as completed/(completed +
//     cancelled).
//   - A child with no completed lesson in the window is omitted; a parent
//     with no active child gets no digest.
//   - Without GEMINI_API_KEY there is NO narrative — the digest is the
//     structured facts. Gemini failure also degrades to facts-only.
//   - One digest per parent per ISO week: re-runs are no-ops.
//   - The sweep runs on Mondays (UTC) only, and a digest failure (email
//     hook throwing, notification insert failing) never breaks the sweep
//     or the escrow cron response it piggybacks on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'parent-digest-l4-test-secret';
process.env.DB_ENCRYPTION_KEY = 'parent-digest-l4-test-key';
process.env.CRON_SECRET = 'parent-digest-l4-cron-secret';
delete process.env.GEMINI_API_KEY;

const {
  assembleParentDigestFacts,
  buildDigestPlainText,
  buildDigestNarrativePrompt,
  generateChildNarrative,
  runWeeklyDigestSweep,
  maybeRunWeeklyDigests,
  isoWeekKey,
  isMondayUTC,
} = await import('../server/lib/parentDigest.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

// ── Calendar helpers ────────────────────────────────────────────────────────
test('calendar: ISO week keys and Monday detection on known dates', () => {
  assert.equal(isoWeekKey(new Date('2026-11-30T06:00:00Z')), '2026-W49');
  assert.equal(isoWeekKey(new Date('2026-11-29T06:00:00Z')), '2026-W48');
  assert.equal(isoWeekKey(new Date('2025-12-29T06:00:00Z')), '2026-W01', 'ISO year boundary');
  assert.equal(isoWeekKey(new Date('2026-12-31T06:00:00Z')), '2026-W53');
  assert.equal(isMondayUTC(new Date('2026-11-30T06:00:00Z')), true);
  assert.equal(isMondayUTC(new Date('2026-11-29T06:00:00Z')), false);
});

// ── Fact assembly ───────────────────────────────────────────────────────────
const MONDAY = new Date('2026-11-30T06:00:00.000Z');
const WINDOW_START = new Date(MONDAY.getTime() - 7 * 24 * 3600 * 1000);
const P1 = 'digest_parent_1';
const P2 = 'digest_parent_2';

const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
});

const factCollections = {
  sessions: [
    { id: 's1', parentId: P1, studentId: 'st1', studentName: 'Ada Lovelace', teacherId: 't1', teacherName: 'Mrs A', subject: 'Mathematics', status: 'Completed', completedAt: '2026-11-28T10:00:00.000Z', updatedAt: '2026-11-28T10:00:00.000Z' },
    { id: 's2', parentId: P1, studentId: 'st1', studentName: 'Ada Lovelace', teacherId: 't1', teacherName: 'Mrs A', subject: 'Mathematics', status: 'Completed', completedAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z' },
    { id: 's3', parentId: P1, studentId: 'st2', studentName: 'Bola Ahmed', teacherId: 't2', teacherName: 'Mr B', subject: 'Physics', status: 'Completed', completedAt: '2026-11-27T10:00:00.000Z', updatedAt: '2026-11-27T10:00:00.000Z' },
    { id: 's4', parentId: P1, studentId: 'st1', studentName: 'Ada Lovelace', teacherId: 't1', teacherName: 'Mrs A', subject: 'Mathematics', status: 'Completed', completedAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z' },
    { id: 's5', parentId: P1, studentId: 'st1', studentName: 'Ada Lovelace', teacherId: 't1', teacherName: 'Mrs A', subject: 'Mathematics', status: 'Cancelled', completedAt: null, updatedAt: '2026-11-26T10:00:00.000Z' },
    { id: 's6', parentId: P2, studentId: 'st9', studentName: 'Other Kid', teacherId: 't1', teacherName: 'Mrs A', subject: 'Art', status: 'Completed', completedAt: '2026-11-28T10:00:00.000Z', updatedAt: '2026-11-28T10:00:00.000Z' },
    { id: 's7', parentId: P1, studentId: 'st3', studentName: 'Cancelled Only', teacherId: 't1', teacherName: 'Mrs A', subject: 'Music', status: 'Cancelled', completedAt: null, updatedAt: '2026-11-26T10:00:00.000Z' },
  ],
  communication_books: [
    { id: 'cb1', sessionId: 's1', parentId: P1, teacherId: 't1', studentName: 'Ada Lovelace', subject: 'Mathematics', teacherName: 'Mrs A', isPlaceholder: false, classSummary: 'Worked through fraction word problems.', topicsCovered: 'Fractions', createdAt: '2026-11-28T12:00:00.000Z' },
    { id: 'cb2', sessionId: 's2', parentId: P1, teacherId: 't1', studentName: 'Ada Lovelace', subject: 'Mathematics', teacherName: 'Mrs A', isPlaceholder: true, classSummary: '', topicsCovered: '', createdAt: '2026-11-25T12:00:00.000Z' },
    // s3 (Bola) has NO entry at all — also a pending report.
  ],
  assignments: [
    { id: 'a1', studentName: 'Ada Lovelace', teacherId: 't1', title: 'Fractions worksheet', status: 'Graded', grade: { score: 80, feedback: 'Good method.' }, createdAt: '2026-11-24T10:00:00.000Z', updatedAt: '2026-11-27T10:00:00.000Z' },
    { id: 'a2', studentName: 'Ada Lovelace', teacherId: 't1', title: 'Word problems set', status: 'Graded', grade: { score: 90 }, createdAt: '2026-11-26T10:00:00.000Z', updatedAt: '2026-11-28T10:00:00.000Z' },
    { id: 'a3', studentName: 'Ada Lovelace', teacherId: 't1', title: 'Old test', status: 'Graded', grade: { score: 50 }, createdAt: '2026-11-10T10:00:00.000Z', updatedAt: '2026-11-15T10:00:00.000Z' },
    { id: 'a4', studentName: 'Ada Lovelace', teacherId: 't1', title: 'Pending homework', status: 'Submitted', grade: null, createdAt: '2026-11-28T10:00:00.000Z', updatedAt: '2026-11-28T10:00:00.000Z' },
  ],
};

test('facts: per-child assembly counts only real, in-window records', () => {
  const children = assembleParentDigestFacts(fakeDb(factCollections), P1, WINDOW_START, MONDAY);
  assert.equal(children.length, 2, 'cancelled-only child is omitted');
  const ada = children.find(c => c.studentName === 'Ada Lovelace');
  const bola = children.find(c => c.studentName === 'Bola Ahmed');
  assert.equal(ada.sessionsCompleted, 2, 'out-of-window completion excluded');
  assert.deepEqual(ada.subjects, ['Mathematics']);
  assert.deepEqual(ada.teachers, ['Mrs A']);
  assert.deepEqual(ada.attendance, { completed: 2, cancelled: 1, total: 3, rate: 67 });
  assert.equal(ada.reportEntries.length, 1);
  assert.equal(ada.reportEntries[0].topicsCovered, 'Fractions');
  assert.equal(ada.reportsPending, 1, 'the placeholder session counts as pending, never as content');
  assert.equal(ada.graded.length, 2, 'out-of-window and ungraded work excluded');
  assert.equal(ada.averageScore, 85);
  assert.equal(bola.sessionsCompleted, 1);
  assert.equal(bola.reportsPending, 1, 'a missing entry is also a pending report');
  assert.equal(bola.reportEntries.length, 0);
  assert.equal(bola.averageScore, null);
});

test('facts: a parent with no completed sessions in the window gets no digest', () => {
  assert.deepEqual(assembleParentDigestFacts(fakeDb(factCollections), 'nobody', WINDOW_START, MONDAY), []);
  const oldWindow = assembleParentDigestFacts(fakeDb(factCollections), P1, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-08T00:00:00Z'));
  assert.deepEqual(oldWindow, []);
});

test('plain text: renders the facts and the pending-report honesty, nothing invented', () => {
  const children = assembleParentDigestFacts(fakeDb(factCollections), P1, WINDOW_START, MONDAY)
    .map(c => ({ ...c, narrative: null, narrativeSource: 'none' }));
  const text = buildDigestPlainText({ digestWeek: '2026-W49', weekStart: WINDOW_START.toISOString(), weekEnd: MONDAY.toISOString(), children });
  assert.match(text, /Ada Lovelace/);
  assert.match(text, /2 lessons completed \(Mathematics\)/);
  assert.match(text, /Attendance: 2 of 3 lessons took place \(1 cancelled\)/);
  assert.match(text, /1 lesson report written/);
  assert.match(text, /1 lesson report is still pending/);
  assert.match(text, /Fractions worksheet — 80/);
  assert.match(text, /Average score: 85/);
  const banned = ['excellent', 'outstanding', 'great progress', 'well done', 'impressive', 'attentive'];
  for (const word of banned) {
    assert.ok(!text.toLowerCase().includes(word), `digest text must not invent "${word}"`);
  }
});

// ── Narrative paths ─────────────────────────────────────────────────────────
test('narrative: no key → null (facts-only digest, no dressing)', async () => {
  const facts = assembleParentDigestFacts(fakeDb(factCollections), P1, WINDOW_START, MONDAY)[0];
  assert.equal(await generateChildNarrative({ childFacts: facts, apiKey: '' }), null);
});

test('narrative: stubbed Gemini text is used; failures degrade to null', async () => {
  const facts = assembleParentDigestFacts(fakeDb(factCollections), P1, WINDOW_START, MONDAY)[0];
  const okFetch = async () => ({ json: async () => ({ candidates: [{ content: { parts: [{ text: 'Ada completed two mathematics lessons this week.' }] } }] }) });
  assert.equal(await generateChildNarrative({ childFacts: facts, apiKey: 'k', fetchImpl: okFetch }), 'Ada completed two mathematics lessons this week.');
  const badFetch = async () => { throw new Error('network down'); };
  assert.equal(await generateChildNarrative({ childFacts: facts, apiKey: 'k', fetchImpl: badFetch }), null);
  const prompt = buildDigestNarrativePrompt(facts);
  assert.match(prompt, /ONLY the facts/);
  assert.match(prompt, /Do not invent/);
});

// ── Sweep behaviour ─────────────────────────────────────────────────────────
const makeFakeDb = (collections) => {
  const store = Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, [...v]]));
  return {
    store,
    find: (name, fn = () => true) => (store[name] || []).filter(fn),
    findOne: (name, fn) => (store[name] || []).find(fn) || null,
    insert: async (name, doc) => {
      const d = { id: doc.id || `${name}_${(store[name] || []).length}`, createdAt: new Date().toISOString(), ...doc };
      (store[name] ||= []).push(d);
      return d;
    },
  };
};

test('sweep: creates one digest per eligible parent, dedupes by ISO week, emails best-effort', async () => {
  const fake = makeFakeDb({ ...factCollections, notifications: [] });
  let emailCalls = 0;
  const sendEmail = async () => { emailCalls += 1; return true; };

  const first = await runWeeklyDigestSweep({ db: fake, now: MONDAY, apiKey: '', sendEmail });
  assert.equal(first.digestWeek, '2026-W49');
  assert.equal(first.parentsConsidered, 2, 'both parents with in-window completions');
  assert.equal(first.created, 2);
  assert.equal(first.emailed, 2);
  assert.equal(emailCalls, 2);

  const stored = fake.store.notifications.filter(n => n.type === 'weekly_digest');
  assert.equal(stored.length, 2);
  const p1Digest = stored.find(n => n.userId === P1);
  assert.equal(p1Digest.digestWeek, '2026-W49');
  assert.equal(p1Digest.digest.children.length, 2);
  assert.equal(p1Digest.digest.children[0].narrative, null, 'no key → no narrative');
  assert.match(p1Digest.body, /Weekly progress digest/);

  const second = await runWeeklyDigestSweep({ db: fake, now: MONDAY, apiKey: '', sendEmail });
  assert.equal(second.created, 0, 're-run is a no-op');
  assert.equal(second.skippedExisting, 2);
  assert.equal(fake.store.notifications.filter(n => n.type === 'weekly_digest').length, 2);
});

test('sweep: a throwing email hook never blocks the digest', async () => {
  const fake = makeFakeDb({ ...factCollections, notifications: [] });
  const sendEmail = async () => { throw new Error('smtp down'); };
  const summary = await runWeeklyDigestSweep({ db: fake, now: MONDAY, apiKey: '', sendEmail });
  assert.equal(summary.created, 2);
  assert.equal(summary.emailFailed, 2);
  assert.equal(summary.emailed, 0);
});

test('sweep: a failing notification insert is isolated per parent and never throws', async () => {
  const fake = makeFakeDb({ ...factCollections, notifications: [] });
  fake.insert = async () => { throw new Error('db write failed'); };
  const summary = await runWeeklyDigestSweep({ db: fake, now: MONDAY, apiKey: '' });
  assert.equal(summary.created, 0);
  assert.equal(summary.errors, 2);
  const gated = await maybeRunWeeklyDigests({ db: fake, now: MONDAY, apiKey: '' });
  assert.equal(gated.ran, true, 'digest failure stays contained inside the sweep result');
});

test('sweep: with a key and stubbed Gemini, narratives are attached and labelled', async () => {
  const fake = makeFakeDb({ ...factCollections, notifications: [] });
  const fetchImpl = async () => ({ json: async () => ({ candidates: [{ content: { parts: [{ text: 'A grounded weekly summary paragraph.' }] } }] }) });
  const summary = await runWeeklyDigestSweep({ db: fake, now: MONDAY, apiKey: 'k', fetchImpl });
  assert.equal(summary.created, 2);
  const stored = fake.store.notifications.find(n => n.userId === P1);
  assert.equal(stored.digest.children[0].narrative, 'A grounded weekly summary paragraph.');
  assert.equal(stored.digest.children[0].narrativeSource, 'gemini');
  assert.match(stored.body, /A grounded weekly summary paragraph\./);
});

test('gating: non-Monday runs skip the sweep entirely', async () => {
  const fake = makeFakeDb({ ...factCollections, notifications: [] });
  const sunday = await maybeRunWeeklyDigests({ db: fake, now: new Date('2026-11-29T06:00:00.000Z'), apiKey: '' });
  assert.deepEqual(sunday, { ran: false, reason: 'not_monday' });
  assert.equal(fake.store.notifications.length, 0);
});

// ── HTTP: cron route ────────────────────────────────────────────────────────
const RUN = `pd${Date.now().toString(36)}`;
const CRON_PARENT = `${RUN}_parent`;
let server;
let base;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  // A completed session for a digest-eligible parent. escrowReleased is set
  // and there is no autoReleaseAt, so the escrow sweep itself skips it.
  await db.insert('sessions', {
    id: `${RUN}_sess`, parentId: CRON_PARENT, teacherId: `${RUN}_teacher`, teacherName: 'Cron Teacher',
    studentId: `${RUN}_st`, studentName: 'Cron Kid', subject: 'Mathematics', status: 'Completed',
    completedAt: new Date().toISOString(), escrowReleased: true, clockLog: [],
  });
});

after(() => { if (server) server.close(); });

test('cron route: requires the CRON_SECRET and always returns the escrow result', async () => {
  const anon = await fetch(`${base}/api/cron/escrow-release`);
  assert.equal(anon.status, 401);

  const res = await fetch(`${base}/api/cron/escrow-release`, {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(typeof json.releasedCount, 'number');
  assert.ok(json.digest && typeof json.digest.ran === 'boolean', 'digest summary rides along without affecting escrow fields');
  if (json.digest.ran) {
    const stored = db.findOne('notifications', n => n.userId === CRON_PARENT && n.type === 'weekly_digest');
    assert.ok(stored, 'on a Monday run the eligible parent receives a digest');
    assert.equal(stored.digest.children[0].studentName, 'Cron Kid');
  }
});

test('dashboard source: the digest reaches the parent through its single home, facts intact', async () => {
  // Re-pinned 5 Dec 2026 (persona dashboard review): the parent
  // dashboard's mid-page notifications card — the digest's rich
  // card rendering — is retired under Emmanuel's one-home rule.
  // The digest itself is unchanged: its notification body IS the
  // full plain-text rendering (pending reports included), it is
  // still emailed, and the header bell now renders bodies with
  // whitespace-pre-line so the multi-line digest reads in full.
  const fs = await import('fs');
  const pd = fs.readFileSync('src/components/ParentDashboard.jsx', 'utf8');
  assert.ok(!pd.includes("notif.type === 'weekly_digest'"), 'digest card rendering retired with the notifications card');
  const app = fs.readFileSync('src/App.jsx', 'utf8');
  assert.ok(app.includes('whitespace-pre-line'), 'the bell renders multi-line notification bodies (the digest) in full');
  const lib = fs.readFileSync('server/lib/parentDigest.js', 'utf8');
  assert.ok(lib.includes('still pending from the teacher'), 'pending reports are surfaced honestly in the digest body');
});
