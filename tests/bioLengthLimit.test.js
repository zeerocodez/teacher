// Bio length cap — Emmanuel, 4 Dec 2026 ("Put a limit on number of
// text a teacher can add on his profile"; cap corrected to 600
// characters the same day). Trigger: a real bio ran to 3,657
// characters and filled the intro-video modal as an unreadable wall.
//
// This suite pins:
//   1. The shared rule (src/utils/bioRule.js): MAX_BIO_CHARS = 600,
//      isBioWithinMax / bioTooLongMessage / bioSaveError semantics —
//      and that the LISTING rule (isBioValid, minimum only) is
//      unchanged, so an existing over-limit bio stays listed.
//   2. The display excerpt (src/utils/bioText.js bioExcerpt): the
//      modal quotes ~280 chars, never the whole bio.
//   3. Every server write path refuses an over-limit bio with a 400
//      and a clear message, and stores an at-limit bio exactly:
//      POST /api/teachers/onboard, POST /api/teachers/profile,
//      POST /api/admin/teachers/:id/update. Nothing is ever silently
//      truncated.
//   4. Existing data is not destroyed: a teacher whose STORED bio
//      predates the cap can still save availability (no bio in the
//      payload), but a profile save that submits the over-limit bio
//      is refused until it is shortened.
//   5. Client surfaces: onboarding + dashboard + admin editors show
//      the "x / 600" counter and block saves; the intro-video modal
//      renders the excerpt; the public profile keeps the full bio
//      with its line breaks preserved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['bio', 'length', 'limit', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'bio-length-limit-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { MAX_BIO_CHARS, bioLength, isBioValid, isBioWithinMax, bioTooLongMessage, bioSaveError } = await import('../src/utils/bioRule.js');
const { bioExcerpt } = await import('../src/utils/bioText.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `bl${Date.now().toString(36)}`;
const signFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = signFor(`${RUN}admin`, 'Admin');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const teacherRecord = (uid) => db.findOne('teachers', t => t.uid === uid);
const bioOf = (n) => 'a'.repeat(n);

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ── 1. The shared rule ──────────────────────────────────────────────────────
test('the cap is 600 characters', () => {
  assert.equal(MAX_BIO_CHARS, 600);
});

test('isBioWithinMax measures trimmed length against the cap', () => {
  assert.equal(isBioWithinMax(bioOf(600)), true);
  assert.equal(isBioWithinMax(bioOf(601)), false);
  assert.equal(isBioWithinMax(`  ${bioOf(600)}  `), true);
  assert.equal(isBioWithinMax(''), true);
  assert.equal(isBioWithinMax(undefined), true);
});

test('bioTooLongMessage names the length, the cap and the overage', () => {
  const msg = bioTooLongMessage(bioOf(650));
  assert.match(msg, /650/);
  assert.match(msg, /maximum is 600/);
  assert.match(msg, /shorten it by 50 characters/);
});

test('bioSaveError: null inside the range, min message below, max message above', () => {
  assert.equal(bioSaveError('A dedicated teacher with a strong record of WAEC results.'), null);
  assert.match(bioSaveError('too short'), /minimum 25/);
  assert.match(bioSaveError(bioOf(601)), /maximum is 600/);
});

test('the listing rule is unchanged: an over-limit stored bio still counts as having a bio', () => {
  // Marketplace visibility uses isBioValid (minimum only) — capping
  // saves must not delist teachers whose bios predate the cap.
  assert.equal(isBioValid(bioOf(3657)), true);
  assert.equal(bioLength(bioOf(3657)), 3657);
});

// ── 2. The display excerpt ──────────────────────────────────────────────────
test('bioExcerpt passes short bios through and clamps long ones at a word boundary', () => {
  const short = 'A dedicated teacher with a strong record.';
  assert.equal(bioExcerpt(short), short);
  const long = ('word '.repeat(200)).trim(); // 999 chars
  const out = bioExcerpt(long);
  assert.ok(out.endsWith('…'));
  assert.ok(out.length <= 281, `excerpt was ${out.length} chars`);
  assert.ok(!out.slice(0, -1).endsWith(' '));
  assert.equal(bioExcerpt(undefined), '');
  assert.equal(bioExcerpt(null), '');
});

// ── 3a. Onboard refuses over-limit, stores at-limit ────────────────────────
const onboardBody = (uid, bio) => ({
  uid,
  name: 'Bio Limit Teacher',
  username: `${uid}-tutor`,
  bio,
  subjects: ['Mathematics'],
  rate: 400000,
});

test('onboard: a 601-char bio is refused with a clear 400 and nothing is stored', async () => {
  const uid = `${RUN}onboard-over`;
  await db.insert('teachers', { uid, id: uid, name: 'Bio Limit Teacher', status: 'onboarding', verified: false, yearsExperience: 5, bio: 'Original short bio that predates this test run.' });
  const r = await api('POST', '/api/teachers/onboard', { token: signFor(uid, 'Teacher'), body: onboardBody(uid, bioOf(601)) });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /maximum is 600/);
  assert.equal(teacherRecord(uid).bio, 'Original short bio that predates this test run.');
});

test('onboard: a bio of exactly 600 chars is accepted and stored in full', async () => {
  const uid = `${RUN}onboard-exact`;
  await db.insert('teachers', { uid, id: uid, name: 'Bio Limit Teacher', status: 'onboarding', verified: false, yearsExperience: 5 });
  const r = await api('POST', '/api/teachers/onboard', { token: signFor(uid, 'Teacher'), body: onboardBody(uid, bioOf(600)) });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).bio.length, 600);
});

// ── 3b. Profile refuses over-limit, stores at-limit ────────────────────────
test('profile: a 601-char bio is refused with a clear 400 and the stored bio is untouched', async () => {
  const uid = `${RUN}profile-over`;
  await db.insert('teachers', { uid, id: uid, name: 'Profile Teacher', status: 'verified', verified: true, yearsExperience: 5, bio: 'Stored bio that predates the cap test.' });
  const r = await api('POST', '/api/teachers/profile', { token: signFor(uid, 'Teacher'), body: { uid, bio: bioOf(601) } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /maximum is 600/);
  assert.equal(teacherRecord(uid).bio, 'Stored bio that predates the cap test.');
});

test('profile: a bio of exactly 600 chars is accepted and stored in full', async () => {
  const uid = `${RUN}profile-exact`;
  await db.insert('teachers', { uid, id: uid, name: 'Profile Teacher', status: 'verified', verified: true, yearsExperience: 5 });
  const r = await api('POST', '/api/teachers/profile', { token: signFor(uid, 'Teacher'), body: { uid, bio: bioOf(600) } });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).bio.length, 600);
});

// ── 4. Pre-cap stored bios: availability saves pass, bio saves are held ────
test('a teacher with a pre-cap 3,657-char stored bio can still save availability (no bio submitted)', async () => {
  const uid = `${RUN}legacy`;
  await db.insert('teachers', { uid, id: uid, name: 'Legacy Teacher', status: 'verified', verified: true, yearsExperience: 5, bio: bioOf(3657) });
  const r = await api('POST', '/api/teachers/profile', {
    token: signFor(uid, 'Teacher'),
    body: { uid, availability: { Monday: ['9:00 AM'] } },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).bio.length, 3657);
  assert.deepEqual(teacherRecord(uid).availability, { Monday: ['9:00 AM'] });
});

test('the same teacher submitting the over-limit bio is refused until it is shortened', async () => {
  const uid = `${RUN}legacy-edit`;
  await db.insert('teachers', { uid, id: uid, name: 'Legacy Teacher', status: 'verified', verified: true, yearsExperience: 5, bio: bioOf(3657) });
  const refused = await api('POST', '/api/teachers/profile', { token: signFor(uid, 'Teacher'), body: { uid, bio: bioOf(3657) } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error, /maximum is 600/);
  const accepted = await api('POST', '/api/teachers/profile', { token: signFor(uid, 'Teacher'), body: { uid, bio: bioOf(600) } });
  assert.equal(accepted.status, 200);
  assert.equal(teacherRecord(uid).bio.length, 600);
});

// ── 3c. Admin edits are held to the same cap ───────────────────────────────
test('admin update: a 601-char bio is refused with a clear 400; exactly 600 is stored', async () => {
  const uid = `${RUN}admin-edit`;
  await db.insert('teachers', { uid, id: uid, name: 'Admin Edit Teacher', status: 'verified', verified: true, yearsExperience: 5, bio: 'Bio before the admin edit test.' });
  const refused = await api('POST', `/api/admin/teachers/${uid}/update`, { token: ADMIN, body: { bio: bioOf(601) } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error, /maximum is 600/);
  assert.equal(teacherRecord(uid).bio, 'Bio before the admin edit test.');
  const accepted = await api('POST', `/api/admin/teachers/${uid}/update`, { token: ADMIN, body: { bio: bioOf(600) } });
  assert.equal(accepted.status, 200);
  assert.equal(teacherRecord(uid).bio.length, 600);
});

// ── 5. Client surfaces ─────────────────────────────────────────────────────
test('onboarding editor shows the x / 600 counter and blocks over-limit bios', () => {
  const src = readSrc('src/components/TeacherOnboarding.jsx');
  assert.match(src, /\{bioLength\(bio\)\} \/ \{MAX_BIO_CHARS\}/);
  assert.match(src, /if \(!isBioWithinMax\(bio\)\) \{\s*setError\(bioTooLongMessage\(bio\)\)/);
});

test('dashboard profile editor shows the x / 600 counter and blocks over-limit saves', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(src, /\{bioLength\(bio\)\} \/ \{MAX_BIO_CHARS\}/);
  assert.match(src, /if \(!isBioWithinMax\(bio\)\) \{\s*setProfileMessage\(`⚠️ \$\{bioTooLongMessage\(bio\)\}`\)/);
});

test('admin editor shows the x / 600 counter and blocks over-limit saves', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.match(src, /\{bioLength\(editForm\.bio\)\} \/ \{MAX_BIO_CHARS\}/);
  assert.match(src, /if \(!isBioWithinMax\(editForm\.bio\)\) \{\s*alert\(bioTooLongMessage\(editForm\.bio\)\)/);
});

test('the intro-video modal renders the bio excerpt, never the full bio', () => {
  const src = readSrc('src/App.jsx');
  assert.match(src, /\{bioExcerpt\(watchingTeacherVideo\.bio\)\}/);
  assert.equal(src.includes('"{watchingTeacherVideo.bio}"'), false);
});

test('the public profile keeps the full bio with line breaks preserved', () => {
  const src = readSrc('src/components/TeacherPublicProfile.jsx');
  assert.match(src, /whitespace-pre-line">\s*\{teacher\.bio\}/);
});
