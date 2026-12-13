// ── Relist the 22 — the 7 Dec 2026 gate override ───────────────────────────
// (Emmanuel, 7 Dec 2026: "Relist all 22 now" — after Zeero's explicit
// warning, Emmanuel directed that the 22 re-registration-cohort teachers
// unfeatured by the 5 Dec 2026 purge be publicly listed again BEFORE
// they complete the new staged application. The Fri 12 Dec 2026
// completion deadline still stands for Grade B status.)
//
// The CLI runner (scripts/relist-cohort-teachers.js) and the admin
// endpoint (POST /api/admin/teachers/relist-cohort) are thin shells
// over these functions, mirroring server/lib/unfeatureTeachers.js, so
// the logic can be tested against an in-memory fake with no database
// access.
//
// WHAT THIS DOES NOT DO: it never touches application data. Completeness
// stays DERIVED from the stored stage data (src/utils/teacherApplication.js)
// and grades stay derived from facts (src/utils/teacherGrade.js): a
// relisted teacher whose application is incomplete holds NO grade.
// (While the override lived, public surfaces labelled such teachers
// "Application Incomplete"; Emmanuel retired the override on 9 Dec
// 2026 — incomplete applications are simply not displayed publicly,
// and isPubliclyListable below no longer honours the flag.) The relist
// writes ONLY four bookkeeping fields on each planned record —
// `relisted`, `relistedAt`, and the `featured`/`unfeaturedAt` pair the
// purge flipped (restored exactly as the application save paths restore
// them when a teacher completes). Accounts, bookings, escrow, wallets
// and classrooms are untouched, and no record is ever deleted.
//
// WHO CAN BE RELISTED: exactly the 22 below — the re-registration
// cohort emailed on 5 Dec 2026 (reregistration_recipients.csv; manny2
// excluded — he completed and is already listed). The public gate
// honours the `relisted` flag ONLY on a cohort record (uid, id or
// username match), so the flag alone can never list anyone else — the
// six never-cohort records (desayo, Oluwakemi Awojide, Daniel, Thomas
// Gbemisola, Destiny Chidinma, Gabriel Cyril) stay unlisted, and a
// stray flag on any other record does nothing.

import { getApplicationProgress, isRegistrationComplete, isYouTubeVideoUrl, hasValidIntroVideoUpload } from '../../src/utils/teacherApplication.js';
import { isRealTeacherAvatar, isPlayableIntroVideoUrl } from '../../src/utils/avatar.js';

export const RELIST_COHORT = [
  { uid: '01FgVp2ka9S8Kx556FWToI0Jcv23', username: 'teachermckendra', name: 'Mckendra Asuquo' },
  { uid: '2PppIoJuxOg6rgxrxfmVzejnBBY2', username: 'oluko', name: 'Folakemi Oluwaseun Ayedun' },
  { uid: '3oiO9WgLveU6BlcuwAV3sEYMkp73', username: 'ifocsa', name: 'Ioana Alexandra Focsa' },
  { uid: 'AgCxp8tahWYTd0DJDPLN6rg62Vy1', username: 'ezekiel', name: 'Ezekiel Chidinma Ahika' },
  { uid: 'D8pPIVkcJwNPZI4F7fQ5xj5ueV32', username: 'aniebietobongimaha', name: 'Aniebietobong Imaha' },
  { uid: 'EGIwdC6Qc1YLkg10tWLmgvD1lc13', username: 'ruthiee', name: 'Ruth Uko' },
  { uid: 'ENjZobEDIcSpxIM240HNXA2sYXr2', username: 'teachermo', name: 'Modesayo Okeniyi' },
  { uid: 'GSnOJeHBhAWamEfGRdDpcWgLEwI2', username: 'teacher-eno', name: 'Enobong Edubio' },
  { uid: 'IEVcpBSd0SbHc7kKb0GHrxEIm642', username: 'james', name: 'Etido James' },
  { uid: 'Il9kuOicX2a7PEiDwqnLZ9u02A53', username: 'adenike', name: 'Adenike Enoch-Salami' },
  { uid: 'OsY20NfMP7YxFJY29bzfwkdhEzZ2', username: 'chris', name: 'Christian Nwode' },
  { uid: 'StubTCOEqVfNpSmPMzG4YfcK4pD2', username: 'teacher-eminent', name: 'Eminent Umosung' },
  { uid: 'cuMY5TqXRbUVmwgMyrYBC5bPFct2', username: 'precious-special', name: 'Precious Mfon Etukudo' },
  { uid: 'dR7Gw9FFOtcDFEd9rZNcv5058962', username: 'teacher-eddy', name: 'Edidiong Wilson' },
  { uid: 'f3qayET3XBYgSrPzL9h7nAZUDog2', username: 'tteacherlaura-phonics', name: 'Laura Elvis Jaja' },
  { uid: 'kNwXH480rfRLRPgXsShdsCk0xBq2', username: 'oye2smile', name: 'Oyewola Aanu' },
  { uid: 'nv4JhLrqwxeFRJsYI5KwX4ywDoq2', username: 'praise-eng', name: 'Joshua Halleluyah Oginni' },
  { uid: 'pLHfldBc3eWIgpVI9AqahuFCBhV2', username: 'dorcas-english', name: 'Dorcas Adenigba' },
  { uid: 'xEDuyElEK1Pjvp1glwsGqzOCy5h2', username: 'mukura-maths', name: 'Hosea Mukura' },
  { uid: 'z8CdeLMx6jbaGsntgkSSBHf0gMZ2', username: 'tchrjoyu', name: 'Joy Usanga' },
  { uid: 'zeB0zB8EPiXv1WrKpRjwvQ2Rt2K3', username: 'aniekan-stem', name: 'Aniekan Eshiet' },
  { uid: 'zyxvEbB5XbVT08V69TNSUo4jMFw1', username: 'editiedidiong', name: 'Editi Edidiong' },
];

const COHORT_UIDS = new Set(RELIST_COHORT.map(c => c.uid));
const COHORT_USERNAMES = new Set(RELIST_COHORT.map(c => c.username));

export function isRelistCohortMember(teacher) {
  const t = teacher || {};
  return COHORT_UIDS.has(t.uid) || COHORT_UIDS.has(t.id) || COHORT_USERNAMES.has(t.username);
}

// The gate predicate: the record carries the relist flag AND belongs to
// the cohort. Either half alone is not enough.
export function isRelistedTeacher(teacher) {
  const t = teacher || {};
  return t.relisted === true && isRelistCohortMember(t);
}

// The pre-existing public-pool basics (server.js getPublicTeacherPool):
// admin-approved status plus name / bio / subjects / rate. A relisted
// teacher must still pass these — the override lifts ONLY the
// completeness arm of the gate, never approval or the profile basics.
export function passesPublicBasics(teacher) {
  const t = teacher || {};
  const isApproved = (t.status === 'verified' || t.status === 'active' || t.verified === true) &&
    t.status !== 'pending_approval' &&
    t.status !== 'onboarding' &&
    t.status !== 'rejected' &&
    t.status !== 'needs_revision';
  if (!isApproved) return { ok: false, reason: `not approved (status: ${t.status || 'unset'})` };
  const hasName = t.name && t.name.trim().length >= 3;
  const hasBio = t.bio && t.bio.trim().length >= 25 && t.bio.trim().toLowerCase() !== 'move';
  const hasSubjects = Array.isArray(t.subjects) && t.subjects.length > 0;
  const hasRate = Number(t.rate) > 0;
  if (!hasName) return { ok: false, reason: 'name missing/too short' };
  if (!hasBio) return { ok: false, reason: 'bio missing/too short' };
  if (!hasSubjects) return { ok: false, reason: 'no subjects on record' };
  if (!hasRate) return { ok: false, reason: 'no rate on record' };
  return { ok: true };
}

// Would this record be publicly listed? (Gate reversal, Emmanuel
// 9 Dec 2026: the 7 Dec relist override is retired — public display
// follows the derived grade alone, so the relist flag no longer lists
// anyone. The flag and the cohort remain on the record as history and
// admin tooling; only the public gate changed.)
// Owner test teacher (Emmanuel, 13 Dec 2026): manny2 is Emmanuel's own
// test account — never publicly displayed. Account/bookings/reviews
// untouched; this is a display veto like hiddenByAdmin.
export function isOwnerTestTeacher(t) {
  return String(t?.username || '').trim().toLowerCase() === 'manny2';
}

export function isPubliclyListable(teacher) {
  const t = teacher || {};
  if (!passesPublicBasics(t).ok) return false;
  if (t.featured === false) return false;
  // Admin manual hide (9 Dec 2026) vetoes listing even for a complete
  // teacher; it lives in its own flag so teacher saves can't undo it.
  if (t.hiddenByAdmin === true) return false;
  if (isOwnerTestTeacher(t)) return false;
  return isRegistrationComplete(t);
}

// Per-teacher data gaps, derived from the record as stored — the working
// checklist for completing each application by hand (Emmanuel, 7 Dec
// 2026: "we will work with them to complete their applications
// manually"). Nothing here is inferred or invented: a gap is a field
// that is absent or fails the platform's own stage derivation.
export function teacherDataGaps(teacher) {
  const t = teacher || {};
  const progress = getApplicationProgress(t);
  return {
    registrationComplete: progress.complete,
    stagesCompleted: `${progress.completedCount}/${progress.totalCount}`,
    missingStages: progress.missing.map(s => ({ key: s.key, label: s.label })),
    hasPhoto: isRealTeacherAvatar(t.avatar || t.photoURL || t.photo),
    hasYouTubeIntro: isYouTubeVideoUrl(t.introVideoYoutubeUrl),
    hasUploadedIntro: hasValidIntroVideoUpload(t),
    hasPlayableVideo: isPlayableIntroVideoUrl(t.videoUrl),
    hasRate: Number(t.rate) > 0,
    subjectsCount: Array.isArray(t.subjects) ? t.subjects.length : 0,
    location: t.location || null,
  };
}

// The relist operation's own bookkeeping predicate: who counts as
// "already relisted" when a plan classifies records. This is NOT the
// public gate (isPubliclyListable above) — since the 9 Dec 2026
// reversal the public gate no longer honours the flag at all, but a
// re-run of the plan must still recognise a record carrying it so the
// operation stays idempotent.
function isRelistApplied(teacher) {
  return isRegistrationComplete(teacher) || isRelistedTeacher(teacher);
}

export function planRelistCohort(teachers, { sessions = [], wallets = [] } = {}) {
  const changes = [];
  const alreadyRelisted = [];
  const alreadyListed = [];
  const blocked = [];
  const missing = [];
  const found = new Set();

  const sessionsOf = (t) => sessions.filter(s => s && (s.teacherId === t.uid || (t.id && s.teacherId === t.id)));
  const walletOf = (t) => wallets.find(w => w && (w.uid === t.uid || w.uid === t.id)) || null;

  for (const member of RELIST_COHORT) {
    const teacher = (teachers || []).find(t => t && (t.uid === member.uid || t.id === member.uid || t.username === member.username));
    if (!teacher) {
      missing.push({ ...member });
      continue;
    }
    found.add(member.uid);
    const teacherSessions = sessionsOf(teacher);
    const wallet = walletOf(teacher);
    const entry = {
      id: teacher.id || teacher.uid,
      uid: teacher.uid,
      username: teacher.username || member.username,
      name: teacher.name || member.name,
      sessionsCount: teacherSessions.length,
      completedSessionsCount: teacherSessions.filter(s => s.status === 'Completed').length,
      walletBalance: wallet ? (Number(wallet.balance) || 0) : null,
      walletEscrow: wallet ? (Number(wallet.escrow) || 0) : null,
      gaps: teacherDataGaps(teacher),
    };
    if (isRelistApplied(teacher)) {
      // Settled already: either complete (nothing to do — the ordinary
      // gate carries them) or relisted by an earlier apply (idempotent).
      if (isRegistrationComplete(teacher)) alreadyListed.push(entry);
      else alreadyRelisted.push(entry);
      continue;
    }
    const basics = passesPublicBasics(teacher);
    if (!basics.ok) {
      // The flag write alone would NOT list this teacher; report the
      // blocker instead of writing a flag that does nothing. Re-running
      // the relist after the blocker clears picks the record up.
      blocked.push({ ...entry, blockedReason: basics.reason });
      continue;
    }
    changes.push(entry);
  }

  return { changes, alreadyRelisted, alreadyListed, blocked, missing, cohortSize: RELIST_COHORT.length, foundCount: found.size };
}

export async function executeRelistCohort(plan, updateFn, nowIso = new Date().toISOString()) {
  const applied = [];
  for (const change of plan.changes) {
    await updateFn(change.id, { relisted: true, relistedAt: nowIso, featured: true, unfeaturedAt: null });
    applied.push(change);
  }
  return applied;
}
