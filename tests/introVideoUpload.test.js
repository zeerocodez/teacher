// Direct intro-video upload — the equal alternative (Emmanuel, 7 Dec 2026).
//
// Until today the application's video stage counted ONLY a YouTube
// link in `introVideoYoutubeUrl`; an uploaded file never counted,
// which left teachers without a YouTube presence stuck on the stage
// (several relisted teachers hold only legacy Cloudinary uploads).
// Emmanuel reversed the YouTube-only arm: a video file uploaded
// THROUGH the application counts on equal terms, under the same
// 2-minute cap.
//
// What these tests pin:
//   1. The derivation counts the upload source — the hosted file URL
//      (`introVideoUploadUrl`) together with its capture-measured
//      duration (`introVideoUploadDurationSeconds`) — and ONLY that
//      pair: no duration, an over-cap duration, a page link or a
//      YouTube URL sitting in the upload field never satisfies it.
//   2. A LEGACY upload (a Cloudinary file in `videoUrl`, the pre-5-Dec
//      flow) still does NOT count: no duration was ever measured or
//      stored for it, and unverifiable must not silently pass.
//   3. The YouTube path is unregressed.
//   4. The capture validators + sanitizer the form and the server
//      share.
//   5. The prefill/payload pair contract (form wins, blank keeps the
//      persisted pair, the videoUrl mirror preference order).
//   6. The onboard endpoint end to end: a new upload is validated as
//      a pair and stored; an invalid pair is refused at capture; a
//      re-save of the stored URL keeps its stored duration.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['intro', 'video', 'upload', 'test', 'key'].join('-');
process.env[['JWT', 'SECRET'].join('_')] = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'intro-video-upload-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const {
  getApplicationProgress,
  isRegistrationComplete,
  hasValidIntroVideoUpload,
  validateIntroVideoUpload,
  validateIntroVideoDuration,
  sanitizeIntroVideoUploadDuration,
  MAX_INTRO_VIDEO_SECONDS,
} = await import('../src/utils/teacherApplication.js');
const { onboardingStateFromTeacher, buildOnboardPayload } = await import('../src/utils/onboardingPrefill.js');

const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';
const LONG_BIO = 'I am a mathematics teacher with six years of classroom experience helping students prepare for WAEC and JAMB with patience, structure and steady practice every single week.';
const UPLOAD_URL = 'https://res.cloudinary.com/eduvistar/video/upload/v1733/intro-adaeze.mp4';
const YOUTUBE_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

// A complete application under the 5 Dec model (fixture shape mirrors
// tests/applicationEntryPoint.test.js), complete via the UPLOAD: no
// YouTube link at all.
const completeViaUpload = (extra = {}) => ({
  name: 'Upload Teacher',
  username: 'upload-teacher',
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
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  bio: LONG_BIO,
  rate: 500000,
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER,
  examBodies: ['WAEC'],
  curricula: ['Nigerian (NERDC)'],
  introVideoYoutubeUrl: '',
  introVideoUploadUrl: UPLOAD_URL,
  introVideoUploadDurationSeconds: 90,
  ...extra,
});

const videoStage = (t) => getApplicationProgress(t).stages.find(s => s.key === 'video');

// ── 1. The derivation counts the upload source ──────────────────────────────

test('derivation: a verified upload completes the video stage — and the application', () => {
  const t = completeViaUpload();
  assert.equal(videoStage(t).met, true);
  assert.equal(videoStage(t).label, 'Intro video');
  assert.equal(isRegistrationComplete(t), true);
  assert.equal(hasValidIntroVideoUpload(t), true);
});

test('derivation: the 2-minute cap applies to uploads identically — 120s counts, 121s does not', () => {
  assert.equal(videoStage(completeViaUpload({ introVideoUploadDurationSeconds: 120 })).met, true);
  assert.equal(videoStage(completeViaUpload({ introVideoUploadDurationSeconds: 119.5 })).met, true);
  assert.equal(videoStage(completeViaUpload({ introVideoUploadDurationSeconds: 121 })).met, false);
  assert.equal(videoStage(completeViaUpload({ introVideoUploadDurationSeconds: 600 })).met, false);
});

test('derivation: an upload with NO verified duration never counts', () => {
  for (const d of [undefined, null, NaN, 0, -30, 'ninety', Infinity]) {
    const t = completeViaUpload({ introVideoUploadDurationSeconds: d });
    assert.equal(videoStage(t).met, false, `duration ${String(d)} must not satisfy the stage`);
    assert.equal(hasValidIntroVideoUpload(t), false);
  }
});

test('derivation: the upload field must hold a playable video FILE — links and pages do not count', () => {
  const cases = [
    YOUTUBE_URL, // a YouTube link is not an upload (it belongs in the link field)
    'https://vimeo.com/123456',
    'https://drive.google.com/file/d/abc123/view', // a page, not a file
    'blob:https://eduvistar.com/abc',
    'data:video/mp4;base64,xx',
    'https://res.cloudinary.com/demo/image/upload/photo.jpg', // not a video delivery URL
  ];
  for (const url of cases) {
    const t = completeViaUpload({ introVideoUploadUrl: url });
    assert.equal(videoStage(t).met, false, `${url} must not satisfy the stage via the upload field`);
  }
});

test('derivation: hosted file URLs count — Cloudinary delivery and our own /uploads/', () => {
  assert.equal(videoStage(completeViaUpload({ introVideoUploadUrl: '/uploads/1733_intro.mp4' })).met, true);
  assert.equal(videoStage(completeViaUpload({ introVideoUploadUrl: 'https://cdn.teachmedia.net/intro.webm' })).met, true);
  assert.equal(videoStage(completeViaUpload({ introVideoUploadUrl: 'https://res.cloudinary.com/eduvistar/video/upload/intro' })).met, true);
});

// ── 2. Legacy uploads still do not count ────────────────────────────────────

test('derivation: a LEGACY upload in videoUrl (no stored duration) still does not count', () => {
  const t = completeViaUpload({
    introVideoUploadUrl: '',
    introVideoUploadDurationSeconds: null,
    videoUrl: 'https://res.cloudinary.com/eduvistar/video/upload/v1600/legacy-intro.mp4',
  });
  assert.equal(videoStage(t).met, false);
  assert.equal(isRegistrationComplete(t), false);
});

// ── 3. The YouTube path is unregressed ──────────────────────────────────────

test('derivation: the YouTube link still completes the stage on its own', () => {
  const t = completeViaUpload({
    introVideoYoutubeUrl: YOUTUBE_URL,
    introVideoUploadUrl: '',
    introVideoUploadDurationSeconds: null,
  });
  assert.equal(videoStage(t).met, true);
  assert.equal(isRegistrationComplete(t), true);
});

test('derivation: either source rescues the other — bad link + good upload, good link + bad upload', () => {
  const badLinkGoodUpload = completeViaUpload({ introVideoYoutubeUrl: 'https://example.com/not-a-video' });
  assert.equal(videoStage(badLinkGoodUpload).met, true);
  const goodLinkBadUpload = completeViaUpload({
    introVideoYoutubeUrl: YOUTUBE_URL,
    introVideoUploadDurationSeconds: 999,
  });
  assert.equal(videoStage(goodLinkBadUpload).met, true);
});

// ── 4. Capture validators + sanitizer ───────────────────────────────────────

test('validators: validateIntroVideoUpload accepts a file + in-cap duration, refuses the rest', () => {
  assert.deepEqual(validateIntroVideoUpload(UPLOAD_URL, 90), { ok: true });
  assert.equal(validateIntroVideoUpload('', 90).code, 'empty');
  assert.equal(validateIntroVideoUpload(YOUTUBE_URL, 90).code, 'not-a-file');
  assert.equal(validateIntroVideoUpload(UPLOAD_URL, undefined).code, 'duration');
  const over = validateIntroVideoUpload(UPLOAD_URL, 121);
  assert.equal(over.ok, false);
  assert.match(over.error, /within 2 minutes/);
  const unverifiable = validateIntroVideoUpload(UPLOAD_URL, NaN);
  assert.equal(unverifiable.ok, false);
  assert.match(unverifiable.error, /could not verify the length/i);
});

test('validators: validateIntroVideoDuration + the sanitizer share one rule', () => {
  assert.equal(MAX_INTRO_VIDEO_SECONDS, 120);
  assert.deepEqual(validateIntroVideoDuration(45), { ok: true });
  assert.equal(validateIntroVideoDuration(Infinity).ok, false);
  assert.equal(sanitizeIntroVideoUploadDuration(90), 90);
  assert.equal(sanitizeIntroVideoUploadDuration('90'), 90);
  assert.equal(sanitizeIntroVideoUploadDuration(120), 120);
  assert.equal(sanitizeIntroVideoUploadDuration(120.5), null);
  assert.equal(sanitizeIntroVideoUploadDuration(0), null);
  assert.equal(sanitizeIntroVideoUploadDuration(-1), null);
  assert.equal(sanitizeIntroVideoUploadDuration(NaN), null);
  assert.equal(sanitizeIntroVideoUploadDuration(undefined), null);
  assert.equal(sanitizeIntroVideoUploadDuration('abc'), null);
});

// ── 5. Prefill / payload pair contract ──────────────────────────────────────

test('prefill: the record’s upload pair is carried into the form state', () => {
  const s = onboardingStateFromTeacher(completeViaUpload(), null);
  assert.equal(s.introVideoUploadUrl, UPLOAD_URL);
  assert.equal(s.introVideoUploadDurationSeconds, 90);
  const bare = onboardingStateFromTeacher({ name: 'New Teacher' }, null);
  assert.equal(bare.introVideoUploadUrl, '');
  assert.equal(bare.introVideoUploadDurationSeconds, null);
});

test('payload: the form pair wins, a blank form keeps the persisted pair, the mirror follows', () => {
  const persisted = completeViaUpload();
  // Form carries a NEW upload → it wins, and videoUrl mirrors it.
  const fresh = buildOnboardPayload({
    uid: 'u1', introVideoYoutubeUrl: '', introVideoUploadUrl: 'https://res.cloudinary.com/eduvistar/video/upload/v2/new.mp4', introVideoUploadDurationSeconds: 61,
  }, persisted);
  assert.equal(fresh.introVideoUploadUrl, 'https://res.cloudinary.com/eduvistar/video/upload/v2/new.mp4');
  assert.equal(fresh.introVideoUploadDurationSeconds, 61);
  assert.equal(fresh.videoUrl, 'https://res.cloudinary.com/eduvistar/video/upload/v2/new.mp4');
  // Blank form → the persisted pair survives whole, and the mirror
  // follows the persisted upload.
  const blank = buildOnboardPayload({ uid: 'u1', introVideoYoutubeUrl: '', introVideoUploadUrl: '', introVideoUploadDurationSeconds: null }, persisted);
  assert.equal(blank.introVideoUploadUrl, UPLOAD_URL);
  assert.equal(blank.introVideoUploadDurationSeconds, 90);
  assert.equal(blank.videoUrl, UPLOAD_URL);
  // A form YouTube link still wins the mirror, as before.
  const linked = buildOnboardPayload({ uid: 'u1', introVideoYoutubeUrl: YOUTUBE_URL, introVideoUploadUrl: '', introVideoUploadDurationSeconds: null }, persisted);
  assert.equal(linked.videoUrl, YOUTUBE_URL);
});

// ── 6. The onboard endpoint, end to end ─────────────────────────────────────

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `iv${Date.now().toString(36)}`;
const EMAIL = `${RUN}teacher@example.com`;
const USERNAME = `${RUN}teacher`;
const PASS_PHRASE = 'Str0ngPass!';

let server;
let base;
let uid;
let token;

const api = async (method, url, { auth, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
};

// A body that satisfies every stage (mirrors the complete fixture),
// with the video supplied per-test.
const onboardBody = (videoFields) => ({
  uid,
  name: 'Upload Endpoint Teacher',
  username: USERNAME,
  location: 'Lagos, Nigeria',
  whatsapp: '+2348012345678',
  bio: LONG_BIO,
  subjects: ['Mathematics'],
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  examBodies: ['WAEC'],
  curricula: ['Nigerian (NERDC)'],
  languages: ['English'],
  availability: { Monday: ['9:00 AM'] },
  lessonModes: ['online'],
  cities: ['Lagos'],
  timezone: 'Africa/Lagos',
  currency: 'NGN',
  rate: 500000,
  yearsExperience: 6,
  avatar: 'https://res.cloudinary.com/eduvistar/image/upload/v1/portrait.jpg',
  interviewAnswer: LONG_ANSWER,
  ...videoFields,
});

const storedTeacher = async () => db.findOne('teachers', (x) => x.uid === uid);

before(async () => {
  await new Promise((resolve) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  const reg = await api('POST', '/api/auth/register', {
    body: {
      email: EMAIL,
      password: PASS_PHRASE,
      displayName: 'Upload Endpoint Teacher',
      role: 'Teacher',
      country: 'Nigeria',
      username: USERNAME,
      socialLinks: { linkedin: 'https://www.linkedin.com/in/uploadtest' },
      yearsExperience: 6,
    },
  });
  assert.equal(reg.status, 200, reg.text);
  uid = reg.json.uid;
  token = reg.json.token;
  assert.ok(uid && token);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('endpoint: a NEW upload is stored as a pair, mirrors into videoUrl, and completes the application', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    auth: token,
    body: onboardBody({ introVideoUploadUrl: UPLOAD_URL, introVideoUploadDurationSeconds: 95 }),
  });
  assert.equal(res.status, 200, res.text);
  const t = await storedTeacher();
  assert.equal(t.introVideoUploadUrl, UPLOAD_URL);
  assert.equal(t.introVideoUploadDurationSeconds, 95);
  assert.equal(t.videoUrl, UPLOAD_URL, 'the profile video mirrors the uploaded application video');
  assert.equal(isRegistrationComplete(t), true, 'the stored record derives complete with the upload as its only video');
});

test('endpoint: an over-cap upload is refused at capture and nothing is stored', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    auth: token,
    body: onboardBody({ introVideoUploadUrl: 'https://res.cloudinary.com/eduvistar/video/upload/v9/long.mp4', introVideoUploadDurationSeconds: 121 }),
  });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /within 2 minutes/);
  const t = await storedTeacher();
  assert.equal(t.introVideoUploadUrl, UPLOAD_URL, 'the earlier valid upload stands');
  assert.equal(t.introVideoUploadDurationSeconds, 95);
});

test('endpoint: an upload with NO duration is refused — unverifiable is not a pass', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    auth: token,
    body: onboardBody({ introVideoUploadUrl: 'https://res.cloudinary.com/eduvistar/video/upload/v9/nodur.mp4' }),
  });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /could not verify the length/i);
  const t = await storedTeacher();
  assert.equal(t.introVideoUploadUrl, UPLOAD_URL);
});

test('endpoint: a YouTube URL in the UPLOAD field is refused (it belongs in the link field)', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    auth: token,
    body: onboardBody({ introVideoUploadUrl: YOUTUBE_URL, introVideoUploadDurationSeconds: 60 }),
  });
  assert.equal(res.status, 400, res.text);
  const t = await storedTeacher();
  assert.equal(t.introVideoUploadUrl, UPLOAD_URL);
});

test('endpoint: re-submitting the STORED upload URL keeps its stored duration (no re-judgement)', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    auth: token,
    body: onboardBody({ introVideoUploadUrl: UPLOAD_URL }),
  });
  assert.equal(res.status, 200, res.text);
  const t = await storedTeacher();
  assert.equal(t.introVideoUploadUrl, UPLOAD_URL);
  assert.equal(t.introVideoUploadDurationSeconds, 95, 'the stored duration stands');
});

test('endpoint: the YouTube link path is unregressed — it stores and mirrors as before', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    auth: token,
    body: onboardBody({ introVideoYoutubeUrl: YOUTUBE_URL }),
  });
  assert.equal(res.status, 200, res.text);
  const t = await storedTeacher();
  assert.equal(t.introVideoYoutubeUrl, YOUTUBE_URL);
  assert.equal(t.videoUrl, YOUTUBE_URL);
  assert.equal(isRegistrationComplete(t), true);
});
