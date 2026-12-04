#!/usr/bin/env node
// ── Backfill decoded intro-video URLs onto teacher records ─────────────────
// Teacher records written while the old global HTML-entity encoder was
// live carry an intro-video URL with every "/" stored as "&#x2F;"
// ("https:&#x2F;&#x2F;res.cloudinary.com&#x2F;…") — a string no browser
// can open, so the video never plays even though the file itself is fine.
// This replaces each still-encoded stored `videoUrl` with its recursively
// decoded form (the same repair decodeBioEntities applies to bios).
//
// DRY-RUN BY DEFAULT: prints exactly what it would change, per teacher,
// and writes nothing. Pass --apply to write. Records whose URL is already
// clean are never touched; records with no intro video are listed as
// skipped, never guessed at. Public payloads decode on read regardless —
// this repairs the STORED values so admin/dossier views see the real URL.
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET and the Firestore or Mongo configuration),
// from the project root:
//   node scripts/backfill-video-urls.js           # dry-run
//   node scripts/backfill-video-urls.js --apply   # write the changes

import dotenv from 'dotenv';
dotenv.config();

const { db, connectDb } = await import('../server/db.js');
const { planVideoUrlBackfill, executeVideoUrlBackfill } = await import('../server/lib/videoUrlBackfill.js');

const apply = process.argv.includes('--apply');

await connectDb();

const teachers = db.find('teachers');
const plan = planVideoUrlBackfill(teachers);

console.log(`Intro-video URL backfill — ${apply ? 'APPLY' : 'DRY-RUN (no writes)'} — ${teachers.length} teacher record(s) scanned.\n`);

for (const change of plan.changes) {
  console.log(`  ${apply ? 'SET' : 'WOULD SET'}  ${change.name || change.uid} (${change.uid}): videoUrl = ${change.to}  [playable shape: ${change.playableShape ? 'yes' : 'NO — decode alone does not make this URL playable'}]`);
}
for (const ok of plan.alreadyClean) {
  console.log(`  KEEP       ${ok.name || ok.uid} (${ok.uid}): videoUrl already clean`);
}
for (const skip of plan.skipped) {
  console.log(`  SKIP       ${skip.name || skip.uid} (${skip.uid}): ${skip.reason}`);
}

console.log(`\nSummary: ${plan.changes.length} to ${apply ? 'update' : 'update (dry-run)'}, ${plan.alreadyClean.length} already clean, ${plan.skipped.length} skipped.`);

if (apply && plan.changes.length > 0) {
  const applied = await executeVideoUrlBackfill(plan, (id, updates) => db.update('teachers', id, updates));
  console.log(`Applied ${applied.length} update(s).`);
} else if (!apply && plan.changes.length > 0) {
  console.log('Re-run with --apply to write these changes.');
}

process.exit(0);
