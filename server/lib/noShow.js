// ── Teacher No-Show Flow (Emmanuel, 4 Dec 2026) ────────────────────────
// A teacher who simply never appears used to leave the parent with no
// report path in the flow, the escrow locked until an admin intervened,
// and no mark on the teacher's record. This module carries the flow's
// pure rules; the money write itself lives in server.js beside
// refundPendingBooking, whose reversal it mirrors exactly.
//
// THE RULES:
//  - The parent may report a teacher no-show only on a CONFIRMED
//    session (Scheduled, or Reschedule_Pending — a proposal does not
//    move the lesson, the original slot still rules), only once the
//    platform's own start for the lesson (slotIntervalMs — the same
//    timeline the countdown, the end gate and the crons read) plus a
//    20-minute grace has passed, and only while the teacher has NOT
//    clocked in by either method (arrival PIN or the parent's one-tap
//    start confirmation).
//  - A report closes the session as 'No Show' (terminal) and refunds
//    the escrow hold to the parent IN FULL — no commission is ever
//    taken on a lesson that never happened.
//  - Every report records a strike on the teacher's record. At
//    NO_SHOW_STRIKE_LIMIT strikes, new bookings pause until an admin
//    reinstates them (the pause clears; the history never does).
import { slotIntervalMs } from './security.js';

export const NO_SHOW_GRACE_MS = 20 * 60 * 1000;
export const NO_SHOW_STRIKE_LIMIT = 2;
export const NO_SHOW_STATUS = 'No Show';

// Session statuses in which the booking is confirmed and the lesson is
// still owed. 'Reschedule_Pending' is confirmed: an open proposal never
// moved the slot, so the original start still decides the no-show.
export const NO_SHOW_CONFIRMED_STATUSES = new Set(['Scheduled', 'Reschedule_Pending']);

// Did the teacher clock in, by either verification method? The PIN path
// and the confirm-button path both land in applyVerifiedClockIn, which
// sets all three of these — any one of them proves the lesson started.
export function sessionClockedIn(session) {
  if (!session) return false;
  if (session.clockedIn === true || session.handshakeVerified === true) return true;
  const t = session.clockInTime ? Date.parse(session.clockInTime) : NaN;
  return Number.isFinite(t);
}

// The eligibility verdict for a parent's teacher-no-show report.
// Returns { eligible: true, startMs, graceEndsMs } or
// { eligible: false, code, error } with a parent-readable refusal.
export function teacherNoShowEligibility(session, nowMs = Date.now()) {
  if (!session) {
    return { eligible: false, code: 'not_found', error: 'Session not found.' };
  }
  if (session.status === NO_SHOW_STATUS) {
    return { eligible: false, code: 'already_reported', error: 'A no-show has already been recorded for this lesson and the amount held was refunded to your wallet.' };
  }
  if (session.status === 'Pending Confirmation') {
    return { eligible: false, code: 'unconfirmed', error: 'This booking has not been confirmed by the tutor yet, so there is no lesson to report as a no-show.' };
  }
  if (!NO_SHOW_CONFIRMED_STATUSES.has(session.status)) {
    return { eligible: false, code: 'not_confirmed', error: `This lesson is ${String(session.status || 'closed').toLowerCase()}, so a no-show cannot be reported for it.` };
  }
  if (sessionClockedIn(session)) {
    return { eligible: false, code: 'already_started', error: 'This lesson has already started, so it cannot be reported as a no-show.' };
  }
  const interval = slotIntervalMs(session.slot);
  if (!interval) {
    return { eligible: false, code: 'unscheduled', error: 'This lesson has no readable scheduled time, so a no-show cannot be timed. Please contact EduVistar support.' };
  }
  const graceEndsMs = interval.start + NO_SHOW_GRACE_MS;
  if (nowMs < graceEndsMs) {
    return {
      eligible: false,
      code: 'grace',
      error: 'Your tutor may still be on their way. A no-show can be reported from 20 minutes after the lesson’s start time if they have not arrived.',
      graceEndsAt: new Date(graceEndsMs).toISOString(),
    };
  }
  return { eligible: true, startMs: interval.start, graceEndsMs };
}

// ── Admin summary (GET /api/admin/stats → `noShows`) ───────────────────
// Two lists for the operator's landing, following the adminPulse
// discipline: counts always cover everything; the row payloads are
// capped, oldest/most-overdue first where waiting is the point.
//  - reported: sessions closed as 'No Show', with the refund and the
//    strike the report recorded — read off the session's own noShow
//    record, never recomputed.
//  - suspected: confirmed sessions past start + grace with no clock-in
//    and no report — the no-shows a silent parent would otherwise hide.
export const NO_SHOW_LIST_CAP = 25;

export function computeNoShowSummary({ sessions = [], users = [], nowMs = Date.now() } = {}) {
  const nameOf = (uid) => {
    const u = (users || []).find(x => x && (x.uid === uid || x.id === uid));
    return u?.displayName || u?.name || null;
  };

  const reported = sessions
    .filter(s => s && s.status === NO_SHOW_STATUS)
    .map(s => {
      const rec = s.noShow || {};
      const reportedMs = rec.reportedAt ? Date.parse(rec.reportedAt) : NaN;
      return {
        id: s.id,
        teacherName: s.teacherName || nameOf(s.teacherId),
        parentName: nameOf(s.parentId),
        studentName: s.studentName || null,
        subject: s.subject || null,
        refundedMinor: Number(rec.amountRefunded) || 0,
        strikeNumber: Number(rec.strikeNumber) || null,
        reportedAt: Number.isFinite(reportedMs) ? new Date(reportedMs).toISOString() : null,
      };
    })
    // Newest report first — the operator's freshest problem on top.
    .sort((a, b) => (Date.parse(b.reportedAt || '') || 0) - (Date.parse(a.reportedAt || '') || 0));

  const suspected = sessions
    .filter(s => s && NO_SHOW_CONFIRMED_STATUSES.has(s.status) && !sessionClockedIn(s))
    .map(s => {
      const interval = slotIntervalMs(s.slot);
      if (!interval) return null;
      const graceEndsMs = interval.start + NO_SHOW_GRACE_MS;
      if (nowMs < graceEndsMs) return null;
      return {
        id: s.id,
        teacherName: s.teacherName || nameOf(s.teacherId),
        parentName: nameOf(s.parentId),
        studentName: s.studentName || null,
        subject: s.subject || null,
        heldMinor: s.escrowReleased === true ? 0 : (Number(s.cost) || 0),
        slotDay: s.slot?.day || null,
        slotTime: s.slot?.time || null,
        overdueMs: Math.max(0, nowMs - graceEndsMs),
      };
    })
    .filter(Boolean)
    // Most overdue first — the longest-silent lesson is the loudest.
    .sort((a, b) => b.overdueMs - a.overdueMs);

  return {
    reported: {
      count: reported.length,
      refundedMinor: reported.reduce((sum, r) => sum + r.refundedMinor, 0),
      items: reported.slice(0, NO_SHOW_LIST_CAP),
    },
    suspected: {
      count: suspected.length,
      heldMinor: suspected.reduce((sum, r) => sum + r.heldMinor, 0),
      items: suspected.slice(0, NO_SHOW_LIST_CAP),
    },
  };
}
