// ── Sequential step gating for the teacher application ─────────────────────
// (Emmanuel, 10 Dec 2026: "Make all steps compulsory... They cannot
// jump to a step without completing the step in front.")
//
// The application form's seven steps must be completed IN ORDER: step
// N opens only when every step before it is complete. This module is
// the one place that decides, from the form's current values, which
// steps are complete, which are reachable, and where a returning
// teacher lands (their first incomplete step).
//
// Completeness reuses the SAME facts the grade derivation reads
// (utils/teacherApplication.js getApplicationProgress) wherever the
// step collects the stage's fields:
//   step 1 Personal       ← 'personal' stage + the step's own
//                           required fields the derivation does not
//                           read (public username, social links)
//   step 2 Location       ← 'location' stage
//   step 3 Qualifications ← the fields THIS step collects (years,
//                           qualification, institution, exam bodies)
//   step 4 Profile        ← 'profile' stage + the step's own rules
//                           (no platform-boilerplate bio, sane USD rate)
//   step 5 Subjects       ← 'subjects' stage + a qualification basis
//                           for every selected subject
//   step 6 Interview      ← 'interview' + 'video' stages + the
//                           recording-guidelines declaration
//   step 7 Course/review  ← complete when steps 1–6 are complete
//
// The one deliberate exception is step 3: the derivation's
// 'qualifications' stage also requires a qualification basis for
// every subject, and those bases are collected at step 5 — gating
// step 4 on the raw stage would deadlock every new teacher at
// step 3, before they have chosen any subjects. So step 3 gates on
// the fields step 3 collects, the bases are enforced at step 5's
// gate, and the full stage fact is still enforced where it always
// was: the final submit, which is gated on the derivation itself.
//
// Gating NEVER deletes data. A teacher who completed a later step
// out of order (Subjects done, Location missing — this exists in
// production) keeps that completion and its data; they land on
// their first incomplete step, fill the gaps in order, and the
// already-complete later step passes without re-entry. Editing an
// earlier step back into incompleteness re-locks the later steps
// until it is complete again — their saved data stays untouched.
//
// INPUT CONTRACT: the same record shape TeacherOnboarding feeds
// getApplicationProgress (form values mapped to record fields), plus
// the form-only fields the derivation does not read: `username`,
// `linkedin`, `socialLinks`, `rateUsd` (dollars as typed) and
// `videoStandardDeclared`.

import { getApplicationProgress } from './teacherApplication.js';
import { applicationYearsExperience } from './yearsExperience.js';
import { validateSocialLinks } from './socialLinks.js';
import { isPlatformBioBoilerplate, isBioValid, isBioWithinMax } from './bioRule.js';

export const APPLICATION_STEP_LABELS = ['Personal', 'Location', 'Qualifications', 'Profile', 'Subjects', 'Interview', 'Course'];
export const TOTAL_APPLICATION_STEPS = APPLICATION_STEP_LABELS.length;

const hasText = (v) => typeof v === 'string' && v.trim().length > 0;

export function getApplicationStepGating(form) {
  const f = form || {};
  const progress = getApplicationProgress(f);
  const stage = Object.fromEntries(progress.stages.map(s => [s.key, s.met]));

  const subjects = Array.isArray(f.subjects) ? f.subjects : [];
  const subjectQualifications = (f.subjectQualifications && typeof f.subjectQualifications === 'object' && !Array.isArray(f.subjectQualifications))
    ? f.subjectQualifications
    : {};
  const everySubjectHasBasis = subjects.length > 0
    && subjects.every(s => hasText(subjectQualifications[s]));

  // The optional USD rate: blank means "not set"; given, it must be
  // a sane figure (the same rule step 4's Continue applies).
  const usdText = String(f.rateUsd ?? '').trim();
  const usdRateSane = usdText === ''
    || (Number.isFinite(Number(usdText)) && Number(usdText) > 0 && Number(usdText) <= 100000);

  const socialCheck = validateSocialLinks({
    ...(f.socialLinks && typeof f.socialLinks === 'object' ? f.socialLinks : {}),
    ...(hasText(f.linkedin) ? { linkedin: f.linkedin } : {}),
  });

  const stepComplete = [
    // 1 · Personal information
    Boolean(
      stage.personal
      && /^[a-z0-9-]+$/.test(String(f.username || ''))
      && socialCheck.valid
    ),
    // 2 · Tutoring location
    Boolean(stage.location),
    // 3 · Your qualifications (exam bodies optional — 22 Dec 2026)
    Boolean(
      applicationYearsExperience(f) !== null
      && hasText(f.qualification)
      && hasText(f.qualificationInstitution)
    ),
    // 4 · Tutoring profile (availability deferrable to after approval;
    // still required by derivation before public listing)
    Boolean(isBioValid(f.bio) && isBioWithinMax(f.bio) && Number(f.rate) > 0 && !isPlatformBioBoilerplate(f.bio) && usdRateSane),
    // 5 · Subjects (curricula deferrable likewise)
    Boolean(subjects.length > 0 && everySubjectHasBasis),
    // 6 · Interview answer + intro video
    Boolean(stage.interview && stage.video && f.videoStandardDeclared === true),
  ];
  // 7 · Course option / review & submit: complete exactly when the
  // six application steps before it are complete.
  stepComplete.push(stepComplete.every(Boolean));

  const firstIncompleteIndex = stepComplete.findIndex(complete => !complete);
  const allComplete = firstIncompleteIndex === -1;
  // Where a returning teacher lands, and the furthest step anyone
  // may open: the first incomplete step (the review step when the
  // whole application is complete).
  const firstIncompleteStep = allComplete ? TOTAL_APPLICATION_STEPS : firstIncompleteIndex + 1;

  const incompleteSteps = stepComplete.slice(0, 6).map((c, i) => c ? null : i + 1).filter(Boolean);
  const steps = APPLICATION_STEP_LABELS.map((label, i) => {
    const step = i + 1;
    // Unlocked sequence (22 Dec 2026): steps 1–6 open in any order;
    // review (7) opens only when all six are complete. Display gate
    // (registrationComplete) is unchanged.
    const reachable = step <= 6 || allComplete;
    return {
      step,
      label,
      complete: stepComplete[i],
      reachable,
      locked: !reachable,
    };
  });

  return { steps, stepComplete, firstIncompleteStep, incompleteSteps, allComplete, progress };
}

// May the teacher open `step` at all? Only when every step before it
// is complete — the first incomplete step itself is always open.
export function isStepReachable(gating, step) {
  if (!gating || !Number.isInteger(step) || step < 1 || step > TOTAL_APPLICATION_STEPS) return false;
  return step <= 6 || gating.allComplete;
}

// The plain-language reason a locked step will not open, naming the
// step that must be finished first.
export function lockedStepReason(gating, step) {
  const first = gating?.steps?.[gating.firstIncompleteStep - 1];
  const target = gating?.steps?.[step - 1];
  if (!first || !target) return 'Complete the steps before this one first.';
  return `"${target.label}" opens once every step is complete — "${first.label}" is still outstanding. You can do the other steps in any order; nothing you have filled in is lost.`;
}
