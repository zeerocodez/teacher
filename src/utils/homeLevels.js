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
