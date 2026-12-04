// ── Bookable-slot generation (BookingModal) ─────────────────────────────────
// Slots come from the teacher's OWN availability grid — and nothing else.
//
// History (fixed 4 Dec 2026, Emmanuel's booking-calendar honesty item from
// the live money-loop run): the generator that lived inline in BookingModal
//   - started TOMORROW, so no same-day lesson could ever be booked;
//   - substituted invented default times (9:00 / 11:00 / 2:00 / 4:00 / 6:00)
//     for every weekday the teacher had left empty — parents were offered
//     lessons at times the teacher never published (manny2 declared Thu+Fri
//     only, yet the modal offered invented times all week);
//   - and if the grid produced nothing at all, invented three whole slots
//     ("10:00 AM" / "3:30 PM") out of thin air.
//
// The rules now:
//   - The window starts TODAY and runs 14 days. Today's slots are only the
//     ones still in the future (a slot whose start time has passed — or
//     whose time cannot be read well enough to prove it is ahead — is not
//     offered today).
//   - A day offers exactly the times in the teacher's grid for that
//     weekday (the legacy 'Tomorrow' key still applies to tomorrow, as
//     before). A day with no grid entry offers NO slots.
//   - No grid at all → no slots; the modal shows an honest empty state.
//
// Calendar math is done on the TEACHER's timezone wall clock, because slot
// times are published in it (see BookingModal's teacherTimezone): "today"
// is the teacher's today, and dateString is assembled from the zone-local
// calendar components — never Date#toISOString(), whose UTC conversion
// shifts the date by the zone offset (the off-by-one behind the wrong
// lesson countdown fixed alongside this in lessonTime.js).

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// '9:00 AM' → 540, '2:00 PM' → 840, '14:30' → 870, '9 AM' → 540.
// Returns null when the string carries no readable time of day.
export function parseSlotMinutes(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value.trim());
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3] ? m[3].toUpperCase() : null;
  if (meridiem) {
    hours = (hours % 12) + (meridiem === 'PM' ? 12 : 0);
  } else if (hours > 23) {
    return null;
  }
  if (minutes > 59) return null;
  return hours * 60 + minutes;
}

// The wall-clock calendar parts of `now` in `timezone`
// ({ year, month, day, hour, minute }). Falls back to the runtime's local
// parts when the zone name is unusable, so slot generation never crashes
// on a bad stored timezone.
function zoneCalendarParts(now, timezone) {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', hour12: false,
    });
    const parts = {};
    for (const part of fmt.formatToParts(now)) {
      if (part.type !== 'literal') parts[part.type] = Number(part.value);
    }
    if (Number.isFinite(parts.year) && Number.isFinite(parts.month) && Number.isFinite(parts.day)) {
      return {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: Number.isFinite(parts.hour) ? parts.hour % 24 : 0,
        minute: Number.isFinite(parts.minute) ? parts.minute : 0,
      };
    }
  } catch { /* unusable zone name — fall through to local parts */ }
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    hour: now.getHours(),
    minute: now.getMinutes(),
  };
}

const pad2 = (n) => String(n).padStart(2, '0');

// The next `days` days of bookable slots (starting today) for a teacher
// availability grid, as [{ day, time, dateString }] in calendar order.
// `day` is the same en-US display label the modal has always used
// ("Sat, Dec 5, 2026"); `dateString` is that same calendar date as
// YYYY-MM-DD in the teacher's zone.
export function generateUpcomingSlots(availability, { now = new Date(), timezone = 'Africa/Lagos', days = 14 } = {}) {
  const slotsList = [];
  if (!availability || typeof availability !== 'object') return slotsList;
  const keys = Object.keys(availability);
  if (keys.length === 0) return slotsList;

  const start = zoneCalendarParts(now, timezone);
  const nowMinutes = start.hour * 60 + start.minute;

  for (let offset = 0; offset < days; offset++) {
    // Calendar arithmetic on a UTC-anchored date built from the zone's
    // Y/M/D components — immune to the runtime's own zone and DST.
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + offset));
    const weekday = DAY_NAMES[date.getUTCDay()];
    const dateString = `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
    const formattedDay = date.toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    });

    let times = null;
    if (offset === 1 && (availability['Tomorrow'] || availability['tomorrow'])) {
      times = availability['Tomorrow'] || availability['tomorrow'];
    } else {
      const matchedKey = keys.find((k) => k.toLowerCase() === weekday.toLowerCase());
      if (matchedKey) times = availability[matchedKey];
    }
    if (!Array.isArray(times) || times.length === 0) continue; // no grid entry → no slots that day

    for (const time of times) {
      if (offset === 0) {
        // Today: only times still ahead on the teacher's wall clock.
        const slotMinutes = parseSlotMinutes(time);
        if (slotMinutes === null || slotMinutes <= nowMinutes) continue;
      }
      slotsList.push({ day: formattedDay, time, dateString });
    }
  }
  return slotsList;
}
