#!/usr/bin/env node
// ── Copy every collection's stored documents from Firestore to MongoDB ────
// Stage 2 of the database migration off Firestore. The logic lives in
// server/lib/firestoreToMongoMigration.js (shared with the Admin endpoint
// POST /api/admin/migrate-firestore-to-mongo); this script is the thin
// CLI shell for running the move from a controlled shell during the
// cutover window instead of over HTTP.
//
// DRY-RUN BY DEFAULT: prints, per collection, the source and target
// document counts and content checksums — and writes NOTHING. Pass
// --apply to copy. The copy is idempotent (upserts keyed by document
// id), refuses any collection whose load state is not 'ok', verifies
// counts + checksums after writing, and NEVER writes to Firestore —
// the source remains intact as the rollback target.
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET, the FIREBASE_* configuration so this
// process connects to Firestore as the active backend, PLUS MONGODB_URI
// pointing at the target), from the project root:
//   node scripts/migrate-firestore-to-mongo.js           # dry-run
//   node scripts/migrate-firestore-to-mongo.js --apply   # copy + verify
//
// Exit code is 0 only when the run succeeded for every collection
// (nothing refused, nothing failed, every apply verified).

import dotenv from 'dotenv';
dotenv.config();

const apply = process.argv.includes('--apply');

const { connectDb, getActiveBackend } = await import('../server/db.js');
const {
  runFirestoreToMongoMigration,
  createMongoTarget,
  buildMigrationDeps,
} = await import('../server/lib/firestoreToMongoMigration.js');

await connectDb();

if (getActiveBackend() !== 'firestore') {
  console.error(`Refusing to run: the migration source must be the active Firestore backend — this process connected as '${getActiveBackend()}'. Check the FIREBASE_* configuration (and that DB_BACKEND is not pinned away from Firestore).`);
  process.exit(2);
}

if (!process.env.MONGODB_URI) {
  console.error('Refusing to run: MONGODB_URI is not set — the migration target is not configured.');
  process.exit(2);
}

let target = null;
try {
  target = await createMongoTarget(process.env.MONGODB_URI);
  const result = await runFirestoreToMongoMigration({ ...buildMigrationDeps({ apply }), target });
  console.log(JSON.stringify(result, null, 2));
  if (!result.success) {
    console.error(`Migration run ${apply ? 'completed WITH PROBLEMS' : 'dry-run completed WITH PROBLEMS'} — refused: [${result.refused.join(', ')}], failed: [${result.failed.join(', ')}].`);
    process.exit(1);
  }
  console.log(apply
    ? `Migration applied: ${result.sourceDocuments} source document(s) copied and verified in MongoDB.`
    : `Dry-run only: ${result.sourceDocuments} source document(s) would move. Re-run with --apply to copy.`);
} finally {
  if (target) {
    try { await target.close(); } catch { /* connection already closed */ }
  }
}
