import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { SEED_TEACHERS } from '../src/data/seedTeachers.js';

mongoose.set('bufferCommands', false);

let DATA_DIR = path.join(process.cwd(), 'server', 'data');

if (process.env.VERCEL) {
  DATA_DIR = path.join('/tmp', 'eduvista_data');
}

// Ensure data directory exists (robust fallback to /tmp for read-only environments)
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  // When running on Vercel, copy packaged JSON fallback data to writable /tmp
  if (process.env.VERCEL) {
    const packagedDir = path.join(process.cwd(), 'server', 'data');
    if (fs.existsSync(packagedDir)) {
      const files = fs.readdirSync(packagedDir);
      for (const file of files) {
        const dest = path.join(DATA_DIR, file);
        if (!fs.existsSync(dest) && file.endsWith('.json')) {
          fs.copyFileSync(path.join(packagedDir, file), dest);
        }
      }
    }
  }
} catch (err) {
  console.warn("Read-only filesystem detected, falling back to /tmp/eduvista_data");
  DATA_DIR = path.join('/tmp', 'eduvista_data');
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (tmpErr) {
    console.error("Failed to create temp directory as well:", tmpErr);
  }
}

// Helper to get collection file path
const getFilePath = (collection) => path.join(DATA_DIR, `${collection}.json`);

// In-memory collection cache
const CACHE = {};
let isMongo = false;
let isFirestore = false;
let firestoreDb = null;

// ── Persistence backend selection ─────────────────────────────────────────
// Exactly one backend is ACTIVE per instance: 'firestore', 'mongodb' or
// 'json' (the local encrypted-file store). DB_BACKEND pins the choice:
//   DB_BACKEND=mongodb   → MongoDB is the persistence backend. Requires
//                          MONGODB_URI. The Firebase Admin app is still
//                          initialized (when credentials exist) so
//                          Firebase Auth token verification keeps working
//                          — Auth is NOT Firestore and does not migrate.
//   DB_BACKEND=firestore → Firestore, exactly as before.
//   (unset)              → legacy auto-selection, byte-for-byte the old
//                          behaviour: Firestore when configured, else
//                          MongoDB when MONGODB_URI is set, else JSON.
// Migrating to Mongo is therefore an env change (set DB_BACKEND=mongodb
// + MONGODB_URI) and rollback is the reverse env change — no deploy.
let activeBackend = 'json';
export function getActiveBackend() {
  return activeBackend;
}

// ── Fallback tracking (money-path integrity, 5 Dec 2026) ────────────────
// getActiveBackend() cannot distinguish a GENUINE local JSON store
// (local development: no cloud backend configured at all) from a
// FALLBACK one (a cloud backend was selected/configured but did not
// answer at boot, so connectDb substituted the packaged JSON files).
// The second kind is dangerous: the instance serves and writes into
// ephemeral local files nobody else can see — the 5 Dec 2026 escrow
// release executed entirely inside such an instance while the real
// store kept the money unmoved. This flag records that a fallback
// happened so the money guard (server/lib/moneyGuard.js) can refuse
// every money-moving operation on the instance, loudly.
let backendFellBackToJson = false;
export function didBackendFallback() {
  return backendFellBackToJson;
}

function noteBackendFallback(where) {
  backendFellBackToJson = true;
  console.error(`DATABASE ALERT: ${where} — this instance is serving the LOCAL JSON FALLBACK. Money operations are DISABLED on this instance (money guard) until it boots against the real store.`);
}

function selectDbBackend() {
  if (mongoInjectedForTests) return 'mongodb';
  if (firestoreInjectedForTests) return 'firestore';
  const pinned = String(process.env.DB_BACKEND || '').trim().toLowerCase();
  if (pinned === 'mongodb' || pinned === 'mongo') return 'mongodb';
  if (pinned === 'firestore') return 'firestore';
  return 'auto';
}

// ── Cross-instance consistency bookkeeping (Firestore mode) ────────────────
// Each serverless instance serves reads from its own CACHE snapshot. Before
// this bookkeeping existed, a collection whose boot-time Firestore fetch
// failed was cached as [] for the instance's whole life, and no instance
// ever re-read Firestore — so different instances permanently disagreed
// (admin/user reads flickered between full and empty datasets).
// LOAD_STATE tracks, per collection, whether the last load SUCCEEDED; a
// failed load is never treated as authoritative data. LAST_WRITE_AT tracks
// the last local cache mutation per collection so a background refresh
// never clobbers a write whose async persist may not have landed yet.
const LOAD_STATE = {};    // col -> { status: 'ok' | 'failed', loadedAt: number }
const LAST_WRITE_AT = {}; // col -> epoch ms of last local write
const WRITE_SEQ = {};     // col -> monotonic count of local writes
function noteLocalWrite(col) {
  LAST_WRITE_AT[col] = Date.now();
  WRITE_SEQ[col] = (WRITE_SEQ[col] || 0) + 1;
}

// ── Boot-load trim (Firestore mode) ────────────────────────────────────────
// connectDb() originally fetched EVERY collection at instance boot
// (~400 document reads). On Vercel a cold-start storm (traffic spike or
// redeploy) spins up many instances that each pay that full cost — on
// 30 Nov 2026 it exhausted the free Spark daily read quota (50k).
// The trim: only HOT collections are fetched synchronously at boot.
// Deferred collections start in the SAME 'failed' load state a failed
// boot fetch produces, so the existing background heal timer loads them
// shortly after boot (production DB_HEAL_INTERVAL_MS is 60s) and the
// periodic refresh keeps covering them as before. Reads against a
// not-yet-loaded deferred collection serve the current (empty) cache —
// exactly today's failed-load behaviour; no new failure modes.
// Classification rule (audit of server.js / routes / lib, Nov 2026): a
// collection is HOT if any request path consults it for an auth
// decision, a lookup, or a guard / uniqueness / idempotency check
// before a write. Anything NOT listed below is HOT by default, so a
// future collection loads at boot unless someone deliberately
// classifies it deferrable here. Escape hatch: DB_BOOT_TRIM=false
// disables the trim entirely (full boot load, pre-trim behaviour).
const BOOT_TRIM = process.env.DB_BOOT_TRIM !== 'false';
const DEFERRED_BOOT_COLLECTIONS = new Set([
  'reviews',        // public display lists + teacher reply self-fetch; inserts never consult it (the duplicate-completion guard lives in 'sessions')
  'tutor_requests', // parent/admin display lists + admin match-action fetch; the insert path never reads it (rate limiting is in-memory express-rate-limit)
  'messages',       // per-session message list display; append-only inserts, no guard reads
  'waitlist',       // insert-only public signup; no request path reads it
  'academy_forum',  // forum thread display + comment parent-post fetch; a brief post-boot 404 on replies is harmless
  'sent_emails',    // legacy collection, superseded by 'sentEmails'; no readers in server code
  'sentEmails',     // transactional email audit log; the admin panel is a display list and sends append without consulting it
]);

// Cadence defaults are the values Production has run proven since
// 30 Nov 2026 (DB_HEAL_INTERVAL_MS=60000, DB_REFRESH_INTERVAL_MS=3600000
// there). The previous in-code defaults (heal 15s, refresh 30s) only ever
// governed Preview and unconfigured environments, where they were pure
// waste: at a 30s refresh, ONE idle instance re-read the entire database
// ~2,880 times a day — on Firestore's free Spark plan (~50k reads/day)
// a single Preview instance could exhaust the shared daily quota by
// itself. Env overrides keep working exactly as before.
const HEAL_INTERVAL_MS = (() => { const n = Number(process.env.DB_HEAL_INTERVAL_MS); return Number.isFinite(n) && n > 0 ? n : 60_000; })();
const REFRESH_INTERVAL_MS = (() => { const n = Number(process.env.DB_REFRESH_INTERVAL_MS); return Number.isFinite(n) && n > 0 ? n : 3_600_000; })();
const WRITE_QUIET_MS = (() => { const n = Number(process.env.DB_WRITE_QUIET_MS); return Number.isFinite(n) && n > 0 ? n : 10_000; })();
const HEAL_MAX_INTERVAL_MS = (() => { const n = Number(process.env.DB_HEAL_MAX_INTERVAL_MS); return Number.isFinite(n) && n > 0 ? n : 1_800_000; })();

// ── Heal backoff (Firestore mode) ────────────────────────────────────────
// A collection whose loads keep failing (quota exhausted, backend down)
// used to be retried in full on EVERY heal tick — at the old 15s default
// that is 240 full-collection scans an hour for one sick collection, on
// every instance, all burning the same scarce read budget whose scarcity
// caused the failures. Retries now back off exponentially per
// collection: the first retry lands after one heal interval (prompt
// recovery from a blip), then the delay doubles — 1m, 2m, 4m, 8m, 16m
// at the default base — up to HEAL_MAX_INTERVAL_MS (default 30m), with
// ±25% jitter so instances that booted (and failed) together at a
// deploy do not retry in lockstep. Any successful load resets the
// schedule. Boot-deferred collections carry no failure count, so their
// first heal load is never delayed by backoff.
const HEAL_FAILURES = {}; // col -> consecutive failed load attempts
const HEAL_NEXT_AT = {};  // col -> epoch ms when the next heal attempt is due

// Pure schedule behind the backoff (exported for tests): the delay after
// the Nth consecutive failure is base × 2^(N-1), capped at max.
export function computeHealDelayMs(consecutiveFailures, baseMs = HEAL_INTERVAL_MS, maxMs = HEAL_MAX_INTERVAL_MS) {
  const n = Number.isFinite(consecutiveFailures) ? Math.max(1, Math.floor(consecutiveFailures)) : 1;
  return Math.min(baseMs * 2 ** (n - 1), maxMs);
}

function noteLoadSuccess(col) {
  HEAL_FAILURES[col] = 0;
  HEAL_NEXT_AT[col] = 0;
}

function noteLoadFailure(col) {
  const failures = (HEAL_FAILURES[col] || 0) + 1;
  HEAL_FAILURES[col] = failures;
  const delay = computeHealDelayMs(failures) * (0.75 + Math.random() * 0.5);
  HEAL_NEXT_AT[col] = Date.now() + delay;
}

function healAttemptDue(col) {
  return Date.now() >= (HEAL_NEXT_AT[col] || 0);
}

// Set only by __setFirestoreForTests — production code never injects.
let firestoreInjectedForTests = false;

export const collections = [
  'platform_config',
  'teachers',
  'users',
  'parents',
  'students',
  'wallets',
  'sessions',
  // Group lessons (8 Dec 2026): one record per class OCCURRENCE (a
  // teacher-opened class meeting). Consulted by the booking paths
  // BEFORE money writes (seat capacity + the teacher's slot conflicts),
  // so it stays HOT by default per the classification rule above. The
  // occurrences hold no money — every seat is an ordinary 'sessions'
  // record with groupClassId set.
  'group_classes',
  'assignments',
  'transactions',
  'disputes',
  'reviews',
  'b2b_schools',
  'tutor_requests',
  // Teacher waitlist (country step in teacher registration, 3 Dec
  // 2026): non-Nigerian teacher applicants are routed here instead of
  // into accounts/onboarding. Consulted BEFORE every insert (the
  // dedupe-by-email check) and by the login path (a waitlisted email
  // gets its waitlist status, not a bare "account not found"), so it
  // stays HOT by default per the classification rule above.
  'teacher_waitlist',
  // Previously used by the app but NEVER registered — their data was lost on
  // every restart/cold start. Registered 28 Nov 2026 (premium fix phase).
  'messages',
  'notifications',
  'waitlist',
  'payout_requests',
  // Daily commission sweep runs (server/lib/commissionSweep.js): one record
  // per batched Paystack transfer of released lesson commission. Consulted
  // by the cron sweep BEFORE a money write (stuck-run reconciliation), so
  // it stays HOT by default per the classification rule above.
  'commission_sweeps',
  // Scheduled-job run records (server/lib/cronRuns.js): one record per
  // cron job, updated on every run so the admin health line can show
  // when a job last actually ran. Written BY the cron handler and read
  // by /api/admin/stats — a display record, never consulted before a
  // money write, but tiny and kept HOT so the health line is truthful
  // from the first request after boot.
  'cron_runs',
  // WhatsApp notification audit log (server/lib/whatsapp/notify.js): one
  // record per dedupe key — recipient, event, template, status, provider
  // message id. Consulted by the notify layer BEFORE every send (the
  // exactly-once dedupe check), so it stays HOT by default per the
  // classification rule above.
  'whatsapp_notifications',
  // Academy enrolment payments (server/lib/academyPayment.js): one record
  // per ₦50,000 certification payment attempt — created BEFORE any money
  // moves, consulted by the webhook/verify grant path and by checkout
  // resume, so it stays HOT by default per the classification rule above.
  'academy_payments',
  // Wallet top-up checkouts (server/routes/payments.js): one record per
  // Paystack wallet_topup initialisation, created BEFORE the parent is
  // redirected to Paystack — the auto-reconcile sweeper
  // (runTopupReconcileSweep) reads it to find checkouts that were paid
  // but never credited (webhook stuck, browser never returned) and
  // credits them exactly once. Consulted by the sweeper BEFORE a money
  // write, so it stays HOT by default per the classification rule above.
  'pending_topups',
  'academy_forum',
  'communication_books',
  'sent_emails',
  // Transactional email audit log (server/services/email.js). Persisted
  // here so the admin "Sent Transactional Emails" panel works on Vercel —
  // the previous sent_emails.json file lived in per-instance /tmp and was
  // empty on whichever instance served the admin read.
  'sentEmails',
  'academy_progress',
  // Admin audit records (5 Dec 2026): one record per run of an audited
  // admin operation that corrects or removes data — the escrow
  // reconciliation (server/lib/escrowReconciliation.js) and the demo
  // purge (server/lib/demoPurge.js) — carrying the before/after state
  // or the removal manifest. Written by those tools only; never
  // consulted before a money write, but tiny and kept HOT so an
  // operator can always read the audit trail back.
  'admin_audit',
  // Mentors Connect (25 Dec 2026): mentor applications/profiles, mentee
  // registrations (15-19, guardian consent for minors) and monthly 1:1
  // session bookings. Consulted before booking writes (consent + mentor
  // approval + slot clash), so HOT by default.
  'mentors',
  'mentees',
  'mentorship_bookings',
  'mentor_recommendations'
];

// Startup assertion: fail loudly if code ever uses an unregistered collection.
export function assertCollectionRegistered(collection) {
  if (!collections.includes(collection)) {
    throw new Error(`Database collection '${collection}' is not registered in server/db.js — register it in the collections list or data will be lost on restart.`);
  }
  return true;
}

// ── MongoDB store ─────────────────────────────────────────────────────────
// The Mongo backend talks to the native driver collections behind the
// shared mongoose connection — NOT mongoose models. The legacy fallback
// went through a strict:false + timestamps:true schema, which silently
// rewrote the app's ISO-string createdAt/updatedAt values into Date
// objects on every write, and its Model.create inserts were not
// idempotent by app id (Firestore's doc set() upserts by id). The native
// store keeps documents exactly as the app wrote them and keys every
// document by the app's own identity (_id mirrors doc.id || doc.uid), so
// insert / update / delete have Firestore's upsert-by-id semantics.
// Set only by connectMongoBackend() or __setMongoForTests — the persist
// and load paths below dispatch through this one interface.
let mongoStore = null;
let mongoInjectedForTests = false;

function canonicalDocId(doc) {
  return (doc && (doc.id || doc.uid)) || null;
}

// Strip Mongo bookkeeping fields and guarantee the app-level id, exactly
// as the legacy model-based load did.
function normalizeMongoDoc(raw) {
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

function createMongooseMongoStore() {
  const nativeCol = (collection) => {
    if (!mongoose.connection || !mongoose.connection.db) {
      throw new Error('MongoDB connection is not ready');
    }
    return mongoose.connection.db.collection(collection);
  };
  return {
    kind: 'mongodb',
    async fetchAll(collection) {
      const docs = await nativeCol(collection).find({}).toArray();
      return docs.map(normalizeMongoDoc);
    },
    async insertDoc(collection, doc) {
      const id = canonicalDocId(doc) || crypto.randomUUID();
      // Upsert by identity: re-inserting an existing id replaces, never
      // duplicates — the same contract as Firestore's doc(id).set().
      await nativeCol(collection).replaceOne({ _id: id }, { ...doc, id, _id: id }, { upsert: true });
    },
    async replaceDoc(collection, id, doc) {
      const key = canonicalDocId(doc) || id;
      await nativeCol(collection).replaceOne({ _id: key }, { ...doc, _id: key }, { upsert: true });
    },
    async deleteDoc(collection, id) {
      const res = await nativeCol(collection).deleteOne({ _id: id });
      if (res.deletedCount === 0) {
        // Legacy documents written by the old model-based fallback carry
        // an ObjectId _id; sweep by the app-level identity fields too.
        await nativeCol(collection).deleteOne({ $or: [{ id }, { uid: id }] });
      }
    },
    async overwrite(collection, docs) {
      const colRef = nativeCol(collection);
      await colRef.deleteMany({});
      if (docs.length > 0) {
        await colRef.insertMany(docs.map((doc) => {
          const id = canonicalDocId(doc) || crypto.randomUUID();
          return { ...doc, id, _id: id };
        }));
      }
    },
  };
}

// Encryption parameters
const algorithm = 'aes-256-cbc';
let encryptionKeyString = process.env.DB_ENCRYPTION_KEY;
if (!encryptionKeyString && process.env.JWT_SECRET) {
  // Back-compat ONLY: existing data files were encrypted with a key derived
  // from JWT_SECRET. Warn loudly — rotating JWT_SECRET will make those files
  // unreadable. Set DB_ENCRYPTION_KEY explicitly to uncouple them.
  console.warn("DB SECURITY WARNING: DB_ENCRYPTION_KEY is not set — falling back to JWT_SECRET for data-file encryption. Rotating JWT_SECRET will make existing data files unreadable. Set a dedicated DB_ENCRYPTION_KEY.");
  encryptionKeyString = process.env.JWT_SECRET;
}
if (!encryptionKeyString) {
  if (process.env.NODE_ENV === 'production') {
    console.error("FATAL SECURITY ERROR: DB_ENCRYPTION_KEY is required in production. Startup halted.");
    process.exit(1);
  } else {
    encryptionKeyString = 'eduvista_dev_local_ephemeral_key_2026';
  }
}
const ENCRYPTION_KEY = crypto.createHash('sha256').update(encryptionKeyString).digest();

// Encrypt plain text using AES-256-CBC
function encrypt(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(algorithm, ENCRYPTION_KEY, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return iv.toString('hex') + ':' + encrypted;
}

// Decrypt cipher text using AES-256-CBC
function decrypt(encryptedText) {
  const parts = encryptedText.split(':');
  if (parts.length !== 2) {
    throw new Error('Invalid encrypted text format');
  }
  const iv = Buffer.from(parts[0], 'hex');
  const encrypted = parts[1];
  const decipher = crypto.createDecipheriv(algorithm, ENCRYPTION_KEY, iv);
  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

// Load fallback collections from JSON files
function loadFromJsonFiles() {
  for (const col of collections) {
    const filepath = getFilePath(col);
    if (!fs.existsSync(filepath)) {
      // Write empty collection array encrypted
      const emptyEncrypted = encrypt(JSON.stringify([], null, 2));
      try {
        fs.writeFileSync(filepath, emptyEncrypted, 'utf8');
      } catch (err) {
        console.error(`Database Migration: Failed to write initial fallback JSON for '${col}':`, err.message);
      }
      CACHE[col] = [];
    } else {
      try {
        const content = fs.readFileSync(filepath, 'utf8').trim();
        if (!content) {
          CACHE[col] = [];
          continue;
        }

        const isEncrypted = content.includes(':') && !content.startsWith('[');
        if (isEncrypted) {
          const decrypted = decrypt(content);
          CACHE[col] = JSON.parse(decrypted || '[]');
        } else {
          // Backward-compatible plain text auto-migration
          console.log(`Database Migration: Auto-migrating plain-text collection '${col}' to encrypted-at-rest...`);
          CACHE[col] = JSON.parse(content || '[]');
          writeCollectionToFile(col); // Converts to encrypted format on disk
        }
      } catch (err) {
        // NEVER silently substitute seed/empty data for a file that failed to
        // decrypt or parse — that made real data appear to vanish after a key
        // rotation. Start empty for this collection, log loudly, and keep the
        // original file untouched on disk for recovery.
        console.error(`DATABASE ALERT: Could not read collection '${col}' (${err.message}). Starting with an EMPTY in-memory copy — the file on disk was NOT overwritten by this load. Check DB_ENCRYPTION_KEY before writing new data.`);
        CACHE[col] = [];
      }
    }
  }

  // Seed teachers are a dev/demo convenience only — never inject them into a
  // production cache just because the real collection is empty.
  if ((!Array.isArray(CACHE['teachers']) || CACHE['teachers'].length === 0) && process.env.NODE_ENV !== 'production') {
    CACHE['teachers'] = [...SEED_TEACHERS];
  }
}

// Write collection cache to local JSON file fallback
function writeCollectionToFile(collection) {
  const filepath = getFilePath(collection);
  try {
    const jsonStr = JSON.stringify(CACHE[collection] || [], null, 2);
    const encryptedData = encrypt(jsonStr);
    fs.writeFileSync(filepath, encryptedData, 'utf8');
    return true;
  } catch (err) {
    console.error(`Database Migration: Error writing fallback JSON for ${collection}:`, err);
    return false;
  }
}

// ── Persist failure record ─────────────────────────────────────────────
// A persist that fails must never be invisible. Until this fix the three
// helpers below caught every backend write error, logged one line, and
// returned as if the write had landed — so during a Firestore outage a
// write "succeeded" while never persisting, and the writing instance
// alone held the record until it died (the persistDocument*
// error-swallowing hazard flagged in the 2 Dec 2026 integrity
// diagnosis). Now every failure is (1) logged loudly as a DATABASE
// ALERT, (2) kept in this in-memory record (newest last, capped) where
// an operator can find it after the fact via getPersistFailures(), and
// (3) reported to the db.insert/update/delete wrappers, which roll the
// cache mutation back and throw — a caller's success response can never
// again rest on a write that never landed.
const PERSIST_FAILURES = [];
const PERSIST_FAILURE_CAP = 200;

function recordPersistFailure(collection, operation, id, err) {
  const entry = {
    collection,
    operation,
    id: id || null,
    error: err?.message || String(err),
    at: new Date().toISOString(),
  };
  PERSIST_FAILURES.push(entry);
  if (PERSIST_FAILURES.length > PERSIST_FAILURE_CAP) PERSIST_FAILURES.shift();
  console.error(`DATABASE ALERT: persist ${operation} FAILED for collection '${collection}'${id ? ` (id: ${id})` : ''}: ${entry.error}. The change was NOT saved to the database and has been rolled back in memory. See getPersistFailures().`);
  return entry;
}

// Production-named access to the persist-failure record above (the same
// pattern as getCollectionLoadState): operators and health surfaces can
// inspect recent failed writes instead of discovering them by accident.
export function getPersistFailures() {
  return PERSIST_FAILURES.map((f) => ({ ...f }));
}

function persistFailedError(collection, operation) {
  const err = new Error(`Failed to save the ${operation} to the ${collection} collection — the database write did not land. Please retry.`);
  err.code = 'PERSIST_FAILED';
  err.status = 503;
  return err;
}

// Persist document operations to Firestore, MongoDB or Local JSON Files.
// Each helper returns true when the write landed and false when it did
// not (the failure is recorded by recordPersistFailure); the db wrappers
// below turn a false into a rollback + throw.
async function persistDocumentInsert(collection, doc) {
  const docId = doc.id || doc.uid || null;
  if (isFirestore) {
    try {
      await firestoreDb.collection(collection).doc(docId || crypto.randomUUID()).set(doc);
      return true;
    } catch (err) {
      recordPersistFailure(collection, 'insert', docId, err);
      return false;
    }
  } else if (isMongo && mongoStore) {
    try {
      await mongoStore.insertDoc(collection, doc);
      return true;
    } catch (err) {
      recordPersistFailure(collection, 'insert', docId, err);
      return false;
    }
  } else if (!writeCollectionToFile(collection)) {
    recordPersistFailure(collection, 'insert', docId, new Error('local JSON fallback write failed'));
    return false;
  }
  return true;
}

async function persistDocumentUpdate(collection, id, doc) {
  if (isFirestore) {
    try {
      await firestoreDb.collection(collection).doc(id).set(doc, { merge: true });
      return true;
    } catch (err) {
      recordPersistFailure(collection, 'update', id, err);
      return false;
    }
  } else if (isMongo && mongoStore) {
    try {
      await mongoStore.replaceDoc(collection, id, doc);
      return true;
    } catch (err) {
      recordPersistFailure(collection, 'update', id, err);
      return false;
    }
  } else if (!writeCollectionToFile(collection)) {
    recordPersistFailure(collection, 'update', id, new Error('local JSON fallback write failed'));
    return false;
  }
  return true;
}

async function persistDocumentDelete(collection, id) {
  if (isFirestore) {
    try {
      await firestoreDb.collection(collection).doc(id).delete();
      return true;
    } catch (err) {
      recordPersistFailure(collection, 'delete', id, err);
      return false;
    }
  } else if (isMongo && mongoStore) {
    try {
      await mongoStore.deleteDoc(collection, id);
      return true;
    } catch (err) {
      recordPersistFailure(collection, 'delete', id, err);
      return false;
    }
  } else if (!writeCollectionToFile(collection)) {
    recordPersistFailure(collection, 'delete', id, new Error('local JSON fallback write failed'));
    return false;
  }
  return true;
}

// Initialize ONLY the Firebase Admin app (credentials discovery). This
// is deliberately separate from choosing Firestore as the persistence
// backend: Firebase Auth — verifyIdToken in server/lib/auth.js and the
// route files — works off this app via getAuth(), and Auth does NOT
// migrate with the database. MongoDB mode therefore still initializes
// the app, so token verification behaves exactly as it does today.
// Returns true when an Admin app exists after the call.
function initFirebaseAdminApp() {
  if (getApps().length > 0) return true;

  // Dynamically find any Firebase service account JSON file in the project root
  let serviceAccountPath = null;
  try {
    const files = fs.readdirSync(process.cwd());
    const serviceAccountFile = files.find(f => f.startsWith('edubridgez-firebase-adminsdk-') && f.endsWith('.json'));
    if (serviceAccountFile) {
      serviceAccountPath = path.join(process.cwd(), serviceAccountFile);
      console.log(`Database Migration: Found Firebase service account key file: ${serviceAccountFile}`);
    }
  } catch (err) {
    console.warn("Failed to dynamically search for firebase service account:", err);
  }

  if (!serviceAccountPath) {
    serviceAccountPath = path.join(process.cwd(), 'edubridgez-firebase-adminsdk-fbsvc-d56360976c.json');
  }

  if (fs.existsSync(serviceAccountPath)) {
    try {
      const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
      initializeApp({
        credential: cert(serviceAccount)
      });
      console.log("Database Migration: Firebase Admin app initialized using local service account JSON.");
      return true;
    } catch (err) {
      console.error("Database Migration: Failed to initialize using local service account JSON:", err);
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY
    ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
    : null;

  if (projectId && clientEmail && privateKey) {
    try {
      initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        })
      });
      console.log("Database Migration: Firebase Admin app initialized.");
      return true;
    } catch (err) {
      console.error("Database Migration: Failed to initialize Firebase Admin cert:", err);
    }
  } else if (projectId) {
    try {
      initializeApp();
      console.log("Database Migration: Firebase Admin app initialized using default credentials.");
      return true;
    } catch (err) {
      console.error("Database Migration: Failed to initialize default Firebase Admin:", err);
    }
  }
  return false;
}

function initFirestore() {
  if (!initFirebaseAdminApp()) return;
  try {
    firestoreDb = getFirestore();
    isFirestore = true;
    console.log("Database Migration: Connected to Cloud Firestore successfully.");
  } catch (err) {
    console.error("Database Migration: Failed to obtain Firestore client:", err);
  }
}

// ── Firestore load / heal / refresh ────────────────────────────────────────
// Single code path for the boot load, background healing of failed loads,
// and the periodic convergence refresh. Merge-safety strategy (chosen for
// zero data-loss risk over speed of convergence):
//   1. Write-quiet window: a collection with a local write in the last
//      WRITE_QUIET_MS is not refreshed at all — its persist has almost
//      certainly not settled, and the next cycle picks it up instead.
//   2. Raced-fetch guard: if a local write lands WHILE a fetch is in
//      flight, the fetched snapshot (which may predate the write) is
//      discarded rather than applied, so it can neither drop a fresh
//      insert/update nor resurrect a just-deleted document. The guard
//      compares a per-collection write SEQUENCE number, not timestamps —
//      a write in the same millisecond as the fetch start must still be
//      detected.
// A skipped cycle only delays convergence by one interval (~30s); it can
// never destroy data. Worst-case cross-instance visibility lag is
// WRITE_QUIET_MS + REFRESH_INTERVAL_MS (~40s with defaults).
const inFlightLoads = new Set();

async function fetchFirestoreDocs(col) {
  const snapshot = await firestoreDb.collection(col).get();
  const docs = [];
  snapshot.forEach(doc => {
    docs.push({ id: doc.id, ...doc.data() });
  });
  return docs;
}

// One load path for BOTH cloud backends: Firestore and MongoDB loads
// feed the same cache, the same LOAD_STATE bookkeeping and the same
// merge-safety guards in fetchAndApplyCollection below, so the
// integrity guard and the guarded auth lookups cannot tell (and do not
// need to tell) which store served a collection.
async function fetchCollectionDocs(col) {
  if (isFirestore && firestoreDb) {
    return fetchFirestoreDocs(col);
  }
  if (isMongo && mongoStore) {
    return mongoStore.fetchAll(col);
  }
  throw new Error(`No cloud persistence backend available to load collection '${col}'.`);
}

// Raw stored-document read for the Firestore → MongoDB migration tool
// (server/lib/firestoreToMongoMigration.js). Bypasses the cache on
// purpose: the migration copies the persisted documents exactly as
// stored, and the tool's own load-state gate decides whether the source
// is trustworthy before a single document is copied.
export async function fetchFirestoreCollectionDocs(collection) {
  assertCollectionRegistered(collection);
  if (!firestoreDb) {
    throw new Error('Firestore is not initialized on this instance — the migration source is unavailable.');
  }
  return fetchFirestoreDocs(collection);
}

function cloudBackendReady() {
  return Boolean((isFirestore && firestoreDb) || (isMongo && mongoStore));
}

async function fetchAndApplyCollection(col, reason) {
  if (!cloudBackendReady()) return 'unavailable';
  if (inFlightLoads.has(col)) return 'in-flight';
  const fetchStartedAt = Date.now();
  if (fetchStartedAt - (LAST_WRITE_AT[col] || 0) < WRITE_QUIET_MS) return 'skipped-write-quiet';
  const writeSeqAtStart = WRITE_SEQ[col] || 0;
  inFlightLoads.add(col);
  try {
    const docs = await fetchCollectionDocs(col);
    if ((WRITE_SEQ[col] || 0) !== writeSeqAtStart) return 'skipped-raced-write';
    const wasFailed = LOAD_STATE[col]?.status === 'failed';
    CACHE[col] = docs;
    LOAD_STATE[col] = { status: 'ok', loadedAt: Date.now() };
    noteLoadSuccess(col);
    if (wasFailed) {
      console.log(`Database Migration: Collection '${col}' healed via ${reason} — now serving ${docs.length} document(s).`);
    }
    return 'ok';
  } catch (err) {
    const prev = LOAD_STATE[col];
    LOAD_STATE[col] = { status: 'failed', loadedAt: prev?.loadedAt || 0 };
    noteLoadFailure(col);
    // Keep any previously loaded data; only a true first boot starts empty.
    if (!Array.isArray(CACHE[col])) CACHE[col] = [];
    console.warn(`Database Migration: Cloud collection '${col}' fetch failed (${reason}):`, err.message);
    return 'failed';
  } finally {
    inFlightLoads.delete(col);
  }
}

// Background timers: heal failed collections every HEAL_INTERVAL_MS
// (subject to the per-collection backoff above) and refresh all
// cloud-backed collections every REFRESH_INTERVAL_MS so instances
// converge on the store's truth. Unref'd (never keeps a process — or a
// test run — alive) and started at most once per process. The timers
// start unconditionally in cloud mode (Firestore OR MongoDB): with the
// boot-load trim on, deferred collections sit in the 'failed' state, so
// the heal loop has pending work even when every hot collection loaded
// cleanly at boot. (The legacy Mongo fallback never started these
// timers — a Mongo instance served its boot snapshot forever and
// refreshCollectionNow answered 'unavailable'. That divergence is
// exactly what the unified backend removes.)
let bgSyncStarted = false;
let healTimer = null;
let refreshTimer = null;

function startDbBackgroundSync() {
  if (bgSyncStarted || !cloudBackendReady()) return;
  bgSyncStarted = true;
  healTimer = setInterval(() => {
    for (const col of collections) {
      if (LOAD_STATE[col]?.status === 'failed' && healAttemptDue(col)) {
        void fetchAndApplyCollection(col, 'heal retry');
      }
    }
  }, HEAL_INTERVAL_MS);
  refreshTimer = setInterval(() => {
    for (const col of collections) {
      // Failed collections belong to the heal backoff schedule — the
      // refresh must not become a second, faster retry loop for them.
      // Once a failed collection's backoff has elapsed, either loop may
      // pick it up; the in-flight guard dedupes a simultaneous attempt.
      if (LOAD_STATE[col]?.status === 'failed' && !healAttemptDue(col)) continue;
      void fetchAndApplyCollection(col, 'periodic refresh');
    }
  }, REFRESH_INTERVAL_MS);
  if (typeof healTimer.unref === 'function') healTimer.unref();
  if (typeof refreshTimer.unref === 'function') refreshTimer.unref();
}

function stopDbBackgroundSync() {
  if (healTimer) clearInterval(healTimer);
  if (refreshTimer) clearInterval(refreshTimer);
  healTimer = null;
  refreshTimer = null;
  bgSyncStarted = false;
}

function markAllCollectionsLoadedOk() {
  const now = Date.now();
  for (const col of collections) {
    LOAD_STATE[col] = { status: 'ok', loadedAt: now };
  }
}

// Load the HOT collections of the ACTIVE cloud backend into cache in
// parallel. A per-collection failure no longer poisons the instance for
// life: the collection is marked 'failed' and the background heal timer
// retries it until it loads. With the boot-load trim on (default),
// DEFERRED collections are put straight into that same 'failed' state
// without a fetch — the heal timer is their loader, so a short-lived
// instance that dies before the first heal tick never pays for the
// tail at all. Shared verbatim by the Firestore and MongoDB backends.
async function bootLoadCloudCollections() {
  const bootCols = BOOT_TRIM ? collections.filter((col) => !DEFERRED_BOOT_COLLECTIONS.has(col)) : collections;
  const deferredCols = BOOT_TRIM ? collections.filter((col) => DEFERRED_BOOT_COLLECTIONS.has(col)) : [];
  for (const col of deferredCols) {
    if (!Array.isArray(CACHE[col])) CACHE[col] = [];
    LOAD_STATE[col] = { status: 'failed', loadedAt: 0 };
  }
  await Promise.all(bootCols.map((col) => fetchAndApplyCollection(col, 'initial load')));
  const failed = bootCols.filter((col) => LOAD_STATE[col]?.status === 'failed');
  if (failed.length > 0) {
    console.warn(`Database Migration: Initial cloud load incomplete — ${failed.length} collection(s) failed (${failed.join(', ')}); background healing will retry them.`);
  }
  if (deferredCols.length > 0) {
    console.log(`Database Migration: Boot-load trim on — loaded ${bootCols.length - failed.length}/${bootCols.length} hot collections at boot; ${deferredCols.length} deferred to background healing (${deferredCols.join(', ')}).`);
  } else if (failed.length === 0) {
    console.log("Database Migration: Loaded all collections from the cloud store in parallel.");
  }
}

// Connect the MongoDB backend and boot-load from it. Returns false when
// Mongo is unreachable/unconfigured so the caller can apply the same
// local-JSON fallback the legacy code used for a failed Mongo connect.
async function connectMongoBackend() {
  if (mongoInjectedForTests) {
    isMongo = true;
    activeBackend = 'mongodb';
    await bootLoadCloudCollections();
    return true;
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("Database Migration: MongoDB backend selected but MONGODB_URI is not set.");
    return false;
  }
  // Firebase Auth rides on the Admin app, not on Firestore — keep the
  // app initialized so verifyIdToken behaves exactly as it does today.
  initFirebaseAdminApp();
  console.log("Database Migration: Connecting to production MongoDB...");
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 2000 });
    mongoStore = createMongooseMongoStore();
    isMongo = true;
    activeBackend = 'mongodb';
    console.log("Database Migration: Connected to MongoDB successfully.");
    await bootLoadCloudCollections();
    return true;
  } catch (err) {
    console.error("Database Migration: MongoDB connection failed, falling back to local JSON database:", err);
    isMongo = false;
    mongoStore = null;
    try { await mongoose.disconnect(); } catch { /* already disconnected */ }
    return false;
  }
}

// Initialize and connect database
export async function connectDb() {
  const selection = selectDbBackend();

  if (selection === 'mongodb') {
    const ok = await connectMongoBackend();
    if (!ok) {
      noteBackendFallback('DB_BACKEND=mongodb was selected but MongoDB did not answer at boot');
      loadFromJsonFiles();
      markAllCollectionsLoadedOk();
    }
  } else if (firestoreInjectedForTests) {
    activeBackend = 'firestore';
    await bootLoadCloudCollections();
  } else {
    // Try to connect to Firestore first if variables are configured
    initFirestore();

    if (isFirestore && firestoreDb) {
      activeBackend = 'firestore';
      await bootLoadCloudCollections();
    } else if (isFirestore) {
      // Firestore was flagged on but no client materialised — fall back to
      // the local JSON database rather than serving a phantom empty store.
      console.error("Database Migration: Firestore client unavailable, falling back to local JSON database.");
      noteBackendFallback('Firestore was configured but its client did not materialise at boot');
      isFirestore = false;
      loadFromJsonFiles();
      markAllCollectionsLoadedOk();
    } else if (selection === 'firestore') {
      // Firestore was explicitly pinned but nothing is configured for
      // it. Do NOT silently substitute a different cloud store under an
      // explicit pin — fall back to the local JSON database, loudly.
      console.error("Database Migration: DB_BACKEND=firestore but no Firestore configuration was found, falling back to local JSON database.");
      noteBackendFallback('DB_BACKEND=firestore was pinned but no Firestore configuration was found');
      loadFromJsonFiles();
      markAllCollectionsLoadedOk();
    } else {
      // Legacy auto-selection: MongoDB when MONGODB_URI is set, else the
      // local JSON database — the pre-DB_BACKEND behaviour, unchanged.
      const ok = await connectMongoBackend();
      if (!ok) {
        if (!process.env.MONGODB_URI) {
          console.log("Database Migration: No Firestore or MongoDB configured, running local JSON database fallback.");
        } else {
          noteBackendFallback('MONGODB_URI is configured but MongoDB did not answer at boot');
        }
        loadFromJsonFiles();
        markAllCollectionsLoadedOk();
      }
    }
  }

  // Seed ONLY when the users collection genuinely loaded empty. A FAILED
  // users load is indistinguishable from an empty one in the cache alone —
  // seeding on a failed load would wipe live collections' caches and
  // re-insert seed data over a healthy store, so it is refused loudly.
  if (LOAD_STATE['users']?.status !== 'ok') {
    console.error("DATABASE ALERT: Skipping seedDatabase() — the 'users' collection did not load successfully, so its empty cache cannot be trusted as an empty database.");
  } else if (!CACHE['users'] || CACHE['users'].length === 0) {
    console.log("Database empty, initializing initial seed data...");
    await seedDatabase();
    for (const col of collections) noteLocalWrite(col);
  }

  // Wallet identity report (5 Dec 2026): one wallet per uid is the
  // invariant every money path assumes. Duplicates are logged loudly
  // at boot — never auto-merged (merging money requires an audited
  // record; see server/lib/escrowReconciliation.js).
  reportDuplicateWallets();

  // Cloud-backed instances (Firestore or MongoDB) converge via the
  // background heal + refresh timers; JSON mode has no timers (the
  // starter self-guards on cloudBackendReady()).
  startDbBackgroundSync();
}

// Scan the wallets cache for uids holding more than one record and log
// each loudly. Returns the duplicate list for callers (the money
// guard's helpers compute the same thing on demand at money time).
export function reportDuplicateWallets() {
  try {
    const byUid = new Map();
    for (const w of CACHE['wallets'] || []) {
      if (!w || !w.uid) continue;
      if (!byUid.has(w.uid)) byUid.set(w.uid, []);
      byUid.get(w.uid).push(w);
    }
    const duplicates = [...byUid.entries()].filter(([, records]) => records.length > 1);
    for (const [uid, records] of duplicates) {
      console.error(`WALLET INTEGRITY ALERT: ${records.length} wallet records share uid "${uid}" (ids: ${records.map((r) => r.id || r.uid).join(', ')}). Money moves only on the canonical (first) record; the duplicates need an audited reconciliation — they are never auto-merged.`);
    }
    return duplicates.map(([uid, records]) => ({ uid, count: records.length }));
  } catch (err) {
    console.error('WALLET INTEGRITY ALERT: duplicate-wallet scan failed:', err.message);
    return [];
  }
}

// Read collection
export function readCollection(collection) {
  if (!CACHE[collection]) {
    CACHE[collection] = [];
  }
  return CACHE[collection];
}

// Overwrite collection
export function writeCollection(collection, data) {
  CACHE[collection] = data;
  noteLocalWrite(collection);
  if (isFirestore) {
    const colRef = firestoreDb.collection(collection);
    (async () => {
      const snapshot = await colRef.get();
      const ops = [];
      snapshot.docs.forEach(doc => ops.push({ type: 'delete', ref: doc.ref }));
      data.forEach(item => {
        const docId = item.id || item.uid || crypto.randomUUID();
        ops.push({ type: 'set', ref: colRef.doc(docId), data: item });
      });
      // Firestore batches cap at 500 writes — commit in chunks. NOTE: this is
      // still a full-collection rewrite (delete-all + re-insert); readers can
      // briefly see a partial collection mid-rewrite. A true fix is
      // per-document writes (persistDocument*) — see PREMIUM_FIX_REPORT.
      for (let i = 0; i < ops.length; i += 450) {
        const batch = firestoreDb.batch();
        for (const op of ops.slice(i, i + 450)) {
          if (op.type === 'delete') batch.delete(op.ref); else batch.set(op.ref, op.data);
        }
        await batch.commit();
      }
      console.log(`Database Migration: Overwrote Firestore collection ${collection} in chunked batches.`);
    })().catch(err => console.error(`Database Migration: Error overwriting Firestore collection ${collection}:`, err));
  } else if (isMongo && mongoStore) {
    mongoStore.overwrite(collection, data)
      .catch(err => {
        console.error(`Database Migration: Error overwriting MongoDB collection ${collection}:`, err);
      });
  } else {
    writeCollectionToFile(collection);
  }
  return true;
}

// Database Actions
export const db = {
  find: (collection, filterFn = () => true) => {
    assertCollectionRegistered(collection);
    const data = readCollection(collection);
    return data.filter(filterFn);
  },

  findOne: (collection, filterFn) => {
    assertCollectionRegistered(collection);
    const data = readCollection(collection);
    return data.find(filterFn) || null;
  },

  insert: async (collection, doc) => {
    assertCollectionRegistered(collection);
    const data = readCollection(collection);
    const newDoc = {
      id: doc.id || doc.uid || crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...doc
    };
    data.push(newDoc);
    noteLocalWrite(collection);
    const persisted = await persistDocumentInsert(collection, newDoc);
    if (!persisted) {
      // The write never landed: the record must not live on in this
      // instance's cache pretending to be saved. Roll the cache
      // mutation back and fail the caller honestly.
      const idx = data.indexOf(newDoc);
      if (idx !== -1) data.splice(idx, 1);
      throw persistFailedError(collection, 'insert');
    }
    return newDoc;
  },

  update: async (collection, id, updates) => {
    assertCollectionRegistered(collection);
    if (typeof id === 'function' || id === undefined || id === null) {
      throw new Error(`db.update('${collection}') requires a record id string — passing a predicate function silently updated nothing (this was P0-3). Use db.findOne first, then pass record.id.`);
    }
    const data = readCollection(collection);
    const index = data.findIndex(item => item.id === id || item.uid === id);
    if (index === -1) return null;

    const previousDoc = data[index];
    const updatedDoc = {
      ...previousDoc,
      ...updates,
      updatedAt: new Date().toISOString()
    };
    data[index] = updatedDoc;
    noteLocalWrite(collection);
    const persisted = await persistDocumentUpdate(collection, id, updatedDoc);
    if (!persisted) {
      // Roll back to the pre-update record: the database still holds
      // that version, so the cache must too.
      data[index] = previousDoc;
      throw persistFailedError(collection, 'update');
    }
    return updatedDoc;
  },

  delete: async (collection, id) => {
    assertCollectionRegistered(collection);
    const data = readCollection(collection);
    const index = data.findIndex(item => item.id === id || item.uid === id);
    if (index === -1) return false;

    const [removedDoc] = data.splice(index, 1);
    noteLocalWrite(collection);
    const persisted = await persistDocumentDelete(collection, id);
    if (!persisted) {
      // The record still exists in the database — restore it in the
      // cache rather than letting this instance believe it is gone.
      data.splice(index, 0, removedDoc);
      throw persistFailedError(collection, 'delete');
    }
    return true;
  },

  // Money-guard state (5 Dec 2026): whether this instance fell back to
  // the local JSON store after a cloud backend was selected/configured.
  // server/lib/moneyGuard.js refuses money operations when true.
  didBackendFallback: () => backendFellBackToJson,
  getCollectionLoadState: () => __getCollectionLoadState()
};

// ── Test hooks ─────────────────────────────────────────────────────────────
// Used only by tests/dbConsistency.test.js to exercise the Firestore code
// paths without real credentials. Never called by application code.
export function __setFirestoreForTests(client) {
  firestoreDb = client;
  isFirestore = true;
  isMongo = false;
  mongoStore = null;
  firestoreInjectedForTests = true;
  mongoInjectedForTests = false;
}

// Mongo twin of __setFirestoreForTests: injects a store object with the
// createMongooseMongoStore() interface (fetchAll / insertDoc /
// replaceDoc / deleteDoc / overwrite) so the Mongo code paths — boot
// load, heal, refresh, persist dispatch — can be exercised without a
// live MongoDB. Never called by application code.
export function __setMongoForTests(store) {
  mongoStore = store;
  isMongo = true;
  isFirestore = false;
  firestoreDb = null;
  mongoInjectedForTests = true;
  firestoreInjectedForTests = false;
}

export function __getCollectionLoadState() {
  return JSON.parse(JSON.stringify(LOAD_STATE));
}

export function __getHealState() {
  return { failures: { ...HEAL_FAILURES }, nextAt: { ...HEAL_NEXT_AT } };
}

export async function __refreshCollectionNow(col) {
  return fetchAndApplyCollection(col, 'manual refresh');
}

// Production-named access to the same load-state bookkeeping the test
// hooks expose. A collection whose last load FAILED serves an empty
// cache, which is indistinguishable from a genuinely empty collection
// through db.find/findOne alone — callers making irreversible decisions
// from lookups (the admin payment reconcile resolving a payer) must be
// able to tell "no such record" apart from "this instance cannot see
// the records right now", and to force one immediate reload attempt
// instead of waiting for the heal timer's backoff schedule.
export function getCollectionLoadState() {
  return __getCollectionLoadState();
}

export async function refreshCollectionNow(col) {
  return fetchAndApplyCollection(col, 'manual refresh');
}

export function __setCollectionLoadStateForTests(col, status) {
  LOAD_STATE[col] = { status, loadedAt: status === 'ok' ? Date.now() : (LOAD_STATE[col]?.loadedAt || 0) };
}

export function __setBackendFallbackForTests(value) {
  backendFellBackToJson = Boolean(value);
}

export function __stopDbBackgroundSync() {
  stopDbBackgroundSync();
}

// Seed initial data if database is empty
// Seed initial data for live site
export async function seedDatabase() {
  // Only ever called when the users collection is empty. In Firestore/Mongo
  // mode the file writes below are inert (the cloud store is authoritative);
  // the cache resets only affect collections that are empty at first boot.
  const collectionsToWipe = ['sessions', 'assignments', 'transactions', 'disputes', 'reviews'];
  for (const col of collectionsToWipe) {
    CACHE[col] = [];
    const filepath = getFilePath(col);
    try {
      const emptyEncrypted = encrypt(JSON.stringify([], null, 2));
      fs.writeFileSync(filepath, emptyEncrypted, 'utf8');
    } catch (err) {
      console.error(`Wiping collection '${col}' failed:`, err.message);
    }
  }

  // 1. Seed Platform Config
  const filepathConfig = getFilePath('platform_config');
  const defaultConfigs = [
    {
      id: 'default',
      commissionRate: 15,
      minPayoutNGN: 0, // No minimum payout (policy — Emmanuel, 2 Dec 2026; teacher identity is BVN/NIN-verified)
      minPayoutUSD: 0,   // No minimum payout (policy — Emmanuel, 2 Dec 2026)
      exchangeRates: {
        NGN_USD: 0.00125,
        NGN_GBP: 0.001,
        NGN_EUR: 0.00116,
        NGN_GHS: 0.0143,
        NGN_CAD: 0.00172
      }
    }
  ];
  CACHE['platform_config'] = defaultConfigs;
  try {
    const enc = encrypt(JSON.stringify(defaultConfigs, null, 2));
    fs.writeFileSync(filepathConfig, enc, 'utf8');
  } catch (err) {
    console.error('Failed to write platform_config:', err.message);
  }

  // 2. Seed Clean Users (Empty in production; admin bootstrapped via secure env vars if provided)
  const defaultUsers = [];
  if (process.env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_SEEDS === 'true') {
    defaultUsers.push({
      uid: "dev_admin_local",
      email: "devadmin@eduvista.local",
      displayName: "Local Dev Admin",
      role: "Admin",
      country: "Nigeria",
      status: "active"
    });
  }

  CACHE['users'] = defaultUsers;
  try {
    const enc = encrypt(JSON.stringify(defaultUsers, null, 2));
    fs.writeFileSync(getFilePath('users'), enc, 'utf8');
  } catch (err) {
    console.error('Failed to write users:', err.message);
  }

  // Seed Parents (Initialized clean - populated dynamically upon user registration)
  const defaultParents = [];
  CACHE['parents'] = defaultParents;
  try {
    const enc = encrypt(JSON.stringify(defaultParents, null, 2));
    fs.writeFileSync(getFilePath('parents'), enc, 'utf8');
  } catch (err) {
    console.error('Failed to write parents:', err.message);
  }

  // Seed Students (Initialized clean - populated dynamically by parents)
  const defaultStudents = [];
  CACHE['students'] = defaultStudents;
  try {
    const enc = encrypt(JSON.stringify(defaultStudents, null, 2));
    fs.writeFileSync(getFilePath('students'), enc, 'utf8');
  } catch (err) {
    console.error('Failed to write students:', err.message);
  }

  // Seed Wallets (All initialized to 0)
  const defaultWallets = [
    { uid: "admin_1", balance: 0, escrow: 0 },
    { uid: "admin_zeero", balance: 0, escrow: 0 }
  ];
  CACHE['wallets'] = defaultWallets;
  try {
    const enc = encrypt(JSON.stringify(defaultWallets, null, 2));
    fs.writeFileSync(getFilePath('wallets'), enc, 'utf8');
  } catch (err) {
    console.error('Failed to write wallets:', err.message);
  }

  // Seed B2B Schools
  const defaultB2BSchools = [
    {
      id: "default_school",
      name: "Vanguard Academy",
      email: "b2b@vanguard.edu.ng",
      status: "active",
      token: "sch_vanguard_2026_token_sec",
      createdAt: new Date().toISOString()
    }
  ];
  CACHE['b2b_schools'] = defaultB2BSchools;
  try {
    const enc = encrypt(JSON.stringify(defaultB2BSchools, null, 2));
    fs.writeFileSync(getFilePath('b2b_schools'), enc, 'utf8');
  } catch (err) {
    console.error('Failed to write B2B schools:', err.message);
  }

  console.log("Database successfully seed-wiped and reset to 0 metrics for production deployment.");
}
