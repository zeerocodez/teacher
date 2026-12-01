// Cloudinary → private Blob migration for vetting documents.
//
// Pins:
//  1. The plan selects ONLY Cloudinary-hosted document fields
//     (govIdUrl / degreeUrl / cvUrl): Blob URLs, local /uploads paths and
//     unrecognized values are skipped untouched; empty fields are absent.
//  2. Derived Blob pathnames follow the native upload scheme exactly —
//     doc-<uid>-<timestamp>-<cleanBaseName> — with a deterministic
//     teacher-id + field fallback when the URL has no usable file name,
//     and per-item timestamps so same-named documents never collide.
//  3. A dry run calls no dep at all: no fetches, no puts, no record
//     writes. An --apply without BLOB_READ_WRITE_TOKEN refuses before
//     any dep is called.
//  4. Apply fetches the bytes, puts them to Blob, and only THEN repoints
//     the record at the returned Blob URL. A failed fetch or put leaves
//     the record on its Cloudinary URL, is counted, and never aborts the
//     rest of the run.
//  5. Idempotent: after a successful apply, a fresh plan over the same
//     records selects nothing.
//  6. The deletion manifest lists exactly the successfully migrated
//     Cloudinary public_ids. The migration itself deletes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  planCloudinaryDocMigration,
  executeCloudinaryDocMigration,
  runCloudinaryDocMigration,
  cloudinaryPublicIdFromUrl,
  deriveBlobPathname,
  MAX_DOCUMENT_BYTES,
} = await import('../server/lib/cloudinaryDocMigration.js');

const BLOB_HOST = 'https://store1.private.blob.vercel-storage.com';

function fixtureTeachers() {
  return [
    {
      id: 't1', uid: 'uidAda', name: 'Ada Lovelace',
      govIdUrl: 'https://res.cloudinary.com/dbyb4c1jq/raw/upload/v1700000000/vetting/ada-id.pdf',
      degreeUrl: 'https://res.cloudinary.com/dbyb4c1jq/raw/upload/degree.jpg',
      cvUrl: `${BLOB_HOST}/doc-uidAda-111-cv.pdf`,
    },
    {
      id: 't2', uid: 'uidBola', name: 'Bola Ahmed',
      govIdUrl: '/uploads/doc-uidBola-222-id.pdf',
      degreeUrl: '',
      cvUrl: 'https://example.com/some-cv.pdf',
    },
    { id: 't3', uid: 'uidCole', name: 'Cole Palmer', govIdUrl: null, degreeUrl: undefined, cvUrl: '' },
  ];
}

// In-memory fakes: a record map the fake updateRecord mutates, a fetch
// that serves fixed bytes (or fails per-URL), and a Blob put that
// records its calls and returns the URL a private store would.
function makeDeps(records, { failFetchFor = null, failPut = false } = {}) {
  const calls = { fetch: [], put: [], update: [] };
  const deps = {
    async fetchBytes(url) {
      calls.fetch.push(url);
      if (failFetchFor && url.includes(failFetchFor)) throw new Error('fetch failed: HTTP 404');
      return { buffer: Buffer.from('%PDF-fake-bytes'), contentType: 'application/octet-stream' };
    },
    async storeBlob(pathname, buffer, contentType) {
      calls.put.push({ pathname, buffer, contentType });
      if (failPut) throw new Error('Blob write failed');
      return `${BLOB_HOST}/${pathname}`;
    },
    async updateRecord(id, updates) {
      calls.update.push({ id, updates });
      const rec = records.find(r => (r.id || r.uid) === id);
      Object.assign(rec, updates);
    },
  };
  return { deps, calls };
}

// ── Plan ────────────────────────────────────────────────────────────────────

test('plan selects only Cloudinary document fields', () => {
  const plan = planCloudinaryDocMigration(fixtureTeachers(), { now: 1000 });
  assert.equal(plan.items.length, 2);
  assert.deepEqual(plan.items.map(i => [i.teacherId, i.field]), [['t1', 'govIdUrl'], ['t1', 'degreeUrl']]);
  // Skips: t1 cvUrl (Blob), t2 govIdUrl (local), t2 cvUrl (unrecognized).
  assert.equal(plan.skipped.length, 3);
  assert.match(plan.skipped.find(s => s.field === 'cvUrl' && s.teacherId === 't1').reason, /Blob/);
  assert.match(plan.skipped.find(s => s.teacherId === 't2' && s.field === 'govIdUrl').reason, /local/);
  assert.match(plan.skipped.find(s => s.teacherId === 't2' && s.field === 'cvUrl').reason, /unrecognized/);
});

test('plan derives native-scheme pathnames and Cloudinary public ids', () => {
  const plan = planCloudinaryDocMigration(fixtureTeachers(), { now: 1000 });
  const [gov, degree] = plan.items;
  assert.equal(gov.blobPathname, 'doc-uidAda-1000-ada-id.pdf');
  assert.equal(gov.cloudinaryPublicId, 'vetting/ada-id');
  // Per-item timestamp: the second document cannot collide with the first.
  assert.equal(degree.blobPathname, 'doc-uidAda-1001-degree.jpg');
  assert.equal(degree.cloudinaryPublicId, 'degree');
  assert.equal(degree.contentType, 'image/jpeg');
});

test('public id extraction handles folders, versions and missing version', () => {
  assert.equal(
    cloudinaryPublicIdFromUrl('https://res.cloudinary.com/c1/raw/upload/v42/a/b/cv.final.pdf'),
    'a/b/cv.final',
  );
  assert.equal(
    cloudinaryPublicIdFromUrl('https://res.cloudinary.com/c1/image/upload/photo.png'),
    'photo',
  );
  assert.equal(cloudinaryPublicIdFromUrl('https://example.com/raw/upload/x.pdf'), null);
  assert.equal(cloudinaryPublicIdFromUrl('/uploads/doc-x.pdf'), null);
});

test('pathname falls back to a deterministic teacher-id + field name', () => {
  const teacher = { id: 't9', uid: 'uidZed' };
  assert.equal(
    deriveBlobPathname(teacher, 'govIdUrl', 'https://res.cloudinary.com/', 555),
    'doc-uidZed-555-govIdUrl-t9',
  );
});

// ── Dry-run and refusal ─────────────────────────────────────────────────────

test('dry-run performs no fetches, no puts and no record writes', async () => {
  const records = fixtureTeachers();
  const { deps, calls } = makeDeps(records);
  const result = await runCloudinaryDocMigration({ teachers: records, apply: false, blobEnabled: true, deps, now: 1000 });
  assert.equal(result.plan.items.length, 2);
  assert.equal(result.migrated.length, 0);
  assert.equal(result.manifest, null);
  assert.deepEqual(calls, { fetch: [], put: [], update: [] });
  assert.ok(records[0].govIdUrl.startsWith('https://res.cloudinary.com/'), 'record untouched');
});

test('apply without the Blob token refuses before touching anything', async () => {
  const records = fixtureTeachers();
  const { deps, calls } = makeDeps(records);
  const result = await runCloudinaryDocMigration({ teachers: records, apply: true, blobEnabled: false, deps, now: 1000 });
  assert.match(result.refused, /BLOB_READ_WRITE_TOKEN/);
  assert.deepEqual(calls, { fetch: [], put: [], update: [] });
  assert.equal(result.migrated.length, 0);
});

// ── Apply ───────────────────────────────────────────────────────────────────

test('apply migrates bytes to Blob and repoints the records', async () => {
  const records = fixtureTeachers();
  const { deps, calls } = makeDeps(records);
  const result = await runCloudinaryDocMigration({ teachers: records, apply: true, blobEnabled: true, deps, now: 1000 });

  assert.equal(result.failed.length, 0);
  assert.equal(result.migrated.length, 2);
  assert.equal(calls.put.length, 2);
  assert.equal(calls.put[0].pathname, 'doc-uidAda-1000-ada-id.pdf');
  // The fetched content type was octet-stream, so the extension-derived
  // type a native upload would carry is used instead.
  assert.equal(calls.put[0].contentType, 'application/pdf');
  assert.equal(records[0].govIdUrl, `${BLOB_HOST}/doc-uidAda-1000-ada-id.pdf`);
  assert.equal(records[0].degreeUrl, `${BLOB_HOST}/doc-uidAda-1001-degree.jpg`);
  // Untouched: the already-Blob CV and every other teacher.
  assert.equal(records[0].cvUrl, `${BLOB_HOST}/doc-uidAda-111-cv.pdf`);
  assert.equal(records[1].govIdUrl, '/uploads/doc-uidBola-222-id.pdf');

  // Deletion manifest: exactly the migrated public_ids, nothing deleted.
  assert.deepEqual(result.manifest.entries.map(e => e.cloudinaryPublicId), ['vetting/ada-id', 'degree']);
  assert.equal(result.manifest.entries[0].blobUrl, records[0].govIdUrl);
});

test('a failed fetch leaves the record unchanged and does not abort the run', async () => {
  const records = fixtureTeachers();
  const { deps } = makeDeps(records, { failFetchFor: 'ada-id' });
  const result = await runCloudinaryDocMigration({ teachers: records, apply: true, blobEnabled: true, deps, now: 1000 });

  assert.equal(result.migrated.length, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].field, 'govIdUrl');
  assert.ok(records[0].govIdUrl.startsWith('https://res.cloudinary.com/'), 'failed item keeps its Cloudinary URL');
  assert.equal(records[0].degreeUrl, `${BLOB_HOST}/doc-uidAda-1001-degree.jpg`, 'later items still migrate');
  assert.deepEqual(result.manifest.entries.map(e => e.field), ['degreeUrl']);
});

test('a failed Blob put leaves the record unchanged', async () => {
  const records = fixtureTeachers();
  const { deps, calls } = makeDeps(records, { failPut: true });
  const result = await runCloudinaryDocMigration({ teachers: records, apply: true, blobEnabled: true, deps, now: 1000 });

  assert.equal(result.migrated.length, 0);
  assert.equal(result.failed.length, 2);
  assert.equal(calls.update.length, 0, 'no record write may happen when the put failed');
  assert.ok(records[0].govIdUrl.startsWith('https://res.cloudinary.com/'));
});

test('an empty or oversize fetch is a failure, never a migration', async () => {
  const plan = planCloudinaryDocMigration(fixtureTeachers(), { now: 1000 });
  const empty = await executeCloudinaryDocMigration(plan, {
    fetchBytes: async () => ({ buffer: Buffer.alloc(0) }),
    storeBlob: async () => { throw new Error('put must not be called'); },
    updateRecord: async () => { throw new Error('update must not be called'); },
  });
  assert.equal(empty.migrated.length, 0);
  assert.equal(empty.failed.length, 2);

  const oversize = await executeCloudinaryDocMigration(plan, {
    fetchBytes: async () => ({ buffer: Buffer.alloc(MAX_DOCUMENT_BYTES + 1) }),
    storeBlob: async () => { throw new Error('put must not be called'); },
    updateRecord: async () => { throw new Error('update must not be called'); },
  });
  assert.equal(oversize.migrated.length, 0);
  assert.equal(oversize.failed.length, 2);
});

test('idempotent: a fresh plan after a successful apply selects nothing', async () => {
  const records = fixtureTeachers();
  const { deps } = makeDeps(records);
  await runCloudinaryDocMigration({ teachers: records, apply: true, blobEnabled: true, deps, now: 1000 });
  const second = planCloudinaryDocMigration(records, { now: 2000 });
  assert.equal(second.items.length, 0);
});
