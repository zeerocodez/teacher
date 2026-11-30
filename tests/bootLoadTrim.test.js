// Boot-load trim (Firestore mode), default posture (DB_BOOT_TRIM unset).
//
// connectDb() used to fetch EVERY collection at instance boot (~400
// document reads); a Vercel cold-start storm could burn the free Spark
// daily read quota on boot loads alone. The trim fetches only HOT
// collections synchronously (auth, lookups, guard/uniqueness/idempotency
// reads before writes) and leaves DEFERRED collections in the same
// 'failed' load state a failed boot fetch produces, so the EXISTING
// background heal timer loads them shortly after boot.
//
// Exercised here against a fake Firestore that counts get() calls per
// collection:
//  (a) boot fetches hot collections and does NOT fetch deferred ones;
//  (b) deferred collections are fetched on a heal tick and their data
//      becomes visible without a restart (the periodic refresh interval
//      is set very long, so only the healer can be responsible);
//  (d) the seed guard still holds: a successfully loaded, non-empty
//      users collection means no seeding.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'boot-trim-test-secret';
process.env.DB_ENCRYPTION_KEY = 'boot-trim-test-key';
// Fast heal so deferred collections land quickly; a very long refresh
// interval so a deferred load can only be attributed to the heal timer.
process.env.DB_HEAL_INTERVAL_MS = '40';
process.env.DB_REFRESH_INTERVAL_MS = '60000';
delete process.env.DB_BOOT_TRIM;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;

// Must mirror DEFERRED_BOOT_COLLECTIONS in server/db.js.
const DEFERRED = ['reviews', 'tutor_requests', 'messages', 'waitlist', 'academy_forum', 'sent_emails', 'sentEmails'];

class FakeFirestore {
  constructor() {
    this.store = new Map();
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
fake.putDoc('users', 'u_boot', { uid: 'u_boot', email: 'boot@parent.test', role: 'Parent' });
fake.putDoc('wallets', 'w_boot', { uid: 'w_boot', balance: 700, escrow: 0 });
fake.putDoc('reviews', 'r_boot', { id: 'r_boot', teacherId: 't1', rating: 5 });
fake.putDoc('messages', 'm_boot', { id: 'm_boot', sessionId: 's1', text: 'hello' });
fake.putDoc('sentEmails', 'e_boot', { id: 'e_boot', to: 'x@y.test', subject: 'Welcome' });

const dbModule = await import('../server/db.js');
const { db, connectDb, collections } = dbModule;

async function waitFor(condition, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return condition();
}

// Snapshotted synchronously the moment connectDb() resolves — before any
// background timer can fire — so they capture the boot load exactly.
let countsAfterBoot;
let stateAfterBoot;
let reviewsServedAtBoot;

before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await connectDb();
  countsAfterBoot = new Map(fake.getCounts);
  stateAfterBoot = dbModule.__getCollectionLoadState();
  reviewsServedAtBoot = db.find('reviews').length;
});

after(() => {
  dbModule.__stopDbBackgroundSync();
});

test('(a) boot fetches hot collections and does NOT fetch deferred ones', () => {
  for (const col of collections) {
    const n = countsAfterBoot.get(col) || 0;
    if (DEFERRED.includes(col)) {
      assert.equal(n, 0, `deferred collection '${col}' must not be fetched at boot`);
      assert.equal(stateAfterBoot[col].status, 'failed', `deferred collection '${col}' must start in the healable 'failed' state`);
    } else {
      assert.ok(n >= 1, `hot collection '${col}' must be fetched at boot`);
      assert.equal(stateAfterBoot[col].status, 'ok', `hot collection '${col}' must be loaded after boot`);
    }
  }
  // Reads against a not-yet-loaded deferred collection serve the current
  // (empty) cache — exactly the pre-trim failed-load behaviour.
  assert.equal(reviewsServedAtBoot, 0, 'deferred reads serve the empty cache until the heal lands');
});

test('(b) deferred collections are healed in the background and serve data without restart', async () => {
  const reviewsVisible = await waitFor(() => db.find('reviews', (r) => r.id === 'r_boot').length === 1);
  assert.ok(reviewsVisible, 'reviews data must become visible after a heal tick');
  const messagesVisible = await waitFor(() => db.find('messages', (m) => m.id === 'm_boot').length === 1);
  assert.ok(messagesVisible, 'messages data must become visible after a heal tick');
  const emailsVisible = await waitFor(() => db.find('sentEmails', (e) => e.id === 'e_boot').length === 1);
  assert.ok(emailsVisible, 'sentEmails data must become visible after a heal tick');
  assert.equal(dbModule.__getCollectionLoadState().reviews.status, 'ok');
  assert.ok((fake.getCounts.get('reviews') || 0) >= 1, 'the heal tick must have fetched reviews');
});

test('(d) seed guard: a loaded non-empty users collection means no seeding', () => {
  assert.ok(db.find('wallets', (w) => w.uid === 'w_boot').length === 1, 'loaded wallets must survive boot');
  assert.equal(db.find('wallets', (w) => w.uid === 'admin_1').length, 0, 'seed wallets must not appear');
});
