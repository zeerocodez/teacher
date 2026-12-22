// ── EduVistar Teacher Application — the Tuteria-type verification ───────────
// (Emmanuel, 5 Dec 2026 — VERIFICATION_PROCESS_SPEC.md. This module
// SUPERSEDES the 3 Dec vetting package and the old grade ladder's
// document criteria.)
//
// The verification IS the application: a staged set of QUESTIONS plus an
// intro video, exactly like Tuteria's tutor application. There is NO
// document vetting anywhere in this model — documents can be faked, so
// ID / degree / CV uploads retired from the flow (documents already
// stored stay in admin records, unshown, and count for nothing here).
//
// Completion is DERIVED from the stored stage data on the teacher
// record — never a client-set flag — so the server, the directory gate
// and the teacher's own progress view all read the same truth.
// No endpoint accepts a client-supplied completeness claim, so this
// derivation IS the server-side enforcement: a crafted save can store
// raw fields, but it cannot make an incomplete record count complete.
//
// EVERY field the application collects is required (Emmanuel, 5 Dec
// 2026: "make all the fields required at application — so no field
// gets skipped"): a stage reads complete only when every field its
// step collects is present. The approved exceptions are the social /
// professional profile links (optional — validated for format when
// given) and the fields whose optionality is their meaning: the USD
// international rate (blank = the ₦ rate applies to everyone), the
// per-class declaration, the recording-tool preference, the classroom
// link (collected at booking-confirmation time, not an application
// field) and the payout bank account (payouts stay paused until one
// is on file; it is collected and verified separately).
//
//   Stage 1  Personal information · Tutoring location · Your
//            qualifications · Tutoring profile · Add your subjects
//   Stage 2  Interview: the written story answer + the intro video,
//            submitted as a YouTube link pasted into the field we
//            provide (Emmanuel's brief, verbatim in the spec §2) —
//            OR, since Emmanuel's 7 Dec 2026 reversal of the
//            YouTube-only arm, as a directly uploaded video file,
//            an equal alternative under the same 2-minute cap.
//   Stage 3  The Academy course option — NOT a completion stage: it is
//            what turns a complete Grade B application into Grade A
//            (see teacherGrade.js). Grade B is fully bookable without it.
//
// An intro video uploaded THROUGH the application (stored in
// `introVideoUploadUrl` with its capture-measured duration in
// `introVideoUploadDurationSeconds`) satisfies the video stage on
// equal terms with the YouTube link (Emmanuel, 7 Dec 2026). A LEGACY
// uploaded video (Cloudinary file in `videoUrl` from the pre-5-Dec
// flow) still does NOT satisfy it: no duration was ever measured or
// stored for those files, and an upload whose length cannot be
// verified against the 2-minute cap must not silently pass — the
// teacher re-submits it through the application (or links YouTube)
// and it counts from that verified capture.
//
// INPUT CONTRACT: the stage derivation reads the raw record fields.
// Public/slim records strip private fields (the interview answer text,
// WhatsApp), so the server computes the stage booleans from the full
// record and attaches them as `applicationStages` (plus
// `registrationComplete`); when that object is present it is the stage
// truth and the raw fields are not consulted. One implementation, two
// input shapes — the grade a parent sees on a card is the grade the
// server derived from the full record.

import { isBioValid, isBioWithinMax } from './bioRule.js';
import { applicationYearsExperience } from './yearsExperience.js';
import { hasDeclaredAvailability } from './availability.js';
import { getPlayableVideoSource, isRealTeacherAvatar, validateIntroVideoUrl } from './avatar.js';

// ── YouTube link validation ─────────────────────────────────────────────────
// The video stage accepts exactly one thing: a real YouTube link the
// platform player can embed (watch / embed / shorts / live / youtu.be).
// Anything else — a Vimeo link, a direct file, a file-hosting page — is
// refused at capture with guidance, the same capture-time strictness
// validateIntroVideoUrl applies to the legacy field.
export function parseYouTubeVideoId(url) {
  if (typeof url !== 'string') return null;
  const clean = url.trim();
  if (!clean || clean.startsWith('blob:') || clean.startsWith('data:')) return null;
  const m = clean.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
  return m ? m[1] : null;
}

export function isYouTubeVideoUrl(url) {
  if (!parseYouTubeVideoId(url)) return false;
  const src = getPlayableVideoSource(url);
  return Boolean(src && src.kind === 'youtube');
}

export function validateYouTubeIntroUrl(url) {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!value) {
    return { ok: false, code: 'empty', error: 'Paste the YouTube link to your intro video — record the video, upload it to YouTube, then paste the link here.' };
  }
  if (!isYouTubeVideoUrl(value)) {
    return { ok: false, code: 'not-youtube', error: 'That link is not a playable YouTube video link. Upload your intro video to YouTube and paste the video link (youtube.com/watch?v=… or youtu.be/…) here.' };
  }
  return { ok: true };
}

// ── Direct-upload validation (Emmanuel, 7 Dec 2026) ─────────────────────────
// The equal alternative to the YouTube link: the teacher uploads the
// video FILE through the application. Two facts are captured at that
// moment and stored on the record — the hosted file URL
// (`introVideoUploadUrl`) and the file's measured duration in seconds
// (`introVideoUploadDurationSeconds`, probed from the file's own
// metadata in the teacher's browser before upload). The same
// 2-minute cap the brief sets for the video applies to uploads
// identically. A duration that was never measured (absent, NaN, zero)
// can never satisfy the stage: unverifiable is not a pass.
export const MAX_INTRO_VIDEO_SECONDS = 120;

// The ONLY shape a stored upload duration may take: a finite number
// of seconds, > 0 and within the cap. Returns the number or null.
export function sanitizeIntroVideoUploadDuration(value) {
  const n = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_INTRO_VIDEO_SECONDS) return null;
  return n;
}

// The duration half of the upload rule, on its own: the form runs it
// on the selected file's probed length BEFORE uploading, and the
// server runs it again on the submitted pair. A length that cannot
// be read (NaN / Infinity from an unreadable file) fails — unverified
// is never a pass.
export function validateIntroVideoDuration(durationSeconds) {
  if (sanitizeIntroVideoUploadDuration(durationSeconds) !== null) return { ok: true };
  const measured = typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0;
  return {
    ok: false,
    code: 'duration',
    error: measured
      ? `That video is ${Math.round(durationSeconds)} seconds long — the intro video must be within 2 minutes. Trim it and upload again.`
      : 'We could not verify the length of that video, so it cannot be accepted — the intro video must be within 2 minutes. Try a different file, or paste a YouTube link instead.',
  };
}

// Capture-time verdict for a submitted upload, mirroring
// validateYouTubeIntroUrl: the URL must positively resolve to a
// playable video FILE (the shared capture test in avatar.js — a
// YouTube/Vimeo page link is not an upload) and the measured duration
// must be present and within the cap.
export function validateIntroVideoUpload(url, durationSeconds) {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!value) {
    return { ok: false, code: 'empty', error: 'Upload your intro video file, or paste a YouTube link instead.' };
  }
  const playable = validateIntroVideoUrl(value);
  if (!playable.ok || playable.kind !== 'file') {
    return { ok: false, code: 'not-a-file', error: 'That is not a playable uploaded video file. Upload the video file itself (MP4, WebM or MOV), or paste a YouTube link instead.' };
  }
  return validateIntroVideoDuration(durationSeconds);
}

// Does this record carry an application upload that satisfies the
// video stage? Reads ONLY the dedicated upload fields — a legacy
// `videoUrl` file is not consulted (no verified duration exists for
// it; see the header note).
export function hasValidIntroVideoUpload(teacher) {
  const t = teacher || {};
  return validateIntroVideoUpload(t.introVideoUploadUrl, t.introVideoUploadDurationSeconds).ok;
}

// ── The interview question + video brief (spec §2, verbatim) ────────────────
export const INTERVIEW_QUESTION = 'Share a story or personal experience that has influenced your perspective to tutoring. How would you use this experience to inspire and educate a student who is struggling to find interest in the subjects you teach?';

export const INTRO_VIDEO_BRIEF = 'Create a short video introducing yourself. Tell us your name, years of experience, where you are from, what makes you unique, and how you will use your knowledge and experience to create an extraordinary learning experience for your students. Recording Guidelines: Keep your video within 2 minutes. Place your camera on a tripod or stable support; do not hold your phone while recording. Be natural, confident, and let your personality shine!';

// A real story answer is substantive prose, not a sentence fragment.
// The floor is deliberately modest — it exists so an empty or token
// answer cannot complete the stage, not to judge the answer's quality.
export const MIN_INTERVIEW_ANSWER_CHARS = 100;

// Five tutor questions (Emmanuel, 16 Dec 2026). Q3 wording: Emmanuel
// wrote "greatest I realized potentials" — rendered as unrealized
// potential, flagged to him in the ship report.
export const TUTOR_QUESTIONS = [
  { key: 'misconception', question: 'What is the greatest misconception people have about you?' },
  { key: 'greatestGift', question: 'What is the greatest gift you have ever given to someone or collected from someone?' },
  { key: 'unrealizedPotential', question: 'What is your greatest unrealized potential?' },
  { key: 'naturalSkills', question: 'What unique skills do you have that come naturally to you?' },
  { key: 'whyJoin', question: 'What have you learned about us that makes you want to join this amazing team?' },
];
export const MIN_TUTOR_QUESTION_ANSWER_CHARS = 20;
export const MAX_TUTOR_QUESTION_ANSWER_CHARS = 2000;
// Records created before this date predate the questions: their
// interview stage is met by the story answer alone, so no complete
// teacher loses Grade B / public display overnight. Existing
// incomplete teachers are prompted in onboarding to answer all five
// before submitting; new records must answer to complete the stage.
export const TUTOR_QUESTIONS_REQUIRED_FROM = '2026-12-16T00:00:00.000Z';
export function sanitizeTutorQuestionAnswers(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const { key } of TUTOR_QUESTIONS) {
    if (typeof value[key] === 'string') out[key] = value[key].trim().slice(0, MAX_TUTOR_QUESTION_ANSWER_CHARS);
  }
  return out;
}
export function tutorQuestionAnswersComplete(value) {
  const a = sanitizeTutorQuestionAnswers(value) || {};
  return TUTOR_QUESTIONS.every(({ key }) => (a[key] || '').length >= MIN_TUTOR_QUESTION_ANSWER_CHARS);
}
export function tutorQuestionsRequired(teacher) {
  const created = teacher?.createdAt ? new Date(teacher.createdAt).getTime() : NaN;
  // No createdAt = legacy record predating the field: grandfathered.
  // New applicants always carry a signup createdAt, and the
  // onboarding form additionally requires all five answers at submit.
  if (!Number.isFinite(created)) return false;
  return created >= new Date(TUTOR_QUESTIONS_REQUIRED_FROM).getTime();
}
export const MAX_INTERVIEW_ANSWER_CHARS = 4000;

// Exam bodies a teacher can declare preparation for (spec §2 Stage 1.3).
// NABTEB appended 8 Dec 2026 (catalogue expansion, Emmanuel: "expand
// our skill and subject catalogues") — the sanitizer below derives from
// this list, so this one edit is the whole change.
export const EXAM_BODIES = [
  'WAEC', 'NECO', 'JAMB', 'Common Entrance', 'BECE', 'IGCSE', 'IB',
  'SAT', 'IELTS', 'TOEFL', '11+', 'Cambridge Checkpoint', 'NABTEB',
];

// Languages offered in the application (the record's own list wins —
// a language already on a record renders even if unlisted here).
export const APPLICATION_LANGUAGES = [
  'English', 'Yoruba', 'Igbo', 'Hausa', 'Nigerian Pidgin', 'French',
  'Spanish', 'Arabic', 'German', 'Mandarin', 'Portuguese', 'Italian',
];

// ── Field sanitizers (the server stores ONLY what these return) ─────────────
const cleanStr = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function sanitizeExamBodies(value) {
  if (!Array.isArray(value)) return null;
  const known = new Set(EXAM_BODIES);
  return [...new Set(value.filter(v => known.has(v)))];
}

export function sanitizeSubjectQualifications(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [subject, basis] of Object.entries(value)) {
    const cleanSubject = cleanStr(subject, 80);
    const cleanBasis = cleanStr(basis, 200);
    if (cleanSubject && cleanBasis) out[cleanSubject] = cleanBasis;
    if (Object.keys(out).length >= 60) break;
  }
  return out;
}

export function sanitizeInterviewAnswer(value) {
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, MAX_INTERVIEW_ANSWER_CHARS);
}

export function sanitizeQualificationText(value) {
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, 160);
}

// ── Stage derivation ────────────────────────────────────────────────────────
function hasText(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function photoOk(t) {
  if (t?.photoStandardMet === true) return true;
  return isRealTeacherAvatar(t?.avatar || t?.photoURL || t?.photo);
}

function deriveStages(t) {
  const subjects = Array.isArray(t?.subjects) ? t.subjects : [];
  const qualifications = (t?.subjectQualifications && typeof t.subjectQualifications === 'object' && !Array.isArray(t.subjectQualifications))
    ? t.subjectQualifications
    : {};
  const everySubjectQualified = subjects.length > 0
    ? subjects.every(s => hasText(qualifications[s]))
    : false;
  const years = applicationYearsExperience(t || {});
  const cities = Array.isArray(t?.cities) ? t.cities : [];
  const neighborhoods = Array.isArray(t?.neighborhoods) ? t.neighborhoods : [];
  const examBodies = Array.isArray(t?.examBodies) ? t.examBodies : [];
  const curricula = Array.isArray(t?.curricula) ? t.curricula : [];
  const languages = Array.isArray(t?.languages) ? t.languages : [];

  return [
    {
      key: 'personal',
      label: 'Personal information',
      minutes: 2,
      met: Boolean(
        hasText(t?.name) && String(t.name).trim().length >= 3 &&
        hasText(t?.whatsapp || t?.phone) &&
        languages.length > 0 &&
        (hasText(t?.location) || cities.length > 0) &&
        photoOk(t || {})
      ),
      detail: 'Name, WhatsApp number, where you are based, languages and a clear profile photo.',
    },
    {
      key: 'location',
      label: 'Tutoring location',
      minutes: 1,
      // Cities are the field this step collects: a bare location
      // string no longer ticks the stage on its own (the onboarding
      // save used to derive cities from it, which let the step read
      // complete without the teacher ever declaring where they
      // cover). Neighbourhoods are required exactly when home
      // lessons are offered — they are the home-lesson field; an
      // online-only teacher has none to declare.
      // Quick win (22 Dec 2026): cities are optional for online-only
      // teachers; home lessons still need cities + neighbourhoods.
      met: Boolean(
        Array.isArray(t?.lessonModes) && t.lessonModes.length > 0 &&
        (!t.lessonModes.includes('home') || (cities.length > 0 && neighborhoods.length > 0))
      ),
      detail: 'How you teach — online, home lessons, or both. Cities and neighbourhoods are only needed for home lessons.',
    },
    {
      key: 'qualifications',
      label: 'Your qualifications',
      minutes: 3,
      met: Boolean(
        years !== null &&
        hasText(t?.qualification) &&
        hasText(t?.qualificationInstitution) &&
        everySubjectQualified
      ),
      detail: 'Years of experience, your highest qualification and its institution, and how you are qualified for each subject you teach. Exam bodies are optional.',
    },
    {
      key: 'profile',
      label: 'Tutoring profile',
      minutes: 2,
      met: Boolean(
        isBioValid(t?.bio) && isBioWithinMax(t?.bio) &&
        Number(t?.rate) > 0 &&
        hasDeclaredAvailability(t || {})
      ),
      detail: 'Your bio, hourly rate and availability. Availability may be added after approval, but is required before you are listed for booking.',
    },
    {
      key: 'subjects',
      label: 'Add your subjects',
      minutes: 3,
      met: subjects.length > 0 && curricula.length > 0, // curricula deferrable in application, required before listing
      detail: 'The subjects you teach and curricula. Curricula may be added after approval, but are required before you are listed.',
    },
    {
      key: 'interview',
      label: 'Interview answer',
      minutes: 2,
      // Five tutor questions are enforced at onboarding submit
      // (form + server) for every new submission; derivation stays
      // story-based so existing complete teachers never lose Grade B.
      met: typeof t?.interviewAnswer === 'string' && t.interviewAnswer.trim().length >= MIN_INTERVIEW_ANSWER_CHARS,
      detail: 'Your written answer to the interview question.',
    },
    {
      key: 'video',
      label: 'Intro video',
      minutes: 1,
      met: isYouTubeVideoUrl(t?.introVideoYoutubeUrl) || hasValidIntroVideoUpload(t),
      detail: 'Your intro video, up to 2 minutes — a YouTube link, or the video file uploaded through the application.',
    },
  ];
}

// The stage list for any record shape: a server-computed
// `applicationStages` booleans object (public/slim records) wins over
// raw-field derivation, per the input contract above.
export function getApplicationStages(teacher) {
  const t = teacher || {};
  const derived = deriveStages(t);
  const precomputed = (t.applicationStages && typeof t.applicationStages === 'object' && !Array.isArray(t.applicationStages))
    ? t.applicationStages
    : null;
  if (!precomputed) return derived;
  return derived.map(s => ({ ...s, met: precomputed[s.key] === true }));
}

export function isRegistrationComplete(teacher) {
  if (!teacher) return false;
  if (typeof teacher.registrationComplete === 'boolean' && teacher.applicationStages) {
    return teacher.registrationComplete;
  }
  return getApplicationStages(teacher).every(s => s.met);
}

export function getApplicationProgress(teacher) {
  const stages = getApplicationStages(teacher);
  const completedCount = stages.filter(s => s.met).length;
  return {
    stages,
    completedCount,
    totalCount: stages.length,
    percent: Math.round((completedCount / stages.length) * 100),
    complete: completedCount === stages.length,
    missing: stages.filter(s => !s.met),
  };
}

// The booleans object the server attaches to public records (see the
// input contract): stage key → met. Computed from the FULL record.
export function applicationStageBooleans(teacher) {
  return Object.fromEntries(deriveStages(teacher || {}).map(s => [s.key, s.met]));
}
