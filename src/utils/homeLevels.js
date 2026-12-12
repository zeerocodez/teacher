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
  // Declaration precedence (12 Dec 2026 audit): a teacher who declared
  // their exact classes (gradeLevels, shipped 4 Dec) matches the
  // school-stage buckets those classes fall in — and only those.
  // Joshua Praise Oginni declared Grade Levels 2–12, yet Primary
  // (6–11) returned 0 because this matcher read only curricula +
  // subjects strings, where his record carries curriculum boards
  // (Nigerian/British/Montessori), never the word "primary"; the same
  // blind spot put him in Early Years via "Montessori" although he
  // declared no early class. The declaration is the teacher's own
  // word: it is never widened by implied bands (the matchesGradeLevel
  // rule, applied to buckets). Exams/adult are not class statements,
  // so they keep reading terms below.
  const declared = declaredGradeLevels(teacher);
  if (declared && (level === 'early' || level === 'primary' || level === 'secondary')) {
    if (level === 'early') return declared.includes('early');
    const nums = declared.filter(id => id !== 'early').map(id => parseInt(id, 10));
    if (level === 'primary') return nums.some(n => n >= 1 && n <= 6);
    return nums.some(n => n >= 7 && n <= 12);
  }
  const terms = [...(teacher.curricula || []), ...(teacher.subjects || []), ...(teacher.examBodies || [])]
    .map(x => String(x).toLowerCase());
  const has = (...needles) => terms.some(x => needles.some(n => x.includes(n)));
  // No declaration: the same stage-band derivation the Grade Level
  // filter uses (stageBandsOf below), so a level bucket and the class
  // select can never disagree about an undeclared record — e.g.
  // English Phonics / Basic Science carry the primary band there.
  if (level === 'early') return stageBandsOf(teacher).has('early');
  if (level === 'primary') return stageBandsOf(teacher).has('primary');
  if (level === 'secondary') {
    const bands = stageBandsOf(teacher);
    return bands.has('junior') || bands.has('senior');
  }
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
//
// PER-CLASS DECLARATIONS (4 Dec 2026, the follow-up Emmanuel
// commissioned the same evening): teachers can now declare the exact
// classes they teach — the `gradeLevels` field on the teacher record,
// captured in onboarding and the profile editor. The vocabulary is
// the same id set as the filter options below ('early', '1'–'12'),
// so a declaration, the parent's filter and this matcher all speak
// one language. PRECEDENCE, in exactly one place (matchesGradeLevel):
// a record WITH a declaration matches those classes EXACTLY — no
// band widening; a record WITHOUT one (absent, empty, or junk-only)
// keeps the band derivation above, unchanged, so the directory never
// thins out while teachers have not declared yet.
export const GRADE_LEVEL_OPTIONS = [
  { id: 'All', label: 'All classes' },
  { id: 'early', label: 'Early Years' },
  ...Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), label: `Grade Level ${i + 1}` })),
];

// The classes a teacher can declare: every filter option except the
// 'All classes' pseudo-option. This is the chip list the onboarding
// wizard and the profile editor render, and the known set the
// sanitizer below validates against.
export const DECLARABLE_GRADE_LEVELS = GRADE_LEVEL_OPTIONS.filter(o => o.id !== 'All');

const KNOWN_GRADE_LEVELS = new Set(DECLARABLE_GRADE_LEVELS.map(o => o.id));

/**
 * Filter a teacher's submitted grade-level declaration down to the
 * known set ('early', '1'–'12'): unknown values are dropped (never
 * stored), duplicates collapse, and the result is in canonical order
 * (Early Years first, then 1–12 ascending) whatever order the client
 * sent. Returns null for a non-array input so save paths can
 * distinguish "not submitted" (keep the value on record) from
 * "submitted" (store exactly this filtered set) — the
 * sanitizeTeacherCurricula contract, applied to classes.
 */
export function sanitizeGradeLevels(input) {
  if (!Array.isArray(input)) return null;
  const seen = new Set();
  for (const value of input) {
    if (KNOWN_GRADE_LEVELS.has(value)) seen.add(value);
  }
  return DECLARABLE_GRADE_LEVELS.map(o => o.id).filter(id => seen.has(id));
}

/**
 * The teacher's own per-class declaration, or null when the record
 * carries none. Absent, non-array, empty and junk-only values are
 * all "no declaration": the band derivation is the fallback for each,
 * and an empty declaration must never thin the directory out.
 */
export function declaredGradeLevels(teacher) {
  const clean = sanitizeGradeLevels(teacher?.gradeLevels);
  return clean && clean.length > 0 ? clean : null;
}

/**
 * Readable rendering of a declaration for the public profile —
 * consecutive classes collapse into ranges:
 *   ['early']            → 'Early Years'
 *   ['4']                → 'Grade Level 4'
 *   ['3','4','5']        → 'Grade Levels 3–5'
 *   ['3','5']            → 'Grade Levels 3 and 5'
 *   ['early','1','2']    → 'Early Years and Grade Levels 1–2'
 *   ['1','2','3','5']    → 'Grade Levels 1–3 and 5'
 * '' when there is no declaration — the profile renders the line
 * only from what the teacher actually declared, never from bands.
 */
export function formatGradeLevels(input) {
  const clean = sanitizeGradeLevels(input);
  if (!clean || clean.length === 0) return '';
  const segments = [];
  if (clean.includes('early')) segments.push('Early Years');
  const nums = clean.filter(id => id !== 'early').map(id => parseInt(id, 10));
  if (nums.length > 0) {
    const runs = [];
    let runStart = nums[0];
    let prev = nums[0];
    for (const n of nums.slice(1)) {
      if (n === prev + 1) { prev = n; continue; }
      runs.push(runStart === prev ? `${runStart}` : `${runStart}–${prev}`);
      runStart = n;
      prev = n;
    }
    runs.push(runStart === prev ? `${runStart}` : `${runStart}–${prev}`);
    const list = runs.length === 1
      ? runs[0]
      : `${runs.slice(0, -1).join(', ')} and ${runs[runs.length - 1]}`;
    segments.push(nums.length === 1 ? `Grade Level ${list}` : `Grade Levels ${list}`);
  }
  return segments.join(' and ');
}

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
  // A param outside the known vocabulary filters nothing (the
  // long-standing fall-through for unparseable values) — uniformly,
  // whether or not the record carries a declaration.
  if (!KNOWN_GRADE_LEVELS.has(gradeLevel)) return true;
  // Declaration precedence (see the note above GRADE_LEVEL_OPTIONS):
  // a teacher who declared their exact classes matches those classes
  // and no others — the declaration is their own word and is never
  // widened by the band their curricula imply. No declaration → the
  // band derivation below, exactly as before this field existed.
  const declared = declaredGradeLevels(teacher);
  if (declared) return declared.includes(gradeLevel);
  const bands = stageBandsOf(teacher);
  if (gradeLevel === 'early') return bands.has('early');
  const n = parseInt(gradeLevel, 10);
  if (!Number.isFinite(n) || n < 1 || n > 12) return true;
  if (n <= 6) return bands.has('primary');
  if (n <= 9) return bands.has('junior');
  return bands.has('senior');
}
