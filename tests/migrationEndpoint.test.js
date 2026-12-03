// Firestore → MongoDB migration endpoint tests.
//
// Contract under test (POST /api/admin/migrate-firestore-to-mongo,
// Admin only — the same posture as the years-backfill / payments
// reconcile admin tools):
//   - anonymous callers → 401; non-admin callers → 403 (for dry-run AND
//     apply bodies alike — a teacher must not be able to trigger even a
//     dry-run);
//   - the tool refuses to run from the wrong backend: it copies FROM
//     Firestore, so on an instance whose active backend is not
//     Firestore (this test app runs the local JSON backend) an Admin
//     gets a 409 naming the active backend — before any target
//     connection is attempted (MONGODB_URI is deliberately unset here,
//     so reaching the backend check proves the ordering).
// The migration contract itself (dry-run purity, refusal of blind
// collections, idempotency, checksum verification) is pinned against
// in-memory fakes in tests/firestoreToMongoMigration.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['migration-endpoint-test', 'jwt', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'migration-endpoint-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.MONGODB_URI;
delete process.env.DB_BACKEND;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;

const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `mg${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;
const TEACHER = `${RUN}teacher`;

let server;
let base;
const post = async (body, { token } = {}) => {
  const res = await fetch(`${base}/api/admin/migrate-firestore-to-mongo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('endpoint: migrate-firestore-to-mongo rejects anonymous and non-admin callers', async () => {
  const anon = await post({ apply: false });
  assert.equal(anon.status, 401, JSON.stringify(anon.json));
  const asTeacher = await post({ apply: false }, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));
  const applyAsTeacher = await post({ apply: true }, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(applyAsTeacher.status, 403, JSON.stringify(applyAsTeacher.json));
});

test('endpoint: refuses to run when the active backend is not Firestore', async () => {
  const dry = await post({ apply: false }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(dry.status, 409, JSON.stringify(dry.json));
  assert.equal(dry.json.activeBackend, 'json');
  assert.match(dry.json.error, /Firestore/);

  const apply = await post({ apply: true }, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(apply.status, 409, JSON.stringify(apply.json));
  assert.equal(apply.json.activeBackend, 'json');
});
