// Verification Programme (Emmanuel, 5 Dec 2026): the two-grade model
// and the Tuteria-type staged application.
//   - Grade B = registration complete (the staged application).
//   - Grade A = Grade B + Academy course completion — the ONLY
//     difference. A stored tier, an admin badge or the old AI-cert
//     badge must NOT produce Grade A.
//   - The video stage is satisfied ONLY by a YouTube link in
//     introVideoYoutubeUrl; a legacy uploaded (Cloudinary) videoUrl
//     does not count.
//     [Amended 7 Dec 2026: a direct upload through the application
//     (introVideoUploadUrl + verified duration) now ALSO satisfies
//     the stage — see tests/introVideoUpload.test.js. The legacy
//     videoUrl rule above is unchanged: it carries no verified
//     duration, so it still does not count.]
//   - The public pool features ONLY complete + approved teachers who
//     have not been unfeatured.
//   - The unfeature operation flips ONLY the featured flag.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['verification', 'programme', 'test', 'key'].join('-');
process.env.JWT_SECRET = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'verification-programme-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SIGNING_KEY, { expiresIn: '1h' });

const {
  getApplicationStages,
  getApplicationProgress,
  isRegistrationComplete,
  validateYouTubeIntroUrl,
  isYouTubeVideoUrl,
  sanitizeExamBodies,
  sanitizeSubjectQualifications,
  sanitizeInterviewAnswer,
  INTERVIEW_QUESTION,
  INTRO_VIDEO_BRIEF,
  MIN_INTERVIEW_ANSWER_CHARS,
} = await import('../src/utils/teacherApplication.js');
const { getTeacherGrade, hasAcademyCertification, GRADE_EXPLAINER } = await import('../src/utils/teacherGrade.js');
const { wasLegacyFeatured, planUnfeatureAll, executeUnfeatureAll } = await import('../server/lib/unfeatureTeachers.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';

const completeTeacher = (extra = {}) => ({
  name: 'Complete Teacher',
  username: 'complete-teacher',
  whatsapp: '+2348000000000',
  languages: ['English'],
  location: 'Lagos, Nigeria',
  photoStandardMet: true,
  lessonModes: ['online'],
  cities: ['Lagos'],
  yearsExperience: 6,
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  subjects: ['Mathematics'],
  curricula: ['Nigerian (NERDC)'],
  examBodies: ['WAEC'],
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  bio: 'I am a mathematics teacher with six years of classroom experience helping students prepare for WAEC and JAMB with patience, structure and steady practice every single week.',
  rate: 500000,
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER,
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  status: 'verified',
  verified: true,
  ...extra,
});

// ── Stage derivation ────────────────────────────────────────────────────────

test('a fully-populated record completes every stage', () => {
  const stages = getApplicationStages(completeTeacher());
  assert.equal(stages.length, 7);
  assert.ok(stages.every(s => s.met), JSON.stringify(stages.filter(s => !s.met)));
  assert.equal(isRegistrationComplete(completeTeacher()), true);
  assert.equal(getApplicationProgress(completeTeacher()).percent, 100);
});

test('each stage fails on its own missing element', () => {
  const cases = [
    ['personal', { whatsapp: '' }],
    ['location', { lessonModes: [], cities: [], location: '' }],
    ['location', { cities: [] }],
    ['location', { lessonModes: ['home'], neighborhoods: [] }],
    ['qualifications', { yearsExperience: undefined }],
    ['qualifications', { qualification: '' }],
    ['qualifications', { examBodies: [] }],
    ['qualifications', { subjectQualifications: {} }],
    ['profile', { bio: 'too short' }],
    ['profile', { rate: 0 }],
    ['subjects', { subjects: [] }],
    ['subjects', { curricula: [] }],
    ['interview', { interviewAnswer: 'short' }],
    ['video', { introVideoYoutubeUrl: '' }],
  ];
  for (const [key, patch] of cases) {
    const stage = getApplicationStages(completeTeacher(patch)).find(s => s.key === key);
    assert.equal(stage.met, false, `${key} should be unmet with ${JSON.stringify(patch)}`);
    assert.equal(isRegistrationComplete(completeTeacher(patch)), false);
  }
});

test('a legacy Cloudinary videoUrl does NOT satisfy the video stage', () => {
  const t = completeTeacher({
    introVideoYoutubeUrl: '',
    videoUrl: 'https://res.cloudinary.com/demo/video/upload/intro.mp4',
  });
  assert.equal(getApplicationStages(t).find(s => s.key === 'video').met, false);
  assert.equal(isRegistrationComplete(t), false);
});

test('server-computed applicationStages booleans win over raw fields', () => {
  const slim = {
    name: 'Slim Record',
    applicationStages: { personal: true, location: true, qualifications: true, profile: true, subjects: true, interview: true, video: true },
    registrationComplete: true,
  };
  assert.equal(isRegistrationComplete(slim), true);
  assert.ok(getApplicationStages(slim).every(s => s.met));
});

// ── YouTube validation ──────────────────────────────────────────────────────

test('YouTube validator accepts watch / youtu.be / shorts / embed links', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
  ]) {
    assert.equal(isYouTubeVideoUrl(url), true, url);
    assert.equal(validateYouTubeIntroUrl(url).ok, true, url);
  }
});

test('YouTube validator rejects file-hosting pages, other hosts and files', () => {
  for (const url of [
    'https://vimeo.com/123456',
    'https://drive.google.com/file/d/abc/view',
    'https://res.cloudinary.com/demo/video/upload/intro.mp4',
    'https://example.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/channel/UCxxxxxxxx',
    'not a url',
    '',
  ]) {
    assert.equal(isYouTubeVideoUrl(url), false, url);
    assert.equal(validateYouTubeIntroUrl(url).ok, false, url);
  }
});

// ── Verbatim spec text ──────────────────────────────────────────────────────

test('the interview question and video brief are the spec texts', () => {
  assert.match(INTERVIEW_QUESTION, /Share a story or personal experience/);
  assert.match(INTRO_VIDEO_BRIEF, /within 2 minutes/);
  assert.match(INTRO_VIDEO_BRIEF, /tripod or stable support/);
  assert.ok(MIN_INTERVIEW_ANSWER_CHARS >= 100);
});

// ── Sanitizers ──────────────────────────────────────────────────────────────

test('sanitizers keep only known exam bodies and bounded text', () => {
  assert.deepEqual(sanitizeExamBodies(['WAEC', 'Hogwarts', 'JAMB', 'WAEC']), ['WAEC', 'JAMB']);
  const sq = sanitizeSubjectQualifications({ Mathematics: '  B.Ed  ', Empty: ' ' });
  assert.equal(sq.Mathematics, 'B.Ed');
  assert.equal('Empty' in sq, false);
  assert.ok(sanitizeInterviewAnswer('a'.repeat(99999)).length <= 4000);
});

// ── The two-grade model ─────────────────────────────────────────────────────

test('complete application without Academy = Grade B', () => {
  const g = getTeacherGrade(completeTeacher());
  assert.equal(g.grade, 'Grade B');
  assert.equal(g.label, 'Grade B — Verified Teacher');
  assert.equal(g.nextGrade, 'Grade A');
  assert.deepEqual(g.criteria.map(c => c.key), ['application', 'academy']);
});

test('complete application + Academy = Grade A, the only difference', () => {
  assert.equal(getTeacherGrade(completeTeacher({ academyCompleted: true })).grade, 'Grade A');
  assert.equal(getTeacherGrade(completeTeacher({ badges: ['badge-academy-grad'] })).grade, 'Grade A');
  assert.equal(hasAcademyCertification(completeTeacher({ academyCompleted: true })), true);
});

test('a stored tier or the old AI-cert badge does NOT produce Grade A', () => {
  assert.equal(getTeacherGrade(completeTeacher({ tier: 'Grade A' })).grade, 'Grade B');
  assert.equal(getTeacherGrade(completeTeacher({ badges: ['badge-ai-cert'] })).grade, 'Grade B');
  assert.equal(getTeacherGrade(completeTeacher({ isEliteVip: true })).grade, 'Grade B');
  assert.equal(hasAcademyCertification(completeTeacher({ tier: 'Grade A' })), false);
});

test('an incomplete application has NO grade', () => {
  const g = getTeacherGrade(completeTeacher({ interviewAnswer: '' }));
  assert.equal(g.grade, null);
  assert.equal(g.label, 'Application Incomplete');
  assert.equal(g.nextGrade, 'Grade B');
});

test('the public explainer has exactly the two grades', () => {
  assert.equal(GRADE_EXPLAINER.length, 2);
  assert.deepEqual(GRADE_EXPLAINER.map(e => e.grade), ['Grade A', 'Grade B']);
});

// ── Unfeature plan / execute ────────────────────────────────────────────────

test('wasLegacyFeatured matches the pre-redesign pool rule', () => {
  const base = { name: 'Some Teacher', bio: 'A bio that is comfortably over twenty-five characters.', subjects: ['Mathematics'], rate: 1000 };
  assert.equal(wasLegacyFeatured({ ...base, status: 'verified', verified: true }), true);
  assert.equal(wasLegacyFeatured({ ...base, status: 'active' }), true);
  assert.equal(wasLegacyFeatured({ ...base, status: 'pending_approval' }), false);
  assert.equal(wasLegacyFeatured({ ...base, status: 'suspended' }), false);
  assert.equal(wasLegacyFeatured({ ...base, status: 'verified', bio: 'short' }), false);
});

test('plan + execute flips ONLY the featured flag and is idempotent', async () => {
  const base = { name: 'Some Teacher', bio: 'A bio that is comfortably over twenty-five characters.', subjects: ['Mathematics'], rate: 1000 };
  const teachers = [
    { ...base, id: 't1', uid: 't1', username: 'one', status: 'verified', verified: true },
    { ...base, id: 't2', uid: 't2', username: 'two', status: 'verified', verified: true, featured: false },
    { ...base, id: 't3', uid: 't3', username: 'three', status: 'pending_approval' },
  ];
  const sessions = [
    { teacherId: 't1', status: 'Completed' },
    { teacherId: 't1', status: 'Scheduled' },
    { teacherId: 't2', status: 'Completed' },
  ];
  const wallets = [{ uid: 't1', balance: 1500, escrow: 200 }];
  const plan = planUnfeatureAll(teachers, { sessions, wallets });
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.changes[0].username, 'one');
  assert.equal(plan.changes[0].completedSessionsCount, 1);
  assert.equal(plan.changes[0].sessionsCount, 2);
  assert.equal(plan.changes[0].walletBalance, 1500);
  assert.equal(plan.changes[0].walletEscrow, 200);
  assert.equal(plan.alreadyUnfeatured.length, 1);
  assert.equal(plan.notFeatured.length, 1);

  const writes = [];
  const applied = await executeUnfeatureAll(plan, async (id, patch) => { writes.push({ id, patch }); return { id, ...patch }; });
  assert.equal(applied.length, 1);
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(writes[0].patch).sort(), ['featured', 'unfeaturedAt']);
  assert.equal(writes[0].patch.featured, false);
});

// ── Endpoint level: the featuring gate + onboard YouTube rule ───────────────

const RUN = `vp${Date.now().toString(36)}`;
const COMPLETE_UID = `${RUN}_complete`;
const LEGACY_UID = `${RUN}_legacy`;
const NEW_TEACHER_UID = `${RUN}_newteacher`;

let server;
let base;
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

  await db.insert('users', { uid: COMPLETE_UID, email: `${COMPLETE_UID}@test.local`, displayName: 'Complete Teacher', role: 'Teacher', status: 'active' });
  await db.insert('users', { uid: LEGACY_UID, email: `${LEGACY_UID}@test.local`, displayName: 'Legacy Teacher', role: 'Teacher', status: 'active' });
  await db.insert('users', { uid: NEW_TEACHER_UID, email: `${NEW_TEACHER_UID}@test.local`, displayName: 'New Teacher', role: 'Teacher', status: 'active' });

  await db.insert('teachers', completeTeacher({ id: COMPLETE_UID, uid: COMPLETE_UID, username: `${RUN}-complete` }));
  // A legacy record: approved and previously featured, but missing the
  // interview answer and the YouTube video — the gate must exclude it.
  await db.insert('teachers', completeTeacher({
    id: LEGACY_UID, uid: LEGACY_UID, username: `${RUN}-legacy`,
    interviewAnswer: '', introVideoYoutubeUrl: '',
    videoUrl: 'https://res.cloudinary.com/demo/video/upload/intro.mp4',
  }));
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('GET /api/teachers features ONLY the complete teacher', async () => {
  const res = await api('GET', '/api/teachers');
  assert.equal(res.status, 200);
  const list = Array.isArray(res.json) ? res.json : (res.json.teachers || []);
  const usernames = list.map(t => t.username);
  assert.ok(usernames.includes(`${RUN}-complete`), JSON.stringify(usernames));
  assert.ok(!usernames.includes(`${RUN}-legacy`), 'legacy incomplete teacher must not be featured');
  const complete = list.find(t => t.username === `${RUN}-complete`);
  assert.equal(complete.grade, 'Grade B');
  assert.equal(complete.registrationComplete, true);
  assert.equal(complete.interviewAnswer, undefined, 'the interview answer is private and must be stripped');
});

test('the incomplete teacher profile route 404s publicly', async () => {
  const res = await api('GET', `/api/teachers/by-username/${RUN}-legacy`);
  assert.equal(res.status, 404);
  const ok = await api('GET', `/api/teachers/by-username/${RUN}-complete`);
  assert.equal(ok.status, 200);
});

test('onboard rejects a non-YouTube intro link with 400', async () => {
  const token = tokenFor(NEW_TEACHER_UID, 'Teacher');
  const res = await api('POST', '/api/teachers/onboard', {
    token,
    body: {
      uid: NEW_TEACHER_UID,
      name: 'New Teacher',
      username: `${RUN}-new`,
      introVideoYoutubeUrl: 'https://vimeo.com/123456',
    },
  });
  assert.equal(res.status, 400);
  assert.match(res.json?.error || '', /YouTube/i);
});

test('the unfeature-all endpoint refuses unauthenticated calls', async () => {
  const res = await api('POST', '/api/admin/teachers/unfeature-all', { body: {} });
  assert.ok([401, 403].includes(res.status), `expected 401/403, got ${res.status}`);
});
