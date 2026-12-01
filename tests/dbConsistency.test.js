// Database cross-instance consistency (Firestore mode).
//
// What existed: connectDb() loaded every Firestore collection into a
// per-instance in-memory cache exactly once. A collection whose boot
// fetch failed was cached as [] for the instance's ENTIRE life, writes
// were visible only to the instance that made them, and seedDatabase()
// ran whenever the users cache was empty — including when the users load
// had FAILED, which is indistinguishable from an empty database.
//
// The fix, exercised here against a fake Firestore client injected via
// the db.js test hooks:
//  (a) a collection whose first fetch throws is healed in the background
//      and later serves its real data;
//  (b) a document added to the backing store after boot (another
//      instance's write) appears after a refresh cycle;
//  (c) a locally written document survives a racing refresh whose
//      snapshot predates the write, and a locally deleted document is
//      not resurrected by one either;
//  (d) seeding does NOT run when the users load failed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'db-consistency-test-secret';
process.env.DB_ENCRYPTION_KEY = 'db-consistency-test-key';
// Fast background cycles for the test; a long write-quiet window so the
// racing-refresh assertions are deterministic.
process.env.DB_HEAL_INTERVAL_MS = '40';
process.env.DB_REFRESH_INTERVAL_MS = '40';
process.env.DB_WRITE_QUIET_MS = '1200';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;

// ── Fake Firestore ─────────────────────────────────────────────────────────
// Backing store: col -> Map(id -> data). get() snapshots the store at
// CALL time (so a test can stage a stale read), optionally delays, and
// can be told to throw per collection. doc(id).set/delete mutate the
// store, standing in for persistDocument* writes.
class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.failGet = new Set();
    this.getDelayMs = new Map();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  collection(name) {
    const self = this;
    return {
      get: async () => {
        const docsAtCall = [...(self.store.get(name) || new Map()).entries()];
        const delay = self.getDelayMs.get(name) || 0;
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (self.failGet.has(name)) throw new Error(`fake firestore: get('${name}') unavailable`);
        return {
          forEach(cb) {
            for (const [id, data] of docsAtCall) cb({ id, data: () => ({ ...data }) });
          },
        };
      },
      doc: (id) => ({
        set: async (doc) => { self.putDoc(name, id, doc); },
        delete: async () => { self.store.get(name)?.delete(id); },
      }),
    };
  }

  batch() {
    const ops = [];
    return {
      set: (ref, data) => ops.push(() => ref.set(data)),
      delete: (ref) => ops.push(() => ref.delete()),
      commit: async () => { for (const op of ops) await op(); },
    };
  }
}

const fake = new FakeFirestore();
// Real data sitting in the "cloud" before this instance boots.
fake.putDoc('users', 'u_real_1', { uid: 'u_real_1', email: 'real@parent.test', role: 'Parent', displayName: 'Real Parent' });
fake.putDoc('wallets', 'w_marker', { uid: 'w_marker', balance: 500, escrow: 0 });
fake.putDoc('sessions', 's_marker', { id: 's_marker', status: 'Scheduled' });
fake.putDoc('parents', 'p_seed', { uid: 'p_seed', email: 'seed@parent.test' });
// The users collection fails its boot fetch (transient Firestore error).
fake.failGet.add('users');

const dbModule = await import('../server/db.js');
const { db, connectDb } = dbModule;

async function waitFor(condition, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return condition();
}

before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await connectDb();
});

after(() => {
  dbModule.__stopDbBackgroundSync();
});

test('(d) a failed users load does not trigger seeding', () => {
  const state = dbModule.__getCollectionLoadState();
  assert.equal(state.users.status, 'failed', 'the users load must be recorded as failed, not as an empty success');

  // If seedDatabase() had run, it would have wiped the sessions cache and
  // replaced the wallets cache with its two seed wallets (admin_1 /
  // admin_zeero). The real loaded data must still be served instead.
  assert.ok(db.find('sessions', (s) => s.id === 's_marker').length === 1, 'seedDatabase must not wipe loaded sessions');
  assert.ok(db.find('wallets', (w) => w.uid === 'w_marker').length === 1, 'loaded wallets must survive');
  assert.equal(db.find('wallets', (w) => w.uid === 'admin_1').length, 0, 'seed wallets must not appear after a failed users load');
});

test('(a) a collection whose first fetch throws is healed and serves data', async () => {
  // Boot state: the failed collection serves empty — the old poison state.
  assert.equal(db.find('users').length, 0, 'failed load starts empty');

  // Firestore recovers; the background heal timer must pick the data up
  // without any restart or manual intervention.
  fake.failGet.delete('users');
  const healed = await waitFor(() => db.find('users', (u) => u.uid === 'u_real_1').length === 1);
  assert.ok(healed, 'users must be healed in the background once Firestore recovers');
  assert.equal(dbModule.__getCollectionLoadState().users.status, 'ok');
});

test('(b) a document written to the store after boot appears after refresh', async () => {
  assert.equal(db.find('parents', (p) => p.uid === 'p_external').length, 0);
  // Simulate another instance's write landing directly in Firestore.
  fake.putDoc('parents', 'p_external', { uid: 'p_external', email: 'other@instance.test' });
  const appeared = await waitFor(() => db.find('parents', (p) => p.uid === 'p_external').length === 1);
  assert.ok(appeared, 'the periodic refresh must converge this instance onto the new document');
});

test('(c) local writes survive a racing refresh; local deletes are not resurrected', async () => {
  // Stage a slow fetch whose snapshot is captured BEFORE the local write.
  fake.getDelayMs.set('reviews', 300);
  const refreshPromise = dbModule.__refreshCollectionNow('reviews');
  // The fake get() snapshots synchronously at call time, so the in-flight
  // refresh holds a snapshot without r_local. The write lands mid-flight.
  await db.insert('reviews', { id: 'r_local', uid: 'r_local', rating: 5, comment: 'written during refresh' });
  await refreshPromise;
  assert.ok(
    db.find('reviews', (r) => r.id === 'r_local').length === 1,
    'a refresh whose snapshot predates a local insert must not drop the insert',
  );

  // Same race, opposite direction: a snapshot that still contains the
  // document must not resurrect it after a local delete.
  const refreshPromise2 = dbModule.__refreshCollectionNow('reviews');
  await db.delete('reviews', 'r_local');
  await refreshPromise2;
  assert.equal(
    db.find('reviews', (r) => r.id === 'r_local').length, 0,
    'a refresh whose snapshot predates a local delete must not resurrect the document',
  );
  fake.getDelayMs.delete('reviews');
});
