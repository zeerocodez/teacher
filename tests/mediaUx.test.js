// Teacher media UX (feat/teacher-media-ux).
// Emmanuel supplied two things for the teacher photo/video upload
// experience:
//   1. An exact INTRO VIDEO SCRIPT (what to say in the ~1-minute video),
//      shown wherever the video standard is shown, framed by the vetting
//      promise — phrased as the platform standard, never as a claim that a
//      Provisional teacher is already "verified".
//   2. A PHOTO CONFIRMATION step copied from a competitor's photo editor:
//      circular crop preview + zoom/rotate, heading "Confirm that this is
//      your best photo:", three required checks gating the Upload button,
//      Cancel saves nothing. It is an ADDED step — the 800×800 / file-type
//      validation still runs first, on the original file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const {
  INTRO_VIDEO_SCRIPT,
  PHOTO_CONFIRM,
  emptyPhotoChecks,
  allPhotoChecksConfirmed,
  photoZoomMax,
  checkPhotoDimensions,
} = await import('../src/utils/mediaStandards.js');

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// AuthModal was on this list while sign-up collected media. Documents
// and the intro video moved to AFTER sign-up (TeacherOnboarding), so
// the sign-up wizard no longer handles media at all — its media
// assertions are retired with the flow (see signupDataPersistence).
const GUIDANCE_COMPONENTS = [
  'src/components/TeacherOnboarding.jsx',
  'src/components/TeacherDashboard.jsx',
];

// ---------- (a) intro video script content ----------

test('script: four steps in Emmanuel\'s structure', () => {
  assert.equal(INTRO_VIDEO_SCRIPT.steps.length, 4);
  const [intro, experience, unique, close] = INTRO_VIDEO_SCRIPT.steps;
  assert.match(intro.title, /Introduce yourself/);
  assert.match(intro.detail, /first name/i);
  assert.match(intro.detail, /no surname/i);
  assert.match(intro.detail, /what you teach/i);
  assert.match(experience.title, /experience/i);
  assert.match(experience.detail, /years of experience/i);
  assert.match(experience.detail, /expertise/i);
  assert.match(experience.detail, /achievements/i);
  assert.match(unique.title, /unique/i);
  assert.match(close.title, /invitation/i);
  assert.match(close.detail, /trial lesson/i);
});

test('script: framed by the vetting standard, honestly worded', () => {
  assert.match(INTRO_VIDEO_SCRIPT.promise, /vetting/i);
  // The promise must not claim every teacher "is verified" — Provisional
  // teachers are not (teacherGrade.js: Freemium is NEVER labelled verified).
  assert.doesNotMatch(INTRO_VIDEO_SCRIPT.promise, /you are (now )?verified/i);
  assert.doesNotMatch(INTRO_VIDEO_SCRIPT.promise, /all teachers are verified/i);
});

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('script: guidance rendered at every video-standard location', () => {
  // TeacherDashboard still shows the legacy video standard + script
  // guidance for its dashboard video upload.
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(dash.includes('VIDEO_STANDARD.checklist'), 'TeacherDashboard still shows the video standard');
  assert.ok(dash.includes("from './IntroVideoScript'"), 'TeacherDashboard imports IntroVideoScript');
  assert.ok(dash.includes('<IntroVideoScript'), 'TeacherDashboard renders the intro script guidance');
  // TeacherOnboarding no longer shows the old introduce-then-teach /
  // Recordly script guidance: its intro-video step is the YouTube-link
  // field carrying the verbatim INTRO_VIDEO_BRIEF (≤2 minutes, tripod).
  const onboarding = readSrc('src/components/TeacherOnboarding.jsx');
  assert.ok(onboarding.includes('INTRO_VIDEO_BRIEF'), 'TeacherOnboarding shows the new intro-video brief');
  assert.ok(onboarding.includes("from '../utils/teacherApplication'"), 'TeacherOnboarding imports the brief from teacherApplication');
  assert.ok(onboarding.includes('{INTRO_VIDEO_BRIEF}'), 'TeacherOnboarding renders the brief verbatim');
  assert.ok(onboarding.includes('introVideoYoutubeUrl'), 'TeacherOnboarding carries the YouTube-link field');
  assert.ok(!onboarding.includes('IntroVideoScript'), 'TeacherOnboarding must not render the old script guidance');
  assert.ok(!onboarding.includes('VIDEO_STANDARD.checklist'), 'TeacherOnboarding must not show the old video standard');
  const script = readSrc('src/components/IntroVideoScript.jsx');
  assert.ok(script.includes('INTRO_VIDEO_SCRIPT.steps'));
  assert.ok(script.includes('INTRO_VIDEO_SCRIPT.promise'));
});

// ---------- (b) photo confirmation gating ----------

test('photo confirm: the three checks are Emmanuel\'s exact questions', () => {
  assert.deepEqual(PHOTO_CONFIRM.checks, [
    'Do you look friendly and professional?',
    'Is your face visible and not cropped?',
    'Will this photo make clients hire you?',
  ]);
  assert.equal(PHOTO_CONFIRM.heading, 'Confirm that this is your best photo:');
  assert.equal(PHOTO_CONFIRM.helper, "If you're unsure, re-upload a better photo.");
});

test('photo confirm: Upload stays disabled until ALL three checks are ticked', () => {
  assert.equal(allPhotoChecksConfirmed(emptyPhotoChecks()), false);
  assert.equal(allPhotoChecksConfirmed([true, false, false]), false);
  assert.equal(allPhotoChecksConfirmed([true, true, false]), false);
  assert.equal(allPhotoChecksConfirmed([false, true, true]), false);
  assert.equal(allPhotoChecksConfirmed([true, true, true]), true);
  // Malformed state can never enable upload.
  assert.equal(allPhotoChecksConfirmed([true, true]), false);
  assert.equal(allPhotoChecksConfirmed([true, true, true, true]), false);
  assert.equal(allPhotoChecksConfirmed(null), false);
  assert.equal(allPhotoChecksConfirmed(undefined), false);
});

test('photo confirm: modal wires the gate, the preview and Cancel', () => {
  const modal = readSrc('src/components/PhotoConfirmModal.jsx');
  assert.ok(modal.includes('PHOTO_CONFIRM.heading'), 'modal shows the confirm heading');
  assert.ok(modal.includes('PHOTO_CONFIRM.checks'), 'modal renders the three checks');
  assert.ok(modal.includes('PHOTO_CONFIRM.helper'), 'modal shows the re-upload helper line');
  assert.ok(modal.includes('allPhotoChecksConfirmed(checks)'), 'modal derives readiness from the helper');
  assert.ok(modal.includes('disabled={!ready}'), 'Upload button disabled until ready');
  assert.ok(modal.includes('rounded-full overflow-hidden'), 'circular crop preview');
  assert.ok(modal.includes('type="range"'), 'zoom slider present');
  assert.ok(modal.includes('setRotation'), 'rotate controls present');
  assert.ok(modal.includes('onClick={onCancel}'), 'Cancel returns via onCancel without saving');
  assert.ok(modal.includes('onConfirm({ zoom, rotation })'), 'Confirm hands the edit to the parent upload');
});

test('photo confirm: every teacher photo upload point opens the modal before uploading', () => {
  for (const rel of GUIDANCE_COMPONENTS) {
    const src = readSrc(rel);
    assert.ok(src.includes("from './PhotoConfirmModal'"), `${rel} imports PhotoConfirmModal`);
    assert.ok(src.includes('<PhotoConfirmModal'), `${rel} renders PhotoConfirmModal`);
    assert.ok(src.includes('setPendingPhoto'), `${rel} holds the picked photo for confirmation`);
    assert.ok(src.includes('applyPhotoEdit'), `${rel} applies the confirmed edit before upload`);
  }
  assert.ok(readSrc('src/components/TeacherOnboarding.jsx').includes('onConfirm={confirmPhotoUpload}'));
  assert.ok(readSrc('src/components/TeacherDashboard.jsx').includes('onConfirm={confirmAvatarUpload}'));
});

// ---------- (c) existing validation still enforced ----------

test('photo standard: 800x800 minimum unchanged', () => {
  assert.equal(checkPhotoDimensions(800, 800).ok, true);
  assert.equal(checkPhotoDimensions(1200, 900).ok, true);
  assert.equal(checkPhotoDimensions(799, 800).ok, false);
  assert.equal(checkPhotoDimensions(800, 799).ok, false);
  assert.equal(checkPhotoDimensions(480, 480).ok, false);
});

test('photo confirm: validation runs BEFORE the confirmation opens', () => {
  for (const rel of GUIDANCE_COMPONENTS) {
    const src = readSrc(rel);
    const validateAt = src.indexOf('checkPhotoDimensions');
    const pendingAt = src.indexOf('setPendingPhoto({');
    assert.ok(validateAt !== -1 && pendingAt !== -1, `${rel} validates and defers to confirmation`);
    assert.ok(validateAt < pendingAt, `${rel}: dimension check precedes the confirmation step`);
  }
});

test('photo confirm: zoom can never crop below the 800x800 standard', () => {
  assert.equal(photoZoomMax(800, 800), 1);
  assert.equal(photoZoomMax(1600, 1600), 2);
  assert.equal(photoZoomMax(1600, 1200), 1.5);
  assert.equal(photoZoomMax(2400, 900), 1.1);
  assert.equal(photoZoomMax(0, 0), 1);
  assert.equal(photoZoomMax(undefined, undefined), 1);
});

test('photo confirm: edited crop is re-validated before upload in every flow', () => {
  for (const rel of GUIDANCE_COMPONENTS) {
    const src = readSrc(rel);
    const editAt = src.indexOf('applyPhotoEdit(');
    const recheckAt = src.indexOf('checkPhotoDimensions', editAt);
    assert.ok(editAt !== -1 && recheckAt !== -1, `${rel} edits, then re-checks`);
    assert.ok(editAt < recheckAt, `${rel}: order is edit -> re-validate`);
    const uploadAt = src.indexOf('uploadFileHosted', editAt);
    assert.ok(uploadAt !== -1 && recheckAt < uploadAt, `${rel}: order is edit -> re-validate -> upload`);
  }
});
