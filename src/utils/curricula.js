/**
 * Canonical curriculum list (Emmanuel, 3 Dec 2026: "for international
 * parents, we need to specify the curriculum they are using").
 *
 * One list, consumed by BOTH sides: the Request a Tutor modal and the
 * teacher profile pickers on the client, and the tutor-request /
 * teacher-save validation on the server (server/server.js imports this
 * module directly, the same pattern as gradeLevels / subjectCatalogue).
 *
 * The stored value IS the display label — the subjectCatalogue
 * precedent. Teacher records historically carried free-text curricula
 * ("WAEC", "Cambridge", "British & Nigerian Curriculum"); those strings
 * are NOT canonical values and are never rewritten in place: they keep
 * rendering verbatim through curriculumLabel's raw fallback until the
 * teacher's next profile save, at which point only canonical values
 * are stored (sanitizeTeacherCurricula). A curriculum is never invented
 * for a record that does not carry one.
 */

// The order is the display order everywhere the list is offered.
export const CURRICULA = [
  'British (Cambridge)',
  'British (England National Curriculum)',
  'American (Common Core)',
  'Canadian',
  'IB (International Baccalaureate)',
  'Nigerian (NERDC)',
  'Montessori',
  'Other',
  'Not sure',
];

export const NOT_SURE_CURRICULUM = 'Not sure';

// "Class / year group at their school" is the parent's own label for
// their child's class ("Year 5", "Grade 4") — stored verbatim, trimmed,
// and capped so a paste cannot bloat the request record.
export const YEAR_GROUP_LABEL_MAX = 40;

const KNOWN = new Set(CURRICULA);

/** True when the value is one of the canonical curricula. */
export function isKnownCurriculum(value) {
  return typeof value === 'string' && KNOWN.has(value);
}

/**
 * Display label for ANY stored curriculum value: the value itself for
 * canonical entries (value === label), the raw string for legacy
 * free-text values, and '' for absent values — never blanked, never
 * dropped, never upgraded into a claim the record does not make.
 */
export function curriculumLabel(value) {
  if (!value || typeof value !== 'string') return '';
  return value;
}

/**
 * Normalise a curriculum submitted on a TUTOR REQUEST. A canonical
 * value passes through; any other non-blank value becomes 'Not sure'
 * (the request is never rejected over a curriculum string — the same
 * philosophy as the request timezone's Lagos fallback); an absent or
 * blank value stays unset (null) — no curriculum is invented for a
 * requester who did not state one.
 */
export function normalizeRequestCurriculum(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  return KNOWN.has(trimmed) ? trimmed : NOT_SURE_CURRICULUM;
}

/**
 * Filter a TEACHER profile's submitted curricula down to the canonical
 * list: non-canonical values are dropped (never stored), duplicates
 * collapse, submission order is kept. Returns null for a non-array
 * input so save paths can distinguish "not submitted" (keep the value
 * on record) from "submitted" (store exactly this filtered set).
 */
export function sanitizeTeacherCurricula(input) {
  if (!Array.isArray(input)) return null;
  const seen = new Set();
  const out = [];
  for (const value of input) {
    if (KNOWN.has(value) && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

/** Trim + cap a submitted year-group label; '' when absent/unusable. */
export function cleanYearGroupLabel(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, YEAR_GROUP_LABEL_MAX);
}
