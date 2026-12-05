// Vetting Adjustment — Phase 1: playability at capture.
//
// Emmanuel approved the vetting spec's recommended package on 3 Dec 2026;
// Phase 1 fixes the intro-video SUPPLY before any standard bites:
//   - pasted video URLs are validated at capture (onboarding + teacher
//     dashboard) with the same playability test the grade helper uses —
//     a file-hosting VIEW page (Google Drive / Dropbox / Loom share link)
//     is a web page, not a video file, and is rejected in the form with
//     guidance instead of being stored to die in front of a parent;
//   - YouTube / Vimeo / direct-file links and file uploads pass as before;
//   - the onboarding video step links Recordly beside the script helper;
//   - `hasPlayableIntroVideo(teacher)` lands in teacherGrade.js as a
//     DEFINITION ONLY — no grade criterion reads it in this phase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { validateIntroVideoUrl, isPlayableIntroVideoUrl } = await import('../src/utils/avatar.js');
const { hasPlayableIntroVideo } = await import('../src/utils/teacherGrade.js');

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ── Rejected: page links and other non-playable shapes ────────────────────

test('a Google Drive view-page link is rejected, named, with upload guidance', () => {
  const v = validateIntroVideoUrl('https://drive.google.com/file/d/1AbC_dEfGhIjKlMnOpQrStUv/view?usp=sharing');
  assert.equal(v.ok, false);
  assert.equal(v.code, 'page-link');
  assert.match(v.error, /Google Drive/);
  assert.match(v.error, /Upload the video file here instead/);
  assert.equal(isPlayableIntroVideoUrl('https://drive.google.com/file/d/1AbC_dEfGhIjKlMnOpQrStUv/view?usp=sharing'), false);
});

test('a Google Drive open?id= page link is rejected too', () => {
  const v = validateIntroVideoUrl('https://drive.google.com/open?id=1AbC_dEfGhIjKlMnOpQrStUv');
  assert.equal(v.ok, false);
});

test('a Dropbox share link is rejected even when the file name ends in .mp4 (dl=0 serves a page)', () => {
  const v = validateIntroVideoUrl('https://www.dropbox.com/s/abc123def456/intro.mp4?dl=0');
  assert.equal(v.ok, false);
  assert.match(v.error, /Dropbox/);
});

test('a Dropbox link with raw=1 (serves the file itself) is accepted', () => {
  const v = validateIntroVideoUrl('https://www.dropbox.com/s/abc123def456/intro.mp4?raw=1');
  assert.equal(v.ok, true);
  assert.equal(v.kind, 'file');
});

test('a Loom share link is rejected — it is a page, and the player cannot play it', () => {
  const v = validateIntroVideoUrl('https://www.loom.com/share/abc123def4567890abc123def4567890');
  assert.equal(v.ok, false);
  assert.match(v.error, /Loom/);
});

test('a OneDrive short share link is rejected', () => {
  const v = validateIntroVideoUrl('https://1drv.ms/v/s!AbCdEfGhIjKlMnOp');
  assert.equal(v.ok, false);
  assert.match(v.error, /OneDrive/);
});

test('a generic web page that is not a video file is rejected', () => {
  const v = validateIntroVideoUrl('https://www.myschool.ng/watch/intro-video');
  assert.equal(v.ok, false);
  assert.equal(v.code, 'not-a-file');
  assert.match(v.error, /does not point directly to a video file/);
});

test('a YouTube channel page is rejected (only actual video URLs embed)', () => {
  const v = validateIntroVideoUrl('https://www.youtube.com/@SomeTeacherChannel');
  assert.equal(v.ok, false);
});

test('blob: and data: URLs are rejected, as before', () => {
  assert.equal(validateIntroVideoUrl('blob:https://eduvistar.com/abc-123').ok, false);
  assert.equal(validateIntroVideoUrl('data:video/mp4;base64,AAAA').ok, false);
});

test('empty / blank / missing values are not playable', () => {
  assert.equal(validateIntroVideoUrl('').ok, false);
  assert.equal(validateIntroVideoUrl('   ').ok, false);
  assert.equal(validateIntroVideoUrl(null).ok, false);
  assert.equal(validateIntroVideoUrl(undefined).ok, false);
  assert.equal(isPlayableIntroVideoUrl(''), false);
});

// ── Accepted: everything that genuinely plays, exactly as today ───────────

test('YouTube watch / shorts / embed / youtu.be links are accepted', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
  ]) {
    const v = validateIntroVideoUrl(url);
    assert.equal(v.ok, true, url);
    assert.equal(v.kind, 'youtube', url);
  }
});

test('Vimeo links are accepted', () => {
  const v = validateIntroVideoUrl('https://vimeo.com/123456789');
  assert.equal(v.ok, true);
  assert.equal(v.kind, 'vimeo');
});

test('direct media files are accepted (.mp4/.webm/.mov/.m4v, query strings allowed)', () => {
  for (const url of [
    'https://media.kudateacher.io/videos/intro.mp4?token=abc123',
    'https://storage.googleapis.com/bucket-x/intro.MOV',
    'https://cdn.schooltools.africa/clips/lesson.webm',
    'https://abc123.public.blob.vercel-storage.com/intro-xyz.m4v',
  ]) {
    const v = validateIntroVideoUrl(url);
    assert.equal(v.ok, true, url);
    assert.equal(v.kind, 'file', url);
  }
});

test('Cloudinary video URLs are accepted, with or without an extension', () => {
  assert.equal(validateIntroVideoUrl('https://res.cloudinary.com/eduvistar/video/upload/v1717171/intro.mp4').ok, true);
  assert.equal(validateIntroVideoUrl('https://res.cloudinary.com/eduvistar/video/upload/v1717171/intro').ok, true);
});

test('our own /uploads/ paths are accepted (server upload fallback)', () => {
  assert.equal(validateIntroVideoUrl('/uploads/intro-1717171.mp4').ok, true);
});

test('Firebase Storage video URLs are accepted (extension lives in the encoded path)', () => {
  const url = 'https://firebasestorage.googleapis.com/v0/b/edubridgez.appspot.com/o/videos%2Fintro.mp4?alt=media&token=xyz';
  assert.equal(validateIntroVideoUrl(url).ok, true);
});

test('the standard stated at capture is introduce-then-teach (Emmanuel, 3 Dec 16:47; demo standard 16:34)', async () => {
  const { VIDEO_STANDARD } = await import('../src/utils/mediaStandards.js');
  const text = VIDEO_STANDARD.checklist.join(' ');
  // 1 minute is the standard; the 45–75s window remains the tolerance.
  assert.match(text, /1 minute long \(45–75 seconds is accepted\)/);
  assert.equal(VIDEO_STANDARD.minSeconds, 45);
  assert.equal(VIDEO_STANDARD.maxSeconds, 75);
  // Introduce yourself first (name, subjects, who you teach), THEN teach.
  assert.match(text, /Introduce yourself first/);
  assert.match(text, /then teach one real concept/);
  assert.match(text, /as if to a student/);
  // The earlier demo-rather-than-introduction framing is gone.
  assert.doesNotMatch(text, /not a talking-head/);
  // Camera stability is stated explicitly.
  assert.match(text, /stable surface/);
  assert.match(text, /no shake/);
});

// ── The grade helper: definition only ──────────────────────────────────────

test('hasPlayableIntroVideo: playable links count, page links and junk do not', () => {
  assert.equal(hasPlayableIntroVideo({ videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }), true);
  assert.equal(hasPlayableIntroVideo({ videoUrl: 'https://vimeo.com/123456789' }), true);
  assert.equal(hasPlayableIntroVideo({ videoUrl: 'https://res.cloudinary.com/eduvistar/video/upload/v1/intro.mp4' }), true);
  assert.equal(hasPlayableIntroVideo({ videoUrl: 'https://drive.google.com/file/d/1AbC/view?usp=sharing' }), false);
  assert.equal(hasPlayableIntroVideo({ videoUrl: 'https://www.loom.com/share/abc123def456' }), false);
  assert.equal(hasPlayableIntroVideo({ videoUrl: 'blob:https://eduvistar.com/abc' }), false);
  assert.equal(hasPlayableIntroVideo({ videoUrl: '' }), false);
  assert.equal(hasPlayableIntroVideo({}), false);
  assert.equal(hasPlayableIntroVideo(null), false);
  assert.equal(hasPlayableIntroVideo(undefined), false);
});

test('Phase 1 boundary, re-pinned: the helper exists, and the grade has no separate video criterion', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const grade = readSrc('src/utils/teacherGrade.js');
  assert.match(grade, /export function hasPlayableIntroVideo/);
  // The grade criteria are now exactly application + academy; the
  // video requirement lives inside the application, as its YouTube
  // stage in teacherApplication.js — not as a grade criterion here.
  assert.ok(!grade.includes("key: 'video'"), 'teacherGrade must not carry a separate video criterion');
  assert.ok(grade.includes("key: 'application'"), 'teacherGrade must carry the application criterion');
  assert.ok(grade.includes("key: 'academy'"), 'teacherGrade must carry the academy criterion');
  const application = readSrc('src/utils/teacherApplication.js');
  assert.ok(application.includes('introVideoYoutubeUrl'), 'the application video stage must read the YouTube link field');
  assert.ok(application.includes('isYouTubeVideoUrl'), 'the application video stage must require a YouTube URL');
});

// ── Capture wiring (source pins) ───────────────────────────────────────────

test('onboarding validates the pasted YouTube link in-form and gates Submit', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // Onboarding now captures introVideoYoutubeUrl (a YouTube link only)
  // rather than the legacy videoUrl, and shows the spec's video brief
  // rather than the old VIDEO_STANDARD checklist / Recordly link.
  const src = readSrc('src/components/TeacherOnboarding.jsx');
  assert.match(src, /validateYouTubeIntroUrl/);
  assert.match(src, /youtubeInvalid/);
  assert.match(src, /introVideoYoutubeUrl/);
  // Submit is disabled while the pasted YouTube link cannot play.
  // Re-pinned 5 Dec 2026 (profile save feedback): the expression gains
  // `submitSaved` — after a successful save the button stays disabled
  // in its "✓ Application Saved" state during the hand-over pause.
  // Every original disabling condition is unchanged.
  assert.match(src, /disabled=\{loading \|\| submitSaved \|\| !recordLoaded \|\| !agreedToTerms \|\| youtubeInvalid \|\| interviewTooShort\}/);
  // The spec's intro-video brief stays visible at capture.
  assert.match(src, /INTRO_VIDEO_BRIEF/);
});

test('dashboard validates a NEWLY pasted link on save, and only a changed one', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(src, /validateIntroVideoUrl/);
  // Changed-value rule: a value already on the record is never re-judged,
  // so editing other fields cannot be blocked by a legacy link.
  assert.match(src, /videoUrl !== \(teacherProfile\?\.videoUrl \|\| ''\)/);
  // The old label suggested Loom, whose share links cannot play — corrected.
  assert.ok(!src.includes('Video URL (YouTube, Loom, MP4)'));
  assert.match(src, /Video URL \(YouTube, Vimeo, MP4\)/);
});

test('admin teacher editor still has no videoUrl field (no admin capture path exists to validate)', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  const form = src.match(/const \[editForm, setEditForm\] = useState\(\{([\s\S]*?)\}\)/);
  assert.ok(form, 'editForm state found');
  assert.ok(!form[1].includes('videoUrl'));
});

// ── Phase 1 follow-on (Emmanuel, 3 Dec 16:47) ─────────────────────────────
// The video structure is INTRODUCE YOURSELF FIRST, THEN TEACH — the
// declaration checkboxes at both capture points say so — and the
// unverified "40% conversion" line in the teacher dashboard is removed.

test('both declaration checkboxes state the video standard for their surface', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // Onboarding's declaration now follows the spec's YouTube brief
  // (≤2 minutes, tripod/stable, introduce yourself); the dashboard's
  // legacy video field keeps its introduce-then-teach declaration.
  const onboarding = readSrc('src/components/TeacherOnboarding.jsx');
  assert.match(onboarding, /I confirm my video follows the brief: within 2 minutes, camera on a tripod or stable support \(not hand-held\), and it introduces me/);
  const dashboard = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(dashboard, /My intro video follows the standard above \(1 minute — I introduce myself, then teach — camera steady with no shake/);
});

test('the unverified 40% conversion claim is gone from the teacher dashboard', () => {
  const dashboard = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(!dashboard.includes('increase their profile request booking conversion rates by 40%'));
  assert.ok(!dashboard.includes('conversion rates by 40%'));
});

// ── Transparent badge softening (Emmanuel, 3 Dec 17:19) ─────────────────
// The neighbour-claim scan flagged the commission card's "100% Transparent"
// badge; Emmanuel decided it reads just "Transparent" — the 15%/85% fee
// display itself is unchanged.

test('the commission card badge reads "Transparent", not "100% Transparent"', () => {
  const dashboard = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(!dashboard.includes('100% Transparent'));
  assert.ok(dashboard.includes('>Transparent</span>'));
});
