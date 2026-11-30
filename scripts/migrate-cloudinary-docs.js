#!/usr/bin/env node
// ── Migrate Cloudinary-hosted vetting documents into the private Blob store ─
// Until the document-upload routing fix, onboarding sent vetting documents
// (gov ID / degree / CV) to Cloudinary, so teacher records point at public
// https://res.cloudinary.com/... URLs. This script pulls those files into
// the PRIVATE Vercel Blob store (the PR #21 storage) and repoints each
// record field at the returned Blob URL, under the same
// doc-<uid>-<timestamp>-<name> pathname a native upload would get.
//
// DRY-RUN BY DEFAULT: prints the full plan — per teacher/field, the
// Cloudinary source and the Blob pathname it would get — and writes
// nothing, fetches nothing, stores nothing. Pass --apply to execute.
//
// --apply REQUIRES BLOB_READ_WRITE_TOKEN in this environment (the same
// token the server uses; in Vercel it is on the Blob store's .env.local
// view). Without it, --apply refuses and exits non-zero.
//
// THIS SCRIPT NEVER DELETES ANYTHING FROM CLOUDINARY. A successful
// --apply writes cloudinary-deletion-manifest.json (project root) listing
// the Cloudinary public_ids that were migrated, for a separate, reviewed
// deletion step.
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET and the Firestore or Mongo
// configuration — PLUS BLOB_READ_WRITE_TOKEN), from the project root:
//   node scripts/migrate-cloudinary-docs.js           # dry-run
//   node scripts/migrate-cloudinary-docs.js --apply   # migrate

import dotenv from 'dotenv';
dotenv.config();

import fs from 'node:fs';
import path from 'node:path';

const { db, connectDb } = await import('../server/db.js');
const { runCloudinaryDocMigration } = await import('../server/lib/cloudinaryDocMigration.js');
const { isBlobStorageEnabled, storeDocumentBlob } = await import('../server/lib/blobStorage.js');

const apply = process.argv.includes('--apply');

await connectDb();

const teachers = db.find('teachers');

const result = await runCloudinaryDocMigration({
  teachers,
  apply,
  blobEnabled: isBlobStorageEnabled(),
  deps: {
    // Server-side fetch of the public Cloudinary file. Throws on a
    // non-200 so a vanished asset is a counted failure, never a
    // half-migration.
    async fetchBytes(url) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`fetch failed: HTTP ${res.status} for ${url}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      return { buffer, contentType: res.headers.get('content-type') || undefined };
    },
    storeBlob: (pathname, buffer, contentType) => storeDocumentBlob(pathname, buffer, contentType),
    updateRecord: (id, updates) => db.update('teachers', id, updates),
  },
});

const { plan } = result;

console.log(`Cloudinary → Blob document migration — ${apply ? 'APPLY' : 'DRY-RUN (no writes)'} — ${teachers.length} teacher record(s) scanned.\n`);

for (const item of plan.items) {
  console.log(`  ${apply ? 'MIGRATE' : 'WOULD MIGRATE'}  ${item.name || item.uid} (${item.uid}): ${item.field}`);
  console.log(`      from  ${item.sourceUrl}`);
  console.log(`      to    blob:${item.blobPathname}`);
}
for (const skip of plan.skipped) {
  console.log(`  SKIP       ${skip.name || skip.uid} (${skip.uid}): ${skip.field} — ${skip.reason}`);
}

if (result.refused) {
  console.error(`\nREFUSED: ${result.refused}`);
  process.exit(1);
}

if (apply) {
  for (const m of result.migrated) {
    console.log(`  MIGRATED   ${m.name || m.uid} (${m.uid}): ${m.field} → ${m.blobUrl}`);
  }
  for (const f of result.failed) {
    console.log(`  FAILED     ${f.name || f.uid} (${f.uid}): ${f.field} — ${f.error} (record left on the Cloudinary URL)`);
  }
  if (result.migrated.length > 0) {
    const manifestPath = path.resolve(process.cwd(), 'cloudinary-deletion-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(result.manifest, null, 2) + '\n');
    console.log(`\nDeletion manifest written to ${manifestPath} (${result.migrated.length} Cloudinary asset(s)).`);
    console.log('Nothing was deleted from Cloudinary — delete those public_ids in a separate, reviewed step.');
  }
  console.log(`\nSummary: ${result.migrated.length} migrated, ${plan.skipped.length} skipped, ${result.failed.length} failed.`);
} else {
  const wouldDelete = plan.items.map(i => i.cloudinaryPublicId).filter(Boolean);
  console.log(`\nSummary: ${plan.items.length} document(s) to migrate, ${plan.skipped.length} skipped.`);
  if (plan.items.length > 0) {
    console.log(`Cloudinary public_ids that would be migrated (deletion manifest is written on --apply):`);
    for (const id of wouldDelete) console.log(`  - ${id}`);
    console.log('\nRe-run with --apply to migrate. Nothing is ever deleted from Cloudinary by this script.');
  }
}

process.exit(0);
