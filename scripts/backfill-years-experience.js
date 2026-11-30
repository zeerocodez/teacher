#!/usr/bin/env node
// ── Backfill canonical yearsExperience onto teacher records ────────────────
// Copies the years of experience each teacher stated on their application
// (held on the record under `experienceYears` / `experience`, or under
// `yearsExperience` in a non-numeric shape) into the canonical numeric
// `yearsExperience` field the Grade A experience criterion reads.
//
// DRY-RUN BY DEFAULT: prints exactly what it would change, per teacher, and
// writes nothing. Pass --apply to write. Records that already carry a sane
// canonical value are never touched; records with no usable stated value
// are listed as skipped, never guessed at.
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET and the Firestore or Mongo configuration),
// from the project root:
//   node scripts/backfill-years-experience.js           # dry-run
//   node scripts/backfill-years-experience.js --apply   # write the changes

import dotenv from 'dotenv';
dotenv.config();

const { db, connectDb } = await import('../server/db.js');
const { planYearsExperienceBackfill, executeYearsExperienceBackfill } = await import('../server/lib/yearsExperienceBackfill.js');

const apply = process.argv.includes('--apply');

await connectDb();

const teachers = db.find('teachers');
const plan = planYearsExperienceBackfill(teachers);

console.log(`Years-of-experience backfill — ${apply ? 'APPLY' : 'DRY-RUN (no writes)'} — ${teachers.length} teacher record(s) scanned.\n`);

for (const change of plan.changes) {
  console.log(`  ${apply ? 'SET' : 'WOULD SET'}  ${change.name || change.uid} (${change.uid}): yearsExperience = ${change.to}  [from ${change.from.field}: ${JSON.stringify(change.from.value)}]`);
}
for (const ok of plan.alreadyRecorded) {
  console.log(`  KEEP       ${ok.name || ok.uid} (${ok.uid}): yearsExperience already ${ok.yearsExperience}`);
}
for (const skip of plan.skipped) {
  console.log(`  SKIP       ${skip.name || skip.uid} (${skip.uid}): ${skip.reason}`);
}

console.log(`\nSummary: ${plan.changes.length} to ${apply ? 'update' : 'update (dry-run)'}, ${plan.alreadyRecorded.length} already recorded, ${plan.skipped.length} skipped.`);

if (apply && plan.changes.length > 0) {
  const applied = await executeYearsExperienceBackfill(plan, (id, updates) => db.update('teachers', id, updates));
  console.log(`Applied ${applied.length} update(s).`);
} else if (!apply && plan.changes.length > 0) {
  console.log('Re-run with --apply to write these changes.');
}

process.exit(0);
