// ── Teacher availability facets (Phase 6) ───────────────────────────────────
// The directory's availability filters (Evenings / Weekends) are derived
// from ONE source of truth: the teacher's own stored weekly availability
// grid, `teacher.availability` — the day → slot-times map the teacher
// picks in onboarding ("Weekly Booking Hours Calendar") and edits in
// their dashboard, and the same grid BookingModal generates bookable
// slots from and matching.js scores on.
//
//   { Monday: ['9:00 AM', '6:00 PM'], Saturday: ['10:00 AM'], … }
//
// Honesty rules (the reason this module exists):
//   - A teacher who never declared a grid matches NOTHING here. The
//     public-record builder substitutes a default grid for display /
//     booking purposes when none is stored — that default is NOT a
//     declaration, so mapped public records carry an explicit
//     `availabilityDeclared` flag (server/server.js,
//     buildPublicTeacherRecord) and this module refuses to read facets
//     from a record flagged undeclared. Raw stored records carry no
//     flag; their grid IS the stored truth.
//   - A slot string that cannot be parsed cannot prove an evening.
//     Weekend membership needs no parsing — the day key itself is the
//     declaration.
//   - Filters compose with AND: every selected facet must hold.

export const AVAILABILITY_FACETS = [
  { id: 'evenings', label: 'Evenings', detail: 'From 5:00 PM' },
  { id: 'weekends', label: 'Weekends', detail: 'Saturday & Sunday' },
];

export const AVAILABILITY_FACET_IDS = AVAILABILITY_FACETS.map((f) => f.id);

// Evening starts at 5:00 PM — the first slot at or after this hour
// (24h) makes a teacher an "evenings" teacher.
export const EVENING_START_HOUR = 17;

const WEEKEND_DAY_KEYS = new Set(['saturday', 'sunday', 'sat', 'sun']);

/**
 * Parse a stored slot string ('9:00 AM', '6:00 PM', '12:00 PM',
 * '14:30', '9 AM', '7pm') to its 24h hour (0–23). Returns null when
 * the string carries no readable time — a free-text custom slot the
 * teacher typed that we cannot place on the clock.
 */
export function parseSlotHour(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  if (!Number.isFinite(hour)) return null;
  const meridiem = m[3];
  if (meridiem === 'pm') {
    if (hour < 12) hour += 12;
  } else if (meridiem === 'am') {
    if (hour === 12) hour = 0;
  }
  if (hour < 0 || hour > 23) return null;
  return hour;
}

// True when the record carries a real declared grid: an object with at
// least one day holding at least one slot. A record explicitly flagged
// `availabilityDeclared: false` (a mapped public record whose stored
// grid was empty and got a display default substituted) is never
// declared, whatever its grid currently shows.
export function hasDeclaredAvailability(teacher) {
  if (!teacher || typeof teacher !== 'object') return false;
  if (teacher.availabilityDeclared === false) return false;
  const grid = teacher.availability;
  if (!grid || typeof grid !== 'object' || Array.isArray(grid)) return false;
  return Object.values(grid).some((slots) => Array.isArray(slots) && slots.length > 0);
}

/**
 * The facets a teacher's declared grid proves:
 *   { declared, evenings, weekends }
 * Undeclared ⇒ all false.
 */
export function availabilityFacetsOf(teacher) {
  const facets = { declared: false, evenings: false, weekends: false };
  if (!hasDeclaredAvailability(teacher)) return facets;
  facets.declared = true;
  const grid = teacher.availability;
  for (const [day, slots] of Object.entries(grid)) {
    if (!Array.isArray(slots) || slots.length === 0) continue;
    if (WEEKEND_DAY_KEYS.has(String(day).trim().toLowerCase())) {
      facets.weekends = true;
    }
    for (const slot of slots) {
      const hour = parseSlotHour(slot);
      if (hour !== null && hour >= EVENING_START_HOUR) {
        facets.evenings = true;
      }
    }
  }
  return facets;
}

/**
 * Directory filter predicate. `selected` is a list of facet ids
 * ('evenings' | 'weekends'); an empty selection matches everyone, and
 * with any facet selected an undeclared teacher matches nothing —
 * the filter only ever surfaces teachers who declared a match.
 */
export function matchesAvailability(teacher, selected) {
  const wanted = Array.isArray(selected) ? selected.filter((id) => AVAILABILITY_FACET_IDS.includes(id)) : [];
  if (wanted.length === 0) return true;
  const facets = availabilityFacetsOf(teacher);
  if (!facets.declared) return false;
  return wanted.every((id) => facets[id] === true);
}

/**
 * Parse the directory's `availability` query value ('evenings',
 * 'weekends', 'evenings,weekends') into the valid facet ids it names,
 * in canonical order. Unknown tokens are dropped; a value naming no
 * known facet parses to [] (callers treat that as "no filter", never
 * as "match nothing").
 */
export function parseAvailabilityParam(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  const named = new Set(
    value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
  );
  return AVAILABILITY_FACET_IDS.filter((id) => named.has(id));
}

/** Validate a saved/restored facet selection (continuity, UI state). */
export function cleanAvailabilitySelection(value) {
  if (!Array.isArray(value)) return [];
  const named = new Set(value.filter((v) => typeof v === 'string'));
  return AVAILABILITY_FACET_IDS.filter((id) => named.has(id));
}
