// Collection integrity — the 2 Dec 2026 admin-zeros / phantom-directory
// incident, pinned as tests.
//
// What happened in production: reads are served from a per-instance
// in-memory cache (server/db.js). On a heavy deploy day, fresh Firestore
// reads began failing platform-wide (consistent with the Spark quota
// being exhausted), so instances sat on FAILED loads (empty caches) or
// STALE ones — and every read surface presented the result as truth:
//   - GET /api/admin/stats counted empty caches and returned real-looking
//     zeros under a static "Live Cloud Data Synchronized" badge, while
//     other endpoints on the same screen (served by healthier instances)
//     showed 18 users;
//   - GET /api/teachers silently substituted the SEED_TEACHERS catalogue
//     for the invisible real collection (the response was exactly the 18
//     seed records, in seed-file order);
//   - GET /api/teachers/by-username/manny returned 404 six times running
//     for a teacher created and approved that day — a stale cache plus a
//     miss path that never re-checked the store.
//
// The fix exercised here, against a fake Firestore injected via the db.js
// test hooks (same harness as tests/dbConsistency.test.js):
//   (a) stats with a blind input collection → 200 with degraded:true,
//       the affected figures null (never zeros), the healthy figures
//       still real — and the guard's forced reload heals it next pass;
//   (b) by-username against a blind teachers cache → 503
//       'data_unavailable', NEVER a 404; once reads recover, the same
//       lookup succeeds through the guard's reload;
//   (c) the directory against a blind teachers cache → 503, not the seed
//       catalogue; healthy again → the REAL records, no seed usernames;
//   (d) a stale-cache by-username miss earns one forced convergence
//       reload and finds a teacher written by another instance; a
//       genuinely unknown username still 404s;
//   (e) the admin parents list refuses (503) while its input collections
//       are blind, and serves real rows once healed;
//   (f) a failed forced refresh is recorded as a failure (with heal
//       backoff bookkeeping), never as a successful empty load.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'collection-integrity-test-secret';
process.env.DB_ENCRYPTION_KEY = 'collection-integrity-test-key';
// Long background cycles: heal/refresh timers must never interfere —
// every reload in these tests is driven by a request through the guard.
// A 1ms write-quiet window so a guard's forced reload is never skipped
// as write-quiet by the time the request runs.
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;

// ── Fake Firestore (same shape as tests/dbConsistency.test.js) ─────────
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

  removeDoc(col, id) {
    this.store.get(col)?.delete(id);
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

const approvedTeacher = (over) => ({
  status: 'verified',
  verified: true,
  bio: 'A thorough, patient tutor with a long track record of results.',
  subjects: ['Mathematics'],
  curricula: ['WAEC'],
  rate: 400000,
  location: 'Lagos',
  // Completed application (5 Dec 2026 verification redesign): the public
  // directory and by-username profile feature only registration-complete
  // teachers, so the approved fixtures carry every application field.
  whatsapp: '08030001122',
  languages: ['English'],
  cities: ['Lagos'],
  lessonModes: ['online'],
  avatar: 'https://res.cloudinary.com/eduvistar/image/upload/teacher-photo.jpg',
  photoStandardMet: true,
  yearsExperience: 7,
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  subjectQualifications: { Mathematics: 'Degree and classroom experience teaching Mathematics' },
  availability: { Monday: ['9:00 AM'] },
  interviewAnswer: 'When I was in secondary school a teacher stayed after class to help me understand mathematics using examples from everyday life, and that patience changed how I saw learning. I have carried that lesson into my own tutoring: when a student loses interest, I connect the topic to their world, break it into small wins, and build confidence step by step until curiosity returns.',
  examBodies: ['WAEC'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  ...over,
});

// Staged cloud truth before this instance boots.
fake.putDoc('users', 'ci_admin', { uid: 'ci_admin', email: 'ci-admin@test.local', role: 'Admin', displayName: 'CI Admin', status: 'active' });
fake.putDoc('users', 'ci_parent', { uid: 'ci_parent', email: 'ci-parent@test.local', role: 'Parent', displayName: 'CI Parent', status: 'active' });
fake.putDoc('teachers', 't_a', approvedTeacher({ id: 't_a', uid: 't_a', username: 'ci-teacher-a', name: 'Ci Teacher A' }));
fake.putDoc('students', 's_1', { id: 's_1', uid: 's_1', parentUid: 'ci_parent', name: 'Kid A' });
fake.putDoc('parents', 'p_1', { id: 'p_1', uid: 'ci_parent', email: 'ci-parent@test.local', name: 'CI Parent' });
fake.putDoc('wallets', 'w_admin', { id: 'w_admin', uid: 'admin_1', balance: 12345, escrow: 0 });

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const adminToken = jwt.sign({ uid: 'ci_admin', role: 'Admin', email: 'ci-admin@test.local' }, SECRET, { expiresIn: '1h' });

let server;
let base;

before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  dbModule.__stopDbBackgroundSync();
  server?.close();
});

const get = async (path, token) => {
  const res = await fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const failTeachers = () => {
  fake.failGet.add('teachers');
  dbModule.__setCollectionLoadStateForTests('teachers', 'failed');
};
const unfailTeachers = () => { fake.failGet.delete('teachers'); };

test('(a) stats are real when every input collection is readable', async () => {
  const { status, json } = await get('/api/admin/stats', adminToken);
  assert.equal(status, 200);
  assert.equal(json.degraded, false);
  assert.deepEqual(json.unavailableCollections, []);
  assert.equal(json.approvedTeachers, 1);
  assert.equal(json.totalTeachers, 1);
  assert.equal(json.registeredParents, 1);
  assert.equal(json.activeStudents, 1);
  assert.equal(json.walletBalance, 12345);
});

test('(a) a blind input collection degrades stats — null figures, never zeros', async () => {
  failTeachers();
  const { status, json } = await get('/api/admin/stats', adminToken);
  assert.equal(status, 200, 'stats still answers, but flagged degraded');
  assert.equal(json.degraded, true);
  assert.ok(json.unavailableCollections.includes('teachers'));
  // Figures fed by the blind collection are null — the dashboard renders
  // "temporarily unavailable — retrying" for them, not 0.
  assert.equal(json.approvedTeachers, null);
  assert.equal(json.pendingTeachers, null);
  assert.equal(json.totalTeachers, null);
  assert.equal(json.approvalRate, null);
  // Figures fed by healthy collections stay real.
  assert.equal(json.registeredParents, 1);
  assert.equal(json.activeStudents, 1);
  assert.equal(json.walletBalance, 12345);
});

test('(a) the stats guard reload heals a recovered collection on the next pass', async () => {
  unfailTeachers();
  dbModule.__setCollectionLoadStateForTests('teachers', 'failed');
  const { status, json } = await get('/api/admin/stats', adminToken);
  assert.equal(status, 200);
  assert.equal(json.degraded, false, 'one forced reload must restore truthful stats');
  assert.equal(json.approvedTeachers, 1);
  assert.equal(dbModule.__getCollectionLoadState().teachers.status, 'ok');
});

test('(b) by-username against a blind teachers cache is a 503, never a 404', async () => {
  // Model the production blind state faithfully: the record EXISTS in
  // the store, but this instance's cache never loaded it (empty cache,
  // 'failed' load state) and reads are still failing. (A 'failed' state
  // with retained cache data is a different, safe case — a hit on
  // retained data may be served; the lie was always the MISS.)
  const { db } = dbModule;
  await db.delete('teachers', 't_a');
  fake.putDoc('teachers', 't_a', approvedTeacher({ id: 't_a', uid: 't_a', username: 'ci-teacher-a', name: 'Ci Teacher A' }));
  assert.equal(db.findOne('teachers', (t) => t.username === 'ci-teacher-a'), null, 'cache must not hold the record for this test');
  failTeachers();
  const { status, json } = await get('/api/teachers/by-username/ci-teacher-a');
  assert.equal(status, 503, 'a blind cache must refuse, not declare the teacher missing');
  assert.equal(json.status, 'data_unavailable');
  assert.ok(json.unavailableCollections.includes('teachers'));
});

test('(b) once reads recover, the guard reload serves the real profile', async () => {
  unfailTeachers(); // load state is still 'failed' — the request must heal it
  const { status, json } = await get('/api/teachers/by-username/ci-teacher-a');
  assert.equal(status, 200);
  assert.equal(json.username, 'ci-teacher-a');
});

test('(c) the directory refuses blind rather than serving the seed catalogue', async () => {
  failTeachers();
  const { status, json } = await get('/api/teachers');
  assert.equal(status, 503);
  assert.equal(json.status, 'data_unavailable');
});

test('(c) a healthy directory serves the real records — no seed substitution', async () => {
  unfailTeachers();
  dbModule.__setCollectionLoadStateForTests('teachers', 'failed');
  const { status, json } = await get('/api/teachers');
  assert.equal(status, 200);
  assert.ok(Array.isArray(json));
  const usernames = json.map((t) => t.username);
  assert.ok(usernames.includes('ci-teacher-a'), 'the real teacher must be listed');
  assert.ok(!usernames.includes('dorcas-english'), 'seed-only teachers must never be served as the live directory');
});

test('(d) a stale-cache miss converges: a teacher written by another instance is found', async () => {
  // Another instance's write lands directly in the store; this instance's
  // cache (state 'ok', hourly convergence) does not hold it yet.
  fake.putDoc('teachers', 't_b', approvedTeacher({ id: 't_b', uid: 't_b', username: 'ci-teacher-b', name: 'Ci Teacher B' }));
  const { status, json } = await get('/api/teachers/by-username/ci-teacher-b');
  assert.equal(status, 200, 'the miss must trigger one convergence reload before any 404');
  assert.equal(json.username, 'ci-teacher-b');
});

test('(d) a genuinely unknown username still 404s', async () => {
  const { status, json } = await get('/api/teachers/by-username/ci-no-such-teacher');
  assert.equal(status, 404);
  assert.equal(json.error, 'Teacher profile not found.');
});

test('(e) the admin parents list refuses while its inputs are blind, then serves real rows', async () => {
  fake.failGet.add('users');
  dbModule.__setCollectionLoadStateForTests('users', 'failed');
  const blind = await get('/api/admin/parents', adminToken);
  assert.equal(blind.status, 503);
  assert.equal(blind.json.status, 'data_unavailable');

  fake.failGet.delete('users'); // state still 'failed' — the guard reload must heal it
  const healed = await get('/api/admin/parents', adminToken);
  assert.equal(healed.status, 200);
  assert.ok(Array.isArray(healed.json));
  assert.ok(healed.json.some((p) => p.uid === 'ci_parent'), 'the real parent row must be served');
});

test('(f) a failed forced refresh is recorded as a failure, never a successful empty load', async () => {
  fake.failGet.add('students');
  const result = await dbModule.__refreshCollectionNow('students');
  assert.equal(result, 'failed');
  const state = dbModule.__getCollectionLoadState();
  assert.equal(state.students.status, 'failed', 'an errored load must stay failed — the previous data keeps being served, flagged not-ok');
  const heal = dbModule.__getHealState();
  assert.ok((heal.failures.students || 0) >= 1, 'the failure must feed the heal backoff bookkeeping');
  fake.failGet.delete('students');
  const healed = await dbModule.__refreshCollectionNow('students');
  assert.equal(healed, 'ok');
  assert.equal(dbModule.__getCollectionLoadState().students.status, 'ok');
});

test('(c) an honestly empty directory is an empty array — still no seed substitution', async () => {
  // Remove the real teachers from the store and force a truthful reload:
  // the collection now genuinely has no approved teachers.
  fake.removeDoc('teachers', 't_a');
  fake.removeDoc('teachers', 't_b');
  await dbModule.__refreshCollectionNow('teachers');
  const { status, json } = await get('/api/teachers');
  assert.equal(status, 200);
  assert.ok(Array.isArray(json));
  assert.equal(json.length, 0, 'an empty real directory must be served empty, not backfilled with seed records');
});
