// Durable vetting-document storage (Vercel Blob), env-gated.
//
// Pins:
//  1. With BLOB_READ_WRITE_TOKEN set, a document upload (purpose:
//     'document') is stored in the PRIVATE Blob store (mocked client —
//     no network), the endpoint returns the Blob URL for the teacher
//     record's vetting fields, and nothing is written to the local
//     uploads dir.
//  2. A Blob-referenced document is served ONLY through the
//     authenticated /uploads guard: anonymous 401, stranger 403, the
//     owning teacher 200 with the exact bytes, an Admin 200.
//  3. Local behaviour is unchanged in both modes: pre-existing local
//     documents and public media serve exactly as before, non-document
//     uploads stay local, and with the token removed a document upload
//     goes back to the local dir + /uploads URL.
//  4. If the Blob write fails, the upload falls back to the local dir
//     (upload is never lost) and the returned URL is the local path.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'durable-doc-storage-test-secret';
process.env.DB_ENCRYPTION_KEY = 'durable-doc-storage-test-key';
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_token';
delete process.env.GEMINI_API_KEY;

// --- In-memory fake of the @vercel/blob client (put/get, private) ---
const fakeStore = new Map(); // pathname -> { body: Buffer, contentType }
let fakePutError = null;
const fakeBlobClient = {
  async put(pathname, body, opts) {
    if (fakePutError) throw fakePutError;
    assert.equal(opts.access, 'private', 'documents must be stored in a PRIVATE blob store');
    assert.equal(opts.token, 'vercel_blob_rw_test_token');
    const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
    fakeStore.set(pathname, { body: buffer, contentType: opts.contentType });
    return { url: `https://teststore.private.blob.vercel-storage.com/${pathname}`, pathname };
  },
  async get(urlOrPathname, opts) {
    assert.equal(opts.access, 'private');
    const pathname = String(urlOrPathname).startsWith('http')
      ? new URL(urlOrPathname).pathname.replace(/^\//, '')
      : String(urlOrPathname);
    const entry = fakeStore.get(pathname);
    if (!entry) return null;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(entry.body));
        controller.close();
      },
    });
    return { statusCode: 200, stream, blob: { contentType: entry.contentType, size: entry.body.length } };
  },
};

const blobStorage = await import('../server/lib/blobStorage.js');
blobStorage.__setBlobClientForTests(fakeBlobClient);

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `ds${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const ADMIN = `${RUN}admin`;
const OWNER = `${RUN}owner`;
const STRANGER = `${RUN}stranger`;

const UPLOADS_DIR = path.join('/tmp', 'uploads');
const CV_BODY = '%PDF-1.4 durable-storage-test cv';
const LOCAL_DOC = `doc-${OWNER}-1700000000001-degree.pdf`;
const LOCAL_BODY = '%PDF-1.4 durable-storage-test local degree';
const PUBLIC_FILE = `${RUN}_1700000000001_avatar.png`;

let server;
let base;
let uploadedBlobUrl = null;
let uploadedFileName = null;

const get = async (url, { token } = {}) => {
  const res = await fetch(`${base}${url}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  return { status: res.status, text: await res.text() };
};

const postUpload = async (uid, { purpose, fileName = 'cv.pdf', body = CV_BODY } = {}) => {
  const res = await fetch(`${base}/api/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenFor(uid, 'Teacher')}` },
    body: JSON.stringify({
      fileData: Buffer.from(body).toString('base64'),
      fileName,
      fileType: 'application/pdf',
      ...(purpose ? { purpose } : {}),
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, LOCAL_DOC), LOCAL_BODY);
  fs.writeFileSync(path.join(UPLOADS_DIR, PUBLIC_FILE), 'png-bytes');
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
  for (const f of [LOCAL_DOC, PUBLIC_FILE]) {
    try { fs.unlinkSync(path.join(UPLOADS_DIR, f)); } catch { /* already gone */ }
  }
});

test('blob URL helpers recognise only Vercel Blob hosts', () => {
  assert.equal(blobStorage.isBlobUrl('https://abc.private.blob.vercel-storage.com/doc-x-1-cv.pdf'), true);
  assert.equal(blobStorage.isBlobUrl('https://abc.public.blob.vercel-storage.com/doc-x-1-cv.pdf'), true);
  assert.equal(blobStorage.isBlobUrl('https://evil.example.com/doc-x-1-cv.pdf'), false);
  assert.equal(blobStorage.isBlobUrl('/uploads/doc-x-1-cv.pdf'), false);
  assert.equal(blobStorage.isBlobUrl(undefined), false);
  assert.equal(
    blobStorage.blobFileNameFromUrl('https://abc.private.blob.vercel-storage.com/doc-x-1-cv.pdf'),
    'doc-x-1-cv.pdf');
  assert.equal(blobStorage.blobFileNameFromUrl('/uploads/doc-x-1-cv.pdf'), null);
});

test('blob mode: document upload stores privately in Blob and returns the Blob URL', async () => {
  const r = await postUpload(OWNER, { purpose: 'document' });
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  uploadedBlobUrl = r.json.url;
  assert.ok(blobStorage.isBlobUrl(uploadedBlobUrl), `expected a Blob URL, got ${uploadedBlobUrl}`);
  uploadedFileName = blobStorage.blobFileNameFromUrl(uploadedBlobUrl);
  assert.ok(uploadedFileName.startsWith(`doc-${OWNER}-`), uploadedFileName);
  assert.ok(uploadedFileName.endsWith('-cv.pdf'), uploadedFileName);
  // Bytes are in the (fake) durable store, NOT in the local uploads dir.
  assert.ok(fakeStore.has(uploadedFileName));
  assert.equal(fakeStore.get(uploadedFileName).body.toString(), CV_BODY);
  assert.equal(fs.existsSync(path.join(UPLOADS_DIR, uploadedFileName)), false);
});

test('blob mode: the Blob URL persists on the teacher record vetting field', async () => {
  await db.insert('teachers', {
    uid: OWNER, id: OWNER, name: 'Blob Owner', role: 'Teacher',
    govIdUrl: uploadedBlobUrl,
  });
  const saved = await db.findOne('teachers', t => t.uid === OWNER);
  assert.equal(saved.govIdUrl, uploadedBlobUrl);
});

test('blob mode: anonymous request for a Blob-stored document is rejected (401)', async () => {
  const r = await get(`/uploads/${uploadedFileName}`);
  assert.equal(r.status, 401);
});

test('blob mode: a stranger teacher is rejected (403)', async () => {
  const r = await get(`/uploads/${uploadedFileName}`, { token: tokenFor(STRANGER, 'Teacher') });
  assert.equal(r.status, 403);
});

test('blob mode: the owning teacher is served the exact bytes through the guard', async () => {
  const r = await get(`/uploads/${uploadedFileName}`, { token: tokenFor(OWNER, 'Teacher') });
  assert.equal(r.status, 200);
  assert.equal(r.text, CV_BODY);
});

test('blob mode: an Admin is served the document through the guard (vetting path)', async () => {
  const r = await get(`/uploads/${uploadedFileName}`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(r.status, 200);
  assert.equal(r.text, CV_BODY);
});

test('blob mode: pre-existing local documents still serve through the guard', async () => {
  const anon = await get(`/uploads/${LOCAL_DOC}`);
  assert.equal(anon.status, 401);
  const own = await get(`/uploads/${LOCAL_DOC}`, { token: tokenFor(OWNER, 'Teacher') });
  assert.equal(own.status, 200);
  assert.equal(own.text, LOCAL_BODY);
});

test('blob mode: public media stays public', async () => {
  const r = await get(`/uploads/${PUBLIC_FILE}`);
  assert.equal(r.status, 200);
  assert.equal(r.text, 'png-bytes');
});

test('blob mode: non-document uploads are durable in Blob, served via /uploads (21 Dec 2026 photo fix)', async () => {
  const r = await postUpload(OWNER, { fileName: 'notes.pdf', body: '%PDF-1.4 plain upload' });
  assert.equal(r.status, 200);
  assert.ok(r.json.url.startsWith('/uploads/'), r.json.url);
  const name = r.json.url.split('/').pop();
  // Stored in Blob (not the per-instance local dir) and still serves.
  assert.equal(fs.existsSync(path.join(UPLOADS_DIR, name)), false);
  const anon = await get(`/uploads/${name}`);
  assert.equal(anon.status, 401, 'document-type uploads are private by default');
  const served = await get(`/uploads/${name}`, { token: tokenFor(OWNER, 'Teacher') });
  assert.equal(served.status, 200);
  assert.equal(served.text, '%PDF-1.4 plain upload');
});

test('blob failure: upload falls back to the local dir and returns the local URL', async () => {
  fakePutError = new Error('blob store unavailable');
  try {
    const r = await postUpload(OWNER, { purpose: 'document', fileName: 'degree.pdf', body: '%PDF-1.4 fallback degree' });
    assert.equal(r.status, 200);
    assert.ok(r.json.url.startsWith('/uploads/'), r.json.url);
    const name = r.json.url.split('/').pop();
    assert.equal(fs.existsSync(path.join(UPLOADS_DIR, name)), true);
    try { fs.unlinkSync(path.join(UPLOADS_DIR, name)); } catch { /* ignore */ }
  } finally {
    fakePutError = null;
  }
});

test('local mode (token removed): document upload returns to local dir + /uploads URL', async () => {
  const savedToken = process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  try {
    assert.equal(blobStorage.isBlobStorageEnabled(), false);
    const r = await postUpload(OWNER, { purpose: 'document', fileName: 'id.pdf', body: '%PDF-1.4 local mode id' });
    assert.equal(r.status, 200);
    assert.ok(r.json.url.startsWith('/uploads/'), r.json.url);
    const name = r.json.url.split('/').pop();
    assert.equal(fs.existsSync(path.join(UPLOADS_DIR, name)), true);
    // And it serves through the guard exactly as before.
    const anon = await get(`/uploads/${name}`);
    assert.equal(anon.status, 401);
    const own = await get(`/uploads/${name}`, { token: tokenFor(OWNER, 'Teacher') });
    assert.equal(own.status, 200);
    try { fs.unlinkSync(path.join(UPLOADS_DIR, name)); } catch { /* ignore */ }
  } finally {
    process.env.BLOB_READ_WRITE_TOKEN = savedToken;
  }
});
