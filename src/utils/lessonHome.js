// Lesson Home derivation helpers — pure functions shared by the LessonHome
// component and its tests, so the state a parent or teacher sees for a
// booked lesson is computed in exactly one place.
//
// The lesson home is a VIEW over the existing session record: it adds no
// state of its own and never moves money. Every fact it shows comes from
// fields the booking / arrival / end-lesson / sign-off flows already
// maintain (status, classLink, arrivalPin, handshakeVerified, clockedIn,
// lessonEnded, escrowReleased, communicationBook).

import { getLessonTiming } from './lessonTime.js';

// The booking flow stamps this platform placeholder as a session's
// classLink when the teacher has not provided a real meeting link (it is
// also the teacher-profile default). It is not a meeting room — the
// lesson home must never present it as a joinable lesson link.
export const PLACEHOLDER_CLASS_LINK = 'https://eduvistar.com/classroom';

// The one auto-filler sentence legacy Communication Book placeholders
// carry (mirrors isPlaceholderCbEntry in ParentDashboard).
const LEGACY_CB_FILLER = 'Class completed successfully. Good participation and curriculum focus.';

// Who may open a session's lesson home: only its two participants.
// Returns 'Parent', 'Teacher', or null for anyone else.
export function lessonHomeRole(session, uid) {
  if (!session || !uid) return null;
  if (session.parentId === uid) return 'Parent';
  if (session.teacherId === uid) return 'Teacher';
  return null;
}

// A class link is usable only when a real URL was provided — not the
// platform placeholder and not an empty value.
export function hasUsableClassLink(session) {
  const link = typeof session?.classLink === 'string' ? session.classLink.trim() : '';
  if (!link) return false;
  if (link === PLACEHOLDER_CLASS_LINK) return false;
  return /^https?:\/\//i.test(link);
}

// A Communication Book entry counts as a real lesson report only when
// the teacher actually wrote it — auto-created placeholders (flagged, or
// carrying the legacy filler sentence) are not the teacher's words.
export function hasRealCommBookEntry(session) {
  const entry = session?.communicationBook;
  if (!entry) return false;
  if (entry.isPlaceholder === true) return false;
  if (entry.classSummary === LEGACY_CB_FILLER) return false;
  return Boolean(
    (entry.classSummary && String(entry.classSummary).trim()) ||
    (entry.topicsCovered && String(entry.topicsCovered).trim()) ||
    (entry.homework && String(entry.homework).trim())
  );
}

// The honest lifecycle state of a lesson, derived from the record:
//   pending_confirmation      booking made, tutor has not confirmed yet
//   upcoming                  confirmed, scheduled start still ahead
//   awaiting_arrival          start reached (or passed) but no clock-in
//   in_progress               teacher clocked in via the arrival PIN
//   ended_awaiting_signoff    lesson ended (early or time over), parent
//                             has not confirmed yet — escrow still held
//   completed                 signed off / completed
//   reschedule_pending        a reschedule request is open
//   disputed                  a dispute holds the escrow
//   closed                    rejected / declined / refunded / cancelled
export function deriveLessonState(session, nowMs = Date.now()) {
  if (!session) return { key: 'unknown', label: 'Lesson' };
  const status = session.status;

  if (status === 'Completed') return { key: 'completed', label: 'Completed' };
  if (status === 'Disputed') return { key: 'disputed', label: 'Disputed — payment held while EduVistar reviews' };
  if (status === 'Rejected' || status === 'Declined' || status === 'Refunded' || status === 'Cancelled') {
    return { key: 'closed', label: 'Closed' };
  }
  if (status === 'Pending Confirmation') {
    return { key: 'pending_confirmation', label: 'Pending confirmation — the tutor has not confirmed this booking yet' };
  }
  if (status === 'Reschedule_Pending') {
    return { key: 'reschedule_pending', label: 'Reschedule requested' };
  }

  // An ended lesson that has not been signed off is waiting on the
  // parent, whatever the underlying status still says.
  if (session.lessonEnded) {
    return { key: 'ended_awaiting_signoff', label: 'Lesson ended — awaiting parent sign-off' };
  }

  if (status === 'In Progress' || session.clockedIn === true || session.handshakeVerified === true) {
    // A lesson whose 60 minutes have fully elapsed without an end or a
    // sign-off is also awaiting the parent's confirmation.
    const timing = getLessonTiming(session, nowMs);
    if (timing.phase === 'over') {
      return { key: 'ended_awaiting_signoff', label: 'Lesson time is over — awaiting parent sign-off' };
    }
    return { key: 'in_progress', label: 'Lesson in progress' };
  }

  if (status === 'Scheduled') {
    const timing = getLessonTiming(session, nowMs);
    if (timing.phase === 'before' || timing.phase === 'unknown') {
      return { key: 'upcoming', label: 'Upcoming' };
    }
    if (timing.phase === 'over') {
      return { key: 'ended_awaiting_signoff', label: 'Lesson time is over — awaiting parent sign-off' };
    }
    return { key: 'awaiting_arrival', label: 'Lesson time — awaiting arrival check-in' };
  }

  return { key: 'scheduled', label: status || 'Scheduled' };
}
