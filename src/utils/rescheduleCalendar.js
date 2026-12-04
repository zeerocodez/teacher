// ── Reschedule calendar helpers ─────────────────────────────────────────────
// Pure calendar math for the Reschedule Session picker's month grid,
// shared by ParentDashboard and its tests. The slots themselves come
// from src/utils/bookingSlots.js (generateUpcomingSlots) — the SAME
// generator the booking modal uses — so a day is selectable in the
// reschedule picker exactly when the teacher could be booked that day:
// their own published availability, today included, future times only,
// nothing invented. This module only lays those slots out as a month.
//
// All date math is done on UTC-anchored components built from the
// YYYY-MM-DD dateStrings the generator emits — a calendar date's
// weekday and month layout are the same in every timezone, and
// Date#toISOString()/local-midnight constructions would shift the day
// (the off-by-one class bookingSlots.js documents).

const pad2 = (n) => String(n).padStart(2, '0');

export function slotDateString(year, monthIndex, day) {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

// '2026-12-05' → { year: 2026, month: 11 (0-based), day: 5 } or null.
export function parseSlotDateString(dateString) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof dateString === 'string' ? dateString : '');
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) };
}

// Group generated slots by their calendar date, preserving order.
export function groupSlotsByDate(slots) {
  const byDate = new Map();
  for (const slot of Array.isArray(slots) ? slots : []) {
    if (!slot || !slot.dateString) continue;
    if (!byDate.has(slot.dateString)) byDate.set(slot.dateString, []);
    byDate.get(slot.dateString).push(slot);
  }
  return byDate;
}

export function monthTitle(year, monthIndex) {
  return new Date(Date.UTC(year, monthIndex, 1)).toLocaleDateString('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

export function shiftMonth(year, monthIndex, delta) {
  const d = new Date(Date.UTC(year, monthIndex + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
}

// Comparable month number, for bounding prev/next navigation.
export function monthOrdinal(year, monthIndex) {
  return year * 12 + monthIndex;
}

// The month grid for (year, monthIndex): whole weeks, Sunday first.
// Every cell: { dateString, dayOfMonth, inMonth, selectable, isToday }.
// A cell is selectable ONLY when `selectableDates` (the dateStrings the
// slot generator produced) contains its date — past days and days the
// teacher does not teach can never be picked.
export function calendarMonthGrid(year, monthIndex, selectableDates, todayString) {
  const selectable = selectableDates instanceof Set ? selectableDates : new Set(selectableDates || []);
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const leadDays = first.getUTCDay(); // Sunday-first offset of the 1st
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cellCount = Math.ceil((leadDays + daysInMonth) / 7) * 7;
  const cells = [];
  for (let i = 0; i < cellCount; i++) {
    const d = new Date(Date.UTC(year, monthIndex, 1 - leadDays + i));
    const dateString = slotDateString(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    cells.push({
      dateString,
      dayOfMonth: d.getUTCDate(),
      inMonth: d.getUTCMonth() === monthIndex,
      selectable: selectable.has(dateString),
      isToday: dateString === todayString,
    });
  }
  return cells;
}
