// ── Years-of-experience backfill — planning/execution core ─────────────────
// The CLI runner (scripts/backfill-years-experience.js) is a thin shell over
// these two functions so the logic can be tested against an in-memory fake
// with no database access.
//
// What it does: for every teacher record that does NOT already carry a sane
// canonical `yearsExperience`, look for the years of experience the teacher
// stated on their application — held on the same record under the canonical
// field in a non-numeric shape, or under the legacy application fields
// (`experienceYears`, `experience`) the admin vetting view reads — and plan
// to copy that stated value, normalized, into `yearsExperience`.
//
// Safety rules (mirroring the approval-endpoint copy):
//   - a record with a sane canonical value is NEVER touched;
//   - a record whose stated value is missing or not a sane number of years
//     is skipped and reported, never guessed at;
//   - planning changes nothing — only executeYearsExperienceBackfill writes,
//     and only the changes the plan lists.

import { normalizeYearsExperience, applicationYearsExperience, hasCanonicalYearsExperience } from '../../src/utils/yearsExperience.js';

const STATED_FIELDS = ['yearsExperience', 'experienceYears', 'experience'];

export function planYearsExperienceBackfill(teachers) {
  const changes = [];
  const alreadyRecorded = [];
  const skipped = [];

  for (const teacher of teachers || []) {
    const entry = { id: teacher.id || teacher.uid, uid: teacher.uid, name: teacher.name || '' };

    // Only a value already stored as a sane NUMBER is canonical. A numeric
    // string ("8") is usable data but still needs canonicalizing, so it is
    // planned as a change (from the string, to the number).
    if (hasCanonicalYearsExperience(teacher)) {
      alreadyRecorded.push({ ...entry, yearsExperience: teacher.yearsExperience });
      continue;
    }

    const stated = applicationYearsExperience(teacher);
    if (stated === null) {
      const hasRawValue = STATED_FIELDS.some(k => teacher[k] !== undefined && teacher[k] !== null && teacher[k] !== '');
      skipped.push({
        ...entry,
        reason: hasRawValue
          ? 'application-stated value is not a sane number of years — a human must resolve it'
          : 'no application-stated years of experience on record',
      });
      continue;
    }

    const sourceField = STATED_FIELDS.find(k => normalizeYearsExperience(teacher[k]) === stated);
    changes.push({ ...entry, from: { field: sourceField, value: teacher[sourceField] }, to: stated });
  }

  return { changes, alreadyRecorded, skipped };
}

export async function executeYearsExperienceBackfill(plan, updateFn) {
  const applied = [];
  for (const change of plan.changes) {
    await updateFn(change.id, { yearsExperience: change.to });
    applied.push(change);
  }
  return applied;
}
