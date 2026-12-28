// Submitted-but-invisible intro video — Modesayo Okeniyi, 28 Dec 2026.
//
// A tutor submitted a Cloudinary intro video
// (https://res.cloudinary.com/dbyb4c1jq/video/upload/v1798324609/jzndxhpwflmc4aw1n4ms.mp4
// — verified live: HTTP 200, video/mp4, 84s). The system counted the
// video stage complete, yet Modesayo could not see the video in admin.
//
// Root cause: the record carries the video in three fields — the
// playable mirror `videoUrl`, the application's uploaded file
// `introVideoUploadUrl`, and its YouTube link `introVideoYoutubeUrl` —
// but admin, the public profile, the directory cards and the teacher
// dashboard all read ONLY the mirror. The mirror is not always
// written: an upload saved by application autosave (or a profile save
// that blanked the field) leaves `videoUrl` empty beside a submitted,
// playable, stage-counted video.
//
// The fix pinned here:
//   1. ONE resolver (resolveIntroVideoUrl) — mirror first, then the
//      submitted upload, then the YouTube link — used by every surface
//      that plays or gates the video.
//   2. Server read paths (public profile/directory, admin list, own
//      dashboard) derive the served `videoUrl` through the resolver,
//      so existing records heal with no migration.
//   3. Write paths never blank the mirror beside a submitted video:
//      an onboard re-submit of the stored upload mirrors it, and a
//      profile save with a blank video field keeps the resolved video.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['intro', 'video', 'visibility', 'test', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'intro-video-visibility-test-key';
delete process.env.BLOB_READ_WRITE_TOKEN;

const { resolveIntroVideoUrl, getTeacherCardCover, getPlayableVideoSource } = await import('../src/utils/avatar.js');
const { hasPlayableIntroVideo } = await import('../src/utils/teacherGrade.js');
const { getApplicationProgress } = await import('../src/utils/teacherApplication.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

// The exact submitted file Modesayo reported (28 Dec 2026).
const MODESAYO_URL = 'https://res.cloudinary.com/dbyb4c1jq/video/upload/v1798324609/jzndxhpwflmc4aw1n4ms.mp4';
const YOUTUBE_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

// ── 1. The resolver ─────────────────────────────────────────────────────────

test('resolver: a submitted Cloudinary upload with an empty mirror resolves to the upload', () => {
  const record = { videoUrl: '', introVideoUploadUrl: MODESAYO_URL, introVideoUploadDurationSeconds: 84, introVideoYoutubeUrl: '' };
  assert.equal(resolveIntroVideoUrl(record), MODESAYO_URL);
  assert.equal(hasPlayableIntroVideo(record), true, 'directory/profile video gate must open');
  assert.deepEqual(getPlayableVideoSource(resolveIntroVideoUrl(record)), { kind: 'file', src: MODESAYO_URL });
  const cover = getTeacherCardCover(record);
  assert.equal(cover.kind, 'video', 'card cover uses the submitted upload first frame');
  assert.ok(cover.src.startsWith(MODESAYO_URL));
});

test('resolver: mirror-first — a playable mirror is never displaced', () => {
  const mirror = 'https://res.cloudinary.com/eduvistar/video/upload/v2/profile.mp4';
  assert.equal(resolveIntroVideoUrl({ videoUrl: mirror, introVideoUploadUrl: MODESAYO_URL }), mirror);
  assert.equal(resolveIntroVideoUrl({ videoUrl: YOUTUBE_URL, introVideoUploadUrl: MODESAYO_URL }), YOUTUBE_URL);
});

test('resolver: an unplayable mirror falls back to the submitted video', () => {
  const pageLink = 'https://drive.google.com/file/d/1AbC_dEfGhIjKlMnOpQrStUv/view?usp=sharing';
  assert.equal(resolveIntroVideoUrl({ videoUrl: pageLink, introVideoUploadUrl: MODESAYO_URL }), MODESAYO_URL);
  assert.equal(resolveIntroVideoUrl({ videoUrl: 'blob:https://eduvistar.com/abc', introVideoYoutubeUrl: YOUTUBE_URL }), YOUTUBE_URL);
  assert.equal(resolveIntroVideoUrl({ videoUrl: '', introVideoUploadUrl: '', introVideoYoutubeUrl: YOUTUBE_URL }), YOUTUBE_URL);
});

test('resolver: no playable video anywhere resolves empty — nothing is invented', () => {
  assert.equal(resolveIntroVideoUrl({}), '');
  assert.equal(resolveIntroVideoUrl(null), '');
  assert.equal(resolveIntroVideoUrl({ videoUrl: '', introVideoUploadUrl: 'https://drive.google.com/file/d/x/view' }), '');
  assert.equal(hasPlayableIntroVideo({ videoUrl: '', introVideoUploadUrl: '' }), false);
});

// ── 2. Every playing surface uses the resolver (source pins) ────────────────

test('surfaces: admin, public profile, App modal and teacher dashboard resolve, never mirror-only', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const admin = read('../src/components/AdminDashboard.jsx');
  assert.ok(admin.includes('const selectedAppVideoUrl = resolveIntroVideoUrl(selectedApp);'), 'admin dossier resolves the selected application video');
  assert.ok(admin.includes('<TeacherVideoPlayer videoUrl={selectedAppVideoUrl}'), 'admin player plays the resolved video');
  assert.ok(admin.includes('Uploaded intro video — the file this application counts.'), 'admin labels the submitted upload truthfully');
  assert.ok(!admin.includes('<TeacherVideoPlayer videoUrl={selectedApp.videoUrl}'), 'admin no longer plays the mirror only');

  const profile = read('../src/components/TeacherPublicProfile.jsx');
  assert.ok(profile.includes('<TeacherVideoPlayer videoUrl={resolveIntroVideoUrl(teacher)}'), 'public profile plays the resolved video');

  const appSrc = read('../src/App.jsx');
  assert.ok(appSrc.includes('videoUrl={resolveIntroVideoUrl(watchingTeacherVideo)}'), 'directory video modal plays the resolved video');

  const dashboard = read('../src/components/TeacherDashboard.jsx');
  assert.ok(dashboard.includes('setVideoUrl(resolveIntroVideoUrl(data.teacher));'), 'teacher dashboard loads the submitted video as active');
});

// ── 3. Server read/write paths, end to end ──────────────────────────────────

const RUN = `ivv${Date.now().toString(36)}`;
const UID = `${RUN}_teacher`;
const ADMIN = `${RUN}_admin`;
const USERNAME = `${RUN}teach`;
const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';
const LONG_BIO = 'I am a mathematics teacher with six years of classroom experience helping students prepare for WAEC and JAMB with patience, structure and steady practice every single week.';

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
const adminToken = () => jwt.sign({ uid: ADMIN, role: 'Admin', email: `${ADMIN}@test.local` }, process.env.JWT_SECRET);
const teacherToken = () => jwt.sign({ uid: UID, role: 'Teacher', email: `${RUN}@test.local` }, process.env.JWT_SECRET);

before(async () => {
  if (serverModule.ensureDb) await serverModule.ensureDb();
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
  await db.insert('users', { uid: UID, email: `${RUN}@test.local`, displayName: 'Visibility Teacher', role: 'Teacher', status: 'active' });
  // The Modesayo record shape: complete + approved, submitted upload
  // counted, playable mirror NEVER written.
  await db.insert('teachers', {
    uid: UID,
    name: 'Visibility Teacher',
    username: USERNAME,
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
    avatar: 'https://res.cloudinary.com/eduvistar/image/upload/v1/portrait.jpg',
    introVideoYoutubeUrl: '',
    introVideoUploadUrl: MODESAYO_URL,
    introVideoUploadDurationSeconds: 84,
    videoUrl: '',
    status: 'verified',
    verified: true,
    featured: true,
  });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('server: the stage counts the upload while the stored mirror is empty (the reported state)', async () => {
  const t = db.findOne('teachers', (x) => x.uid === UID);
  assert.equal(t.videoUrl, '');
  assert.equal(getApplicationProgress(t).stages.find(s => s.key === 'video').met, true);
});

test('server: admin applications payload serves the submitted upload as the playable video', async () => {
  const res = await api('GET', '/api/admin/applications', { token: adminToken() });
  assert.equal(res.status, 200, res.text);
  const mine = (res.json || []).find((t) => t.uid === UID);
  assert.ok(mine, 'teacher present in admin list');
  assert.equal(mine.videoUrl, MODESAYO_URL, 'admin dossier player receives the submitted Cloudinary file');
  assert.equal(mine.introVideoUploadUrl, MODESAYO_URL);
});

test('server: public profile payload serves the submitted upload as the playable video', async () => {
  const res = await api('GET', `/api/teachers/by-username/${USERNAME}`);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.videoUrl, MODESAYO_URL, 'parents see the submitted intro video on the profile');
});

test('server: a profile save with a blank video field keeps the submitted video visible', async () => {
  const res = await api('POST', '/api/teachers/profile', {
    token: teacherToken(),
    body: { uid: UID, name: 'Visibility Teacher', videoUrl: '', yearsExperience: 6 },
  });
  assert.equal(res.status, 200, res.text);
  const t = db.findOne('teachers', (x) => x.uid === UID);
  assert.equal(t.videoUrl, MODESAYO_URL, 'blank field healed the mirror instead of re-blanking it');
  assert.equal(t.introVideoUploadUrl, MODESAYO_URL);
});

test('server: onboard re-submit of the stored upload mirrors it even with no client mirror value', async () => {
  // Reset to the reported state first: mirror empty again.
  const before = db.findOne('teachers', (x) => x.uid === UID);
  await db.update('teachers', before.id, { videoUrl: '' });
  const res = await api('POST', '/api/teachers/onboard', {
    token: teacherToken(),
    body: {
      uid: UID,
      name: 'Visibility Teacher',
      username: USERNAME,
      location: 'Lagos, Nigeria',
      whatsapp: '+2348000000000',
      bio: LONG_BIO,
      subjects: ['Mathematics'],
      subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
      qualification: 'B.Ed Mathematics',
      qualificationInstitution: 'University of Lagos',
      examBodies: ['WAEC'],
      curricula: ['Nigerian (NERDC)'],
      languages: ['English'],
      availability: { Monday: ['10:00 AM'] },
      lessonModes: ['online'],
      cities: ['Lagos'],
      timezone: 'Africa/Lagos',
      currency: 'NGN',
      rate: 500000,
      yearsExperience: 6,
      avatar: 'https://res.cloudinary.com/eduvistar/image/upload/v1/portrait.jpg',
      interviewAnswer: LONG_ANSWER,
      introVideoUploadUrl: MODESAYO_URL,
      // No duration (re-save of the stored pair), no videoUrl mirror.
    },
  });
  assert.equal(res.status, 200, res.text);
  const t = db.findOne('teachers', (x) => x.uid === UID);
  assert.equal(t.introVideoUploadUrl, MODESAYO_URL);
  assert.equal(t.introVideoUploadDurationSeconds, 84, 'stored duration stands');
  assert.equal(t.videoUrl, MODESAYO_URL, 'the submitted upload mirrors itself on re-submit');
});
