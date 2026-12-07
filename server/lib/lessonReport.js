// ── Lesson Report (Communication Book, spec 7 Dec 2026) ────────────────────
// The structured post-lesson report a teacher writes after a lesson ends,
// stored as `lessonReport` on the session record:
//   { topicsCovered, strengths, areasToImprove, homework, note,
//     submittedAt, updatedAt }
//
// HARD RULE (money-loop protection): the report NEVER gates escrow. Parent
// sign-off and the 24-hour auto-release backstop run exactly as they do
// without one — nothing in the release path reads `lessonReport`, and a
// regression test pins sign-off succeeding with no report present.
//
// Edit window: the teacher may write/edit until the parent signs off OR
// 24 hours after the lesson ended, whichever comes first; then the report
// is locked (audit honesty). The 24h anchor prefers the recorded lesson
// end (lessonEndedAt), then completion time, then the session's existing
// autoReleaseAt — the same instant the escrow backstop fires.

export const LESSON_REPORT_REQUIRED_FIELDS = ['topicsCovered', 'strengths', 'areasToImprove'];
export const LESSON_REPORT_OPTIONAL_FIELDS = ['homework', 'note'];
export const LESSON_REPORT_FIELDS = [...LESSON_REPORT_REQUIRED_FIELDS, ...LESSON_REPORT_OPTIONAL_FIELDS];
export const LESSON_REPORT_MAX_CHARS = 2000;
export const LESSON_REPORT_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// The lesson counts as delivered (and therefore reportable) once it has
// ended through either ending path (teacher-ended or parent-ended — both
// set lessonEnded) or has been marked Completed.
export function isLessonDelivered(session) {
  if (!session) return false;
  return session.lessonEnded === true || session.status === 'Completed';
}

// The instant the edit window closes on time grounds alone, or null when
// no end anchor exists yet (lesson not delivered — nothing to lock).
export function lessonReportDeadlineMs(session) {
  if (!session) return null;
  const endedMs = session.lessonEndedAt ? Date.parse(session.lessonEndedAt) : NaN;
  if (Number.isFinite(endedMs)) return endedMs + LESSON_REPORT_EDIT_WINDOW_MS;
  const completedMs = session.completedAt ? Date.parse(session.completedAt) : NaN;
  if (Number.isFinite(completedMs)) return completedMs + LESSON_REPORT_EDIT_WINDOW_MS;
  const releaseMs = session.autoReleaseAt ? Date.parse(session.autoReleaseAt) : NaN;
  if (Number.isFinite(releaseMs)) return releaseMs;
  return null;
}

// Locked once the parent has signed off (either sign-off path: the
// departure sign-off stamps parentSignedOff; the escrow approval flips
// escrowReleased) or once the 24h edit window has passed.
export function isLessonReportLocked(session, nowMs = Date.now()) {
  if (!session) return true;
  if (session.escrowReleased === true || session.parentSignedOff === true) return true;
  const deadline = lessonReportDeadlineMs(session);
  return deadline !== null && nowMs >= deadline;
}

// Validate + normalise a report payload. Returns { value } with trimmed,
// length-capped fields, or { errors } naming every missing required field.
export function validateLessonReportInput(body) {
  const input = body && typeof body === 'object' ? body : {};
  const value = {};
  const errors = [];
  for (const field of LESSON_REPORT_FIELDS) {
    value[field] = str(input[field]).slice(0, LESSON_REPORT_MAX_CHARS);
  }
  for (const field of LESSON_REPORT_REQUIRED_FIELDS) {
    if (!value[field]) errors.push(field);
  }
  if (errors.length) return { errors };
  return { value };
}

// Build the record to store: a first submission stamps submittedAt; edits
// preserve it and move only updatedAt.
export function buildLessonReport(existing, value, nowIso) {
  return {
    topicsCovered: value.topicsCovered,
    strengths: value.strengths,
    areasToImprove: value.areasToImprove,
    homework: value.homework || '',
    note: value.note || '',
    submittedAt: existing?.submittedAt || nowIso,
    updatedAt: nowIso,
  };
}
