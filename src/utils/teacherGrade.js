// ── EduVistar Teacher Grade — ONE canonical implementation ──────────────────
// Used by TutorDirectory, Marketplace, TeacherPublicProfile, TeacherDashboard
// and AdminDashboard so a teacher's grade, and WHY they hold it, is identical
// everywhere a parent, teacher or admin looks.
//
// THE MODEL (Emmanuel, 5 Dec 2026 — VERIFICATION_PROCESS_SPEC.md; this
// supersedes the 3 Dec vetting package and the old grade ladder):
//
//   Grade B  — the normal teacher: the full Tuteria-type application
//              (staged questions + written interview answer + intro
//              video — a YouTube link or, since 7 Dec 2026, a direct
//              upload through the application) is complete. The application IS
//              the verification — there is NO document vetting, because
//              documents can be faked.
//   Grade A  — Grade B + completed the EduVistar Academy course. Course
//              completion is the ONLY difference between the grades, and
//              Grade A stays the highest grade.
//
// A teacher whose application is incomplete holds NO grade (grade:
// null). Featuring follows the grade: an incomplete teacher is not
// featured on any public surface. (Emmanuel's 7 Dec 2026 relist
// cohort was the one exception — publicly listed while completing,
// labelled Application Incomplete; he retired that override on
// 9 Dec 2026 and public display is once again the derived grade
// alone.) The grade is
// DERIVED from facts on the record — the staged application's stored
// data (src/utils/teacherApplication.js) and the server's own Academy
// completion state. No admin-set tier, badge or flag can stand in for
// either fact: `tier` is the teacher's subscription plan, never a
// grade, and the Academy marker is written only by the server's
// Academy sync from verified module progress (server/server.js
// syncTeacherAcademyState).
//
// Ratings, reviews and lesson history are shown as their own facts on
// profiles; they are NEVER grade inputs in this model.

import { resolveIntroVideoUrl } from './avatar.js';
import { getApplicationProgress } from './teacherApplication.js';

function hasUrl(v) {
  return typeof v === 'string' && v.trim().length > 0 && !v.startsWith('blob:') && !v.startsWith('data:');
}
function badgesOf(t) {
  const b = [];
  if (Array.isArray(t?.badges)) b.push(...t.badges.map(x => String(typeof x === 'string' ? x : (x?.id || x?.key || '')).toLowerCase()));
  if (Array.isArray(t?.certifications)) b.push(...t.certifications.map(x => String(x).toLowerCase()));
  return b;
}
// Academy completion — the server's own verified state ONLY: the
// `academyCompleted` flag and the 'badge-academy-grad' badge are both
// written exclusively by syncTeacherAcademyState from real module
// progress records. Nothing else (an admin approval action, a generic
// 'certified'/'elite' badge, a stored tier) confers it.
export function hasAcademyCertification(t) {
  if (t?.academyCompleted === true) return true;
  return badgesOf(t).includes('badge-academy-grad');
}
// Playable intro video: the record resolves to a real hosted URL the
// shared player can actually play — a recognised YouTube/Vimeo embed
// or a direct media file. Resolution reads the playable mirror AND
// the application's submitted upload/YouTube link
// (resolveIntroVideoUrl, avatar.js): a submitted Cloudinary upload
// whose mirror was never written is still a playable intro video,
// and every surface must say so (Modesayo, 28 Dec 2026). NOTE: this
// describes playable media; the APPLICATION's video stage additionally
// requires the upload's verified duration (teacherApplication.js).
export function hasPlayableIntroVideo(teacher) {
  return resolveIntroVideoUrl(teacher) !== '';
}
export function isVideoStandardMet(t) {
  if (t?.videoStandardMet === true) return true;
  if (t?.videoMeetsStandard === true) return true;
  return false;
}
export function isPhotoStandardMet(t) {
  if (t?.photoStandardMet === true) return true;
  const a = t?.avatar || t?.photoURL || t?.photo;
  // A real hosted photo (not a placeholder/monogram/unsplash stock) counts.
  return hasUrl(a) && !/unsplash|ui-avatars|placeholder|placehold/i.test(a);
}
// Automated identity verification (Dojah): retained as a RECORD FACT
// some admin surfaces read. It is not a grade input in the 5 Dec model —
// the application questions + video are the verification.
export function hasAutomatedIdentityVerification(t) {
  return Boolean(
    t && t.verification && typeof t.verification === 'object' &&
    t.verification.status === 'verified'
  );
}
export function yearsExperienceOf(t) {
  const y = Number(t?.yearsExperience ?? t?.experienceYears ?? t?.experience);
  return Number.isFinite(y) ? y : 0;
}

export function getTeacherGrade(teacher) {
  const t = teacher || {};
  const progress = getApplicationProgress(t);
  const complete = progress.complete;
  const academy = hasAcademyCertification(t);

  // The public checklist (spec §3): the two true statements, nothing
  // else. Stage-level detail lives in getApplicationProgress and is
  // what the teacher/admin progress views render.
  const criteria = [
    {
      key: 'application',
      label: 'Completed the full EduVistar application and video interview',
      met: complete,
      detail: complete
        ? 'Every application stage is complete — personal information, tutoring location, qualifications, profile, subjects, the written interview answer and the intro video.'
        : `Application in progress: ${progress.completedCount} of ${progress.totalCount} stages complete. Still outstanding: ${progress.missing.map(s => s.label).join(', ')}.`,
    },
    {
      key: 'academy',
      label: 'Completed the EduVistar Academy course',
      met: complete && academy,
      detail: academy
        ? 'Academy course completed — this is the only difference between Grade A and Grade B.'
        : 'Academy course not yet completed. It is the only step between Grade B and Grade A.',
    },
  ];

  const grade = complete ? (academy ? 'Grade A' : 'Grade B') : null;
  const label = grade === 'Grade A'
    ? 'Grade A — Academy Certified'
    : grade === 'Grade B'
      ? 'Grade B — Verified Teacher'
      : 'Application Incomplete';
  const colour = grade === 'Grade A' ? 'gold' : grade === 'Grade B' ? 'emerald' : 'neutral';

  let nextGrade = null;
  let missingForNext = [];
  if (!complete) {
    nextGrade = 'Grade B';
    missingForNext = progress.missing.map(s => ({
      key: `stage:${s.key}`,
      label: s.label,
      met: false,
      detail: s.detail,
    }));
  } else if (!academy) {
    nextGrade = 'Grade A';
    missingForNext = criteria.filter(c => c.key === 'academy');
  }

  return {
    grade,
    label,
    colour,
    criteria,
    nextGrade,
    missingForNext,
    derivedGrade: grade,
    adminOverride: false,
    verified: grade !== null,
    applicationProgress: progress,
  };
}

// ── Incomplete-application sublabel, from the REAL outstanding stages ──────
// Names the single outstanding stage when there is exactly one;
// otherwise stays honestly generic with the count.
export function getProvisionalSublabel(missingForNext) {
  const missing = (missingForNext || []).filter(c => !c.met);
  if (missing.length === 1) return `Application Incomplete — ${missing[0].label} outstanding`;
  if (missing.length > 1) return `Application Incomplete — ${missing.length} stages outstanding`;
  return 'Application Incomplete';
}

// ── Trust display wording, derived from the grade ───────────────────────────
// The ONLY source of "verified" wording for profile surfaces. Grade A/B
// teachers are verified (their application is complete — the application
// IS the verification); a teacher with an incomplete application is
// never labelled verified anywhere.
export function getTrustDisplay(teacher) {
  const g = getTeacherGrade(teacher);
  const verified = g.verified;
  const provisionalSublabel = verified ? null : getProvisionalSublabel(g.missingForNext);
  return {
    grade: g.grade,
    label: g.label,
    verified,
    provisionalSublabel,
    vettingStatus: verified ? 'Verified Profile' : 'Application in Progress',
    educatorLabel: verified ? 'Verified Educator' : 'Teacher — Application Incomplete',
    credentialsLabel: verified ? 'Application Verified' : provisionalSublabel,
    activityLabel: verified ? 'Verified & Active' : 'Application in Progress',
  };
}

export const GRADE_EXPLAINER = [
  { grade: 'Grade A', label: 'Grade A — Academy Certified', text: 'Grade B, plus completed the EduVistar Academy course. The Academy course is the only difference between Grade A and Grade B.' },
  { grade: 'Grade B', label: 'Grade B — Verified Teacher', text: 'Completed the full EduVistar application and video interview. The application questions and the intro video are the verification — EduVistar does not vet teachers by documents, which can be faked.' },
];
export default getTeacherGrade;
