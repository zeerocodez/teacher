// ── Admin Money-Loop Pulse (GET /api/admin/stats → `pulse`) ────────────
// Emmanuel, 4 Dec 2026 (dashboard gap audit A3 + the stuck half of A2):
// the admin landing must show the money loop MOVING — bookings made
// today, lessons scheduled today, reviews that arrived today — and the
// loop's most likely silent stall: a lesson that ended and is still
// waiting for the parent's sign-off, its escrow frozen, invisible to
// the operator until somebody complains.
//
// AUDIT BASIS (every figure names the stored records it counts):
//   - Bookings today: 'sessions' created inside today's Africa/Lagos
//     window (db-stamped createdAt) whose CURRENT status is an active
//     booking status — the same discipline the money view applies to
//     booking value, so a refunded/expired booking never inflates it.
//   - Lessons today: active-status sessions whose slot calendar date
//     IS Lagos today. The slot's calendar day comes from the canonical
//     slotCalendarDayMs (display day wins over dateString, exactly as
//     the timing engine reads it); its UTC y/m/d is the calendar date
//     the parent picked, compared against Lagos today's y/m/d.
//   - Reviews today: 'reviews' whose business stamp (`date`, the field
//     the insert writes) — createdAt as fallback — falls in the window.
//   - Sign-offs pending: sessions with lessonEnded === true and status
//     !== 'Completed' (the parent band's sign-off condition). Money
//     still held sums `cost` only where escrowReleased !== true — a
//     session the 24h cron already released is still listed (the review
//     / record is outstanding) but holds no money, and says so via its
//     own heldMinor of 0.
// All windows are Africa/Lagos calendar windows resolved through
// adminMoney's resolveMoneyPeriod — one boundary definition for the
// whole admin surface, never a second hand-rolled offset.
import { resolveMoneyPeriod, lagosYmd } from './adminMoney.js';
import { isActiveBookingStatus, slotCalendarDayMs } from './security.js';

// A record's business timestamp: the preferred field first, the db
// insert stamp as fallback. Unparseable/missing → null (the record
// belongs to no window — never silently counted).
function tsOf(rec, fields) {
  for (const f of fields) {
    const v = rec?.[f];
    if (v) {
      const t = Date.parse(v);
      if (!Number.isNaN(t)) return t;
    }
  }
  return null;
}

const inWindow = (t, startMs, endMs) => t !== null && t >= startMs && t < endMs;

// The stuck sign-off list is an operator chase list, not a data export:
// the oldest waits surface first and the payload stays bounded. The
// count and held total always cover ALL stuck sessions — the cap only
// limits how many rows ride along.
export const STUCK_SIGNOFF_LIST_CAP = 25;

export function computeAdminPulse({ sessions = [], reviews = [], nowMs = Date.now() } = {}) {
  const today = resolveMoneyPeriod({ period: 'today' }, new Date(nowMs));
  const todayYmd = lagosYmd(new Date(nowMs));

  const bookingsToday = sessions.filter(s =>
    s && isActiveBookingStatus(s.status) &&
    inWindow(tsOf(s, ['createdAt']), today.startMs, today.endMs)
  ).length;

  const lessonsToday = sessions.filter(s => {
    if (!s || !isActiveBookingStatus(s.status)) return false;
    const dayStart = slotCalendarDayMs(s.slot);
    if (dayStart === null) return false;
    const d = new Date(dayStart);
    return d.getUTCFullYear() === todayYmd.y &&
      (d.getUTCMonth() + 1) === todayYmd.m &&
      d.getUTCDate() === todayYmd.d;
  }).length;

  const reviewsToday = reviews.filter(r =>
    r && inWindow(tsOf(r, ['date', 'createdAt']), today.startMs, today.endMs)
  ).length;

  const stuck = sessions
    .filter(s => s && s.lessonEnded === true && s.status !== 'Completed')
    .map(s => {
      const endedMs = tsOf(s, ['lessonEndedAt', 'updatedAt', 'createdAt']);
      const heldMinor = s.escrowReleased === true ? 0 : (Number(s.cost) || 0);
      return {
        id: s.id,
        studentName: s.studentName || null,
        teacherName: s.teacherName || null,
        subject: s.subject || null,
        heldMinor,
        lessonEndedAt: endedMs !== null ? new Date(endedMs).toISOString() : null,
        ageMs: endedMs !== null ? Math.max(0, nowMs - endedMs) : null,
      };
    })
    // Oldest wait first; a session with no readable end stamp sorts
    // last rather than pretending to be the oldest.
    .sort((a, b) => {
      if (a.ageMs === null && b.ageMs === null) return 0;
      if (a.ageMs === null) return 1;
      if (b.ageMs === null) return -1;
      return b.ageMs - a.ageMs;
    });

  return {
    bookingsToday,
    lessonsToday,
    reviewsToday,
    signOffsPending: {
      count: stuck.length,
      heldMinor: stuck.reduce((sum, s) => sum + s.heldMinor, 0),
      oldestAgeMs: stuck.length > 0 ? stuck[0].ageMs : null,
      items: stuck.slice(0, STUCK_SIGNOFF_LIST_CAP),
    },
  };
}
