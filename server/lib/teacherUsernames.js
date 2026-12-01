// ── Teacher username resolution + alias bookkeeping (server) ─────────────
// Companion to src/utils/teacherUsername.js (the shared validation rules).
// When a teacher renames, their old username is stored on the record as
// `previousUsernames` — a permanent alias:
//   • the public page route 301-redirects alias → canonical URL,
//   • the by-username API resolves the alias to the same teacher,
//   • the alias stays reserved forever, so nobody else can claim it and
//     impersonate the teacher at their old link.
// Aliases are bookkeeping, not public data: sanitizePublicTeacher strips
// `previousUsernames` from every public response.

import { normalizeUsername } from '../../src/utils/teacherUsername.js';

export { normalizeUsername };

export function teacherAliases(t) {
  if (!t || !Array.isArray(t.previousUsernames)) return [];
  return t.previousUsernames.map(normalizeUsername).filter(Boolean);
}

export function teacherHasAlias(t, clean) {
  return teacherAliases(t).includes(clean);
}

// Two-pass lookup over a teacher list: an exact current-username match
// always wins; an alias match is reported via `viaAlias` so the page route
// can redirect to the canonical URL instead of serving a duplicate page.
export function findTeacherByUsername(teachers, clean) {
  const list = Array.isArray(teachers) ? teachers : [];
  for (const t of list) {
    if (t && t.username && normalizeUsername(t.username) === clean) {
      return { teacher: t, viaAlias: false };
    }
  }
  for (const t of list) {
    if (teacherHasAlias(t, clean)) {
      return { teacher: t, viaAlias: true };
    }
  }
  return { teacher: null, viaAlias: false };
}

// Is `clean` claimed — as a current username OR as a reserved alias — by
// any teacher other than `excludeId` (the renaming teacher's own record,
// whose current name and old aliases are theirs to reuse)?
export function isUsernameTaken(teachers, clean, excludeId = null) {
  const list = Array.isArray(teachers) ? teachers : [];
  for (const t of list) {
    if (!t) continue;
    if (excludeId !== null && (t.id === excludeId || t.uid === excludeId)) continue;
    if (t.username && normalizeUsername(t.username) === clean) return true;
    if (teacherHasAlias(t, clean)) return true;
  }
  return false;
}

// The alias list after a rename: every previous alias plus the outgoing
// username, deduplicated, minus the name just claimed (renaming back to
// one of your own old names makes it current again, not an alias).
export function nextPreviousUsernames(teacher, newUsername) {
  const aliases = new Set(teacherAliases(teacher));
  const current = teacher && teacher.username ? normalizeUsername(teacher.username) : '';
  if (current) aliases.add(current);
  aliases.delete(newUsername);
  return [...aliases];
}
