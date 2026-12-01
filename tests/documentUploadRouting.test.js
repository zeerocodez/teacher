// Regression tests for the document-upload routing bug: src/utils/upload.js
// tried Cloudinary FIRST for every upload whenever VITE_CLOUDINARY_CLOUD_NAME
// + VITE_CLOUDINARY_UPLOAD_PRESET were set at build time — and they are set
// in the production project, baked into the bundle. That intercepted vetting
// documents too (gov ID / CV / degree, uploaded as type 'raw'), so they went
// straight to Cloudinary and never reached POST /api/upload — the private
// Blob storage for protected documents (PR #21) never engaged, and two live
// smoke tests produced zero blobs.
//
// These tests pin the routing contract of uploadFileHosted():
//   1. Documents ('raw', or purpose 'document') ALWAYS use the server
//      upload with purpose 'document' — even when Cloudinary is configured —
//      and Cloudinary is never called for them.
//   2. Images and videos still use Cloudinary when it is configured.
//   3. Images still fall back to the server upload when Cloudinary is not
//      configured (including the 'placeholder' preset guard) — the
//      pre-existing behaviour is preserved.
//   4. A failed server upload for a document rejects honestly — no fake
//      success, no silent Cloudinary detour.
//
// upload.js reads its build-time config from import.meta.env, which only
// exists under Vite. To execute the REAL helper under node:test, the suite
// loads the module source with that one reference swapped for a
// test-controlled global; every other line runs exactly as shipped, with
// the browser globals it uses (XMLHttpRequest, FileReader, localStorage,
// fetch) stubbed per test.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE = fs.readFileSync(new URL('../src/utils/upload.js', import.meta.url), 'utf8');
assert.ok(SOURCE.includes('import.meta.env'), 'upload.js must read its config from import.meta.env');
const TRANSFORMED = SOURCE.replaceAll('import.meta.env', 'globalThis.__UPLOAD_TEST_ENV__');
assert.ok(!TRANSFORMED.includes('import.meta.env'), 'env swap must cover every import.meta.env read');

const CLOUDINARY_ENV = {
  VITE_CLOUDINARY_CLOUD_NAME: 'testcloud',
  VITE_CLOUDINARY_UPLOAD_PRESET: 'testpreset',
};
const SERVER_URL = '/uploads/doc-uid-1-1700000000000-cv.pdf';
const FILE = { name: 'gov-id.pdf', type: 'application/pdf' };

let uploadFileHosted;
let tmpDir;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-routing-'));
  const modulePath = path.join(tmpDir, 'upload.mjs');
  fs.writeFileSync(modulePath, TRANSFORMED);
  ({ uploadFileHosted } = await import(pathToFileURL(modulePath).href));
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ── Browser-global stubs ────────────────────────────────────────────────────
let xhrInstances;
let fetchCalls;
let fetchResponder;
const savedGlobals = {};

class FakeXMLHttpRequest {
  constructor() {
    this.upload = {};
    this.status = 200;
    this.responseText = JSON.stringify({ secure_url: 'https://res.cloudinary.com/testcloud/auto/upload/v1/media.jpg' });
    xhrInstances.push(this);
  }
  open(method, url) {
    this.method = method;
    this.url = url;
  }
  send(formData) {
    this.formData = formData;
    if (this.onload) this.onload();
  }
}

class FakeFileReader {
  readAsDataURL() {
    this.result = 'data:application/pdf;base64,AAAA';
    if (this.onload) this.onload();
  }
}

beforeEach(() => {
  xhrInstances = [];
  fetchCalls = [];
  fetchResponder = async () => ({ ok: true, status: 200, json: async () => ({ url: SERVER_URL }) });
  for (const key of ['XMLHttpRequest', 'FileReader', 'localStorage', 'fetch']) {
    savedGlobals[key] = globalThis[key];
  }
  globalThis.XMLHttpRequest = FakeXMLHttpRequest;
  globalThis.FileReader = FakeFileReader;
  globalThis.localStorage = { getItem: (k) => (k === 'eduvista_token' ? 'test-token' : null) };
  globalThis.fetch = async (url, options) => {
    fetchCalls.push({ url, options });
    return fetchResponder(url, options);
  };
  globalThis.__UPLOAD_TEST_ENV__ = {};
});

afterEach(() => {
  for (const key of ['XMLHttpRequest', 'FileReader', 'localStorage', 'fetch']) {
    if (savedGlobals[key] === undefined) delete globalThis[key];
    else globalThis[key] = savedGlobals[key];
  }
  delete globalThis.__UPLOAD_TEST_ENV__;
});

// ── 1. Documents never touch Cloudinary ─────────────────────────────────────
test("document ('raw') upload uses the server with purpose 'document' even when Cloudinary is configured", async () => {
  globalThis.__UPLOAD_TEST_ENV__ = { ...CLOUDINARY_ENV };
  const url = await uploadFileHosted(FILE, { type: 'raw' });
  assert.equal(url, SERVER_URL);
  assert.equal(xhrInstances.length, 0, 'Cloudinary must not be called for documents');
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/upload');
  const body = JSON.parse(fetchCalls[0].options.body);
  assert.equal(body.purpose, 'document');
  assert.equal(body.fileName, FILE.name);
  assert.equal(fetchCalls[0].options.headers.Authorization, 'Bearer test-token');
});

test("explicit purpose 'document' uses the server even when Cloudinary is configured", async () => {
  globalThis.__UPLOAD_TEST_ENV__ = { ...CLOUDINARY_ENV };
  const url = await uploadFileHosted(FILE, { type: 'auto', purpose: 'document' });
  assert.equal(url, SERVER_URL);
  assert.equal(xhrInstances.length, 0, 'Cloudinary must not be called for documents');
  assert.equal(fetchCalls.length, 1);
  assert.equal(JSON.parse(fetchCalls[0].options.body).purpose, 'document');
});

// ── 2. Media still uses Cloudinary when configured ──────────────────────────
test('image upload still uses Cloudinary when configured', async () => {
  globalThis.__UPLOAD_TEST_ENV__ = { ...CLOUDINARY_ENV };
  const url = await uploadFileHosted({ name: 'photo.jpg', type: 'image/jpeg' }, { type: 'image' });
  assert.equal(url, 'https://res.cloudinary.com/testcloud/auto/upload/v1/media.jpg');
  assert.equal(fetchCalls.length, 0, 'server upload must not be called when Cloudinary handles media');
  assert.equal(xhrInstances.length, 1);
  assert.equal(xhrInstances[0].url, 'https://api.cloudinary.com/v1_1/testcloud/auto/upload');
  assert.equal(xhrInstances[0].formData.get('upload_preset'), 'testpreset');
});

test('video upload still uses Cloudinary when configured', async () => {
  globalThis.__UPLOAD_TEST_ENV__ = { ...CLOUDINARY_ENV };
  const url = await uploadFileHosted({ name: 'intro.mp4', type: 'video/mp4' }, { type: 'video' });
  assert.equal(url, 'https://res.cloudinary.com/testcloud/auto/upload/v1/media.jpg');
  assert.equal(fetchCalls.length, 0);
  assert.equal(xhrInstances.length, 1);
  assert.equal(xhrInstances[0].url, 'https://api.cloudinary.com/v1_1/testcloud/video/upload');
});

// ── 3. Server fallback preserved when Cloudinary is not configured ──────────
test('image upload falls back to the server when Cloudinary is not configured', async () => {
  globalThis.__UPLOAD_TEST_ENV__ = {};
  const url = await uploadFileHosted({ name: 'photo.jpg', type: 'image/jpeg' }, { type: 'image' });
  assert.equal(url, SERVER_URL);
  assert.equal(xhrInstances.length, 0);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/upload');
  assert.equal(JSON.parse(fetchCalls[0].options.body).purpose, undefined, 'media uploads carry no document purpose');
});

test("image upload falls back to the server when the preset is a 'placeholder'", async () => {
  globalThis.__UPLOAD_TEST_ENV__ = {
    VITE_CLOUDINARY_CLOUD_NAME: 'testcloud',
    VITE_CLOUDINARY_UPLOAD_PRESET: 'placeholder-preset',
  };
  const url = await uploadFileHosted({ name: 'photo.jpg', type: 'image/jpeg' }, { type: 'image' });
  assert.equal(url, SERVER_URL);
  assert.equal(xhrInstances.length, 0);
  assert.equal(fetchCalls.length, 1);
});

// ── 4. Honest failure for documents ──────────────────────────────────────────
test('a failed server upload for a document rejects — no fake success, no Cloudinary detour', async () => {
  globalThis.__UPLOAD_TEST_ENV__ = { ...CLOUDINARY_ENV };
  fetchResponder = async () => ({ ok: false, status: 500, json: async () => ({ error: 'Uploads are disabled in this test.' }) });
  await assert.rejects(() => uploadFileHosted(FILE, { type: 'raw' }), /Uploads are disabled in this test\./);
  assert.equal(xhrInstances.length, 0, 'a failed document upload must not be retried via Cloudinary');
  assert.equal(fetchCalls.length, 1);
});
