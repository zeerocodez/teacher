// Bird's-eye summary bands for the teacher and parent dashboards
// (Emmanuel, 4 Dec 2026: "teacher should have a bird's eye view of what
// is happening in his dashboard once he lands there" — "same for parents
// dashboard. don't keep them guessing.").
//
// HONESTY RULE: every number here is computed from data the dashboards
// already load — no new endpoints, no estimates, no invented figures.
// A card is only produced when its source data is present (an array, or
// a wallet object with a numeric balance); absent data omits the card
// rather than approximating it. Empty-but-loaded data renders the true
// zero state.
//
// Money is formatted by a caller-supplied formatMoney so each dashboard
// keeps its own established currency rendering (the teacher wallet row
// formats raw values; the parent chip converts minor units first).
import { getLessonTiming, slotDateLabel } from './lessonTime.js';

// Sessions whose lesson is still to come (or live right now), earliest
// first. A session only counts when its slot can be placed on the shared
// timeline — a legacy record with an unparseable slot cannot honestly be
// called "next", so it is excluded here (it still counts as a classroom
// in the raw tallies below, exactly as the sections themselves list it).
export function upcomingSessions(sessions, nowMs) {
  if (!Array.isArray(sessions)) return [];
  return sessions
    .filter(s => s && s.status !== 'Completed')
    .map(s => ({ session: s, timing: getLessonTiming(s, nowMs) }))
    .filter(({ timing }) => timing.phase === 'before' || timing.phase === 'live')
    .sort((a, b) => a.timing.startMs - b.timing.startMs)
    .map(({ session }) => session);
}

function slotLabel(session) {
  const slot = session?.slot || {};
  return [slot.day, slot.time].filter(Boolean).join(' · ');
}

// Classroom list order (gap audit T1): the teacher's classrooms were
// rendered in raw server order, so "what's next" meant scanning the
// whole list. Upcoming and live lessons come first in chronological
// order; everything else (past, completed) follows, most recent
// first; a session whose slot cannot be placed keeps its relative
// order at the end rather than jumping the queue on a guess.
export function sortClassrooms(sessions, nowMs = Date.now()) {
  if (!Array.isArray(sessions)) return [];
  const decorated = sessions.map((s, i) => ({ s, i, timing: getLessonTiming(s, nowMs) }));
  const isUpcoming = (d) => d.timing.phase === 'before' || d.timing.phase === 'live';
  const upcoming = decorated.filter(isUpcoming).sort((a, b) => a.timing.startMs - b.timing.startMs);
  const rest = decorated.filter(d => !isUpcoming(d)).sort((a, b) => {
    if (a.timing.startMs === null && b.timing.startMs === null) return a.i - b.i;
    if (a.timing.startMs === null) return 1;
    if (b.timing.startMs === null) return -1;
    return b.timing.startMs - a.timing.startMs;
  });
  return [...upcoming, ...rest].map(d => d.s);
}

// Pre-lesson context (gap audit T2): the previous lesson's
// Communication Book note for the SAME child with this teacher,
// surfaced on the next session's card — "what we covered last time"
// where the teacher is about to teach, instead of buried on the past
// session's card. A previous lesson is an earlier session (by the
// shared timeline) carrying a comm-book note; when this session's own
// slot cannot be placed, a Completed earlier record still counts.
// Nothing earlier with a note → null, and the card renders no strip.
export function previousLessonContext(sessions, session, nowMs = Date.now()) {
  if (!Array.isArray(sessions) || !session) return null;
  const thisStart = getLessonTiming(session, nowMs).startMs;
  const candidates = sessions.filter(s => {
    if (!s || s.id === session.id || !s.communicationBook) return false;
    const sameStudent = (session.studentId && s.studentId === session.studentId) ||
      (!session.studentId && s.studentName && session.studentName && s.studentName === session.studentName);
    if (!sameStudent) return false;
    const start = getLessonTiming(s, nowMs).startMs;
    if (thisStart !== null && start !== null) return start < thisStart;
    return s.status === 'Completed';
  });
  candidates.sort((a, b) => (getLessonTiming(b, nowMs).startMs || 0) - (getLessonTiming(a, nowMs).startMs || 0));
  const prev = candidates[0];
  if (!prev) return null;
  const book = prev.communicationBook;
  return {
    sessionId: prev.id,
    dateLabel: slotDateLabel(prev.slot),
    classSummary: book.classSummary || '',
    topicsCovered: book.topicsCovered || '',
    nextFocus: book.nextFocus || '',
    homework: book.homework || '',
  };
}

// Teacher Overview & Bookings band. Input mirrors TeacherDashboard state:
// bookingRequests (pending confirmations), activeSessions (classrooms),
// wallet { balance, escrow }.
export function teacherBirdsEye({ bookingRequests, activeSessions, wallet, nowMs = Date.now(), formatMoney } = {}) {
  const cards = [];

  if (Array.isArray(bookingRequests)) {
    const requestCount = bookingRequests.length;
    // Reschedules awaiting THIS teacher's answer never appear in
    // bookingRequests — they sit on confirmed bookings in the
    // classrooms list, where the Accept/Decline panel lives. Counting
    // only new requests told the teacher "0 pending" while a decision
    // sat waiting on a classroom card (Emmanuel, 4 Dec 2026). A
    // proposal awaits the teacher when someone else proposed it on
    // the teacher's own session (proposedBy !== the session's
    // teacherId) — the same rule the parent band applies in mirror.
    const reschedules = Array.isArray(activeSessions)
      ? activeSessions.filter(s =>
          s && s.rescheduleRequest && s.rescheduleRequest.status === 'Pending_Approval' &&
          s.rescheduleRequest.proposedBy !== s.teacherId
        ).length
      : 0;
    const count = requestCount + reschedules;
    cards.push({
      id: 'requests',
      label: 'Needs your response',
      headline: String(count),
      detail: count > 0
        ? `${reschedules} reschedule${reschedules === 1 ? '' : 's'} · ${requestCount} new request${requestCount === 1 ? '' : 's'}`
        : 'All caught up',
      highlight: count > 0,
      // Land where the work is: a waiting reschedule is answered on
      // its classroom card; otherwise the requests section.
      target: { kind: 'scroll', anchor: reschedules > 0 ? 'teacher-active-classrooms' : 'teacher-booking-requests' }
    });
  }

  if (Array.isArray(activeSessions)) {
    const upcoming = upcomingSessions(activeSessions, nowMs);
    const next = upcoming[0] || null;
    // Next-lesson upgrade (gap audit T1): the headline carries the
    // FULL calendar date (slotDateLabel — a weekday alone leaves the
    // teacher guessing which Saturday), the detail names the subject,
    // and tapping the card opens that lesson's Lesson Home directly
    // instead of merely scrolling to the list.
    cards.push({
      id: 'next-lesson',
      label: 'Next lesson',
      headline: next
        ? ([slotDateLabel(next.slot), next.slot?.time].filter(Boolean).join(' · ') || 'Scheduled')
        : 'No lessons scheduled',
      detail: next
        ? `${next.studentName || 'Student'}${next.subject ? ` · ${next.subject}` : ''} · ${upcoming.length} upcoming`
        : 'Confirmed lessons will appear here',
      highlight: false,
      target: next
        ? { kind: 'lesson-home', sessionId: next.id }
        : { kind: 'scroll', anchor: 'teacher-active-classrooms' }
    });

    const students = new Set(activeSessions.map(s => s?.studentName).filter(Boolean));
    cards.push({
      id: 'classrooms',
      label: 'Active classrooms',
      headline: String(activeSessions.length),
      detail: students.size > 0 ? `${students.size} student${students.size === 1 ? '' : 's'}` : 'No students yet',
      highlight: false,
      target: { kind: 'scroll', anchor: 'teacher-active-classrooms' }
    });
  }

  if (wallet && typeof wallet.balance === 'number' && typeof formatMoney === 'function') {
    const escrow = typeof wallet.escrow === 'number' ? wallet.escrow : 0;
    cards.push({
      id: 'money',
      label: 'Wallet balance',
      headline: formatMoney(wallet.balance),
      detail: escrow > 0
        ? `${formatMoney(escrow)} in escrow (pending release)${Number(wallet.escrowCount) > 0 ? ` · ${wallet.escrowCount} booking${wallet.escrowCount === 1 ? '' : 's'} held` : ''}`
        : 'Nothing held in escrow',
      highlight: false,
      target: { kind: 'tab', tab: 'earnings' }
    });
  }

  return cards;
}

// Booking statuses that no longer hold a place (mirrors the server's
// INACTIVE_BOOKING_STATUSES in server/lib/security.js): a cancelled or
// refunded booking's price says nothing about what the family pays.
const INACTIVE_BOOKING_STATUSES = new Set(['Cancelled', 'Rejected', 'Refunded', 'Expired', 'No Show']);

// Wallet runway (gap audit P3, Emmanuel, 4 Dec 2026): "covers ~N more
// lessons" — computed ONLY from the family's own booked lesson prices
// (the `cost` on their sessions), never a platform average or a
// teacher's listed rate. With mixed booked prices the divisor is the
// HIGHEST booked price — the conservative reading, so the promise can
// only over-deliver. A family with no priced booking history gets
// null: the runway is omitted rather than invented.
export function walletRunway({ balanceMinor, sessions } = {}) {
  if (typeof balanceMinor !== 'number' || !Array.isArray(sessions)) return null;
  const prices = sessions
    .filter(s => s && !INACTIVE_BOOKING_STATUSES.has(s.status))
    .map(s => Number(s.cost))
    .filter(c => Number.isFinite(c) && c > 0);
  if (prices.length === 0) return null;
  const priceMinor = Math.max(...prices);
  return {
    priceMinor,
    uniform: prices.every(p => p === priceMinor),
    lessonsCovered: Math.floor(Math.max(0, balanceMinor) / priceMinor),
  };
}

// Parent dashboard band. Input mirrors ParentDashboard data:
// sessions = booked sessions (the same list the sessions section renders),
// students = the parent's children, walletBalance / escrowBalance props,
// currentUserUid identifies reschedule proposals made by someone else
// (those are the ones waiting on THIS parent's tap).
export function parentBirdsEye({ sessions, students, walletBalance, escrowBalance, currentUserUid, nowMs = Date.now(), formatMoney } = {}) {
  const cards = [];

  if (Array.isArray(sessions)) {
    const upcoming = upcomingSessions(sessions, nowMs);
    const next = upcoming[0] || null;
    cards.push({
      id: 'next-lesson',
      label: 'Next lesson',
      headline: next ? (slotLabel(next) || 'Scheduled') : 'No lessons scheduled',
      detail: next
        ? `${next.studentName || 'Your child'} with ${next.teacherName || 'tutor'} · ${upcoming.length} upcoming`
        : 'Booked lessons will appear here',
      highlight: false,
      target: { kind: 'scroll', anchor: 'parent-sessions-list' }
    });

    // Waiting on the parent: lessons ended but not yet signed off (the
    // amber sign-off banner on each session card), reschedule proposals
    // from the other party still awaiting a response, and lesson-start
    // confirmations the teacher has requested (the parent's one tap is
    // what starts the lesson clock — it must not get lost).
    const signOffs = sessions.filter(s => s && s.lessonEnded && s.status !== 'Completed').length;
    const reschedules = sessions.filter(s =>
      s && s.rescheduleRequest && s.rescheduleRequest.status === 'Pending_Approval' &&
      s.rescheduleRequest.proposedBy !== currentUserUid
    ).length;
    const startConfirmations = sessions.filter(s =>
      s && !s.handshakeVerified && !s.clockedIn &&
      s.startConfirmationRequest && s.startConfirmationRequest.status === 'Pending'
    ).length;
    const waiting = signOffs + reschedules + startConfirmations;
    const parts = [];
    if (startConfirmations > 0) parts.push(`${startConfirmations} lesson start${startConfirmations === 1 ? '' : 's'} to confirm`);
    if (signOffs > 0) parts.push(`${signOffs} to sign off`);
    if (reschedules > 0) parts.push(`${reschedules} reschedule${reschedules === 1 ? '' : 's'} to answer`);
    cards.push({
      id: 'actions',
      label: 'Waiting on you',
      headline: String(waiting),
      detail: waiting > 0 ? parts.join(' · ') : 'Nothing needs your tap',
      highlight: waiting > 0,
      target: { kind: 'scroll', anchor: 'parent-sessions-list' }
    });
  }

  if (typeof walletBalance === 'number' && typeof formatMoney === 'function') {
    const detailParts = [
      typeof escrowBalance === 'number' && escrowBalance > 0
        ? `${formatMoney(escrowBalance)} held in escrow`
        : 'No funds held in escrow'
    ];
    // Runway (P3): balance translated into lessons, from the family's
    // own booked prices — appended only when a real booked price
    // exists to divide by.
    const runway = walletRunway({ balanceMinor: walletBalance, sessions });
    if (runway) {
      detailParts.push(runway.lessonsCovered > 0
        ? `Covers ~${runway.lessonsCovered} more lesson${runway.lessonsCovered === 1 ? '' : 's'} at ${formatMoney(runway.priceMinor)} each`
        : `Won't cover a full lesson at ${formatMoney(runway.priceMinor)} — top up before booking`);
    }
    cards.push({
      id: 'wallet',
      label: 'Wallet balance',
      headline: formatMoney(walletBalance),
      detail: detailParts.join(' · '),
      highlight: false,
      target: { kind: 'tab', tab: 'billing' }
    });
  }

  if (Array.isArray(sessions) || Array.isArray(students)) {
    const classrooms = Array.isArray(sessions)
      ? sessions.filter(s => s && s.status !== 'Completed').length
      : null;
    const children = Array.isArray(students) ? students.length : null;
    const parts = [];
    if (children !== null) parts.push(`${children} child${children === 1 ? '' : 'ren'}`);
    cards.push({
      id: 'family',
      label: 'Active classrooms',
      headline: classrooms !== null ? String(classrooms) : '—',
      detail: parts.length > 0 ? parts.join(' · ') : 'Your family at a glance',
      highlight: false,
      target: { kind: 'scroll', anchor: 'parent-sessions-list' }
    });
  }

  return cards;
}
