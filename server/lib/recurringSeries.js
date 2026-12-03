// ── Recurring term booking (Phase 4, Emmanuel's phase programme) ──────────
// Parents buy TERMS — a run of weekly lessons across a school term — but
// the platform historically sold single hours, so a 10-lesson term meant
// repeating the whole booking flow 10 times.
//
// A series is NOT a new money object. It is a set of ORDINARY sessions
// created by the one existing booking path (POST /api/sessions/book in
// server/server.js) and linked by a shared `seriesId` (plus each
// session's `seriesIndex` / `seriesCount`). Every session keeps the
// standard lifecycle: its own escrow hold, accept/decline, arrival PIN,
// lesson timer, sign-off / 24h release, and a full refund on decline or
// expiry. This module only owns the recurrence maths: validating the
// pattern, expanding it into ordinary slots, and finding EVERY slot
// conflict (a series is refused whole, with all clashing dates named).
//
// The expansion happens SERVER-SIDE from { startDate, time, lessons } —
// the client never supplies the occurrence list, so a "series" cannot
// smuggle in arbitrary slots. Slot times are the teacher's wall-clock
// times (the booking route stamps the teacher's stored timezone onto
// each session, exactly as for manual bookings).
//
// Bounds: 4–16 weekly lessons. Under 4, a "series" is just a few single
// bookings and the term framing is meaningless; a Nigerian school term
// runs ~10–14 weeks, and 16 caps a parent's up-front escrow exposure
// while covering the longest terms with room to spare.
import {
  parseSlotTimeToMinutes,
  slotsOverlap,
  isActiveBookingStatus,
  SESSION_DURATION_MINUTES,
} from './security.js';

export const SERIES_MIN_LESSONS = 4;
export const SERIES_MAX_LESSONS = 16;
export const SERIES_DEFAULT_LESSONS = 10;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Strict yyyy-mm-dd AND a real calendar date (2026-02-30 is rejected —
// Date.UTC would silently roll it into March).
export function isValidSeriesDateString(value) {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value.trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// Validate a client-supplied recurrence pattern. Returns either
// { error } or the normalised { startDate, time, lessons }.
export function validateRecurrence(recurrence) {
  if (!recurrence || typeof recurrence !== 'object' || Array.isArray(recurrence)) {
    return { error: 'A weekly series needs a start date, a time and a lesson count.' };
  }
  const startDate = typeof recurrence.startDate === 'string' ? recurrence.startDate.trim() : '';
  if (!isValidSeriesDateString(startDate)) {
    return { error: 'A weekly series needs a valid first lesson date.' };
  }
  const time = typeof recurrence.time === 'string' ? recurrence.time.trim() : '';
  if (parseSlotTimeToMinutes(time) === null) {
    return { error: 'A weekly series needs a valid lesson time.' };
  }
  const lessons = Number(recurrence.lessons);
  if (!Number.isInteger(lessons) || lessons < SERIES_MIN_LESSONS || lessons > SERIES_MAX_LESSONS) {
    return { error: `A weekly series runs for ${SERIES_MIN_LESSONS} to ${SERIES_MAX_LESSONS} lessons — please choose a lesson count in that range.` };
  }
  return { startDate, time, lessons };
}

// The display-day format the booking client uses ("Mon, Dec 8, 2026"),
// computed in UTC so the label always matches the dateString.
export function formatSeriesDay(dateUtc) {
  return dateUtc.toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

// Expand a validated pattern into ordinary booking slots: the same
// weekday + wall-clock time, stepping 7 days from the first lesson.
// The weekday is implicit in startDate (the parent picks the first
// lesson from the teacher's published availability, which is weekly).
export function expandWeeklySeries({ startDate, time, lessons }) {
  const [y, mo, d] = startDate.split('-').map(Number);
  const slots = [];
  for (let i = 0; i < lessons; i++) {
    const date = new Date(Date.UTC(y, mo - 1, d + i * 7));
    slots.push({
      day: formatSeriesDay(date),
      dateString: date.toISOString().split('T')[0],
      time,
      durationMinutes: SESSION_DURATION_MINUTES,
    });
  }
  return slots;
}

// EVERY conflict between the requested slots and a teacher's existing
// ACTIVE sessions (plus duplicates inside the request itself) — unlike
// findSlotConflict, which stops at the first hit. A series is refused
// as a whole, and the parent is told each clashing date so they can
// pick a different start or time in one pass.
export function findAllSlotConflicts(existingSessions, teacherId, slots) {
  const actives = (existingSessions || []).filter(s =>
    s && s.teacherId === teacherId && isActiveBookingStatus(s.status) && s.slot
  );
  const conflicts = [];
  (slots || []).forEach((slot, i) => {
    for (let j = 0; j < i; j++) {
      if (slotsOverlap(slots[j], slot)) {
        conflicts.push({ slot, duplicate: true });
        return;
      }
    }
    const hit = actives.find(s => slotsOverlap(s.slot, slot));
    if (hit) conflicts.push({ slot, session: hit });
  });
  return conflicts;
}
