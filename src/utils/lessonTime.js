// Lesson timing math, shared by the parent and teacher dashboards so both
// parties always see the SAME clock for a lesson.
//
// Every lesson is exactly 60 minutes (Emmanuel, 2 Dec 2026) and its start
// is the booked slot's start. The slot → timestamp conversion mirrors the
// canonical server rule (slotIntervalMs in server/lib/security.js): the
// slot's calendar day as a UTC-midnight timestamp plus the slot's
// time-of-day in minutes. Do not "improve" this to local time — both
// sides must agree with the server, not with the viewer's timezone
// arithmetic.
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
// when the label carries no full calendar date. Kept in step with the
// identical helper in server/lib/security.js.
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

// The slot's scheduled start as epoch ms, or null when the slot cannot be
// placed on a timeline (legacy records with unparseable day/time).
export function slotStartMs(slot) {
  if (!slot || !slot.time) return null;
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(String(slot.time).trim());
  if (!m) return null;
  let hours = Number(m[1]);
  const meridiem = m[3] ? m[3].toUpperCase() : null;
  if (meridiem) hours = (hours % 12) + (meridiem === 'PM' ? 12 : 0);
  else if (hours > 23) return null;
  let dayStart = parseDisplayDayMs(slot.day);
  if (dayStart === null && slot.dateString) {
    const dm = /^(\d{4})-(\d{2})-(\d{2})/.exec(slot.dateString);
    if (dm) dayStart = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]));
  }
  if (dayStart === null) return null;
  return dayStart + (hours * 60 + Number(m[2])) * 60000;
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
