#!/usr/bin/env node
// ── Relist the 22 re-registration-cohort teachers — the 7 Dec 2026 ─────────
// gate override (Emmanuel, 7 Dec 2026: "Relist all 22 now".)
//
// Each of the 22 teachers unfeatured by the 5 Dec 2026 purge is flipped
// back to publicly listed while they complete the new staged
// application: the write sets ONLY `relisted`/`relistedAt` plus the
// `featured`/`unfeaturedAt` pair the purge flipped. NOTHING about their
// application data changes — completeness and grades stay derived from
// the stored stage data, so a relisted teacher with an incomplete
// application holds NO grade and their profile says so openly.
//
// DRY-RUN BY DEFAULT: prints the plan — each teacher, their session
// counts, wallet figures and per-teacher data gaps (the working
// checklist for completing applications by hand) — and writes nothing.
// Pass --apply to write. Records already listed are never re-touched;
// cohort members blocked by the approval/profile basics are reported,
// never written; the six never-cohort records are never in the plan.
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET and the Mongo configuration), from
// the project root:
//   node scripts/relist-cohort-teachers.js           # dry-run
//   node scripts/relist-cohort-teachers.js --apply   # write the changes

import dotenv from 'dotenv';
dotenv.config();

const { db, connectDb } = await import('../server/db.js');
const { planRelistCohort, executeRelistCohort } = await import('../server/lib/relistCohort.js');

const apply = process.argv.includes('--apply');

await connectDb();

const teachers = db.find('teachers');
const plan = planRelistCohort(teachers, {
  sessions: db.find('sessions'),
  wallets: db.find('wallets'),
});

console.log(`Relist-cohort — ${apply ? 'APPLY' : 'DRY-RUN (no writes)'} — ${teachers.length} teacher record(s) scanned, cohort of ${plan.cohortSize}.\n`);

const gapsLine = (g) => {
  const bits = [`stages ${g.stagesCompleted}`];
  if (g.missingStages.length) bits.push(`missing: ${g.missingStages.map(s => s.label).join('; ')}`);
  bits.push(g.hasPhoto ? 'photo ✓' : 'photo ✗ (initials avatar will show)');
  bits.push(g.hasYouTubeIntro ? 'YouTube intro ✓' : 'YouTube intro ✗');
  if (!g.hasYouTubeIntro && g.hasPlayableVideo) bits.push('legacy uploaded video on record (plays on profile, does not complete the video stage)');
  return bits.join(' · ');
};

for (const change of plan.changes) {
  console.log(`  ${apply ? 'RELIST' : 'WOULD RELIST'}  ${change.name || change.uid} (@${change.username}, ${change.uid}): sessions ${change.sessionsCount} (${change.completedSessionsCount} completed), wallet balance ${change.walletBalance}, escrow ${change.walletEscrow}`);
  console.log(`      gaps: ${gapsLine(change.gaps)}`);
}
for (const done of plan.alreadyRelisted) {
  console.log(`  KEEP       ${done.name || done.uid} (@${done.username}, ${done.uid}): already relisted`);
}
for (const done of plan.alreadyListed) {
  console.log(`  KEEP       ${done.name || done.uid} (@${done.username}, ${done.uid}): already listed (application complete)`);
}
for (const blocked of plan.blocked) {
  console.log(`  BLOCKED    ${blocked.name || blocked.uid} (@${blocked.username}, ${blocked.uid}): ${blocked.blockedReason} — not written`);
}
for (const m of plan.missing) {
  console.log(`  MISSING    ${m.name} (@${m.username}, ${m.uid}): no teacher record found — not written`);
}

console.log(`\nSummary: ${plan.changes.length} to ${apply ? 'relist' : 'relist (dry-run)'}, ${plan.alreadyRelisted.length} already relisted, ${plan.alreadyListed.length} already listed, ${plan.blocked.length} blocked, ${plan.missing.length} missing.`);

if (apply && plan.changes.length > 0) {
  const applied = await executeRelistCohort(plan, (id, updates) => db.update('teachers', id, updates));
  console.log(`Applied: ${applied.length} record(s) relisted.`);
}

process.exit(0);
