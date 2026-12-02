// Lesson timing math, shared by the parent and teacher dashboards so both
// parties always see the SAME clock for a lesson.
//
// Every lesson is exactly 60 minutes (Emmanuel, 2 Dec 2026) and its start
// is the booked slot's start. The slot → timestamp conversion mirrors the
// canonical server rule (slotIntervalMs in server/lib/security.js) and the
// identical copy in BookingModal: the slot's calendar day as a UTC-midnight
// timestamp (from the ISO dateString, falling back to parsing the display
// day) plus the slot's time-of-day in minutes. Do not "improve" this to
// local time — both sides must agree with the server, not with the viewer's
// timezone arithmetic.

export const LESSON_DURATION_MINUTES = 60;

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
  let dayStart = null;
  if (slot.dateString) {
    const dm = /^(\d{4})-(\d{2})-(\d{2})/.exec(slot.dateString);
    if (dm) dayStart = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]));
  }
  if (dayStart === null && slot.day) {
    const parsed = Date.parse(slot.day);
    if (Number.isFinite(parsed)) {
      const d = new Date(parsed);
      dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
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
