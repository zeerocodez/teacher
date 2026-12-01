// Regression tests for the teacher sign-up document-upload bug: the
// Sign Up wizard (AuthModal Step 4) uploaded vetting documents at
// file-selection time, but no account — and therefore no session token —
// exists at that point. uploadFileHosted() refuses document uploads
// without a token (documents must go through the authenticated
// POST /api/upload; they never go to Cloudinary), so it threw before any
// network request: the submit died, no account was created, and the
// documents stayed "Missing". Production logs showed zero /api/upload
// activity and zero errors, and the Blob infrastructure was healthy —
// the request simply never fired.
//
// The fix (src/utils/teacherSignup.js + AuthModal wiring):
//   1. the wizard HOLDS the selected files;
//   2. registration creates the account first and the freshly issued
//      token is stored;
//   3. the held files upload through the (now authenticated) helper;
//   4. the returned URLs are attached to the teacher record via
//      POST /api/teachers/profile.
// A failure after registration is recoverable: the session exists, the
// failure names the exact file, and a retry reuses prior progress.
//
// These tests drive the REAL orchestration module and, where noted, the
// REAL uploadFileHosted (document calls never read import.meta.env —
// they short-circuit before the Cloudinary branch — so the module runs
// unmodified under node:test with browser globals stubbed).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { runTeacherSignup, finishSignupUploads, SIGNUP_UPLOAD_FIELDS } from '../src/utils/teacherSignup.js';
import { uploadFileHosted } from '../src/utils/upload.js';

const CV_FILE = { name: 'cv.pdf', type: 'application/pdf' };
const ID_FILE = { name: 'gov-id.pdf', type: 'application/pdf' };
const UPLOAD_URL = '/uploads/doc-uid-1-1700000000000-file.pdf';

// ── Browser-global stubs ────────────────────────────────────────────────────
let xhrInstances;
let fetchCalls;
let fetchResponder;
let storage;
const savedGlobals = {};

class FakeXMLHttpRequest {
  constructor() {
    this.upload = {};
    this.status = 200;
    this.responseText = JSON.stringify({ secure_url: 'https://res.cloudinary.com/testcloud/auto/upload/v1/media.jpg' });
    xhrInstances.push(this);
  }
  open(method, url) { this.method = method; this.url = url; }
  send() { if (this.onload) this.onload(); }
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
  storage = {};
  fetchResponder = async (url) => {
    if (url === '/api/upload') return { ok: true, status: 200, json: async () => ({ url: UPLOAD_URL }) };
    if (url === '/api/teachers/profile') return { ok: true, status: 200, json: async () => ({ success: true }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  for (const key of ['XMLHttpRequest', 'FileReader', 'localStorage', 'fetch']) {
    savedGlobals[key] = globalThis[key];
  }
  globalThis.XMLHttpRequest = FakeXMLHttpRequest;
  globalThis.FileReader = FakeFileReader;
  globalThis.localStorage = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
  };
  globalThis.fetch = async (url, options) => {
    fetchCalls.push({ url, options });
    return fetchResponder(url, options);
  };
});

afterEach(() => {
  for (const key of ['XMLHttpRequest', 'FileReader', 'localStorage', 'fetch']) {
    if (savedGlobals[key] === undefined) delete globalThis[key];
    else globalThis[key] = savedGlobals[key];
  }
});

// ── (a) Order: register → store token → upload (fresh token) → attach ──────
test('signup order: register first, uploads carry the freshly issued token, attach carries the hosted URLs', async () => {
  const events = [];
  const result = await runTeacherSignup({
    registerAccount: async () => {
      events.push('register');
      return { uid: 'uid-1', token: 'fresh-token', data: { uid: 'uid-1' } };
    },
    storeToken: (token) => {
      events.push('storeToken');
      globalThis.localStorage.setItem('eduvista_token', token);
    },
    files: { cvUrl: CV_FILE, govIdUrl: ID_FILE },
    attach: async ({ uid, token, urls }) => {
      events.push('attach');
      assert.equal(uid, 'uid-1');
      assert.equal(token, 'fresh-token');
      return fetch('/api/teachers/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ uid, ...urls }),
      });
    },
    // upload: the REAL helper — documents only, so no import.meta.env read.
  });

  assert.deepEqual(result.failed, []);
  assert.equal(result.urls.cvUrl, UPLOAD_URL);
  assert.equal(result.urls.govIdUrl, UPLOAD_URL);
  assert.deepEqual([...result.attachedKeys].sort(), ['cvUrl', 'govIdUrl']);

  // Registration happened before everything else; the token was stored
  // before the first upload.
  assert.equal(events[0], 'register');
  assert.equal(events[1], 'storeToken');
  assert.equal(events[events.length - 1], 'attach');

  // Both uploads went to /api/upload carrying the FRESH token (proving
  // the token was in storage before uploadFileHosted read it).
  const uploadCalls = fetchCalls.filter(c => c.url === '/api/upload');
  assert.equal(uploadCalls.length, 2);
  for (const call of uploadCalls) {
    assert.equal(call.options.headers.Authorization, 'Bearer fresh-token');
    assert.equal(JSON.parse(call.options.body).purpose, 'document');
  }

  // The attach (final application save) carries the hosted URLs returned.
  const attachCall = fetchCalls.find(c => c.url === '/api/teachers/profile');
  assert.ok(attachCall, 'attach must POST to /api/teachers/profile');
  const attachBody = JSON.parse(attachCall.options.body);
  assert.equal(attachBody.uid, 'uid-1');
  assert.equal(attachBody.cvUrl, UPLOAD_URL);
  assert.equal(attachBody.govIdUrl, UPLOAD_URL);

  // (c) Documents in the sign-up flow never touch Cloudinary.
  assert.equal(xhrInstances.length, 0, 'Cloudinary must not be called for sign-up documents');
});

// ── (b) Upload failure AFTER registration → recoverable, named file ────────
test('upload failure after registration: session survives, failure names the file, partial progress attaches', async () => {
  const order = [];
  const attachCalls = [];
  const result = await runTeacherSignup({
    registerAccount: async () => ({ uid: 'uid-2', token: 'tok-2', data: { uid: 'uid-2' } }),
    storeToken: (token) => { order.push(`store:${token}`); },
    upload: async (file, { type }) => {
      order.push(`upload:${file.name}`);
      assert.equal(type, 'raw', 'documents upload as raw');
      if (file.name === 'gov-id.pdf') throw new Error('Upload failed (500). Please try again.');
      return '/uploads/cv.pdf';
    },
    attach: async ({ urls }) => { attachCalls.push(urls); },
    files: { cvUrl: CV_FILE, govIdUrl: ID_FILE },
  });

  // The run resolves — the teacher is NOT thrown back to square one.
  assert.equal(result.session.uid, 'uid-2');
  // Token was stored before any upload was attempted.
  assert.equal(order[0], 'store:tok-2');
  assert.ok(order.indexOf('store:tok-2') < order.indexOf('upload:cv.pdf'));
  // The failure names exactly the file that is still missing.
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].key, 'govIdUrl');
  assert.equal(result.failed[0].label, 'Government ID');
  assert.equal(result.failed[0].stage, 'upload');
  // What DID upload is saved to the record — partial progress is kept.
  assert.equal(result.urls.cvUrl, '/uploads/cv.pdf');
  assert.deepEqual(attachCalls, [{ cvUrl: '/uploads/cv.pdf' }]);
  assert.deepEqual(result.attachedKeys, ['cvUrl']);
});

// ── Attach failure: URLs survive for a no-re-upload retry ──────────────────
test('attach failure keeps the URLs; a retry attaches without re-uploading', async () => {
  let uploadCalls = 0;
  let attachAttempts = 0;
  const upload = async () => { uploadCalls += 1; return UPLOAD_URL; };
  const failingAttach = async () => { attachAttempts += 1; throw new Error('Profile save failed.'); };

  const first = await finishSignupUploads({
    uid: 'uid-3', token: 'tok-3',
    files: { cvUrl: CV_FILE },
    upload, attach: failingAttach,
  });
  assert.equal(first.urls.cvUrl, UPLOAD_URL);
  assert.equal(first.failed.length, 1);
  assert.equal(first.failed[0].stage, 'attach');
  assert.deepEqual(first.attachedKeys, []);

  const second = await finishSignupUploads({
    uid: 'uid-3', token: 'tok-3',
    files: {},
    uploadedUrls: first.urls,
    attachedKeys: first.attachedKeys,
    upload,
    attach: async () => { attachAttempts += 1; },
  });
  assert.equal(uploadCalls, 1, 'the retry must not re-upload an already-uploaded file');
  assert.equal(attachAttempts, 2);
  assert.deepEqual(second.failed, []);
  assert.deepEqual(second.attachedKeys, ['cvUrl']);
});

// ── Registration failure aborts before token storage and uploads ───────────
test('registration failure: nothing is stored, nothing is uploaded, the error propagates', async () => {
  let stored = 0;
  let uploads = 0;
  await assert.rejects(
    () => runTeacherSignup({
      registerAccount: async () => { throw new Error('User with this email already exists.'); },
      storeToken: () => { stored += 1; },
      upload: async () => { uploads += 1; return UPLOAD_URL; },
      attach: async () => {},
      files: { cvUrl: CV_FILE },
    }),
    /already exists/
  );
  assert.equal(stored, 0);
  assert.equal(uploads, 0);
});

// ── (d) The helper's no-token throw is pinned (pre-network) ────────────────
test('uploadFileHosted still throws for a document with no token — before any network call', async () => {
  // localStorage stub starts empty: no eduvista_token.
  await assert.rejects(
    () => uploadFileHosted(CV_FILE, { type: 'raw' }),
    /File upload is not available right now/
  );
  assert.equal(fetchCalls.length, 0, 'the throw must happen before any fetch');
  assert.equal(xhrInstances.length, 0, 'the throw must happen before any Cloudinary call');
});

// ── Field contract ──────────────────────────────────────────────────────────
test('signup upload fields cover photo, video and the three documents', () => {
  assert.deepEqual(
    SIGNUP_UPLOAD_FIELDS.map(f => f.key),
    ['avatar', 'videoUrl', 'cvUrl', 'govIdUrl', 'degreeUrl']
  );
  const byKey = Object.fromEntries(SIGNUP_UPLOAD_FIELDS.map(f => [f.key, f]));
  assert.equal(byKey.cvUrl.type, 'raw');
  assert.equal(byKey.govIdUrl.type, 'raw');
  assert.equal(byKey.degreeUrl.type, 'raw');
  assert.equal(byKey.avatar.type, 'image');
  assert.equal(byKey.videoUrl.type, 'video');
});

// ── Wiring: AuthModal uses the phased flow; post-auth paths untouched ──────
test('AuthModal wiring: phased signup is used and no pre-auth raw upload remains', () => {
  const authModal = fs.readFileSync(new URL('../src/components/AuthModal.jsx', import.meta.url), 'utf8');
  assert.ok(authModal.includes("from '../utils/teacherSignup'"), 'AuthModal must import the phased signup');
  assert.ok(authModal.includes('runTeacherSignup({'), 'AuthModal must run the phased signup on the final step');
  assert.ok(!authModal.includes("handleFileUpload(e, 'raw'"), 'no file input may upload a document at selection time');
  assert.ok(!authModal.includes("import { uploadFileHosted }"), 'AuthModal must not import the upload helper directly anymore');
  assert.ok(!authModal.includes('await uploadFileHosted('), 'AuthModal must not call the upload helper directly anymore');

  const onboarding = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.ok(onboarding.includes('uploadFileHosted'), 'post-auth onboarding keeps its direct (token-backed) uploads');
  const dashboard = fs.readFileSync(new URL('../src/components/TeacherDashboard.jsx', import.meta.url), 'utf8');
  assert.ok(dashboard.includes('uploadFileHosted'), 'post-auth dashboard keeps its direct (token-backed) uploads');
});
