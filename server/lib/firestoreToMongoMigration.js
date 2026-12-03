// ── Firestore → MongoDB data migration ────────────────────────────────────
// Stage 2 of the database migration off Firestore (Emmanuel's directive,
// 3 Dec 2026: "move the database off Firestore entirely"). Stage 1 built
// the MongoDB persistence backend in server/db.js behind the same
// interface (DB_BACKEND=mongodb selects it); this module is the tool
// that MOVES the data. The admin route (POST
// /api/admin/migrate-firestore-to-mongo) and the CLI runner
// (scripts/migrate-firestore-to-mongo.js) are thin shells over
// runFirestoreToMongoMigration() here, so the contract can be tested
// against in-memory fakes with no live stores.
//
// The copy is RAW and VERBATIM: documents are read from Firestore
// exactly as stored and written to MongoDB field-for-field. Nothing is
// decrypted, re-encrypted, reshaped or "cleaned up" — any field-level
// ciphertext a document carries (e.g. encrypted integration tokens)
// travels unchanged, and the at-rest AES encryption in db.js applies
// only to the local JSON file store, never to cloud documents. The copy
// is one-way and non-destructive: Firestore is never written to, so the
// pre-migration store remains the rollback target.
//
// Safety rules:
//   - DRY-RUN FIRST: without apply:true the tool writes NOTHING. It
//     reports, per collection, the source and target document counts
//     and content checksums so an operator can see exactly what would
//     move and whether the target already matches.
//   - SOURCE TRUST GATE: a collection is migrated only when its load
//     state is 'ok' (the same integrity-guard bookkeeping the rest of
//     the admin surface uses). A collection that is not 'ok' earns ONE
//     forced reload; if it is still unreadable it is REFUSED — the run
//     flags it and copies nothing for it. A blind or partial source
//     must never become the new home's "truth".
//   - IDEMPOTENT: target writes are upserts keyed by the document's own
//     id, so re-running the tool converges the target instead of
//     duplicating documents.
//   - VERIFY AFTER WRITE: after copying, the target collection is
//     re-read and its count + checksum must equal the source's, or the
//     collection is reported 'verify_mismatch' and the run fails.

import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  collections,
  getCollectionLoadState,
  refreshCollectionNow,
  fetchFirestoreCollectionDocs,
} from '../db.js';

// ── Canonical checksums ───────────────────────────────────────────────────
// Documents are compared by content, independent of key order or which
// store served them: recursively key-sorted JSON, documents sorted by
// id, sha256 over the joined lines. Date / Timestamp-shaped values are
// normalized to ISO strings (documents are JSON-shaped by construction
// — the data layer's file fallback requires it — but a stray Date must
// not produce a false mismatch).
function canonicalize(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      try { return value.toDate().toISOString(); } catch { /* fall through to plain-object handling */ }
    }
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

export function checksumDocs(docs) {
  const lines = (docs || [])
    .map((doc) => canonicalize(doc))
    .sort((a, b) => {
      const ka = String(a?.id ?? '');
      const kb = String(b?.id ?? '');
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    })
    .map((doc) => JSON.stringify(doc));
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex');
}

// Strip Mongo bookkeeping fields from a raw target document and
// guarantee the app-level id (mirrors normalizeMongoDoc in db.js).
export function normalizeTargetDoc(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const doc = { ...raw };
  const mongoId = doc._id;
  delete doc._id;
  delete doc.__v;
  if (doc.id === undefined || doc.id === null) {
    doc.id = (doc.uid !== undefined && doc.uid !== null) ? doc.uid : String(mongoId);
  }
  return doc;
}

function docKey(doc) {
  if (!doc || typeof doc !== 'object') return null;
  return (doc.id !== undefined && doc.id !== null) ? doc.id
    : (doc.uid !== undefined && doc.uid !== null) ? doc.uid
    : null;
}

// ── The migration run ─────────────────────────────────────────────────────
// deps:
//   collections       — collection names to migrate (in order)
//   getLoadState      — () => ({ [col]: { status } })   (db.js)
//   refreshCollection — async (col) => void             (db.js)
//   fetchSourceDocs   — async (col) => raw stored docs  (Firestore)
//   target            — { fetchDocs(col), upsertDocs(col, docs) }
//   apply             — false = dry-run (zero writes), true = copy
//   now               — clock, injectable for tests
export async function runFirestoreToMongoMigration(deps) {
  const {
    collections: cols,
    getLoadState,
    refreshCollection,
    fetchSourceDocs,
    target,
    apply = false,
    now = () => new Date().toISOString(),
  } = deps;

  const startedAt = now();
  const results = {};
  const refused = [];
  const failed = [];
  let sourceDocuments = 0;

  for (const col of cols) {
    // 1. Source trust gate — never copy from a blind or partial load.
    let status = getLoadState()?.[col]?.status;
    if (status !== 'ok') {
      try { await refreshCollection(col); } catch { /* the re-read below decides */ }
      status = getLoadState()?.[col]?.status;
    }
    if (status !== 'ok') {
      results[col] = { status: 'refused', reason: 'source_load_not_ok' };
      refused.push(col);
      continue;
    }

    // 2. Read the source documents exactly as stored.
    let sourceDocs;
    try {
      sourceDocs = await fetchSourceDocs(col);
    } catch (err) {
      results[col] = { status: 'failed', reason: `source_read_failed: ${err.message}` };
      failed.push(col);
      continue;
    }
    sourceDocuments += sourceDocs.length;
    const sourceChecksum = checksumDocs(sourceDocs);

    // 3. Read the target (read-only — also in apply mode, for the
    //    before-picture and the idempotency report).
    let targetBefore;
    try {
      targetBefore = (await target.fetchDocs(col)).map(normalizeTargetDoc);
    } catch (err) {
      results[col] = {
        status: 'failed', reason: `target_read_failed: ${err.message}`,
        sourceCount: sourceDocs.length, sourceChecksum,
      };
      failed.push(col);
      continue;
    }
    const base = {
      sourceCount: sourceDocs.length,
      sourceChecksum,
      targetCountBefore: targetBefore.length,
      targetChecksumBefore: checksumDocs(targetBefore),
    };
    base.inSyncBefore = base.targetChecksumBefore === sourceChecksum && targetBefore.length === sourceDocs.length;

    if (!apply) {
      results[col] = { status: 'dry_run', ...base };
      continue;
    }

    // 4. Copy — upserts keyed by each document's own id.
    try {
      await target.upsertDocs(col, sourceDocs);
    } catch (err) {
      results[col] = { status: 'failed', reason: `target_write_failed: ${err.message}`, ...base };
      failed.push(col);
      continue;
    }

    // 5. Verify — the target must now hold exactly the source's content.
    let targetAfter;
    try {
      targetAfter = (await target.fetchDocs(col)).map(normalizeTargetDoc);
    } catch (err) {
      results[col] = { status: 'failed', reason: `target_verify_read_failed: ${err.message}`, ...base };
      failed.push(col);
      continue;
    }
    const targetChecksumAfter = checksumDocs(targetAfter);
    const verified = targetChecksumAfter === sourceChecksum && targetAfter.length === sourceDocs.length;
    results[col] = {
      status: verified ? 'migrated' : 'verify_mismatch',
      ...base,
      targetCountAfter: targetAfter.length,
      targetChecksumAfter,
      verified,
    };
    if (!verified) failed.push(col);
  }

  return {
    success: refused.length === 0 && failed.length === 0,
    apply,
    startedAt,
    finishedAt: now(),
    refused,
    failed,
    sourceDocuments,
    collections: results,
  };
}

// ── Real MongoDB target ───────────────────────────────────────────────────
// A DEDICATED mongoose connection (never the app's own), so the tool can
// run while the app is still serving from Firestore. Writes go through
// the native driver: documents are stored field-for-field with _id
// mirroring the app id — the same layout the db.js Mongo backend uses.
export async function createMongoTarget(uri) {
  if (!uri) {
    throw new Error('MONGODB_URI is not set — the migration target is not configured.');
  }
  const conn = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000 });
  await conn.asPromise();
  const nativeCol = (name) => conn.db.collection(name);
  return {
    async fetchDocs(collection) {
      return nativeCol(collection).find({}).toArray();
    },
    async upsertDocs(collection, docs) {
      if (!docs || docs.length === 0) return 0;
      const ops = docs.map((doc) => {
        const id = docKey(doc);
        if (id === null) {
          throw new Error(`A document in '${collection}' has no id/uid — cannot key the migration upsert.`);
        }
        const rest = { ...doc };
        delete rest._id;
        return {
          replaceOne: {
            filter: { _id: id },
            replacement: { ...rest, _id: id },
            upsert: true,
          },
        };
      });
      const res = await nativeCol(collection).bulkWrite(ops, { ordered: false });
      return (res.upsertedCount || 0) + (res.modifiedCount || 0) + (res.matchedCount || 0);
    },
    async close() {
      await conn.close();
    },
  };
}

// Default dependency wiring against the live db.js state. The target is
// opened by the caller (route / CLI) so it can be closed in a finally.
export function buildMigrationDeps({ apply = false } = {}) {
  return {
    collections,
    getLoadState: getCollectionLoadState,
    refreshCollection: refreshCollectionNow,
    fetchSourceDocs: fetchFirestoreCollectionDocs,
    apply,
  };
}
