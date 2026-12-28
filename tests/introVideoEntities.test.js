// Intro-video URL entity repair tests (4 Dec 2026).
//
// Emmanuel's report from the live homepage grid: tapping "View teacher's
// intro video" opened the watch modal with a dead player and only the
// teacher's bio visible — "intro video gives me text". Root cause: records
// written while the old global HTML-entity encoder was live store the
// video URL entity-encoded ("https:&#x2F;&#x2F;res.cloudinary.com&#x2F;…"),
// which is not a URL a browser can open. Three production records were
// confirmed in that state (@ifocsa, @precious-special, @aniekan-stem —
// each stored videoUrl length 121, each decoding to a Cloudinary file
// that streams 206/video once decoded).
//
// Contract under test:
//   - READ: every public payload serves the decoded URL
//     (sanitizePublicTeacher), so existing records play with no migration;
//     the admin list and the teacher's own dashboard payload decode too.
//   - WRITE: registration / profile create / profile update / onboard
//     decode a submitted videoUrl before storing it.
//   - DATA: POST /api/admin/video-url-backfill (Admin only) repairs the
//     STORED values via the shared lib — dry-run writes nothing, apply
//     writes exactly the plan, a second apply is a no-op.
//   - GATE: the card/profile play controls are gated on PLAYABILITY
//     (hasPlayableIntroVideo) — the encoded string and page links render
//     no button; the decoded Cloudinary URL does.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['intro-video-entities', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'intro-video-entities-test-key';
delete process.env.GEMINI_API_KEY;

const { planVideoUrlBackfill, executeVideoUrlBackfill } = await import('../server/lib/videoUrlBackfill.js');
const { hasPlayableIntroVideo } = await import('../src/utils/teacherGrade.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `iv${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;
const TEACHER = `${RUN}teacher`;

// The exact production shape (one encoding layer) and its decoded form.
const CLEAN_URL = 'https://res.cloudinary.com/dbyb4c1jq/video/upload/v1795512500/jwgpqtpkdrcejgdpcqfc.mp4';
const ENCODED_URL = 'https:&#x2F;&#x2F;res.cloudinary.com&#x2F;dbyb4c1jq&#x2F;video&#x2F;upload&#x2F;v1795512500&#x2F;jwgpqtpkdrcejgdpcqfc.mp4';
// A second encoding layer over the first (the repeated-save corruption).
const MULTI_ENCODED_URL = ENCODED_URL.replace(/&/g, '&amp;');
const DRIVE_URL = 'https://drive.google.com/file/d/1AbCdefGhIjKlMnOpQrStUv/view?usp=sharing';
const DRIVE_ENCODED_URL = DRIVE_URL.replace(/\//g, '&#x2F;');

// ── db.update spy ───────────────────────────────────────────────────────────
const updateCalls = [];
const realUpdate = db.update;
db.update = async (collection, id, updates) => {
  updateCalls.push({ collection, id, updates });
  return realUpdate(collection, id, updates);
};

// ── Fixtures ────────────────────────────────────────────────────────────────
const F = {
  encoded: `${RUN}_encoded`,
  multi: `${RUN}_multi`,
  clean: `${RUN}_clean`,
  none: `${RUN}_none`,
  drive: `${RUN}_drive`,
};
const fixtureUids = new Set(Object.values(F));
const BIO = 'Dedicated tutor with a long record of helping students excel in class and in external examinations.';
const fixtureTeacher = (uid, overrides = {}) => ({
  uid, id: uid,
  name: `Intro Video ${uid}`,
  username: uid.toLowerCase(),
  bio: BIO,
  subjects: ['Mathematics'],
  // Complete staged application (5 Dec 2026 verification redesign) —
  // public payloads serve only registration-complete teachers. The
  // legacy videoUrl under repair stays in `overrides`; the video
  // stage itself is satisfied by the YouTube link below.
  subjectQualifications: { Mathematics: 'Degree in Mathematics and years teaching it' },
  whatsapp: '08030000000',
  languages: ['English'],
  yearsExperience: 6,
  qualification: 'B.Sc Mathematics',
  qualificationInstitution: 'University of Lagos',
  availability: { Monday: ['9:00 AM'] },
  interviewAnswer: 'I started tutoring after helping a struggling student find confidence in mathematics through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
  examBodies: ['WAEC'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  photoStandardMet: true,
  curricula: ['Primary School Curriculum'],
  rate: 400000,
  status: 'verified',
  verified: true,
  cities: ['Lagos'],
  neighborhoods: ['Ikeja'],
  location: 'Lagos, Nigeria',
  lessonModes: ['online'],
  online: true,
  ...overrides,
});

let server;
let base;
const post = async (body, { token } = {}) => {
  const res = await fetch(`${base}/api/admin/video-url-backfill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const get = async (url) => {
  const res = await fetch(`${base}${url}`);
  return { status: res.status, json: await res.json().catch(() => null) };
};
const teacherRecord = (uid) => db.findOne('teachers', (t) => t.uid === uid);
const onlyFixtures = (entries) => (entries || []).filter((e) => fixtureUids.has(e.uid));
const fixtureUpdates = () => updateCalls.filter((c) => c.collection === 'teachers' && fixtureUids.has(c.id));

before(async () => {
  await serverModule.ensureDb();
  const fixtures = [
    fixtureTeacher(F.encoded, { videoUrl: ENCODED_URL }),
    fixtureTeacher(F.multi, { videoUrl: MULTI_ENCODED_URL }),
    fixtureTeacher(F.clean, { videoUrl: CLEAN_URL }),
    fixtureTeacher(F.none, {}),
    fixtureTeacher(F.drive, { videoUrl: DRIVE_ENCODED_URL }),
  ];
  for (const f of fixtures) await db.insert('teachers', f);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.update = realUpdate;
  if (server) await new Promise((r) => server.close(r));
});

// ── Unit: the backfill lib ──────────────────────────────────────────────────
test('lib plan: encoded URLs are planned for decode, clean ones kept, empty skipped', () => {
  const plan = planVideoUrlBackfill([
    { uid: 'a', videoUrl: ENCODED_URL },
    { uid: 'b', videoUrl: MULTI_ENCODED_URL },
    { uid: 'c', videoUrl: CLEAN_URL },
    { uid: 'd' },
    { uid: 'e', videoUrl: '' },
    { uid: 'f', videoUrl: DRIVE_ENCODED_URL },
  ]);
  const byUid = new Map(plan.changes.map((c) => [c.uid, c]));
  assert.deepEqual([...byUid.keys()].sort(), ['a', 'b', 'f']);
  assert.equal(byUid.get('a').from, ENCODED_URL);
  assert.equal(byUid.get('a').to, CLEAN_URL);
  assert.equal(byUid.get('a').playableShape, true, 'decoded Cloudinary file is playable-shaped');
  assert.equal(byUid.get('b').to, CLEAN_URL, 'multiply-encoded peels layer by layer until stable');
  assert.equal(byUid.get('f').to, DRIVE_URL);
  assert.equal(byUid.get('f').playableShape, false, 'a decoded page link is honestly reported as not playable');
  assert.deepEqual(plan.alreadyClean.map((e) => e.uid), ['c']);
  assert.deepEqual(plan.skipped.map((e) => e.uid), ['d', 'e']);
});

test('lib execute: writes exactly the planned changes', async () => {
  const plan = planVideoUrlBackfill([
    { uid: 'a', videoUrl: ENCODED_URL },
    { uid: 'c', videoUrl: CLEAN_URL },
  ]);
  const writes = [];
  const applied = await executeVideoUrlBackfill(plan, async (id, updates) => { writes.push({ id, updates }); });
  assert.equal(applied.length, 1);
  assert.deepEqual(writes, [{ id: 'a', updates: { videoUrl: CLEAN_URL } }]);
});

// ── Unit: the playability gate ──────────────────────────────────────────────
test('gate: the encoded string earns no button; its decoded form does', () => {
  assert.equal(hasPlayableIntroVideo({ videoUrl: ENCODED_URL }), false);
  assert.equal(hasPlayableIntroVideo({ videoUrl: MULTI_ENCODED_URL }), false);
  assert.equal(hasPlayableIntroVideo({ videoUrl: CLEAN_URL }), true);
  assert.equal(hasPlayableIntroVideo({ videoUrl: DRIVE_URL }), false);
  assert.equal(hasPlayableIntroVideo({ videoUrl: '' }), false);
  assert.equal(hasPlayableIntroVideo({}), false);
});

// ── Auth ────────────────────────────────────────────────────────────────────
test('endpoint: video-url-backfill rejects anonymous and non-admin callers', async () => {
  const anon = await post({ apply: false });
  assert.equal(anon.status, 401, JSON.stringify(anon.json));
  const asTeacher = await post({ apply: false }, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));
  const applyAsTeacher = await post({ apply: true }, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(applyAsTeacher.status, 403, JSON.stringify(applyAsTeacher.json));
});

// ── Serve-clean (stored value still encoded at this point) ─────────────────
test('serve: public payloads decode the stored URL on the way out', async () => {
  // Paged directory mode (slim records built from the public record).
  const paged = await get(`/api/teachers?q=${RUN}&page=1&pageSize=100`);
  assert.equal(paged.status, 200);
  const fromPaged = (paged.json.teachers || []).find((t) => t.uid === F.encoded);
  assert.ok(fromPaged, 'fixture is in the directory');
  assert.equal(fromPaged.videoUrl, CLEAN_URL);

  // Legacy list mode (full public records).
  const legacy = await get(`/api/teachers?limit=200`);
  assert.equal(legacy.status, 200);
  const fromLegacy = (legacy.json || []).find((t) => t.uid === F.encoded);
  assert.ok(fromLegacy, 'fixture is in the legacy list');
  assert.equal(fromLegacy.videoUrl, CLEAN_URL);

  // Single public profile by username.
  const profile = await get(`/api/teachers/by-username/${F.encoded.toLowerCase()}`);
  assert.equal(profile.status, 200, JSON.stringify(profile.json).slice(0, 200));
  assert.equal(profile.json.videoUrl, CLEAN_URL);

  // A clean record is served byte-identical (no double-decoding damage).
  const cleanProfile = await get(`/api/teachers/by-username/${F.clean.toLowerCase()}`);
  assert.equal(cleanProfile.status, 200);
  assert.equal(cleanProfile.json.videoUrl, CLEAN_URL);

  // The stored value is untouched by reads — repair is the backfill's job.
  assert.equal(teacherRecord(F.encoded).videoUrl, ENCODED_URL);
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
  assert.deepEqual([...byUid.keys()].sort(), [F.drive, F.encoded, F.multi].sort());
  assert.equal(byUid.get(F.encoded).from, ENCODED_URL);
  assert.equal(byUid.get(F.encoded).to, CLEAN_URL);
  assert.equal(byUid.get(F.encoded).playableShape, true);
  assert.equal(byUid.get(F.multi).to, CLEAN_URL);
  assert.equal(byUid.get(F.drive).playableShape, false);

  assert.deepEqual(onlyFixtures(res.json.alreadyClean).map((e) => e.uid), [F.clean]);
  assert.deepEqual(onlyFixtures(res.json.skipped).map((e) => e.uid), [F.none]);

  assert.equal(fixtureUpdates().length, 0, 'dry-run performs zero writes');
  assert.equal(teacherRecord(F.encoded).videoUrl, ENCODED_URL, 'stored value unchanged after dry-run');
});

// ── Apply ───────────────────────────────────────────────────────────────────
test('apply: repairs the stored values; a second apply is a no-op', async () => {
  updateCalls.length = 0;
  const res = await post({ apply: true }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.equal(res.json.apply, true);
  assert.ok(res.json.updated >= 3, 'at least the three encoded fixtures were updated');

  assert.equal(teacherRecord(F.encoded).videoUrl, CLEAN_URL);
  assert.equal(teacherRecord(F.multi).videoUrl, CLEAN_URL);
  assert.equal(teacherRecord(F.drive).videoUrl, DRIVE_URL);
  assert.equal(teacherRecord(F.clean).videoUrl, CLEAN_URL);
  assert.equal(fixtureUpdates().filter((c) => c.id === F.clean).length, 0, 'clean records are never rewritten');

  const again = await post({ apply: true }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(again.status, 200);
  const dryAfter = await post({ apply: false }, { token: tokenFor(ADMIN, 'Admin') });
  assert.deepEqual(onlyFixtures(dryAfter.json.changes), [], 'nothing left to repair after apply');
  assert.deepEqual(onlyFixtures(dryAfter.json.alreadyClean).map((e) => e.uid).sort(),
    [F.clean, F.drive, F.encoded, F.multi].sort(),
    'repaired records now read as clean (the Drive URL is clean text — still unplayable, still no button)');
});

// ── Source pins: write paths + payload paths carry the repair ───────────────
// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('source pins: every videoUrl write and payload path decodes', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/server.js'), 'utf8');
  assert.ok(src.includes('function decodeVideoUrl'), 'the decode helper exists');
  assert.ok(src.includes('result.videoUrl = decodeVideoUrl(result.videoUrl)'), 'public payload decodes on read');
  assert.ok(src.includes('videoUrl: videoUrl ? decodeVideoUrl(sanitizeText(videoUrl)) : ""'), 'registration stores decoded');
  // Profile create/update and onboard now mirror a submitted YouTube
  // link into videoUrl (decoded) and otherwise store the submitted
  // videoUrl decoded — the decode still guards every write path.
  assert.ok(src.includes("videoUrl: profileYouTubeUrl ? decodeVideoUrl(profileYouTubeUrl) : (videoUrl !== undefined ? decodeVideoUrl(videoUrl) : '')"), 'profile create stores decoded');
  // Amended 28 Dec 2026 (Modesayo submitted-but-invisible upload):
  // profile update / onboard / admin payload now resolve across the
  // mirror and the submitted application video, so a blank field can
  // never hide a submitted upload. Every branch still decodes.
  assert.ok(src.includes('videoUrl: profileYouTubeUrl ? decodeVideoUrl(profileYouTubeUrl) : (videoUrl ? decodeVideoUrl(videoUrl) : resolveIntroVideoUrl(teacher))'), 'profile update stores decoded / resolved');
  // Amended 7 Dec 2026 (intro-video upload alternative): onboard's
  // mirror gained a first branch — a NEW application upload wins and
  // is decoded like every other branch; the decode discipline this
  // pin guards is unchanged.
  assert.ok(src.includes('videoUrl: uploadIsNew ? decodeVideoUrl(resolvedUploadUrl) : (submittedYouTubeUrl ? decodeVideoUrl(submittedYouTubeUrl) : (videoUrl ? decodeVideoUrl(videoUrl) : resolveIntroVideoUrl('), 'onboard stores decoded / resolved');
  assert.ok(src.includes('videoUrl: resolveIntroVideoUrl({'), 'admin payload resolves (decoded inputs) on read');
  assert.ok(src.includes('introVideoUploadUrl: decodeVideoUrl(t.introVideoUploadUrl)'), 'admin payload decodes the submitted upload on read');
  assert.ok(src.includes("app.post('/api/admin/video-url-backfill'"), 'the backfill endpoint exists');
});

test('source pins: card and profile play controls are gated on playability', () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  assert.ok(read('src/components/Marketplace.jsx').includes('hasPlayableIntroVideo(teacher)'));
  assert.ok(read('src/components/TeacherPublicProfile.jsx').includes('hasPlayableIntroVideo(teacher)'));
  assert.ok(read('src/components/TutorDirectory.jsx').includes('hasPlayableIntroVideo(tutor)'));
});
