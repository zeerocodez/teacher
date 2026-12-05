// The name a teacher sees for the parent behind a booking.
//
// Settled rule (Emmanuel, 4–5 Dec 2026): cards show the parent's
// REAL name. Session records usually carry it in `parentName` (set
// at booking time from the parent account), but some records carry
// a role label instead — older creation paths fell back to the
// literal string 'Parent', and the request card then rendered the
// nonsense "(Parent: Parent)" live on 5 Dec. A role label is not a
// name: this resolver treats role labels and blanks alike and
// falls back to the neutral 'A parent', so a card never presents
// a role as a person and never invents a name.

const ROLE_LABELS = new Set([
  'parent',
  'verified parent',
  'teacher',
  'tutor',
  'student',
  'admin',
  'educator',
]);

export function parentDisplayName(sessionOrName) {
  const raw = typeof sessionOrName === 'string'
    ? sessionOrName
    : (sessionOrName && typeof sessionOrName === 'object' ? sessionOrName.parentName : null);
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) return 'A parent';
  if (ROLE_LABELS.has(name.toLowerCase())) return 'A parent';
  return name;
}
