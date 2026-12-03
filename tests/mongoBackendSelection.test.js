// Backend selection (server/db.js): the explicit DB_BACKEND pin and its
// failure posture.
//
// Production today runs with DB_BACKEND unset (legacy auto-selection:
// Firestore when configured). The Firestore → MongoDB cutover is an env
// change — DB_BACKEND=mongodb + MONGODB_URI — and rollback is the
// reverse env change. These tests pin the two selection behaviours a
// cutover depends on:
//   (a) DB_BACKEND=mongodb with an UNREACHABLE MongoDB: connectDb
//       applies the legacy failure posture (local JSON fallback, every
//       collection marked loaded-ok from the files) instead of serving
//       a phantom empty store — and getActiveBackend() honestly reports
//       'json', never 'mongodb'.
//   (b) the JSON fallback is fully usable afterwards (reads work).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['mongo-selection-test', 'jwt', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'mongo-selection-test-key';
process.env.DB_BACKEND = 'mongodb';
// Nothing listens on this port: the connection is refused fast, and
// db.js caps server selection at 2s regardless.
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27099/eduvista_selection_test';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;

let db;

before(async () => {
  db = await import('../server/db.js');
  await db.connectDb();
});

after(() => {
  db.__stopDbBackgroundSync();
});

test('(a) explicit mongodb pin + unreachable Mongo → JSON fallback, honestly reported', () => {
  assert.equal(db.getActiveBackend(), 'json');
  const state = db.getCollectionLoadState();
  for (const col of db.collections) {
    assert.equal(state[col]?.status, 'ok', `collection '${col}' should be marked loaded-ok from the JSON fallback`);
  }
});

test('(b) the fallback store answers reads', () => {
  assert.ok(Array.isArray(db.db.find('users')));
  assert.ok(Array.isArray(db.db.find('teachers')));
});
