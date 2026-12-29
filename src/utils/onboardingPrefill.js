// TeacherOnboarding prefill + submit-payload construction.
//
// Why this exists: TeacherOnboarding used to initialise only the
// display name and avatar from the signed-in USER record, so a teacher
// who had just come through the sign-up wizard was asked for their
// username, WhatsApp, socials, rate and everything else a second time —
// even though registration had already saved it all on the TEACHER
// record. Worse, POST /api/teachers/onboard overwrites most fields
// with whatever the form sends (blank in → blank stored), so a blank
// form was not just annoying, it was destructive.
//
// The two functions here are the contract that fixes both halves:
//   - onboardingStateFromTeacher(record) maps a persisted teacher
//     record onto the form's initial state, field by field, so nothing
//     already saved is ever asked for again;
//   - buildOnboardPayload(form, persisted) builds the onboard request
//     body, falling back to the persisted record for any field the
//     form still holds blank — empty form state can never clobber a
//     saved value. Fields the wizard itself validates as required
//     (name, bio, subjects, availability, rate) are always the form's
//     own; the fallback covers the fields onboarding would otherwise
//     silently blank: username, WhatsApp, socials, location, classroom
//     details and the document/video URLs.

import { normalizeSocialUrl } from './socialLinks.js';
import { normalizeYearsExperience, applicationYearsExperience } from './yearsExperience.js';
import { sanitizeGradeLevels } from './homeLevels.js';

export const ONBOARDING_WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function emptyAvailability() {
  return Object.fromEntries(ONBOARDING_WEEK_DAYS.map(day => [day, []]));
}

const str = (v) => (typeof v === 'string' ? v : '');

// A form value wins when it is a non-blank string; otherwise the
// persisted value (when itself non-blank) survives.
function keepStr(formValue, persistedValue) {
  if (str(formValue).trim()) return formValue;
  if (str(persistedValue).trim()) return persistedValue;
  return formValue;
}

// The continuity-draft overlay rule (Emmanuel, 4 Dec 2026 — "all
// prefilled records disappear"): a draft field wins over the value
// already on screen ONLY when it carries something. A draft is saved
// continuously from the form state, so a wizard that was merely OPENED
// (record fetch slow or failed, teacher closed it) leaves a draft full
// of blanks and defaults; when that draft is later applied over a
// freshly loaded record, blank draft fields must not erase the
// record's real values. This is keepStr's rule, stated for the draft:
// non-blank draft wins, blank draft falls back. The same applies to
// arrays: only a non-empty draft array is an edit.
export function draftStrValue(draftValue, fallback) {
  return typeof draftValue === 'string' && draftValue.trim() ? draftValue : fallback;
}

export function draftArrValue(draftValue, fallback) {
  return Array.isArray(draftValue) && draftValue.length > 0 ? draftValue : fallback;
}

function socialFormFrom(links) {
  const l = links && typeof links === 'object' ? links : {};
  return {
    instagram: str(l.instagram),
    x: str(l.x),
    facebook: str(l.facebook),
    tiktok: str(l.tiktok),
    youtube: str(l.youtube),
  };
}

export function hasAnySlot(availability) {
  if (!availability || typeof availability !== 'object') return false;
  return Object.values(availability).some(slots => Array.isArray(slots) && slots.length > 0);
}

// Map a persisted teacher record to TeacherOnboarding's initial form
// state. `currentUser` (the auth record) is only a fallback for the
// name/avatar — the teacher record is the source of truth.
export function onboardingStateFromTeacher(teacher, currentUser) {
  const t = teacher || {};
  const links = t.socialLinks && typeof t.socialLinks === 'object' ? t.socialLinks : {};
  const availability = emptyAvailability();
  if (t.availability && typeof t.availability === 'object') {
    for (const day of ONBOARDING_WEEK_DAYS) {
      if (Array.isArray(t.availability[day])) availability[day] = [...t.availability[day]];
    }
  }
  // Years of experience, prefilled from the teacher's own record —
  // the canonical value when present, else a parseable legacy stated
  // value (experienceYears / experience) — so the teacher confirms
  // what is already saved instead of retyping it. Blank when the
  // record carries nothing usable: the field is required in the
  // wizard, so a blank here means "declare it now", never a guess.
  const statedYears = applicationYearsExperience(t);
  return {
    name: str(t.name) || str(currentUser?.displayName),
    username: str(t.username),
    location: str(t.location) || 'Lagos, Nigeria',
    whatsapp: str(t.whatsapp),
    linkedin: str(t.linkedin) || str(links.linkedin),
    socialLinks: socialFormFrom(links),
    bio: str(t.bio),
    avatar: str(t.avatar) || str(currentUser?.avatar),
    subjects: Array.isArray(t.subjects) ? [...t.subjects] : [],
    curricula: Array.isArray(t.curricula) ? [...t.curricula] : [],
    // Per-class declaration: prefilled sanitized, so the wizard only
    // ever holds known class ids even if a legacy record carries
    // junk; absent/junk-only records start with no declaration.
    gradeLevels: sanitizeGradeLevels(t.gradeLevels) ?? [],
    currency: str(t.currency) || 'NGN',
    lessonModes: Array.isArray(t.lessonModes) && t.lessonModes.length > 0 ? [...t.lessonModes] : ['online'],
    timezone: str(t.timezone) || 'Africa/Lagos',
    classroomLink: str(t.classroomLink),
    recordingTool: str(t.recordingTool),
    // The record stores minor units (kobo); the form works in major.
    rate: Number(t.rate) > 0 ? Math.round(Number(t.rate) / 100) : 4000,
    // Dual pricing: the optional USD international rate — record in
    // cents, form in dollars; blank when unset (it is never defaulted).
    rateUsd: Number(t.rateUsd) > 0 ? String(Math.round(Number(t.rateUsd)) / 100) : '',
    yearsExperience: statedYears !== null ? String(statedYears) : '',
    availability,
    videoUrl: str(t.videoUrl),
    govIdUrl: str(t.govIdUrl),
    degreeUrl: str(t.degreeUrl),
    cvUrl: str(t.cvUrl),
    videoStandardMet: t.videoStandardMet === true,
    // The application fields (5 Dec 2026 verification model): carried
    // in from the record exactly like everything else — a teacher
    // re-registering confirms what we hold instead of retyping it.
    // The two NEW elements (interview answer, YouTube link) prefill
    // too when a previous save stored them; blank means "not yet
    // done", and the stages stay incomplete until they are real.
    languages: Array.isArray(t.languages) && t.languages.length > 0 ? [...t.languages] : ['English'],
    cities: Array.isArray(t.cities) ? [...t.cities] : [],
    neighborhoods: Array.isArray(t.neighborhoods) ? [...t.neighborhoods] : [],
    qualification: str(t.qualification),
    qualificationInstitution: str(t.qualificationInstitution),
    subjectQualifications: (t.subjectQualifications && typeof t.subjectQualifications === 'object' && !Array.isArray(t.subjectQualifications)) ? { ...t.subjectQualifications } : {},
    examBodies: Array.isArray(t.examBodies) ? [...t.examBodies] : [],
    interviewAnswer: str(t.interviewAnswer),
    tutorQuestionAnswers: (t.tutorQuestionAnswers && typeof t.tutorQuestionAnswers === 'object' && !Array.isArray(t.tutorQuestionAnswers)) ? { ...t.tutorQuestionAnswers } : {},
    createdAt: str(t.createdAt),
    introVideoYoutubeUrl: str(t.introVideoYoutubeUrl),
    // The direct-upload alternative (7 Dec 2026): the hosted file URL
    // and its capture-measured duration, prefilled like the link so a
    // teacher who already uploaded is never asked to do it again.
    introVideoUploadUrl: str(t.introVideoUploadUrl),
    introVideoUploadDurationSeconds: (typeof t.introVideoUploadDurationSeconds === 'number' && Number.isFinite(t.introVideoUploadDurationSeconds))
      ? t.introVideoUploadDurationSeconds
      : null,
    academyCompleted: t.academyCompleted === true,
  };
}

// Build the POST /api/teachers/onboard body from the form state, with
// persisted-record fallbacks so a blank field can never erase a saved
// one. `form.rate` is in MAJOR units; the endpoint stores minor units.
export function buildOnboardPayload(form, persisted) {
  const f = form || {};
  const p = persisted || {};
  const pLinks = p.socialLinks && typeof p.socialLinks === 'object' ? p.socialLinks : {};

  // Social links fall back PER FIELD, like everything else here: a
  // network the form left blank keeps its saved URL instead of being
  // erased by the submit.
  // Social URLs are stored canonical (shared normaliser): scheme-less
  // input typed in the form ("linkedin.com/in/name") is stored as the
  // full https:// URL; already-canonical persisted values pass through
  // unchanged, so prefill → submit round-trips byte-identically.
  const linkedin = normalizeSocialUrl(keepStr(f.linkedin, p.linkedin || pLinks.linkedin));
  const fLinks = f.socialLinks && typeof f.socialLinks === 'object' ? f.socialLinks : {};
  const socialLinks = {
    instagram: normalizeSocialUrl(keepStr(fLinks.instagram, pLinks.instagram)),
    x: normalizeSocialUrl(keepStr(fLinks.x, pLinks.x)),
    facebook: normalizeSocialUrl(keepStr(fLinks.facebook, pLinks.facebook)),
    tiktok: normalizeSocialUrl(keepStr(fLinks.tiktok, pLinks.tiktok)),
    youtube: normalizeSocialUrl(keepStr(fLinks.youtube, pLinks.youtube)),
    ...(linkedin ? { linkedin } : {}),
  };

  const availability = hasAnySlot(f.availability) || !hasAnySlot(p.availability)
    ? f.availability
    : p.availability;

  return {
    uid: f.uid,
    agreedToTerms: f.agreedToTerms === true,
    name: f.name,
    username: keepStr(f.username, p.username),
    location: keepStr(f.location, p.location),
    whatsapp: keepStr(f.whatsapp, p.whatsapp),
    linkedin,
    socialLinks,
    videoStandardMet: f.videoStandardMet === true,
    photoStandardMet: Boolean(keepStr(f.avatar, p.avatar)),
    currency: f.currency,
    rate: Math.round((Number(f.rate) || 0) * 100), // convert to minor units
    // Dual pricing: the USD international rate — the form's dollars
    // become cents; a blank form field keeps the persisted rate rather
    // than erasing it (the builder's standing rule). 0 = not set.
    rateUsd: Number(f.rateUsd) > 0
      ? Math.round(Number(f.rateUsd) * 100)
      : (Number(p.rateUsd) > 0 ? Math.round(Number(p.rateUsd)) : 0),
    // Years of experience: the form's sane value wins; a blank/invalid
    // form value falls back to the persisted one, so a re-onboard can
    // never wipe it. Null when neither exists — the endpoint treats an
    // absent/invalid value as "keep what is on record".
    yearsExperience: normalizeYearsExperience(f.yearsExperience) ?? normalizeYearsExperience(p.yearsExperience),
    timezone: f.timezone,
    classroomLink: keepStr(f.classroomLink, p.classroomLink),
    recordingTool: keepStr(f.recordingTool, p.recordingTool),
    bio: f.bio,
    subjects: f.subjects,
    curricula: f.curricula,
    // The wizard's declaration state (prefilled from the record
    // above) is submitted as-is: the array IS the declaration,
    // including an emptied one, which un-declares.
    gradeLevels: Array.isArray(f.gradeLevels) ? f.gradeLevels : [],
    // Languages are the teacher's declared list (5 Dec 2026: captured
    // in the application, no longer hardcoded); a form with none
    // selected keeps the persisted list.
    languages: Array.isArray(f.languages) && f.languages.length > 0
      ? f.languages
      : (Array.isArray(p.languages) && p.languages.length > 0 ? p.languages : ['English']),
    availability,
    lessonModes: f.lessonModes,
    cities: Array.isArray(f.cities) && f.cities.length > 0 ? f.cities : (Array.isArray(p.cities) ? p.cities : []),
    neighborhoods: Array.isArray(f.neighborhoods) ? f.neighborhoods : (Array.isArray(p.neighborhoods) ? p.neighborhoods : []),
    // The application fields (5 Dec 2026): the form's values win; a
    // blank form field keeps the persisted one (the builder's standing
    // rule), so a re-submit can never erase a stored answer. The
    // playable profile video mirrors the YouTube application link
    // whenever the form carries one.
    qualification: keepStr(f.qualification, p.qualification),
    qualificationInstitution: keepStr(f.qualificationInstitution, p.qualificationInstitution),
    subjectQualifications: (f.subjectQualifications && typeof f.subjectQualifications === 'object' && Object.keys(f.subjectQualifications).length > 0)
      ? f.subjectQualifications
      : (p.subjectQualifications || {}),
    examBodies: Array.isArray(f.examBodies) && f.examBodies.length > 0 ? f.examBodies : (Array.isArray(p.examBodies) ? p.examBodies : []),
    interviewAnswer: keepStr(f.interviewAnswer, p.interviewAnswer),
    tutorQuestionAnswers: {
      ...((p.tutorQuestionAnswers && typeof p.tutorQuestionAnswers === 'object') ? p.tutorQuestionAnswers : {}),
      ...Object.fromEntries(Object.entries((f.tutorQuestionAnswers && typeof f.tutorQuestionAnswers === 'object') ? f.tutorQuestionAnswers : {}).filter(([, v]) => typeof v === 'string' && v.trim())),
    },
    introVideoYoutubeUrl: keepStr(f.introVideoYoutubeUrl, p.introVideoYoutubeUrl),
    // The direct-upload alternative (7 Dec 2026): the form's upload
    // wins; a blank form keeps the persisted upload AND its measured
    // duration as a pair (the duration is meaningless without its
    // file, and the file does not count without its duration).
    introVideoUploadUrl: keepStr(f.introVideoUploadUrl, p.introVideoUploadUrl),
    introVideoUploadDurationSeconds: str(f.introVideoUploadUrl).trim()
      ? (typeof f.introVideoUploadDurationSeconds === 'number' ? f.introVideoUploadDurationSeconds : null)
      : (typeof p.introVideoUploadDurationSeconds === 'number' ? p.introVideoUploadDurationSeconds : null),
    videoUrl: keepStr(f.introVideoYoutubeUrl, keepStr(f.introVideoUploadUrl, keepStr(f.videoUrl, keepStr(p.introVideoUploadUrl, p.videoUrl)))),
    avatar: keepStr(f.avatar, p.avatar),
    govIdUrl: keepStr(f.govIdUrl, p.govIdUrl),
    degreeUrl: keepStr(f.degreeUrl, p.degreeUrl),
    cvUrl: keepStr(f.cvUrl, p.cvUrl),
    // Payout bank account (Build 4): passed through ONLY when the wizard
    // verified an account in this session. It is never taken from the
    // persisted record — the dashboard payload carries only the masked
    // view — and an absent field tells the endpoint to keep the account
    // already on record.
    ...(f.bankDetails ? { bankDetails: f.bankDetails } : {}),
  };
}
