#!/usr/bin/env node
// ── Unfeature ALL currently-featured teachers — the 5 Dec 2026 purge ───────
// (Emmanuel, 5 Dec 2026 — VERIFICATION_PROCESS_SPEC.md §4.)
//
// Every teacher featured in the public directory under the
// pre-redesign rule is flipped to `featured: false` with an
// `unfeaturedAt` stamp, so everyone re-registers under the new
// Tuteria-type application. NOTHING is deleted: accounts, bookings,
// escrow, wallets and classrooms are untouched, and completing the new
// application re-features a teacher automatically.
//
// DRY-RUN BY DEFAULT: prints the plan — each teacher, their session
// counts and wallet figures — and writes nothing. Pass --apply to
// write. Records already unfeatured are never re-touched; records that
// were never featured are listed as such, never guessed at.
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET and the Mongo configuration), from
// the project root:
//   node scripts/unfeature-all-teachers.js           # dry-run
//   node scripts/unfeature-all-teachers.js --apply   # write the changes

import dotenv from 'dotenv';
dotenv.config();

const { db, connectDb } = await import('../server/db.js');
const { planUnfeatureAll, executeUnfeatureAll } = await import('../server/lib/unfeatureTeachers.js');

const apply = process.argv.includes('--apply');

await connectDb();

const teachers = db.find('teachers');
const plan = planUnfeatureAll(teachers, {
  sessions: db.find('sessions'),
  wallets: db.find('wallets'),
});

console.log(`Unfeature-all — ${apply ? 'APPLY' : 'DRY-RUN (no writes)'} — ${teachers.length} teacher record(s) scanned.\n`);

for (const change of plan.changes) {
  console.log(`  ${apply ? 'UNFEATURE' : 'WOULD UNFEATURE'}  ${change.name || change.uid} (@${change.username}, ${change.uid}): sessions ${change.sessionsCount} (${change.completedSessionsCount} completed), wallet balance ${change.walletBalance}, escrow ${change.walletEscrow}`);
}
for (const done of plan.alreadyUnfeatured) {
  console.log(`  KEEP       ${done.name || done.uid} (@${done.username}, ${done.uid}): already unfeatured`);
}
console.log(`  (${plan.notFeatured.length} record(s) were not featured under the pre-redesign rule — untouched.)`);

console.log(`\nSummary: ${plan.changes.length} to ${apply ? 'unfeature' : 'unfeature (dry-run)'}, ${plan.alreadyUnfeatured.length} already unfeatured, ${plan.notFeatured.length} not featured.`);

if (apply && plan.changes.length > 0) {
  const applied = await executeUnfeatureAll(plan, (id, updates) => db.update('teachers', id, updates));
  console.log(`Applied: ${applied.length} record(s) unfeatured.`);
}

process.exit(0);
