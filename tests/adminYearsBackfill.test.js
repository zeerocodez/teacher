// Admin years-of-experience backfill endpoint tests.
//
// Contract under test (POST /api/admin/years-backfill, Admin only):
//   - The endpoint is the in-production twin of
//     scripts/backfill-years-experience.js: it loads teacher records with
//     db.find('teachers') and plans/executes with the shared lib
//     (server/lib/yearsExperienceBackfill.js) — the logic is not
//     reimplemented in the route.
//   - { apply: false } — and an absent apply flag — is a DRY-RUN: the
//     response carries the lib's plan (changes with per-teacher from/to
//     detail, alreadyRecorded, skipped) and ZERO db.update calls happen.
//   - { apply: true } executes the plan via db.update('teachers', id,
//     { yearsExperience }) and reports counts.
//   - Apply is idempotent: a second apply updates nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['years-backfill-endpoint', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'years-backfill-endpoint-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `bf${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;
const TEACHER = `${RUN}teacher`;

// ── db.update spy ───────────────────────────────────────────────────────────
// The route and these tests share the one exported db object, so wrapping
// db.update observes every write the endpoint attempts.
const updateCalls = [];
const realUpdate = db.update;
db.update = async (collection, id, updates) => {
  updateCalls.push({ collection, id, updates });
  return realUpdate(collection, id, updates);
};
const teacherUpdateCalls = () => updateCalls.filter((c) => c.collection === 'teachers');

// ── Fixtures (the lib's fixture patterns) ───────────────────────────────────
const F = {
  statedString: `${RUN}_stated_string`,
  statedLegacy: `${RUN}_stated_legacy`,
  stringCanon: `${RUN}_string_canon`,
  canonical: `${RUN}_canonical`,
  garbage: `${RUN}_garbage`,
  noStatement: `${RUN}_no_statement`,
};
const fixtureUids = new Set(Object.values(F));

let server;
let base;
const post = async (body, { token } = {}) => {
  const res = await fetch(`${base}/api/admin/years-backfill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const teacherRecord = (uid) => db.findOne('teachers', (t) => t.uid === uid);
const onlyFixtures = (entries) => entries.filter((e) => fixtureUids.has(e.uid));

before(async () => {
  await serverModule.ensureDb();
  const fixtures = [
    { uid: F.statedString, name: 'Backfill Stated String', experience: '7 years' },
    { uid: F.statedLegacy, name: 'Backfill Stated Legacy', experienceYears: '12' },
    { uid: F.stringCanon, name: 'Backfill String Canon', yearsExperience: '8' },
    { uid: F.canonical, name: 'Backfill Canonical', yearsExperience: 9, experience: '3' },
    { uid: F.garbage, name: 'Backfill Garbage', experience: 'senior educator' },
    { uid: F.noStatement, name: 'Backfill No Statement' },
  ];
  for (const f of fixtures) {
    await db.insert('teachers', { id: f.uid, status: 'verified', verified: true, ...f });
  }
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.update = realUpdate;
  if (server) await new Promise((r) => server.close(r));
});

// ── Auth ────────────────────────────────────────────────────────────────────
test('endpoint: years-backfill rejects anonymous and non-admin callers', async () => {
  const anon = await post({ apply: false });
  assert.equal(anon.status, 401, JSON.stringify(anon.json));
  const asTeacher = await post({ apply: false }, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));
  const applyAsTeacher = await post({ apply: true }, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(applyAsTeacher.status, 403, JSON.stringify(applyAsTeacher.json));
});

// ── Dry-run ─────────────────────────────────────────────────────────────────
test('dry-run: returns the lib plan for fixture records and writes nothing', async () => {
  updateCalls.length = 0;
  const res = await post({ apply: false }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(res.json.apply, false);
  assert.ok(res.json.scanned >= fixtureUids.size, 'scan covers at least the fixtures');

  const changes = onlyFixtures(res.json.changes);
  const byUid = new Map(changes.map((c) => [c.uid, c]));
  assert.deepEqual([...byUid.keys()].sort(), [F.statedLegacy, F.statedString, F.stringCanon].sort());
  assert.equal(byUid.get(F.statedString).to, 7);
  assert.deepEqual(byUid.get(F.statedString).from, { field: 'experience', value: '7 years' });
  assert.equal(byUid.get(F.statedString).name, 'Backfill Stated String');
  assert.equal(byUid.get(F.statedLegacy).to, 12);
  assert.deepEqual(byUid.get(F.statedLegacy).from, { field: 'experienceYears', value: '12' });
  assert.equal(byUid.get(F.stringCanon).to, 8);
  assert.deepEqual(byUid.get(F.stringCanon).from, { field: 'yearsExperience', value: '8' });

  const recorded = onlyFixtures(res.json.alreadyRecorded);
  assert.deepEqual(recorded.map((r) => r.uid), [F.canonical]);
  assert.equal(recorded[0].yearsExperience, 9);

  const skipped = onlyFixtures(res.json.skipped);
  assert.deepEqual(skipped.map((s) => s.uid).sort(), [F.garbage, F.noStatement].sort());
  assert.ok(skipped.every((s) => typeof s.reason === 'string' && s.reason.length > 0));

  assert.equal(updateCalls.length, 0, 'a dry-run must perform ZERO db.update calls');
  assert.equal(teacherRecord(F.statedString).yearsExperience, undefined, 'dry-run leaves records untouched');
});

test('dry-run: an absent apply flag defaults to dry-run (no writes)', async () => {
  updateCalls.length = 0;
  const res = await post({}, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.apply, false);
  assert.ok(Array.isArray(res.json.changes));
  assert.equal(updateCalls.length, 0, 'default mode must perform ZERO db.update calls');
});

// ── Apply ───────────────────────────────────────────────────────────────────
test('apply: writes exactly the planned ids with the planned values', async () => {
  const dry = await post({ apply: false }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(dry.status, 200, JSON.stringify(dry.json));
  const planned = dry.json.changes;
  assert.ok(planned.length >= 3, 'plan still holds at least the three fixture changes');

  updateCalls.length = 0;
  const res = await post({ apply: true }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(res.json.apply, true);
  assert.equal(res.json.updated, planned.length);
  assert.equal(res.json.alreadyRecorded, dry.json.alreadyRecorded.length);
  assert.equal(res.json.skipped, dry.json.skipped.length);
  assert.equal(res.json.scanned, dry.json.scanned);

  const calls = teacherUpdateCalls();
  assert.equal(calls.length, planned.length, 'one db.update per planned change, no more');
  const callById = new Map(calls.map((c) => [c.id, c.updates]));
  for (const change of planned) {
    assert.deepEqual(callById.get(change.id), { yearsExperience: change.to }, `planned write for ${change.id}`);
  }

  assert.equal(teacherRecord(F.statedString).yearsExperience, 7);
  assert.equal(teacherRecord(F.statedLegacy).yearsExperience, 12);
  assert.equal(teacherRecord(F.stringCanon).yearsExperience, 8);
  assert.equal(teacherRecord(F.canonical).yearsExperience, 9, 'canonical record is never overwritten');
  assert.ok(!callById.has(teacherRecord(F.canonical).id), 'no write was issued for the canonical record');
  assert.equal(teacherRecord(F.garbage).yearsExperience, undefined, 'garbage statement is skipped, never guessed');
  assert.equal(teacherRecord(F.noStatement).yearsExperience, undefined);
});

test('apply: a second apply is a no-op (idempotent)', async () => {
  updateCalls.length = 0;
  const res = await post({ apply: true }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.updated, 0);
  assert.equal(teacherUpdateCalls().length, 0, 'second apply performs no writes');

  const dry = await post({ apply: false }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(dry.status, 200, JSON.stringify(dry.json));
  assert.equal(dry.json.changes.length, 0, 'nothing remains plannable after a full apply');
  assert.equal(updateCalls.length, 0);
});
