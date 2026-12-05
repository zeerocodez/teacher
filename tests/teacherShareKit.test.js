// Teacher Share Kit — unique public links teachers can actually advertise.
//
// Covers: the shared username rules (validation matrix incl. reserved and
// email-like names), alias bookkeeping (a rename keeps the old name
// resolving forever and nobody else can claim it), the rename path through
// POST /api/teachers/profile (auth + ownership), the public resolution
// paths (GET /teacher/:username 301 alias → canonical with canonical meta;
// GET /api/teachers/by-username/:username resolving aliases), previous
// usernames never leaking through the public serializer, the registration
// claim check respecting aliases, and the share-card composition logic
// (real data only — no ratings/counts/prices).
//
// The HTTP tests boot the real Express app against a throwaway data dir,
// following the same harness as tests/sameAccount.test.js. One harness
// duty is specific to this file: the /teacher/:username route under test
// serves the built SPA shell, so before() ensures dist/index.html exists
// (see ensureSpaTemplate) — otherwise the alias-redirect test's result
// depends on whether someone happened to build the tree first.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['share', 'kit', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'share-kit-test-key';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { validateUsername, normalizeUsername, teacherProfileUrl, USERNAME_ERRORS } =
  await import('../src/utils/teacherUsername.js');
const { findTeacherByUsername, isUsernameTaken, nextPreviousUsernames, teacherHasAlias } =
  await import('../server/lib/teacherUsernames.js');
const { buildShareCardModel, buildShareMessage, whatsappShareUrl } =
  await import('../src/utils/shareCard.js');
const { buildTeacherMeta } = await import('../server/lib/teacherMeta.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `sk${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

// GET /teacher/:username serves the SPA shell from dist/index.html and —
// by design, so a deployment without a build never serves a half-page —
// falls through to a 404 when that template cannot be read. dist/ is
// gitignored, so a fresh clone has no template: the alias-redirect test
// below then failed with "404 !== 301" in unbuilt trees and passed in
// built ones, which read as an intermittent flake across suite runs
// (both 4 Dec baseline reports hit it; every post-build run passed).
// The fix is harness isolation, not a weaker assertion: when the template
// is missing, build the real one (the same artifact production serves)
// before booting the app. CI builds before testing, so there this is a
// no-op; the assertions themselves are unchanged.
function ensureSpaTemplate() {
  const templatePath = path.join(root, 'dist', 'index.html');
  if (!fs.existsSync(templatePath)) {
    execSync('npm run build', { cwd: root, stdio: 'inherit' });
  }
  assert.ok(
    fs.existsSync(templatePath),
    'dist/index.html must exist for the /teacher/:username tests',
  );
}

let server;
let base;
const api = async (method, url, { token, body, redirect = 'follow' } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    redirect,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
};

const T1 = `${RUN}_t1`; // renames old-name → new-name
const T2 = `${RUN}_t2`; // tries to claim T1's names
const PARENT = `${RUN}_parent`;

before(async () => {
  ensureSpaTemplate();
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  // Complete staged application (5 Dec 2026 verification redesign) —
  // public resolution serves only registration-complete teachers.
  const completeApplication = {
    whatsapp: '08030000000',
    languages: ['English'],
    cities: ['Lagos'],
    lessonModes: ['online'],
    qualification: 'B.Ed',
    qualificationInstitution: 'University of Lagos',
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'I started tutoring after helping a struggling student find confidence through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
  };
  await db.insert('users', { uid: T1, email: `${RUN}_t1@test.local`, displayName: 'Funmi Ade', role: 'Teacher', status: 'active' });
  await db.insert('teachers', {
    ...completeApplication,
    uid: T1, name: 'Funmi Ade', username: `${RUN}oldname`, status: 'verified', verified: true,
    subjects: ['Mathematics', 'Physics'], subjectQualifications: { Mathematics: 'Degree in Mathematics', Physics: 'Degree in Physics' },
    location: 'Lagos, Nigeria', rate: 500000, yearsExperience: 9,
    bio: 'Experienced educator with a complete professional biography for parents to read.',
  });
  await db.insert('users', { uid: T2, email: `${RUN}_t2@test.local`, displayName: 'Other Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', {
    ...completeApplication,
    uid: T2, name: 'Other Teacher', username: `${RUN}other`, status: 'verified', verified: true,
    subjects: ['English'], subjectQualifications: { English: 'Degree in English' },
    location: 'Abuja, Nigeria', rate: 400000, yearsExperience: 9,
    bio: 'Experienced educator with a complete professional biography for parents to read.',
  });
  await db.insert('users', { uid: PARENT, email: `${RUN}_parent@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
});

after(() => { if (server) server.close(); });

// ---------- unit: validation matrix ----------
test('username validation: accepts clean names and normalises case/@', () => {
  assert.deepEqual(validateUsername('adenike'), { ok: true, username: 'adenike' });
  assert.deepEqual(validateUsername('Dorcas-English'), { ok: true, username: 'dorcas-english' });
  assert.deepEqual(validateUsername('@mukura-maths'), { ok: true, username: 'mukura-maths' });
  assert.deepEqual(validateUsername('  praise-eng  '), { ok: true, username: 'praise-eng' });
  assert.equal(normalizeUsername('@MixedCase'), 'mixedcase');
  assert.equal(teacherProfileUrl('Adenike'), 'https://eduvistar.com/teacher/adenike');
});

test('username validation: rejects email-like values with the email message', () => {
  for (const bad of ['blessing@gmail.com', 'name@yahoo.co.uk', 'a@b']) {
    const v = validateUsername(bad);
    assert.equal(v.ok, false, bad);
    assert.equal(v.error, USERNAME_ERRORS.email, bad);
  }
});

test('username validation: length, start, charset and hyphen rules', () => {
  assert.equal(validateUsername('').error, USERNAME_ERRORS.empty);
  assert.equal(validateUsername('ab').error, USERNAME_ERRORS.length);
  assert.equal(validateUsername('a'.repeat(31)).error, USERNAME_ERRORS.length);
  assert.equal(validateUsername('1abc').error, USERNAME_ERRORS.start);
  assert.equal(validateUsername('-abc').error, USERNAME_ERRORS.start);
  assert.equal(validateUsername('ab--cd').error, USERNAME_ERRORS.charset);
  assert.equal(validateUsername('abc-').error, USERNAME_ERRORS.charset);
  assert.equal(validateUsername('ab_cd').error, USERNAME_ERRORS.charset);
  assert.equal(validateUsername('ab cd').error, USERNAME_ERRORS.charset);
  assert.equal(validateUsername('ab.cd').error, USERNAME_ERRORS.charset);
});

test('username validation: reserved platform words are blocked', () => {
  for (const word of ['admin', 'api', 'teacher', 'teachers', 'login', 'logout', 'register', 'signup', 'support', 'help', 'eduvistar', 'official', 'staff', 'settings', 'dashboard']) {
    const v = validateUsername(word);
    assert.equal(v.ok, false, word);
    assert.equal(v.error, USERNAME_ERRORS.reserved, word);
  }
  // Case-insensitive: ADMIN is still admin.
  assert.equal(validateUsername('ADMIN').error, USERNAME_ERRORS.reserved);
});

// ---------- unit: alias bookkeeping ----------
test('aliases: find / taken / next-previous semantics', () => {
  const teachers = [
    { id: 'a', uid: 'a', username: 'funmi', previousUsernames: ['funmi-old', 'f-ade'] },
    { id: 'b', uid: 'b', username: 'tayo' },
  ];
  assert.equal(findTeacherByUsername(teachers, 'funmi').viaAlias, false);
  assert.equal(findTeacherByUsername(teachers, 'funmi-old').teacher.id, 'a');
  assert.equal(findTeacherByUsername(teachers, 'funmi-old').viaAlias, true);
  assert.equal(findTeacherByUsername(teachers, 'nobody').teacher, null);
  assert.equal(teacherHasAlias(teachers[0], 'f-ade'), true);
  assert.equal(teacherHasAlias(teachers[1], 'f-ade'), false);

  // Taken: current names and other teachers' aliases; own names excluded.
  assert.equal(isUsernameTaken(teachers, 'tayo', 'a'), true);
  assert.equal(isUsernameTaken(teachers, 'funmi-old', 'b'), true, "another teacher's alias is reserved");
  assert.equal(isUsernameTaken(teachers, 'funmi-old', 'a'), false, 'own alias is reusable by its owner');
  assert.equal(isUsernameTaken(teachers, 'funmi', 'a'), false, 'own current name is not taken by self');
  assert.equal(isUsernameTaken(teachers, 'brand-new', 'a'), false);

  // Rename bookkeeping: old name joins the aliases; renaming BACK removes it.
  assert.deepEqual(nextPreviousUsernames(teachers[0], 'funmi-new').sort(), ['f-ade', 'funmi', 'funmi-old']);
  assert.deepEqual(nextPreviousUsernames(teachers[0], 'funmi-old').sort(), ['f-ade', 'funmi']);
  assert.deepEqual(nextPreviousUsernames({ username: 'solo' }, 'solo-2'), ['solo']);
  assert.deepEqual(nextPreviousUsernames({}, 'first'), []);
});

// ---------- unit: share card composition ----------
test('share card model: real data only, canonical URL, honest grade', () => {
  const m = buildShareCardModel({
    name: 'Funmi Ade', username: 'FunmiAde', subjects: ['Mathematics', 'Physics', 'Chemistry', 'Biology'],
    location: 'Lagos, Nigeria', status: 'verified', verified: true, rate: 500000,
    bio: 'Experienced educator with a complete professional biography for parents to read.',
    avatar: 'data:image/svg+xml;utf8,<svg/>',
  });
  assert.equal(m.url, 'https://eduvistar.com/teacher/funmiade');
  assert.equal(m.username, 'funmiade');
  assert.deepEqual(m.subjects, ['Mathematics', 'Physics', 'Chemistry'], 'subjects capped at 3');
  assert.equal(m.hasRealPhoto, false, 'a data-URI monogram is not a photo');
  assert.equal(m.photoSrc, null);
  assert.equal(m.initials, 'FA');
  // The model carries no rating / counts / price fields at all.
  for (const k of Object.keys(m)) {
    assert.ok(!/rating|review|student|price|rate/i.test(k), `model must not carry ${k}`);
  }
  const msg = buildShareMessage({ name: 'Funmi Ade', username: 'funmiade', subjects: ['Mathematics'] });
  assert.equal(msg, "Hi, I'm Funmi, a Mathematics tutor on EduVista Africa. See my profile and book a lesson with me: https://eduvistar.com/teacher/funmiade");
  assert.ok(whatsappShareUrl({ name: 'Funmi Ade', username: 'funmiade', subjects: [] }).startsWith('https://wa.me/?text='));
});

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('share card model: a real hosted photo is used; grade label comes from getTeacherGrade', () => {
  const m = buildShareCardModel({
    name: 'Tayo Teacher', username: 'tayo', subjects: ['English'], status: 'verified', verified: true,
    avatar: 'https://res.cloudinary.com/demo/image/upload/tayo.jpg',
    bio: 'Experienced educator with a complete professional biography for parents to read.', rate: 400000,
    // Complete staged application — the grade is derived from it.
    whatsapp: '08030000000', languages: ['English'], location: 'Lagos, Nigeria', cities: ['Lagos'], lessonModes: ['online'],
    yearsExperience: 6, qualification: 'B.Ed', qualificationInstitution: 'University of Lagos',
    subjectQualifications: { English: 'Degree in English' },
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'I started tutoring after helping a struggling student find confidence through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
  });
  assert.equal(m.hasRealPhoto, true);
  assert.equal(m.photoSrc, 'https://res.cloudinary.com/demo/image/upload/tayo.jpg');
  assert.equal(m.gradeLabel, 'Grade B — Verified Teacher');
});

// ---------- HTTP: the rename flow ----------
test('rename: unauthenticated and non-owner callers are refused', async () => {
  const anon = await api('POST', '/api/teachers/profile', { body: { uid: T1, username: `${RUN}newname` } });
  assert.equal(anon.status, 401, anon.text);
  const parent = await api('POST', '/api/teachers/profile', {
    token: tokenFor(PARENT, 'Parent'),
    body: { uid: PARENT, username: `${RUN}newname` },
  });
  assert.equal(parent.status, 403, parent.text);
  const otherTeacher = await api('POST', '/api/teachers/profile', {
    token: tokenFor(T2, 'Teacher'),
    body: { uid: T1, username: `${RUN}newname` },
  });
  assert.equal(otherTeacher.status, 403, otherTeacher.text, 'a teacher cannot rename someone else');
});

test('rename: invalid and reserved names are rejected with the shared messages', async () => {
  const token = tokenFor(T1, 'Teacher');
  for (const [bad, error] of [['ab', USERNAME_ERRORS.length], ['admin', USERNAME_ERRORS.reserved], [`${RUN}bad--name`, USERNAME_ERRORS.charset]]) {
    const res = await api('POST', '/api/teachers/profile', { token, body: { uid: T1, username: bad } });
    assert.equal(res.status, 400, `${bad}: ${res.text}`);
    assert.equal(res.json.error, error, bad);
  }
  const record = db.findOne('teachers', t => t.uid === T1);
  assert.equal(record.username, `${RUN}oldname`, 'failed renames change nothing');
});

test('rename: success stores the alias; the record shows canonical + previousUsernames', async () => {
  const res = await api('POST', '/api/teachers/profile', {
    token: tokenFor(T1, 'Teacher'),
    body: { uid: T1, username: `${RUN}newname` },
  });
  assert.equal(res.status, 200, res.text);
  const record = db.findOne('teachers', t => t.uid === T1);
  assert.equal(record.username, `${RUN}newname`);
  assert.deepEqual(record.previousUsernames, [`${RUN}oldname`]);
  const user = db.findOne('users', u => u.uid === T1);
  assert.equal(user.username, `${RUN}newname`, 'users record mirrors the new username');
});

test("rename: another teacher cannot claim the new name OR the reserved alias", async () => {
  const token = tokenFor(T2, 'Teacher');
  for (const claimed of [`${RUN}newname`, `${RUN}oldname`]) {
    const res = await api('POST', '/api/teachers/profile', { token, body: { uid: T2, username: claimed } });
    assert.equal(res.status, 400, `${claimed}: ${res.text}`);
    assert.equal(res.json.error, USERNAME_ERRORS.taken, claimed);
  }
  // …but the owner can rename BACK to their own alias.
  const back = await api('POST', '/api/teachers/profile', {
    token: tokenFor(T1, 'Teacher'),
    body: { uid: T1, username: `${RUN}oldname` },
  });
  assert.equal(back.status, 200, back.text);
  const record = db.findOne('teachers', t => t.uid === T1);
  assert.equal(record.username, `${RUN}oldname`);
  assert.deepEqual(record.previousUsernames, [`${RUN}newname`], 'the just-vacated name becomes the alias');
  // Restore for the resolution tests below.
  const fwd = await api('POST', '/api/teachers/profile', {
    token: tokenFor(T1, 'Teacher'),
    body: { uid: T1, username: `${RUN}newname` },
  });
  assert.equal(fwd.status, 200, fwd.text);
});

test('rename: registration cannot claim a reserved alias either', async () => {
  const res = await api('POST', '/api/auth/register', {
    body: {
      email: `${RUN}_squatter@test.local`, displayName: 'Squat Ter', role: 'Teacher',
      password: 'password123', username: `${RUN}oldname`,
      socialLinks: { linkedin: 'https://linkedin.com/in/squatter' }, yearsExperience: 3,
    },
  });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /username is taken/i);
});

// ---------- HTTP: public resolution ----------
test('resolution: by-username API resolves the alias to the canonical teacher, without leaking aliases', async () => {
  const res = await api('GET', `/api/teachers/by-username/${RUN}oldname`);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.username, `${RUN}newname`, 'response carries the canonical username');
  assert.equal(res.json.previousUsernames, undefined, 'public responses never expose the alias list');
  const canonical = await api('GET', `/api/teachers/by-username/${RUN}newname`);
  assert.equal(canonical.status, 200);
  assert.equal(canonical.json.uid, T1);
});

test('resolution: public directory + single-teacher responses strip previousUsernames', async () => {
  const list = await api('GET', '/api/teachers');
  assert.equal(list.status, 200, list.text);
  for (const t of list.json) assert.equal(t.previousUsernames, undefined);
  const single = await api('GET', `/api/teachers/${T1}`);
  assert.equal(single.status, 200, single.text);
  assert.equal(single.json.previousUsernames, undefined);
});

test('resolution: /teacher/<alias> 301-redirects to the canonical URL; canonical serves its own meta', async () => {
  const alias = await api('GET', `/teacher/${RUN}oldname`, { redirect: 'manual' });
  assert.equal(alias.status, 301, alias.text.slice(0, 200));
  assert.equal(alias.headers.get('location'), `/teacher/${RUN}newname`);

  const page = await api('GET', `/teacher/${RUN}newname`, { redirect: 'manual' });
  assert.equal(page.status, 200, page.text.slice(0, 200));
  const meta = buildTeacherMeta(db.findOne('teachers', t => t.uid === T1));
  assert.equal(meta.url, `https://eduvistar.com/teacher/${RUN}newname`, 'meta canonical is the new username');
  assert.ok(page.text.includes(`<link rel="canonical" href="${meta.url}" />`), 'served page carries the canonical URL');
  assert.ok(page.text.includes(meta.title), 'served page carries the teacher title');
});

// ---------- source: dashboard wiring ----------
test('dashboard: share card is mounted in the profile tab and the username field previews the URL', () => {
  const dash = readRepo('src/components/TeacherDashboard.jsx');
  assert.ok(dash.includes("import TeacherShareCard from './TeacherShareCard';"));
  assert.ok(dash.includes('<TeacherShareCard teacher={teacherProfile} />'));
  assert.ok(dash.includes('eduvistar.com/teacher/{normalizeUsername(username)'), 'live URL preview under the username field');
  assert.ok(dash.includes('errData?.error'), 'server error is surfaced verbatim on save failure');
  const card = readRepo('src/components/TeacherShareCard.jsx');
  assert.ok(card.includes('navigator.clipboard.writeText'), 'copy uses the clipboard API');
  assert.ok(card.includes('document.execCommand'), 'clipboard fallback exists');
  assert.ok(card.includes('canvas.width = 1080') && card.includes('canvas.height = 1080'), 'PNG card is 1080×1080');
  assert.ok(card.includes('toBlob'), 'PNG export goes through canvas.toBlob');
  assert.ok(card.includes('Download Card (PNG)'));
});

test('share card source: no fabricated metrics are printed', () => {
  const card = readRepo('src/components/TeacherShareCard.jsx') + readRepo('src/utils/shareCard.js');
  // Property accesses / symbols that would mean a metric is being printed.
  // (The word "ratings" appears only in the honesty comments that ban it.)
  for (const banned of ['.rating', 'reviewsCount', 'studentsTaught', '★', '₦']) {
    assert.ok(!card.includes(banned), `share card must not print ${banned}`);
  }
});
