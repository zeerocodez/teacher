// MongoDB persistence backend (server/db.js), exercised through the
// __setMongoForTests injection hook — the Mongo twin of the fake
// Firestore harness in tests/dbConsistency.test.js / bootLoadTrim.test.js.
//
// What the unified backend must prove (the legacy MONGODB_URI fallback
// did NONE of this — it loaded once at boot through mongoose models,
// never healed or refreshed, and refreshCollectionNow answered
// 'unavailable', leaving the integrity guard and the guarded auth
// lookups trusting a boot snapshot forever):
//   (a) backend selection reports 'mongodb' and the boot-load trim
//       applies exactly as in Firestore mode (hot collections fetched
//       at boot, deferred ones not);
//   (b) deferred collections heal in via the background timer and their
//       data becomes visible without a restart;
//   (c) a collection whose load FAILS is marked 'failed' (never served
//       as an authoritative empty), and refreshCollectionNow — the call
//       the integrity guard and guarded lookups make — actually reloads
//       it once the store recovers;
//   (d) writes persist through the store with Firestore's upsert-by-id
//       semantics: re-inserting an id replaces, never duplicates;
//   (e) writeCollection overwrites the store contents.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['mongo-backend-test', 'jwt', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'mongo-backend-test-key';
// Fast heal so deferred/failed collections land quickly; a very long
// refresh interval so a deferred load can only be attributed to the
// heal timer or an explicit refreshCollectionNow.
process.env.DB_HEAL_INTERVAL_MS = '40';
process.env.DB_REFRESH_INTERVAL_MS = '60000';
delete process.env.DB_BACKEND;
delete process.env.DB_BOOT_TRIM;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;

// Must mirror DEFERRED_BOOT_COLLECTIONS in server/db.js.
const DEFERRED = ['reviews', 'tutor_requests', 'messages', 'waitlist', 'academy_forum', 'sent_emails', 'sentEmails'];

// In-memory stand-in for the native-driver store behind
// createMongooseMongoStore(): documents keyed by their app id.
class FakeMongoStore {
  constructor() {
    this.store = new Map(); // col -> Map(id -> doc)
    this.failFetch = new Set();
    this.fetchCounts = new Map();
  }

  colMap(col) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    return this.store.get(col);
  }

  putDoc(col, id, data) {
    this.colMap(col).set(id, { ...data, id });
  }

  async fetchAll(col) {
    this.fetchCounts.set(col, (this.fetchCounts.get(col) || 0) + 1);
    if (this.failFetch.has(col)) throw new Error(`fake mongo: fetchAll('${col}') unavailable`);
    return [...this.colMap(col).values()].map((d) => ({ ...d }));
  }

  async insertDoc(col, doc) {
    const id = doc.id || doc.uid;
    this.colMap(col).set(id, { ...doc, id });
  }

  async replaceDoc(col, id, doc) {
    const key = doc.id || doc.uid || id;
    this.colMap(col).set(key, { ...doc, id: key });
  }

  async deleteDoc(col, id) {
    const map = this.colMap(col);
    if (!map.delete(id)) {
      for (const [key, doc] of map.entries()) {
        if (doc.id === id || doc.uid === id) map.delete(key);
      }
    }
  }

  async overwrite(col, docs) {
    const map = new Map();
    for (const doc of docs) {
      const id = doc.id || doc.uid;
      map.set(id, { ...doc, id });
    }
    this.store.set(col, map);
  }
}

const fake = new FakeMongoStore();
fake.putDoc('users', 'u_mongo', { uid: 'u_mongo', email: 'mongo@parent.test', role: 'Parent' });
fake.putDoc('teachers', 't_mongo', { uid: 't_mongo', name: 'Mongo Teacher', status: 'verified' });
fake.putDoc('reviews', 'r_mongo', { id: 'r_mongo', teacherId: 't_mongo', rating: 5 });
fake.failFetch.add('wallets'); // wallets load fails at boot

let db;
let countsAtBoot;

before(async () => {
  db = await import('../server/db.js');
  db.__setMongoForTests(fake);
  await db.connectDb();
  // Capture fetch counts synchronously at boot completion — before any
  // heal tick can run — so the trim assertions are race-free.
  countsAtBoot = new Map(fake.fetchCounts);
});

after(() => {
  db.__stopDbBackgroundSync();
});

const waitFor = async (fn, timeoutMs = 3000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return fn();
};

test('(a) backend selection + boot trim: hot collections fetched, deferred untouched at boot', () => {
  assert.equal(db.getActiveBackend(), 'mongodb');
  assert.equal(db.db.findOne('users', (u) => u.uid === 'u_mongo')?.email, 'mongo@parent.test');
  assert.equal(db.db.findOne('teachers', (t) => t.uid === 't_mongo')?.name, 'Mongo Teacher');
  for (const col of DEFERRED) {
    assert.equal(countsAtBoot.get(col) || 0, 0, `deferred collection '${col}' must not be fetched at boot`);
    assert.equal(db.getCollectionLoadState()[col]?.status, 'failed', `deferred collection '${col}' starts in the failed (not-yet-loaded) state`);
  }
  assert.ok((countsAtBoot.get('users') || 0) >= 1, 'hot collection users fetched at boot');
});

test('(b) deferred collections heal in via the background timer', async () => {
  const healed = await waitFor(() => db.getCollectionLoadState()['reviews']?.status === 'ok');
  assert.equal(healed, true, 'reviews should heal to ok via the heal timer');
  assert.equal(db.db.findOne('reviews', (r) => r.id === 'r_mongo')?.rating, 5);
});

test('(c) a failed load is marked failed — and refreshCollectionNow really reloads it', async () => {
  assert.equal(db.getCollectionLoadState()['wallets']?.status, 'failed');
  assert.deepEqual(db.db.find('wallets'), [], 'a blind collection serves the empty cache, marked failed — never as truth');

  fake.failFetch.delete('wallets');
  fake.putDoc('wallets', 'w_mongo', { uid: 'w_mongo', balance: 1250, escrow: 0 });
  const outcome = await db.refreshCollectionNow('wallets');
  assert.equal(outcome, 'ok');
  assert.equal(db.getCollectionLoadState()['wallets']?.status, 'ok');
  assert.equal(db.db.findOne('wallets', (w) => w.uid === 'w_mongo')?.balance, 1250);
});

test('(d) writes persist through the store; re-inserting an id replaces, never duplicates', async () => {
  await db.db.insert('students', { id: 'stu_mongo', name: 'First', grade: 'JSS1' });
  assert.equal(fake.colMap('students').get('stu_mongo')?.name, 'First');

  await db.db.insert('students', { id: 'stu_mongo', name: 'Second', grade: 'JSS1' });
  const storedWithId = [...fake.colMap('students').values()].filter((d) => d.id === 'stu_mongo');
  assert.equal(storedWithId.length, 1, 'the store must hold exactly one document per id (upsert, Firestore set() semantics)');
  assert.equal(storedWithId[0].name, 'Second');

  const updated = await db.db.update('students', 'stu_mongo', { name: 'Third' });
  assert.equal(updated.name, 'Third');
  assert.equal(fake.colMap('students').get('stu_mongo')?.name, 'Third');

  assert.equal(await db.db.delete('students', 'stu_mongo'), true);
  assert.equal(fake.colMap('students').has('stu_mongo'), false);
});

test('(e) writeCollection overwrites the store contents', async () => {
  db.writeCollection('notifications', [
    { id: 'n_1', text: 'one' },
    { id: 'n_2', text: 'two' },
  ]);
  // writeCollection persists fire-and-forget (as on every backend).
  const landed = await waitFor(() => fake.colMap('notifications').size === 2);
  assert.equal(landed, true);
  assert.equal(fake.colMap('notifications').get('n_2')?.text, 'two');
});
