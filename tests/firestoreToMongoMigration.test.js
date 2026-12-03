// Firestore → MongoDB migration tool (server/lib/firestoreToMongoMigration.js).
//
// The contract under test:
//   - DRY-RUN FIRST: a dry-run writes NOTHING to the target (the upsert
//     spy stays at zero) while reporting per-collection source/target
//     counts and content checksums.
//   - SOURCE TRUST GATE: a collection whose load state is not 'ok' is
//     REFUSED — after exactly one forced reload attempt — and the
//     source is never even read for it. A collection the reload heals
//     migrates normally. A refusal fails the run but does not stop the
//     other collections.
//   - VERBATIM COPY: documents land in the target field-for-field
//     identical to the stored source — including field-level ciphertext
//     values, which are copied as stored, never decrypted.
//   - IDEMPOTENT: a second apply run changes nothing (target counts and
//     checksums stable, the second run reports inSyncBefore).
//   - VERIFY AFTER WRITE: status 'migrated' only when the re-read
//     target's count + checksum equal the source's.
//   - checksumDocs is content-based: key order does not matter, content
//     changes do.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { runFirestoreToMongoMigration, checksumDocs, normalizeTargetDoc } = await import('../server/lib/firestoreToMongoMigration.js');

// ── Fakes ────────────────────────────────────────────────────────────────
// Source: col -> docs[] (returned as deep copies, like a fresh store
// read). Target: col -> Map(id -> raw stored doc with _id, like the
// native driver returns), with an upsert spy.
function makeWorld({ source = {}, loadState = {}, healOnRefresh = new Set(), failSource = new Set(), failTargetFetch = new Set() } = {}) {
  const state = { ...loadState };
  const refreshCalls = [];
  const upsertCalls = [];
  const sourceReads = [];
  const targetStore = new Map();

  const deps = {
    collections: Object.keys(source),
    getLoadState: () => Object.fromEntries(Object.entries(state).map(([k, v]) => [k, { status: v }])),
    refreshCollection: async (col) => {
      refreshCalls.push(col);
      if (healOnRefresh.has(col)) state[col] = 'ok';
      return state[col] === 'ok' ? 'ok' : 'failed';
    },
    fetchSourceDocs: async (col) => {
      sourceReads.push(col);
      if (failSource.has(col)) throw new Error(`fake firestore: get('${col}') unavailable`);
      return JSON.parse(JSON.stringify(source[col] || []));
    },
    target: {
      async fetchDocs(col) {
        if (failTargetFetch.has(col)) throw new Error(`fake mongo: find('${col}') unavailable`);
        return [...(targetStore.get(col)?.values() || [])].map((d) => ({ ...d }));
      },
      async upsertDocs(col, docs) {
        upsertCalls.push({ col, count: docs.length });
        if (!targetStore.has(col)) targetStore.set(col, new Map());
        const map = targetStore.get(col);
        for (const doc of docs) {
          map.set(doc.id, { ...JSON.parse(JSON.stringify(doc)), _id: doc.id });
        }
        return docs.length;
      },
    },
    now: () => '2026-12-03T00:00:00.000Z',
  };

  return { deps, refreshCalls, upsertCalls, sourceReads, targetStore };
}

const USERS = [
  { id: 'u_1', uid: 'u_1', email: 'parent@test.local', role: 'Parent', createdAt: '2026-11-01T10:00:00.000Z' },
  { id: 'u_2', uid: 'u_2', email: 'teacher@test.local', role: 'Teacher', createdAt: '2026-11-02T10:00:00.000Z' },
];
const TEACHERS = [
  {
    id: 't_1', uid: 't_1', name: 'Adaeze Tutor', status: 'verified',
    // Field-level ciphertext as stored (an encrypted integration token):
    // the migration must copy it byte-for-byte, never decrypt it.
    metaTokenEncrypted: 'a1b2c3d4e5f6:9f8e7d6c5b4a39281706f5e4d3c2b1a0',
    subjects: ['Mathematics', 'Physics'],
    rate: 500000,
  },
];

// ── Dry-run ──────────────────────────────────────────────────────────────
test('dry-run: reports counts + checksums and writes nothing', async () => {
  const world = makeWorld({
    source: { users: USERS, teachers: TEACHERS },
    loadState: { users: 'ok', teachers: 'ok' },
  });
  // Pre-seed the target with an identical users collection (in sync)
  // and an empty teachers collection (not in sync).
  await world.deps.target.upsertDocs('users', USERS);
  world.upsertCalls.length = 0;

  const result = await runFirestoreToMongoMigration({ ...world.deps, apply: false });

  assert.equal(result.success, true);
  assert.equal(result.apply, false);
  assert.equal(world.upsertCalls.length, 0, 'a dry-run must perform ZERO target writes');
  assert.equal(result.collections.users.status, 'dry_run');
  assert.equal(result.collections.users.sourceCount, 2);
  assert.equal(result.collections.users.inSyncBefore, true, 'identical target content must read as in-sync');
  assert.equal(result.collections.teachers.status, 'dry_run');
  assert.equal(result.collections.teachers.sourceCount, 1);
  assert.equal(result.collections.teachers.targetCountBefore, 0);
  assert.equal(result.collections.teachers.inSyncBefore, false);
  assert.equal(result.sourceDocuments, 3);
});

// ── Source trust gate ────────────────────────────────────────────────────
test('refusal: a collection that stays unreadable is refused, never read, never copied', async () => {
  const world = makeWorld({
    source: { users: USERS, wallets: [{ id: 'w_1', uid: 'w_1', balance: 10 }] },
    loadState: { users: 'ok', wallets: 'failed' },
  });

  const result = await runFirestoreToMongoMigration({ ...world.deps, apply: true });

  assert.equal(result.success, false, 'a refusal fails the run');
  assert.deepEqual(result.refused, ['wallets']);
  assert.equal(result.collections.wallets.status, 'refused');
  assert.equal(result.collections.wallets.reason, 'source_load_not_ok');
  assert.deepEqual(world.refreshCalls, ['wallets'], 'exactly one forced reload is attempted for the sick collection');
  assert.ok(!world.sourceReads.includes('wallets'), 'the source of a refused collection is never even read');
  assert.ok(!world.upsertCalls.some((c) => c.col === 'wallets'), 'nothing is written for a refused collection');
  assert.equal(result.collections.users.status, 'migrated', 'a refusal does not stop the healthy collections');
});

test('heal-then-migrate: a collection the forced reload heals migrates normally', async () => {
  const world = makeWorld({
    source: { wallets: [{ id: 'w_1', uid: 'w_1', balance: 10 }] },
    loadState: { wallets: 'failed' },
    healOnRefresh: new Set(['wallets']),
  });

  const result = await runFirestoreToMongoMigration({ ...world.deps, apply: true });

  assert.equal(result.success, true);
  assert.deepEqual(world.refreshCalls, ['wallets']);
  assert.equal(result.collections.wallets.status, 'migrated');
  assert.equal(result.collections.wallets.verified, true);
});

// ── Apply: verbatim copy + verification ──────────────────────────────────
test('apply: documents land verbatim (ciphertext included) and verify by checksum', async () => {
  const world = makeWorld({
    source: { users: USERS, teachers: TEACHERS },
    loadState: { users: 'ok', teachers: 'ok' },
  });

  const result = await runFirestoreToMongoMigration({ ...world.deps, apply: true });

  assert.equal(result.success, true);
  for (const col of ['users', 'teachers']) {
    assert.equal(result.collections[col].status, 'migrated');
    assert.equal(result.collections[col].verified, true);
    assert.equal(result.collections[col].targetChecksumAfter, result.collections[col].sourceChecksum);
    assert.equal(result.collections[col].targetCountAfter, result.collections[col].sourceCount);
  }
  const storedTeacher = world.targetStore.get('teachers').get('t_1');
  const storedFields = { ...storedTeacher };
  delete storedFields._id;
  assert.deepEqual(storedFields, TEACHERS[0], 'the stored document must equal the source field-for-field');
  assert.equal(storedTeacher.metaTokenEncrypted, 'a1b2c3d4e5f6:9f8e7d6c5b4a39281706f5e4d3c2b1a0', 'ciphertext travels byte-for-byte');
});

// ── Idempotency ──────────────────────────────────────────────────────────
test('apply is idempotent: a second run converges, duplicating nothing', async () => {
  const world = makeWorld({
    source: { users: USERS, teachers: TEACHERS },
    loadState: { users: 'ok', teachers: 'ok' },
  });

  const first = await runFirestoreToMongoMigration({ ...world.deps, apply: true });
  assert.equal(first.success, true);
  const countsAfterFirst = Object.fromEntries([...world.targetStore.entries()].map(([k, v]) => [k, v.size]));

  const second = await runFirestoreToMongoMigration({ ...world.deps, apply: true });
  assert.equal(second.success, true);
  for (const col of ['users', 'teachers']) {
    assert.equal(second.collections[col].inSyncBefore, true, 'the second run must find the target already in sync');
    assert.equal(second.collections[col].status, 'migrated');
    assert.equal(world.targetStore.get(col).size, countsAfterFirst[col], 'no duplicates after re-running');
  }
});

// ── Failure handling ─────────────────────────────────────────────────────
test('a source read failure fails that collection and the run, others still migrate', async () => {
  const world = makeWorld({
    source: { users: USERS, sessions: [{ id: 's_1' }] },
    loadState: { users: 'ok', sessions: 'ok' },
    failSource: new Set(['sessions']),
  });

  const result = await runFirestoreToMongoMigration({ ...world.deps, apply: true });

  assert.equal(result.success, false);
  assert.deepEqual(result.failed, ['sessions']);
  assert.equal(result.collections.sessions.status, 'failed');
  assert.match(result.collections.sessions.reason, /source_read_failed/);
  assert.equal(result.collections.users.status, 'migrated');
});

// ── checksumDocs / normalizeTargetDoc ────────────────────────────────────
test('checksumDocs: key order is irrelevant, content changes are not', () => {
  const a = [{ id: 'x', name: 'Ngozi', meta: { b: 2, a: 1 }, tags: ['a', 'b'] }];
  const b = [{ tags: ['a', 'b'], meta: { a: 1, b: 2 }, name: 'Ngozi', id: 'x' }];
  assert.equal(checksumDocs(a), checksumDocs(b));
  const c = [{ id: 'x', name: 'Ngozi', meta: { a: 1, b: 3 }, tags: ['a', 'b'] }];
  assert.notEqual(checksumDocs(a), checksumDocs(c));
  assert.equal(checksumDocs([]), checksumDocs([]));
});

test('normalizeTargetDoc: strips Mongo bookkeeping, guarantees the app id', () => {
  assert.deepEqual(
    normalizeTargetDoc({ _id: 'mongo-object-id', __v: 0, id: 'app-id', name: 'X' }),
    { id: 'app-id', name: 'X' },
  );
  assert.deepEqual(
    normalizeTargetDoc({ _id: 'mongo-object-id', uid: 'uid-9', name: 'Y' }),
    { uid: 'uid-9', name: 'Y', id: 'uid-9' },
  );
});
