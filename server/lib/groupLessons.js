// ── Group Lessons (Emmanuel, 8 Dec 2026) ──────────────────────────────────
// A teacher opens a class; parents book SEATS in it. The class itself is
// a set of OCCURRENCE records in 'group_classes' — one per meeting —
// linked by a shared `groupRunId` when the teacher opens a weekly run.
// An occurrence holds NO money: every seat is an ordinary 'sessions'
// record with `groupClassId` set, created by the group booking routes
// through the same wallet → escrow movement as a one-to-one booking,
// released per seat by the parent's sign-off or the 24h backstop, and
// refunded per seat by the same reversal shape as a declined booking.
//
// Shapes mirror one-to-one booking exactly, because they ARE the
// one-to-one machinery pointed at occurrences:
//  - single: one occurrence, one seat;
//  - term series: a weekly run of occurrences (the recurringSeries
//    expansion), a parent books a seat in every remaining occurrence;
//  - monthly bundle: the canonical bundle tiers
//    (src/utils/bundlePackages.js) applied to consecutive occurrences
//    of a run — 8 / 12 / 16 seats at the tier's per-seat multiplier.
//
// The confirmation cutoff (the owner's final rule, 8 Dec 2026 — no
// minimum at all): an occurrence starts 'open'. At the cutoff —
// 24 hours before its start — it is settled exactly once: two or
// more active seats ⇒ 'confirmed' as a group (the teacher's minSeats
// is stored for display/advisory only and never gates this; a
// confirmed class then runs even if a parent later drops out);
// exactly one active seat ⇒ 'converted' — the lone seat detaches
// (groupClassId cleared, convertedFromGroupClassId kept as
// provenance) and becomes a standalone one-to-one session at the
// price already held in escrow, no refund and no top-up; no seats ⇒
// the empty occurrence closes. Settlement moves no money, is lazy
// (any read/write path that touches a past-cutoff occurrence settles
// it) with the cron as the backstop, and is idempotent: the status
// leaves 'open' only inside the per-run lock, so re-runs settle
// nothing twice.
import { parseSlotTimeToMinutes, slotIntervalMs, isActiveBookingStatus, SESSION_DURATION_MINUTES } from './security.js';
import { isValidSeriesDateString, formatSeriesDay } from './recurringSeries.js';
import { ALL_SUBJECTS } from '../../src/utils/subjectCatalogue.js';
import { isKnownLevel, normalizeLevelValue } from '../../src/utils/gradeLevels.js';

export const GROUP_MIN_SEATS_DEFAULT = 3;
export const GROUP_MAX_SEATS_DEFAULT = 8;
export const GROUP_SEATS_HARD_CAP = 12;
export const GROUP_MIN_SEATS_FLOOR = 2;
export const GROUP_CUTOFF_MS = 24 * 60 * 60 * 1000;
// A class must be created at least this far ahead so its confirmation
// cutoff (start − 24h) is always still in the future at creation.
export const GROUP_MIN_LEAD_MS = GROUP_CUTOFF_MS;

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// The instant an occurrence starts / its cutoff falls, on the same
// zone-aware timeline every other lesson path reads (slotIntervalMs).
export function groupClassStartMs(occurrence) {
  const interval = occurrence ? slotIntervalMs(occurrence.slot) : null;
  return interval ? interval.start : null;
}
export function groupClassCutoffMs(occurrence) {
  const start = groupClassStartMs(occurrence);
  return start === null ? null : start - GROUP_CUTOFF_MS;
}

// A seat counts toward capacity and the minimum while its booking is
// active (the platform's canonical active-status rule) — cancelled /
// rejected / refunded / expired / no-show seats free their place.
export function isActiveSeat(session) {
  return Boolean(session && session.groupClassId && isActiveBookingStatus(session.status));
}
export function activeSeatsFor(occurrenceId, seats) {
  return (seats || []).filter(s => s && s.groupClassId === occurrenceId && isActiveSeat(s));
}

// Validate + normalise a teacher's create-class payload. Returns
// { error } or the normalised fields (slot construction happens in
// expandGroupClassSlots — the caller supplies the schedule shape).
export function validateGroupClassInput(body) {
  const input = body && typeof body === 'object' ? body : {};
  const subject = str(input.subject);
  if (!subject || !ALL_SUBJECTS.includes(subject)) {
    return { error: 'Please choose a subject from the catalogue.' };
  }
  const levelRaw = str(input.level);
  if (!levelRaw || !isKnownLevel(normalizeLevelValue(levelRaw))) {
    return { error: 'Please choose the class level.' };
  }
  const level = normalizeLevelValue(levelRaw);
  const pricePerSeat = Number(input.pricePerSeat);
  if (!Number.isInteger(pricePerSeat) || pricePerSeat <= 0) {
    return { error: 'Please set a price per seat (in kobo — a positive whole number).' };
  }
  const minSeats = input.minSeats === undefined || input.minSeats === null || input.minSeats === ''
    ? GROUP_MIN_SEATS_DEFAULT : Number(input.minSeats);
  const maxSeats = input.maxSeats === undefined || input.maxSeats === null || input.maxSeats === ''
    ? GROUP_MAX_SEATS_DEFAULT : Number(input.maxSeats);
  if (!Number.isInteger(minSeats) || minSeats < GROUP_MIN_SEATS_FLOOR || minSeats > GROUP_SEATS_HARD_CAP) {
    return { error: `Minimum seats must be between ${GROUP_MIN_SEATS_FLOOR} and ${GROUP_SEATS_HARD_CAP}.` };
  }
  if (!Number.isInteger(maxSeats) || maxSeats < minSeats || maxSeats > GROUP_SEATS_HARD_CAP) {
    return { error: `Maximum seats must be between the minimum (${minSeats}) and ${GROUP_SEATS_HARD_CAP}.` };
  }
  const description = str(input.description).slice(0, 600);
  return { subject, level, pricePerSeat, minSeats, maxSeats, description };
}

// Build the occurrence slots for a create request. Shapes:
//  - { shape: 'single', startDate, time } → one slot;
//  - { shape: 'series', recurrence } → the validated weekly pattern,
//    expanded by the caller through recurringSeries (this helper only
//    builds the single slot; series expansion stays in one place).
export function buildSingleGroupSlot({ startDate, time } = {}) {
  const date = str(startDate);
  if (!isValidSeriesDateString(date)) {
    return { error: 'A group lesson needs a valid date.' };
  }
  const t = str(time);
  if (parseSlotTimeToMinutes(t) === null) {
    return { error: 'A group lesson needs a valid start time.' };
  }
  const [y, mo, d] = date.split('-').map(Number);
  const day = formatSeriesDay(new Date(Date.UTC(y, mo - 1, d)));
  return { slot: { day, dateString: date, time: t, durationMinutes: SESSION_DURATION_MINUTES } };
}

// The public view of an occurrence: everything a browsing parent needs
// and nothing about who else booked — the roster is never public.
export function publicGroupClassView(occurrence, seats, teacherSlim) {
  const active = activeSeatsFor(occurrence.id, seats);
  return {
    id: occurrence.id,
    groupRunId: occurrence.groupRunId || occurrence.id,
    teacherId: occurrence.teacherId,
    teacher: teacherSlim || null,
    subject: occurrence.subject,
    level: occurrence.level,
    description: occurrence.description || '',
    slot: occurrence.slot,
    timezone: occurrence.timezone || 'Africa/Lagos',
    pricePerSeat: occurrence.pricePerSeat,
    minSeats: occurrence.minSeats,
    maxSeats: occurrence.maxSeats,
    seatsBooked: active.length,
    seatsLeft: Math.max(0, occurrence.maxSeats - active.length),
    status: occurrence.status,
    // NO classLink here: the public view is unauthenticated, and the
    // meeting link is the key to a room with children in it. Booked
    // parents read it from their own seat session; the teacher reads
    // it from teacherGroupClassView below.
    createdAt: occurrence.createdAt || null,
  };
}

// The teacher's own view: the public fields plus the roster (the
// teacher needs names to teach the class and write per-child reports)
// and each seat's state.
export function teacherGroupClassView(occurrence, seats, teacherSlim) {
  const view = publicGroupClassView(occurrence, seats, teacherSlim);
  view.classLink = occurrence.classLink || '';
  // A converted occurrence's lone seat has detached (groupClassId
  // cleared) but stays on the teacher's roster via its provenance
  // stamp, so the teacher can still see who the lesson became.
  const mine = (seats || []).filter(s => s && (s.groupClassId === occurrence.id || s.convertedFromGroupClassId === occurrence.id));
  view.roster = mine.map(s => ({
    sessionId: s.id,
    studentName: s.studentName || '',
    parentId: s.parentId,
    status: s.status,
    cost: s.cost,
    attendance: s.attendance || null,
    escrowReleased: s.escrowReleased === true,
    hasReport: Boolean(s.lessonReport),
    bundleTier: s.bundleTier || null,
    groupShape: s.groupShape || 'single',
  }));
  return view;
}
