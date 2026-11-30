// ── EduVistar years-of-teaching-experience rule — ONE canonical implementation ──
// Used by TeacherOnboarding, TeacherDashboard, the server onboard/profile/
// approval endpoints and the backfill script so a teacher's stated years of
// experience is normalized the same way everywhere it is captured.
//
// Why this exists: the Grade A experience criterion reads a numeric
// `yearsExperience` on the teacher record (see teacherGrade.js), but no flow
// ever wrote that field — onboarding and profile saves dropped it, and the
// value a teacher stated on their application (which the admin vetting view
// reads as `app.yearsExperience || app.experience`) was never carried onto
// the record in canonical numeric form. Grade A was therefore unreachable
// via the experience path. These helpers are the single normalization rule
// every writer now goes through.
//
// A value is "sane" when it is a whole number of years between 0 and 60.
// Application-stated values arrive in several shapes — a number (7), a
// numeric string ("7"), or a short stated form ("7 years", "5+") — and all
// of those normalize to the number. Anything else (ranges like "5-10 years",
// words like "senior", out-of-range or non-finite numbers) is NOT a sane
// number and normalizes to null: callers must treat null as "no usable
// value" and never store it or overwrite an existing value with it.

export const MAX_YEARS_EXPERIENCE = 60;

export function normalizeYearsExperience(value) {
  if (value === null || value === undefined) return null;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const years = Math.trunc(value);
    return years >= 0 && years <= MAX_YEARS_EXPERIENCE ? years : null;
  }

  if (typeof value === 'string') {
    const s = value.trim();
    if (s === '') return null;
    // Plain numeric string: "7", "7.0"
    if (/^\d+(\.\d+)?$/.test(s)) {
      return normalizeYearsExperience(Number(s));
    }
    // Short stated form: "7 years", "7 yrs", "5+", "12 year"
    const stated = s.match(/^(\d{1,3})\s*\+?\s*(years?|yrs?)?\.?$/i);
    if (stated) {
      return normalizeYearsExperience(parseInt(stated[1], 10));
    }
    return null;
  }

  return null;
}

// True only when the record already carries the value in canonical form:
// an actual number that is itself sane. A numeric string ("8") is usable
// data but is NOT canonical — writers should replace it with the number.
export function hasCanonicalYearsExperience(record) {
  return typeof record?.yearsExperience === 'number'
    && normalizeYearsExperience(record.yearsExperience) !== null;
}

// The years of experience a teacher stated on their application, read from
// whichever field carries it on the record: the canonical `yearsExperience`
// first, then the legacy application fields (`experienceYears`, `experience`)
// the admin vetting view has always read. Returns a sane number or null.
export function applicationYearsExperience(record) {
  if (!record || typeof record !== 'object') return null;
  for (const key of ['yearsExperience', 'experienceYears', 'experience']) {
    const years = normalizeYearsExperience(record[key]);
    if (years !== null) return years;
  }
  return null;
}
