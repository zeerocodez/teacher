// Learner-level buckets for the homepage hero search and tutor grid
// (italki-pattern redesign, 4 Dec 2026). One shared definition so the
// hero's level select and the grid's level chips can never drift
// apart. Matching runs over a teacher's own curricula + subjects —
// a teacher matches a level only when their record actually says so.

export const HOME_LEVELS = [
  { id: 'All', label: 'All levels' },
  { id: 'early', label: 'Early Years (2–5)' },
  { id: 'primary', label: 'Primary (6–11)' },
  { id: 'secondary', label: 'Secondary (12–18)' },
  { id: 'exams', label: 'WAEC · JAMB · IGCSE' },
  { id: 'adult', label: 'Adults & Professionals' },
];

export function matchesHomeLevel(teacher, level) {
  if (!level || level === 'All') return true;
  const terms = [...(teacher.curricula || []), ...(teacher.subjects || [])]
    .map(x => String(x).toLowerCase());
  const has = (...needles) => terms.some(x => needles.some(n => x.includes(n)));
  if (level === 'early') return has('nursery', 'eyfs', 'early years', 'montessori');
  if (level === 'primary') return has('primary');
  if (level === 'secondary') return has('middle school', 'high school', 'secondary');
  if (level === 'exams') return has('waec', 'jamb', 'neco', 'igcse', 'sat', 'ielts');
  if (level === 'adult') return has('professional', 'university', 'vocational', 'adult');
  return true;
}

// ── Grade Levels — the children's school classes (Emmanuel, 4 Dec
// 2026, 20:31–20:32: "No not teachers grades. The children class." —
// then, for the naming: the classes are Grade Levels, the
// international terms, matching the global positioning).
//
// Options: Early Years (below Grade Level 1), then Grade Level 1–12.
//
// COVERAGE — derived, never invented. The finest granularity a tutor
// record honestly carries is the STAGE BAND: teachers declare the
// stage they teach in their curricula/subjects strings ('Primary
// (Ages 6-11)', 'Middle School (Ages 12-14)', 'Junior Secondary
// (JSS 1–3 / BECE)', 'WAEC', 'High School (Ages 15-18)'…), never an
// individual class. So a Grade Level maps to the band that spans it,
// on the Nigerian structure those declarations use:
//   Primary 1–6 ≈ Grade Levels 1–6
//   JSS 1–3     ≈ Grade Levels 7–9
//   SS 1–3      ≈ Grade Levels 10–12
// A tutor covers EVERY Grade Level inside a band they declare — the
// record does not narrow within a band, and this filter never
// pretends it does: Grade Levels 3 and 4 return the same Primary
// tutors until tutor records carry per-class declarations. A tutor
// whose record states no stage at all matches NO Grade Level (the
// same honesty rule as the level buckets above).
export const GRADE_LEVEL_OPTIONS = [
  { id: 'All', label: 'All classes' },
  { id: 'early', label: 'Early Years' },
  ...Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), label: `Grade Level ${i + 1}` })),
];

const BAND_NEEDLES = {
  early: ['nursery', 'eyfs', 'early years', 'early childhood', 'montessori', 'kindergarten', 'pre-school', 'preschool', 'creche'],
  primary: ['primary', 'common entrance', '11+', 'universal basic education'],
  junior: ['junior secondary', 'jss', 'bece', 'middle school', 'basic technology', 'universal basic education'],
  senior: ['senior secondary', 'sss', 'waec', 'jamb', 'neco', 'igcse', 'high school', 'ib diploma', 'sqa'],
};

// Subjects that span bands in the Nigerian curriculum: Basic Science
// is taught in upper Primary AND in JSS; phonics and early reading
// sit across Early Years and early Primary; basic numeracy is a
// Primary-stage subject even when the word "primary" never appears.
const CROSS_BAND_NEEDLES = [
  { needles: ['basic science'], bands: ['primary', 'junior'] },
  { needles: ['phonics', 'early reading'], bands: ['early', 'primary'] },
  { needles: ['basic numeracy'], bands: ['primary'] },
];

// The stage bands a tutor's record declares, from its own curricula +
// subjects strings only. A bare 'secondary' (no junior/senior
// qualifier — e.g. 'Secondary (12–18)') spans both secondary bands.
export function stageBandsOf(teacher) {
  const terms = [...(teacher?.curricula || []), ...(teacher?.subjects || [])]
    .map(x => String(x).toLowerCase());
  const bands = new Set();
  for (const [band, needles] of Object.entries(BAND_NEEDLES)) {
    if (terms.some(x => needles.some(n => x.includes(n)))) bands.add(band);
  }
  for (const { needles, bands: spanned } of CROSS_BAND_NEEDLES) {
    if (terms.some(x => needles.some(n => x.includes(n)))) {
      for (const b of spanned) bands.add(b);
    }
  }
  if (terms.some(x => x.includes('secondary') && !x.includes('junior secondary') && !x.includes('senior secondary'))) {
    bands.add('junior');
    bands.add('senior');
  }
  return bands;
}

export function matchesGradeLevel(teacher, gradeLevel) {
  if (!gradeLevel || gradeLevel === 'All') return true;
  const bands = stageBandsOf(teacher);
  if (gradeLevel === 'early') return bands.has('early');
  const n = parseInt(gradeLevel, 10);
  if (!Number.isFinite(n) || n < 1 || n > 12) return true;
  if (n <= 6) return bands.has('primary');
  if (n <= 9) return bands.has('junior');
  return bands.has('senior');
}
