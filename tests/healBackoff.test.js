// Heal backoff + cadence hardening (Firestore mode).
//
// What existed: a collection whose Firestore loads kept failing was
// retried in full on EVERY heal tick (and again on every refresh tick)
// at a fixed interval — 15s by in-code default. One sick collection
// became a steady full-scan drain on the same scarce Spark read budget
// whose exhaustion caused the failures (1 Dec 2026: quota exhausted by
// afternoon; admin actions 403'd on instances that never loaded users).
//
// The fix, exercised here against a fake Firestore that counts get()
// calls per collection:
//  (a) the pure backoff schedule doubles per consecutive failure and
//      caps at the configured maximum;
//  (b) a persistently failing collection is fetched only a handful of
//      times over a window where the fixed interval (heal 40ms AND
//      refresh 40ms here) would have fetched it dozens of times —
//      proving the refresh loop does not bypass the backoff either;
//  (c) every failed attempt is counted, a future retry is scheduled,
//      and once the backend recovers the collection heals without a
//      restart and its failure schedule resets.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'heal-backoff-test-secret';
process.env.DB_ENCRYPTION_KEY = 'heal-backoff-test-key';
// Fast heal AND refresh ticks: if either loop ignored the backoff, the
// failing collection would be fetched ~25+ times per second.
process.env.DB_HEAL_INTERVAL_MS = '40';
process.env.DB_REFRESH_INTERVAL_MS = '40';
delete process.env.DB_BOOT_TRIM;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;

class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.failGet = new Set();
    this.getCounts = new Map();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  collection(name) {
    const self = this;
    return {
      get: async () => {
        self.getCounts.set(name, (self.getCounts.get(name) || 0) + 1);
        if (self.failGet.has(name)) throw new Error(`fake firestore: get('${name}') unavailable`);
        const docsAtCall = [...(self.store.get(name) || new Map()).entries()];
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
// Non-empty users so the seed guard stays out of the way.
fake.putDoc('users', 'u_heal', { uid: 'u_heal', email: 'heal@parent.test', role: 'Parent' });
fake.putDoc('reviews', 'r_heal', { id: 'r_heal', teacherId: 't1', rating: 5 });
// 'reviews' is a boot-deferred collection: it starts in the healable
// 'failed' state with no failure history, and every load now throws.
fake.failGet.add('reviews');

const dbModule = await import('../server/db.js');
const { db, connectDb, computeHealDelayMs } = dbModule;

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

test('(a) backoff schedule doubles per consecutive failure and caps at the max', () => {
  assert.equal(computeHealDelayMs(1, 1000, 100_000), 1000);
  assert.equal(computeHealDelayMs(2, 1000, 100_000), 2000);
  assert.equal(computeHealDelayMs(3, 1000, 100_000), 4000);
  assert.equal(computeHealDelayMs(4, 1000, 100_000), 8000);
  assert.equal(computeHealDelayMs(10, 1000, 100_000), 100_000, 'delay must cap at the configured max');
  assert.equal(computeHealDelayMs(0, 1000, 100_000), 1000, 'no failures yet still means the first retry waits one base interval');
  let prev = 0;
  for (let n = 1; n <= 12; n += 1) {
    const d = computeHealDelayMs(n, 1000, 100_000);
    assert.ok(d >= prev && d <= 100_000, 'schedule must be monotonic and capped');
    prev = d;
  }
});

test('(b) a persistently failing collection is retried on the backoff schedule, not every tick', async () => {
  // Let the heal + refresh loops run against the failing collection.
  await new Promise((r) => setTimeout(r, 1100));
  const attempts = fake.getCounts.get('reviews') || 0;
  // Fixed-interval behaviour (40ms heal + 40ms refresh) would be 25+
  // fetches in this window. The backoff (40, 80, 160, 320, 640ms …,
  // ±25% jitter) lands roughly 5.
  assert.ok(attempts >= 3, `expected several backoff-spaced attempts by now, saw ${attempts}`);
  assert.ok(attempts <= 9, `expected the backoff to bound attempts well below the fixed-interval rate, saw ${attempts}`);
  const heal = dbModule.__getHealState();
  assert.equal(heal.failures.reviews, attempts, 'every failed fetch must be counted exactly once');
  assert.ok(heal.nextAt.reviews > Date.now(), 'a future retry must be scheduled, not an immediate re-spin');
  assert.equal(dbModule.__getCollectionLoadState().reviews.status, 'failed');
});

test('(c) once the backend recovers, the collection heals and its schedule resets', async () => {
  fake.failGet.delete('reviews');
  const healed = await waitFor(() => db.find('reviews', (r) => r.id === 'r_heal').length === 1);
  assert.ok(healed, 'reviews must heal in the background once Firestore recovers');
  assert.equal(dbModule.__getCollectionLoadState().reviews.status, 'ok');
  assert.equal(dbModule.__getHealState().failures.reviews, 0, 'a successful load resets the failure count');
});
