// Lesson Home derivation helpers — pure functions shared by the LessonHome
// component and its tests, so the state a parent or teacher sees for a
// booked lesson is computed in exactly one place.
//
// The lesson home is a VIEW over the existing session record: it adds no
// state of its own and never moves money. Every fact it shows comes from
// fields the booking / arrival / end-lesson / sign-off flows already
// maintain (status, classLink, arrivalPin, handshakeVerified, clockedIn,
// lessonEnded, escrowReleased, communicationBook).

import { getLessonTiming, slotStartMs, hasLessonBegun } from './lessonTime.js';

// ── Countdown chip + status pill (Emmanuel, 5 Dec 2026) ───────────────────
// Both follow the lesson's LIVE state, never the slot clock alone:
// a lesson clocked in before its slot is in progress (no "Starts in"
// countdown), and a lesson that has ended but not been signed off is
// ENDED · AWAITING SIGN-OFF — not "In Progress" — until sign-off
// completes it. One derivation, shared by every card that renders
// either element, so the surfaces cannot disagree.

// 'hidden' | 'starts_in' | 'live' | 'over' | 'ended'
export function countdownChipState(session, nowMs = Date.now()) {
  if (!session) return 'hidden';
  if (session.status !== 'Scheduled' && session.status !== 'In Progress') return 'hidden';
  if (session.lessonEnded) return 'ended';
  if (hasLessonBegun(session)) return 'live';
  const timing = getLessonTiming(session, nowMs);
  if (timing.phase === 'unknown') return 'hidden';
  if (timing.phase === 'before') return 'starts_in';
  return timing.phase; // 'live' | 'over'
}

// The status pill text for a session card. Only the ended-awaiting
// case overrides the raw status; every other state keeps the label
// the cards have always shown.
export function sessionStatusPillLabel(session) {
  if (!session) return '';
  if (session.status !== 'Completed' && session.lessonEnded) return 'Ended · Awaiting Sign-Off';
  if (session.status === 'Reschedule_Pending') return '⏳ Reschedule pending';
  return `✓ ${session.status}`;
}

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

// A lesson-start confirmation is open when the teacher has requested it
// and the parent has not answered yet — and the lesson has not already
// been clocked in by the arrival PIN in the meantime (a PIN clock-in
// settles the question the request was asking).
export function hasPendingStartConfirmation(session) {
  if (!session || session.handshakeVerified || session.clockedIn) return false;
  return session.startConfirmationRequest?.status === 'Pending';
}

// Copy for the confirm-button clock-in (teacher requests → parent taps
// confirm; the arrival PIN is the fallback). Sessions carry no mode
// field, so the wording follows the one honest signal the record has:
// a usable class link means an online lesson (start wording); no link
// means the parent checks the teacher in on arrival (arrival wording) —
// the same distinction the lesson home's link section already draws.
export function startConfirmationCopy(session) {
  if (hasUsableClassLink(session)) {
    return {
      mode: 'online',
      teacherAction: 'Start Lesson — Ask Parent to Confirm',
      teacherHint: 'Tap when you are ready to start: the parent confirms with one tap and the lesson clock starts. If they are not on their dashboard, use their arrival PIN below instead.',
      parentHeadline: 'Your tutor is ready to start',
      parentDetail: 'Confirm to start the lesson clock.',
      parentConfirm: 'Confirm Lesson Start'
    };
  }
  return {
    mode: 'arrival',
    teacherAction: "I'm Here — Ask Parent to Confirm",
    teacherHint: 'Tap when you arrive: the parent confirms with one tap and the lesson clock starts. If they are not on their dashboard, ask for their 4-digit arrival PIN instead.',
    parentHeadline: 'Your tutor is here',
    parentDetail: 'Confirm to verify their arrival and start the lesson clock.',
    parentConfirm: 'Confirm Lesson Start'
  };
}

// ── Teacher no-show (Emmanuel, 4 Dec 2026) ──────────────────────────
// The parent's remedy when the teacher never arrives: once the
// lesson's start (the shared slotStartMs timeline — the same instant
// the server's slotIntervalMs computes) plus a 20-minute grace has
// passed with no clock-in by either method, the parent can report the
// no-show and the escrow hold returns to their wallet IN FULL. This
// helper mirrors the server rule (server/lib/noShow.js) so the card
// offers the action in exactly the states the server will accept it;
// the server re-checks everything regardless.
export const NO_SHOW_GRACE_MINUTES = 20;

export function teacherNoShowState(session, nowMs = Date.now()) {
  if (!session) return { phase: 'unavailable', canReport: false, reported: false };
  if (session.status === 'No Show') {
    return {
      phase: 'reported',
      canReport: false,
      reported: true,
      amountRefunded: Number(session.noShow?.amountRefunded) || 0,
    };
  }
  const confirmed = session.status === 'Scheduled' || session.status === 'Reschedule_Pending';
  if (!confirmed) return { phase: 'unavailable', canReport: false, reported: false };
  if (session.clockedIn === true || session.handshakeVerified === true || session.clockInTime) {
    return { phase: 'started', canReport: false, reported: false };
  }
  const startMs = slotStartMs(session.slot);
  if (startMs === null) return { phase: 'unavailable', canReport: false, reported: false };
  const graceEndsMs = startMs + NO_SHOW_GRACE_MINUTES * 60000;
  if (nowMs < startMs) return { phase: 'upcoming', canReport: false, reported: false, startMs, graceEndsMs };
  if (nowMs < graceEndsMs) return { phase: 'grace', canReport: false, reported: false, startMs, graceEndsMs };
  return { phase: 'reportable', canReport: true, reported: false, startMs, graceEndsMs };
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
//   in_progress               teacher clocked in (arrival PIN, or the
//                             parent's one-tap start confirmation)
//   ended_awaiting_signoff    lesson ended (early or time over), parent
//                             has not confirmed yet — escrow still held
//   completed                 signed off / completed
//   reschedule_pending        a reschedule request is open
//   disputed                  a dispute holds the escrow
//   no_show                   teacher never arrived; parent reported it
//                             and the hold was refunded in full
//   closed                    rejected / declined / refunded / cancelled
export function deriveLessonState(session, nowMs = Date.now()) {
  if (!session) return { key: 'unknown', label: 'Lesson' };
  const status = session.status;

  if (status === 'Completed') return { key: 'completed', label: 'Completed' };
  if (status === 'No Show') return { key: 'no_show', label: 'No-show — the amount held for this lesson was refunded to the parent’s wallet' };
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
