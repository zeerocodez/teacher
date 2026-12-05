// Lesson timing math, shared by the parent and teacher dashboards so both
// parties always see the SAME clock for a lesson.
//
// Every lesson is exactly 60 minutes (Emmanuel, 2 Dec 2026) and its start
// is the booked slot's start. The slot → timestamp conversion mirrors the
// canonical server rule (slotIntervalMs in server/lib/security.js).
//
// WHICH INSTANT a slot names (changed 4 Dec 2026, Emmanuel's decision —
// fix BOTH sides): the slot's day + time is a WALL time in the platform
// zone, Africa/Lagos — "Sat, Dec 5, 2026, 11:00 AM" is 11:00 in Lagos
// (10:00 UTC). The previous rule anchored the same strings to UTC
// midnight, so the platform's instant sat an hour after the time the
// parent and teacher agreed: the countdown overstated the wait by ~1h
// and the server's gates keyed off the shifted instant. This is NOT
// the viewer's local time either — a parent in London and a teacher in
// Lagos must still see the same instant; both sides convert the wall
// time in Africa/Lagos, with the Intl-based offset computation the
// server uses (and that utils/timezone.js uses for calendar invites,
// so invites and countdowns agree).
//
// WHICH date is the slot's calendar day (changed 4 Dec 2026): the display
// day ("Sat, Dec 5, 2026") is what the parent actually saw and picked, so
// when it carries a full calendar date it WINS over the ISO dateString.
// Reason: slots written by the old BookingModal carried a dateString
// produced by Date#toISOString() on a local-midnight date — in Lagos
// (UTC+1) that is the PREVIOUS day — so the countdown for Emmanuel's
// 5 Dec 11:00 lesson read "1H 36M" on 4 Dec: it counted to the wrong
// day entirely. The display day is parsed from its own components, never
// Date.parse (whose reading of the label depends on the runtime's zone
// and shifts the same way). When the label has no full date (weekday-only
// legacy records), the dateString rules exactly as before.

export const LESSON_DURATION_MINUTES = 60;

const DISPLAY_DAY_MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

// The display day's UTC-midnight timestamp, parsed from the label's own
// components ("Sat, Dec 5, 2026" / "Saturday, December 5, 2026"), or null
// when the label carries no full calendar date. This is the calendar
// DATE's identity; slotStartMs converts it into the platform-zone
// instant below. Kept in step with the identical helper in
// server/lib/security.js.
export function parseDisplayDayMs(day) {
  if (typeof day !== 'string') return null;
  const m = /([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})/.exec(day);
  if (!m) return null;
  const month = DISPLAY_DAY_MONTHS[m[1].slice(0, 3).toLowerCase()];
  if (month === undefined) return null;
  const d = Number(m[2]);
  if (d < 1 || d > 31) return null;
  return Date.UTC(Number(m[3]), month, d);
}

// ── Platform-zone conversion (kept in step with server/lib/security.js)
// The platform zone every slot wall time is expressed in.
export const PLATFORM_TIME_ZONE = 'Africa/Lagos';

// Offset (ms) of `timeZone`'s wall clock from UTC at an instant,
// computed from Intl parts. Identical to the server helper (and to
// the one in utils/timezone.js, which calendar invites use).
function zoneOffsetMs(timeZone, utcMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(utcMs));
    const v = {};
    for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
    const asUtc = Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute, v.second);
    return asUtc - Math.floor(utcMs / 1000) * 1000;
  } catch {
    return 0;
  }
}

// The UTC instant (ms) of a wall-clock time read in `timeZone`.
// Two-pass, so the offset in force at the answer decides.
function wallTimeToUtcMs(year, month, day, hours, minutes, timeZone = PLATFORM_TIME_ZONE) {
  const guess = Date.UTC(year, month, day, hours, minutes);
  let utcMs = guess - zoneOffsetMs(timeZone, guess);
  utcMs = guess - zoneOffsetMs(timeZone, utcMs);
  return utcMs;
}

// The slot's scheduled start as epoch ms, or null when the slot cannot be
// placed on a timeline (legacy records with unparseable day/time). The
// resolved calendar day (display day wins, else the ISO dateString) is
// read as a wall date in Africa/Lagos: its Lagos midnight plus the
// slot's time-of-day — for Lagos (UTC+1, no DST) the same instant
// wallTimeToUtcMs computes for the full wall time.
export function slotStartMs(slot) {
  if (!slot || !slot.time) return null;
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(String(slot.time).trim());
  if (!m) return null;
  let hours = Number(m[1]);
  const meridiem = m[3] ? m[3].toUpperCase() : null;
  if (meridiem) hours = (hours % 12) + (meridiem === 'PM' ? 12 : 0);
  else if (hours > 23) return null;
  let calendarDay = parseDisplayDayMs(slot.day);
  if (calendarDay === null && slot.dateString) {
    const dm = /^(\d{4})-(\d{2})-(\d{2})/.exec(slot.dateString);
    if (dm) calendarDay = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]));
  }
  if (calendarDay === null) return null;
  const d = new Date(calendarDay);
  const dayStart = wallTimeToUtcMs(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0);
  return dayStart + (hours * 60 + Number(m[2])) * 60000;
}

const DATE_LABEL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE_LABEL_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// The slot's calendar date as a full display label ("Sat, Dec 5,
// 2026") for dashboard headlines and cards (gap audit T1: weekday +
// time alone leaves the teacher guessing WHICH Saturday). Sources, in
// the same precedence the timing engine uses: a display day that
// already carries a full date is used verbatim; otherwise the ISO
// dateString is formatted from its own components (UTC — the slot's
// calendar frame, never the viewer's zone). A weekday-only legacy
// slot with no dateString has no date to show: the weekday is
// returned as-is rather than inventing one.
export function slotDateLabel(slot) {
  if (!slot) return '';
  if (parseDisplayDayMs(slot.day) !== null) return slot.day;
  if (typeof slot.dateString === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(slot.dateString);
    if (m) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      const weekday = DATE_LABEL_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
      return `${weekday}, ${DATE_LABEL_MONTHS[month - 1]} ${day}, ${year}`;
    }
  }
  return slot.day || '';
}

// Timing for a session at a moment in time.
// phase: 'unknown' (slot unparseable) | 'before' | 'live' | 'over'
export function getLessonTiming(session, nowMs) {
  const startMs = slotStartMs(session?.slot);
  if (startMs === null) return { startMs: null, endMs: null, phase: 'unknown' };
  const duration = Number(session?.durationMinutes) > 0
    ? Number(session.durationMinutes)
    : LESSON_DURATION_MINUTES;
  const endMs = startMs + duration * 60000;
  const phase = nowMs < startMs ? 'before' : nowMs < endMs ? 'live' : 'over';
  return { startMs, endMs, phase };
}

// ── Live-state + dashboard ordering helpers (Emmanuel, 5 Dec 2026) ────────
// A lesson has BEGUN when its own record says so — the teacher clocked
// in, the arrival handshake verified, or the status moved to
// In Progress — regardless of what the slot clock says. A lesson
// started early (parent confirmed at 17:51 for an 18:00 slot) is in
// progress at 17:55, and any surface still counting down to 18:00
// contradicts the lesson's live state.
export function hasLessonBegun(session) {
  if (!session) return false;
  return session.status === 'In Progress'
    || session.clockedIn === true
    || session.handshakeVerified === true
    || Boolean(session.clockInTime);
}

const TERMINAL_SESSION_STATUSES = new Set(['Completed', 'Cancelled', 'Rejected', 'Declined', 'Refunded', 'Expired', 'No Show']);

// Reading order for a parent's booked-session list: what needs the
// parent or is live right now first (begun lessons and lessons ended
// awaiting sign-off, earliest start first), then upcoming lessons
// soonest-first, then everything past/terminal, most recent first.
// Sessions whose slot cannot be placed sort last inside their group.
export function orderSessionsForDashboard(sessions, nowMs = Date.now()) {
  const startOf = (s) => slotStartMs(s?.slot);
  const groupOf = (s) => {
    if (!s || TERMINAL_SESSION_STATUSES.has(s.status)) return 2;
    if (s.lessonEnded || hasLessonBegun(s)) return 0;
    const start = startOf(s);
    if (start !== null && start <= nowMs) return 0; // start reached, awaiting arrival — needs eyes
    return 1;
  };
  return [...(sessions || [])].sort((a, b) => {
    const ga = groupOf(a);
    const gb = groupOf(b);
    if (ga !== gb) return ga - gb;
    const sa = startOf(a);
    const sb = startOf(b);
    if (sa === null && sb === null) return 0;
    if (sa === null) return 1;
    if (sb === null) return -1;
    return ga === 2 ? sb - sa : sa - sb;
  });
}

// The session the "Next Upcoming Class" hero should show: the
// soonest non-terminal lesson that is begun or still ahead (its
// 60 minutes not fully past). Null when there is none — a lesson
// whose time has fully elapsed belongs to the sign-off flow in the
// list, not to a "next class" hero.
export function nextUpcomingSession(sessions, nowMs = Date.now()) {
  const candidates = (sessions || []).filter((s) => {
    if (!s || TERMINAL_SESSION_STATUSES.has(s.status)) return false;
    if (hasLessonBegun(s)) return true;
    const timing = getLessonTiming(s, nowMs);
    return timing.phase === 'before' || timing.phase === 'live';
  });
  if (candidates.length === 0) return null;
  return orderSessionsForDashboard(candidates, nowMs)[0] || null;
}

// "60:00" → "00:01" countdown rendering for a remaining duration.
export function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// Coarse "starts in" rendering: "2d 4h", "3h 12m", or a MM:SS countdown
// once the lesson is under an hour away.
export function formatStartsIn(ms) {
  if (ms < 60 * 60000) return formatCountdown(ms);
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}
