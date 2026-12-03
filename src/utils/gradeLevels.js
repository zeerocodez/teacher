/**
 * Canonical learner grade / level taxonomy (Emmanuel, 3 Dec 2026:
 * "Students grade level should have teens/adult As seperate entries").
 *
 * Before this module the list lived inline in the Request a Tutor modal
 * and lumped two things Emmanuel called out:
 *   - "Coding, AI & Tech Skills (Kids & Teens)" — teens bundled into a
 *     kids entry;
 *   - "Adult Literacy / Yoruba / Igbo / Hausa" — every adult learner
 *     framed as a literacy/language student.
 *
 * Children, teens and adults are now distinct groups, there is a proper
 * general Adults entry, and literacy is its own specific adult entry.
 *
 * BACKWARD COMPATIBILITY: the stored `value` of every pre-existing main
 * option is preserved verbatim below, so requests and records already
 * stored with those strings stay valid and keep matching/displaying.
 * Values written by the old sibling-grade select (which used slightly
 * different strings) are mapped by LEGACY_LEVEL_LABELS /
 * normalizeLevelValue — a stored level is never orphaned.
 */

// The general Adults entry. The VALUE is the pre-existing
// 'Adult Education / Languages' string (the "For Myself" fork and stored
// records use it); only its label was wrong, so only the label changed.
export const ADULT_LEVEL_VALUE = 'Adult Education / Languages';

export const GRADE_LEVEL_GROUPS = [
  {
    id: 'children',
    label: 'Children',
    levels: [
      { value: 'Early Childhood (Ages 3–5)', label: 'Early Childhood & Pre-School (Ages 3–5)' },
      { value: 'Primary (Ages 6–11)', label: 'Primary School (Primary 1–6 / Ages 6–11)' },
      { value: 'Common Entrance & Checkpoint', label: 'Primary 6 & Common Entrance Preparation' },
    ],
  },
  {
    id: 'teens',
    label: 'Teens',
    levels: [
      { value: 'Junior Secondary (JSS 1–3 / BECE)', label: 'Junior Secondary (JSS 1–3 / BECE)' },
      { value: 'Senior Secondary (SSS 1–3 / WAEC / JAMB)', label: 'Senior Secondary (SSS 1–3 / WAEC / JAMB / NECO)' },
      { value: 'Teens (Ages 13–17)', label: 'Teens (Ages 13–17) — General Studies & Enrichment' },
    ],
  },
  {
    id: 'tracks',
    label: 'Curriculum & Skills Tracks',
    levels: [
      { value: 'British Curriculum (Cambridge IGCSE)', label: 'British Curriculum (Cambridge Primary, Checkpoint, IGCSE)' },
      { value: 'Coding, AI & Robotics', label: 'Coding, AI & Tech Skills (Kids — Ages 6–12)' },
      { value: 'Coding, AI & Tech Skills (Teens)', label: 'Coding, AI & Tech Skills (Teens — Ages 13–17)' },
    ],
  },
  {
    id: 'adults',
    label: 'Adults',
    levels: [
      { value: ADULT_LEVEL_VALUE, label: 'Adults (18+) — Languages, Skills & Career Growth' },
      { value: 'Adult Literacy', label: 'Adult Literacy & Numeracy' },
    ],
  },
];

export const GRADE_LEVELS = GRADE_LEVEL_GROUPS.flatMap(g => g.levels);

// Sibling bundles are for children and teens — the sibling picker offers
// those groups only (adults do not take a sibling bundle).
export const SIBLING_LEVEL_GROUPS = GRADE_LEVEL_GROUPS.filter(g => g.id === 'children' || g.id === 'teens');

const LABEL_BY_VALUE = new Map(GRADE_LEVELS.map(l => [l.value, l.label]));

// Values stored by the OLD sibling-grade select, whose strings diverged
// from the main list. They remain displayable (label map) and are
// normalised to the canonical value when a form re-opens them.
export const LEGACY_LEVEL_LABELS = {
  'Junior Secondary (JSS 1–3)': 'Junior Secondary (JSS 1–3 / BECE)',
  'Senior Secondary (SSS 1–3)': 'Senior Secondary (SSS 1–3 / WAEC / JAMB / NECO)',
  'Cambridge IGCSE': 'British Curriculum (Cambridge Primary, Checkpoint, IGCSE)',
};

export const LEGACY_LEVEL_VALUES = {
  'Junior Secondary (JSS 1–3)': 'Junior Secondary (JSS 1–3 / BECE)',
  'Senior Secondary (SSS 1–3)': 'Senior Secondary (SSS 1–3 / WAEC / JAMB)',
  'Cambridge IGCSE': 'British Curriculum (Cambridge IGCSE)',
};

/** True when the value is a current canonical level. */
export function isKnownLevel(value) {
  return LABEL_BY_VALUE.has(value);
}

/**
 * Display label for ANY stored level value: canonical label for current
 * values, the mapped label for legacy sibling values, and the raw value
 * itself for anything else (free-text or older records) — never blank,
 * never dropped.
 */
export function levelLabel(value) {
  if (!value) return '';
  return LABEL_BY_VALUE.get(value) || LEGACY_LEVEL_LABELS[value] || String(value);
}

/**
 * Map a stored value to its canonical successor (legacy sibling strings
 * → main-list values). Canonical and unknown values pass through
 * unchanged, so re-opening an old draft never loses the selection.
 */
export function normalizeLevelValue(value) {
  if (!value) return value;
  return LEGACY_LEVEL_VALUES[value] || value;
}
