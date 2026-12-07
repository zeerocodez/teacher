// Production polish — 1 Dec 2026 probe fixes.
//
// Fix 1: the homepage Academy section listed the RETIRED six-module
// marketing curriculum (including Pricing & Positioning and Growing Your
// Student Base, removed from certification). It now carries the real
// 12-module curriculum, grouped by its four stages.
//
// Fix 2: tutor bios stored while the old global HTML-entity encoder was
// live are entity-encoded (singly and, after repeated edits, in layers:
// "students&amp;amp;amp;#x27;…"). decodeBioEntities (src/utils/bioText.js)
// repairs them on read (sanitizePublicTeacher + dashboard payload) and
// normalises them on write (profile / onboard / admin saves), while
// leaving clean bios byte-identical.
//
// Fix 3: on TutorDirectory grid cards that also carry an intro-video
// button, the old single flex row crushed the flex-1 Book Lesson button
// into a vertical "BOO/ESSO" pill. The footer is now a two-up grid plus
// a full-width video row, all labels nowrap.
//
// The HTTP tests boot the real Express app against a throwaway data dir
// (VERCEL=1), the same harness as postSignupExperience.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { decodeBioEntities } = await import('../src/utils/bioText.js');

// ── Fix 2: the decoder itself ─────────────────────────────────────────────

test('bio decode: a clean bio with apostrophes, slashes and a bare & is NOT altered', () => {
  const clean = "I'm a Mathematics/Physics teacher & mentor — I prepare students for WAEC, JAMB & Common Entrance.";
  assert.equal(decodeBioEntities(clean), clean);
  assert.equal(decodeBioEntities('Tom & Jerry, R&B and Fish & Chips Fridays'), 'Tom & Jerry, R&B and Fish & Chips Fridays');
  assert.equal(decodeBioEntities('Ratios: 5 < 6, 7 > 4 & 100% effort, always.'), 'Ratios: 5 < 6, 7 > 4 & 100% effort, always.');
});

test('bio decode: the probed single-encoded bios render as real characters', () => {
  assert.equal(decodeBioEntities('I&#x27;m Hosea, a passionate teacher.'), "I'm Hosea, a passionate teacher.");
  assert.equal(decodeBioEntities('Electrical&#x2F;Electronics and Physics tutor'), 'Electrical/Electronics and Physics tutor');
  assert.equal(decodeBioEntities('Tom &amp; Jerry themed revision classes'), 'Tom & Jerry themed revision classes');
  assert.equal(decodeBioEntities('It&#8217;s about the child&#39;s progress'), 'It’s about the child\'s progress');
});

test('bio decode: multiply-encoded bios decode fully, layer by layer', () => {
  assert.equal(decodeBioEntities('students&amp;amp;amp;#x27; results'), "students' results");
  assert.equal(decodeBioEntities('My students&amp;amp;amp;amp;amp;amp;#x27; progress'), "My students' progress");
  assert.equal(decodeBioEntities('Fish &amp;amp; Chips'), 'Fish & Chips');
});

test('bio decode: idempotent, and unknown/invalid entities are left untouched', () => {
  const corrupted = 'I&#x27;m an Electrical&#x2F;Electronics tutor &amp; mentor';
  const once = decodeBioEntities(corrupted);
  assert.equal(decodeBioEntities(once), once);
  assert.equal(decodeBioEntities('Use &madeup; tags wisely'), 'Use &madeup; tags wisely');
  assert.equal(decodeBioEntities('Bad &#xD800; entity'), 'Bad &#xD800; entity');
  assert.equal(decodeBioEntities(undefined), undefined);
  assert.equal(decodeBioEntities(null), null);
  assert.equal(decodeBioEntities(''), '');
});

// ── Fix 2: the real server — read decode + write normalisation ────────────

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'production-polish-test-secret';
process.env.DB_ENCRYPTION_KEY = 'production-polish-test-key';

const jwt = (await import('jsonwebtoken')).default;
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `pp${Date.now().toString(36)}`;
const T_CORRUPT = `${RUN}_corrupt`;
const T_WRITE = `${RUN}_write`;
const CORRUPT_BIO = 'I&#x27;m Hosea, an Electrical&#x2F;Electronics tutor. My students&amp;amp;amp;#x27; results speak for themselves.';
const DECODED_BIO = "I'm Hosea, an Electrical/Electronics tutor. My students' results speak for themselves.";

let server;
let base;
const tokenFor = (uid, role) => jwt.sign({ uid, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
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

  for (const [uid, name, bio] of [
    [T_CORRUPT, 'Hosea Corrupt', CORRUPT_BIO],
    [T_WRITE, 'Wendy Write', 'A perfectly clean original bio, long enough to list.'],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active' });
    await db.insert('teachers', {
      uid, name, status: 'verified', verified: true, rate: 500000,
      subjects: ['Physics'], curricula: ['WAEC'], bio, languages: ['English'], yearsExperience: 8,
      // Fixture completion (5 Dec 2026 verification redesign): the public
      // pool features only teachers whose staged application is complete,
      // so the seeded teachers carry every application field. The
      // subjectQualifications map covers Chemistry and Mathematics too —
      // the bio-write tests below re-save these teachers under those
      // subjects, and every claimed subject needs its qualification
      // basis for the record to stay complete (and therefore listed).
      whatsapp: '+2348000000000',
      location: 'Lagos, Nigeria', cities: ['Lagos'], lessonModes: ['online'],
      photoStandardMet: true,
      qualification: 'B.Sc Physics', qualificationInstitution: 'University of Lagos',
      subjectQualifications: {
        Physics: 'B.Sc in Physics, eight years teaching it',
        Chemistry: 'B.Sc in Physics with chemistry teaching experience',
        Mathematics: 'Eight years teaching mathematics alongside physics',
      },
      availability: { Monday: ['9:00 AM'] },
      interviewAnswer: 'A student once told me physics was only for geniuses. I rebuilt every lesson around questions she could answer first, then stretched her one step at a time. By term end she topped the class. That patience and structure is how I teach every student who believes a subject is not for them.',
      examBodies: ['WAEC'],
      introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  }
});

after(() => { if (server) server.close(); });

test('bio read: public profile + directory serve the decoded bio; storage is NOT mutated by reads', async () => {
  const profile = await api('GET', `/api/teachers/${T_CORRUPT}`);
  assert.equal(profile.status, 200, profile.text);
  assert.equal(profile.json.bio, DECODED_BIO);

  const list = await api('GET', '/api/teachers');
  assert.equal(list.status, 200, list.text);
  const entry = (list.json.teachers || list.json || []).find((t) => t.uid === T_CORRUPT);
  assert.ok(entry, 'seeded teacher appears in the public directory');
  assert.equal(entry.bio, DECODED_BIO);

  const stored = db.findOne('teachers', (t) => t.uid === T_CORRUPT);
  assert.equal(stored.bio, CORRUPT_BIO, 'read decode must not rewrite the stored record');
});

test('bio read: the teacher dashboard payload carries the decoded bio', async () => {
  const dash = await api('GET', `/api/teachers/dashboard/${T_CORRUPT}`, { token: tokenFor(T_CORRUPT, 'Teacher') });
  assert.equal(dash.status, 200, dash.text);
  assert.equal(dash.json.teacher.bio, DECODED_BIO);
});

test('bio write: saving an entity-encoded bio stores the real characters', async () => {
  const encoded = 'I&#x27;m Wendy &amp; I teach Chemistry&#x2F;Biology to WAEC candidates.';
  const save = await api('POST', '/api/teachers/profile', {
    token: tokenFor(T_WRITE, 'Teacher'),
    body: { uid: T_WRITE, name: 'Wendy Write', bio: encoded, subjects: ['Chemistry'] },
  });
  assert.equal(save.status, 200, save.text);
  const stored = db.findOne('teachers', (t) => t.uid === T_WRITE);
  assert.equal(stored.bio, "I'm Wendy & I teach Chemistry/Biology to WAEC candidates.");
});

test('bio write: a legit bio with apostrophes and slashes round-trips unchanged', async () => {
  const legit = "I'm a Maths/Physics teacher & mentor — ten years' experience, WAEC & JAMB.";
  const save = await api('POST', '/api/teachers/profile', {
    token: tokenFor(T_WRITE, 'Teacher'),
    body: { uid: T_WRITE, name: 'Wendy Write', bio: legit, subjects: ['Mathematics'] },
  });
  assert.equal(save.status, 200, save.text);
  const stored = db.findOne('teachers', (t) => t.uid === T_WRITE);
  assert.equal(stored.bio, legit);
  const profile = await api('GET', `/api/teachers/${T_WRITE}`);
  assert.equal(profile.json.bio, legit);
});

// ── Fix 1: homepage Academy section carries the real curriculum ───────────

test('academy homepage: MODULE_OVERVIEW is the real 12-module curriculum, in order, with stages', () => {
  const src = readSrc('src/components/Academy.jsx');
  const start = src.indexOf('const MODULE_OVERVIEW = [');
  assert.ok(start > -1, 'MODULE_OVERVIEW exists');
  const block = src.slice(start, src.indexOf('];', start));
  const titles = [
    'Professional Conduct & the EduVistar Standard',
    'Child Safeguarding',
    'Data Privacy & Confidentiality',
    'Lesson Preparation',
    'Time Management & Reliability',
    'Digital Tools & Virtual Classrooms',
    'Online Teaching Skills',
    'Home Tutoring Professionalism',
    'Classroom Management',
    'Student Engagement',
    'Communication with Parents',
    'Assessment & Reporting',
  ];
  let lastIndex = -1;
  for (const title of titles) {
    const idx = block.indexOf(title);
    assert.ok(idx > lastIndex, `module title present and in prerequisite order: ${title}`);
    lastIndex = idx;
  }
  assert.equal((block.match(/stage: \d/g) || []).length, 12, 'every module carries its stage');
  assert.ok(!block.includes('Pricing & Positioning'), 'retired pricing module is gone from the overview');
  assert.ok(!block.includes('Growing Your Student Base'), 'retired growth module is gone from the overview');
});

test('academy homepage: the guest grid groups modules by the four stages, with padded module numbers', () => {
  const src = readSrc('src/components/Academy.jsx');
  for (const name of ['Trust', 'Prepare', 'Deliver', 'Partner & Prove']) {
    assert.ok(src.includes(`name: "${name}"`), `stage present: ${name}`);
  }
  assert.ok(src.includes('ACADEMY_STAGES.map'), 'guest grid iterates the stages');
  assert.ok(src.includes('mod.stage === stage'), 'guest grid filters modules per stage');
  assert.ok(!src.includes('MODULE 0{'), 'no unpadded MODULE 0{id} numbering remains (10–12 would render as 010–012)');
});

// ── Fix 3: directory card footer cannot squeeze Book Lesson ───────────────

test('directory card footer: pinned price + actions block, no label squeeze', () => {
  const src = readSrc('src/components/TutorDirectory.jsx');
  const heading = src.indexOf('Card Actions Footer');
  assert.ok(heading > -1, 'card actions footer exists');
  const start = src.lastIndexOf('{/*', heading);
  // Strip JSX comments first: the footer's own comment explains the old
  // grid defect in prose, and only class structure is being pinned.
  const footer = src.slice(start, src.indexOf('LIST VIEW', start)).replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  // Updated by the card-overflow fix (3 Dec 2026): the two-up grid
  // pinned here before still clipped the labels — it forced each
  // button to half the card at EVERY width (~102px at the ~260px lg
  // card for a ~145px label, zero slack even at ~347px). The footer
  // is now a wrapping flex row whose buttons each hold a floor width
  // wide enough for the full label: two-up only where both labels
  // fit, stacked full-width below that. Render-verified in headless
  // Chromium at card widths 261/308/328/347/398px — no label spill.
  // RE-PINNED 7 Dec 2026 (teacher-card concept match, Emmanuel): the
  // card was redesigned to the AI Studio concept with uniform
  // geometry. The footer is no longer a wrapping two-button row: it
  // is a pinned block (mt-auto) — price + Book Lesson on one row,
  // View Profile + Trust Shield beneath — so price and CTA sit at
  // the same height on every card in a row, and the intro-video
  // action moved OUT of the footer to the concept's white overlay
  // pill on the photo. The defects this test guards against stay
  // guarded: no forced two-up grid, labels cannot wrap mid-word,
  // and every footer action keeps its 44px target.
  assert.ok(footer.includes('mt-auto'), 'footer is pinned to the foot of the card');
  assert.ok(!footer.includes('grid grid-cols-2'), 'the forced two-up grid that clipped the labels is gone');
  assert.ok(footer.includes('min-h-[44px]'), 'footer actions keep 44px targets');
  assert.ok(footer.includes('whitespace-nowrap'), 'action labels cannot wrap mid-word');
  assert.ok(src.includes('absolute bottom-3 left-3'), 'the intro-video action is the photo-overlay pill');
});
