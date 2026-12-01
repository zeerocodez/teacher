// Boot-load trim escape hatch: DB_BOOT_TRIM=false must restore the
// pre-trim behaviour — every registered collection is fetched at boot
// and its data is served immediately, with nothing left deferred.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'boot-trim-off-test-secret';
process.env.DB_ENCRYPTION_KEY = 'boot-trim-off-test-key';
process.env.DB_BOOT_TRIM = 'false';
// Long timers: nothing in this file may be attributable to background sync.
process.env.DB_HEAL_INTERVAL_MS = '60000';
process.env.DB_REFRESH_INTERVAL_MS = '60000';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;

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
fake.putDoc('users', 'u_off', { uid: 'u_off', email: 'off@parent.test', role: 'Parent' });
fake.putDoc('reviews', 'r_off', { id: 'r_off', teacherId: 't1', rating: 4 });
fake.putDoc('waitlist', 'wl_off', { id: 'wl_off', email: 'wait@list.test' });

const dbModule = await import('../server/db.js');
const { db, connectDb, collections } = dbModule;

before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await connectDb();
});

after(() => {
  dbModule.__stopDbBackgroundSync();
});

test('(c) DB_BOOT_TRIM=false restores the full boot load', () => {
  for (const col of collections) {
    assert.ok((fake.getCounts.get(col) || 0) >= 1, `collection '${col}' must be fetched at boot when the trim is off`);
    assert.equal(dbModule.__getCollectionLoadState()[col].status, 'ok', `collection '${col}' must be loaded after boot`);
  }
  // Deferred-under-trim collections serve their data immediately.
  assert.equal(db.find('reviews', (r) => r.id === 'r_off').length, 1);
  assert.equal(db.find('waitlist', (w) => w.id === 'wl_off').length, 1);
});
