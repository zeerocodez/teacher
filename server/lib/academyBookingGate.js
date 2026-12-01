// Academy booking gate — Part 2 of the curriculum integration
// (Emmanuel, 1 Dec 2026). Part 1 (server/lib/academy.js) computes
// readiness; this module is the POLICY layer that decides whether a
// booking may be created for a teacher, under Emmanuel's rules:
//
//  - While the Academy is INACTIVE (ACADEMY_ACTIVE not exactly "true"),
//    this gate is a strict no-op: bookings behave exactly as they did
//    before Part 2. Production ships dark until launch day.
//  - Once active, a teacher may take a booking only for lesson modes
//    they are READY for: online lessons require the Online track
//    (Core + modules 6,7), home lessons the Home track (Core + module
//    8) — both tracks include Core by construction, so "Core for any
//    paid assignment" is subsumed. A booking carries no mode of its
//    own anywhere in the system (sessions are created from slots
//    alone), so a booking engages the teacher across every mode on
//    their profile (teacher.lessonModes, defaulting to ['online'] —
//    the codebase-wide default): each offered mode must be ready.
//  - GRANDFATHERING: a teacher approved BEFORE activation keeps
//    taking bookings for 60 days from activation while they complete
//    the curriculum. Teachers approved at/after activation get no
//    window. The check runs at booking CREATION only — a booking
//    already created is never re-checked, whatever happens later.
//  - Activation time comes from ACADEMY_ACTIVATION_DATE (an ISO
//    date), set alongside ACADEMY_ACTIVE at launch. If the Academy is
//    active but the date is unset or unparseable, activation is
//    treated as "now": the window starts today, and nobody is owed a
//    window that began in an unrecorded past.
//  - Approval time is the teacher record's `approvedAt`, stamped
//    (set-once) by the admin approval endpoint from this build on.
//    Records approved before the field existed carry no stamp and are
//    treated as pre-activation (grandfathered): every such approval
//    necessarily predates the field, and activation is still in the
//    future. Neither db timestamp can substitute — `updatedAt` is
//    re-stamped by db.update on EVERY mutation, and `createdAt` is
//    application-submission time, not approval time (the approval
//    endpoint historically recorded no decision timestamp at all;
//    PR #52's stats fix documents the same finding).
import { isAcademyActive, getAcademyReadiness, getAcademyModule } from './academy.js';

export const ACADEMY_READINESS_CODE = 'ACADEMY_READINESS_REQUIRED';
export const ACADEMY_GRANDFATHER_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;

function parseIsoDate(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = new Date(raw.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function getAcademyActivationTime(env = process.env) {
  return parseIsoDate(env.ACADEMY_ACTIVATION_DATE);
}

export function getTeacherApprovalTime(teacher) {
  return parseIsoDate(teacher?.approvedAt);
}

// Is this teacher inside their post-activation grandfather window at
// `now`? Only meaningful once the Academy is active; callers check
// that first (evaluateAcademyBooking does).
export function isWithinGrandfatherWindow(teacher, env = process.env, now = new Date()) {
  const activation = getAcademyActivationTime(env) || now;
  const approvedAt = getTeacherApprovalTime(teacher);
  if (!approvedAt) return true; // no reliable stamp → pre-activation record
  if (approvedAt.getTime() >= activation.getTime()) return false;
  return now.getTime() < activation.getTime() + ACADEMY_GRANDFATHER_WINDOW_MS;
}

// The lesson modes a booking with this teacher engages: the modes on
// the teacher's profile, mirroring the directory/onboarding default
// of ['online'] when unset.
export function getTeacherLessonModes(teacher) {
  const modes = Array.isArray(teacher?.lessonModes)
    ? teacher.lessonModes.filter(m => m === 'online' || m === 'home')
    : [];
  return modes.length > 0 ? [...new Set(modes)] : ['online'];
}

// The booking decision for one teacher. Returns { allowed: true, ... }
// or { allowed: false, code, modes, missingByMode, missingModuleIds,
// missingTitles, message } — `message` is parent-safe (no module ids,
// no internals); the module detail is for teacher/admin surfaces.
export function evaluateAcademyBooking({ teacher, progressRecords, env = process.env, now = new Date() }) {
  if (!isAcademyActive(env)) return { allowed: true, active: false };
  const modes = getTeacherLessonModes(teacher);
  const readiness = getAcademyReadiness(progressRecords);
  const missingByMode = {};
  for (const mode of modes) {
    const track = mode === 'home' ? readiness.home : readiness.online;
    if (!track.complete) missingByMode[mode] = track.missing;
  }
  const unreadyModes = Object.keys(missingByMode);
  if (unreadyModes.length === 0) return { allowed: true, active: true, readiness };
  if (isWithinGrandfatherWindow(teacher, env, now)) {
    return { allowed: true, active: true, grandfathered: true, readiness };
  }
  const missingModuleIds = [...new Set(unreadyModes.flatMap(m => missingByMode[m]))].sort((a, b) => a - b);
  const missingTitles = missingModuleIds.map(id => getAcademyModule(id)?.title || `Module ${id}`);
  const modeLabels = unreadyModes.map(m => (m === 'home' ? 'home' : 'online')).join(' and ');
  return {
    allowed: false,
    active: true,
    code: ACADEMY_READINESS_CODE,
    modes: unreadyModes,
    missingByMode,
    missingModuleIds,
    missingTitles,
    message: `This teacher has not yet completed the EduVistar Academy training required for ${modeLabels} lessons, so they cannot take new bookings yet. Please choose another teacher, or try again once their training is complete.`,
  };
}
