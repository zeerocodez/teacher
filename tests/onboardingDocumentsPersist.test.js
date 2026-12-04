// Onboarding documents persist — queue item 9 (Emmanuel, 4 Dec 2026).
//
// The morning's live run: onboarding reported Gov ID / Degree / CV
// "Uploaded" and POST /api/teachers/onboard returned 200, yet the
// teacher record's dossier fields ended up empty ("Missing — not
// uploaded"). The trace, verified by this suite's red state:
//
//   - The upload leg is SOUND: /api/upload stores the file owner-bound
//     and returns its URL, the onboard submit carries the URLs, and
//     the first save lands them on the record (pinned by test 1 — and
//     the upload helper reads the session token from 'eduvista_token',
//     the key the app actually writes; pinned by test 5).
//   - Break 1: POST /api/teachers/onboard overwrote govIdUrl /
//     degreeUrl / cvUrl with "" whenever a (re-)submit omitted them —
//     any later onboarding pass erased the saved documents.
//   - Break 2: POST /api/teachers/profile treated a blank string as a
//     real value, so saving a profile form whose document fields were
//     blank erased the documents onboarding had saved.
//
// The rule now, on both endpoints: a submitted document URL replaces
// the saved one; a blank/absent field KEEPS the saved document. There
// is no "remove my document" flow in the UI, so blank never means
// delete.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['onboarding', 'documents', 'persist', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'onboarding-documents-persist-test-key';

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `od${Date.now().toString(36)}`;
const EMAIL = `${RUN}teacher@example.com`;
const USERNAME = `${RUN}teacher`;
const PASSWORD = 'Str0ngPass!';
const LONG_BIO = 'Experienced mathematics tutor with a decade in Lagos classrooms, focused on calm, structured lessons that build real understanding and exam confidence for every learner I teach.';

let server;
let base;
let uid;
let token;

const api = async (method, url, { auth, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
};

const PDF_DATA_URL = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 onboarding documents persist test').toString('base64')}`;

const uploadDoc = async (fileName) => {
  const r = await api('POST', '/api/upload', {
    auth: token,
    body: { fileData: PDF_DATA_URL, fileName, fileType: 'application/pdf', purpose: 'document' },
  });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.url, 'upload returns a URL');
  return r.json.url;
};

const onboardBody = (docs) => ({
  uid,
  name: 'Doc Persist Teacher',
  username: USERNAME,
  location: 'Lagos, Nigeria',
  whatsapp: '+2348012345678',
  bio: LONG_BIO,
  subjects: ['Mathematics'],
  curricula: [],
  languages: ['English'],
  availability: { Monday: ['9:00 AM'] },
  lessonModes: ['online'],
  timezone: 'Africa/Lagos',
  currency: 'NGN',
  rate: 450000,
  videoUrl: 'https://files.example.com/intro.mp4',
  ...(docs || {}),
});

const readTeacher = async () => {
  const dash = await api('GET', `/api/teachers/dashboard/${uid}`, { auth: token });
  assert.equal(dash.status, 200, dash.text);
  return dash.json.teacher;
};

before(async () => {
  await new Promise((resolve) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  const reg = await api('POST', '/api/auth/register', {
    body: {
      email: EMAIL,
      password: PASSWORD,
      displayName: 'Doc Persist Teacher',
      role: 'Teacher',
      country: 'Nigeria',
      username: USERNAME,
      socialLinks: { linkedin: 'https://www.linkedin.com/in/docpersist' },
      yearsExperience: 6,
    },
  });
  assert.equal(reg.status, 200, reg.text);
  uid = reg.json.uid;
  token = reg.json.token;
  assert.ok(uid && token);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

let docUrls;

test('upload → onboard → the documents are on the record the dossier reads', async () => {
  const govIdUrl = await uploadDoc('id.pdf');
  const degreeUrl = await uploadDoc('degree.pdf');
  const cvUrl = await uploadDoc('cv.pdf');
  docUrls = { govIdUrl, degreeUrl, cvUrl };
  for (const u of Object.values(docUrls)) {
    assert.ok(u.includes(`/doc-${uid}-`) || u.includes('blob'), `owner-bound document URL: ${u}`);
  }

  const res = await api('POST', '/api/teachers/onboard', { auth: token, body: onboardBody(docUrls) });
  assert.equal(res.status, 200, res.text);

  const t = await readTeacher();
  assert.equal(t.govIdUrl, docUrls.govIdUrl);
  assert.equal(t.degreeUrl, docUrls.degreeUrl);
  assert.equal(t.cvUrl, docUrls.cvUrl);

  const stored = await db.findOne('teachers', (x) => x.uid === uid);
  assert.equal(stored.govIdUrl, docUrls.govIdUrl, 'the stored record carries the gov ID');
});

test('re-onboarding without the document fields keeps the saved documents', async () => {
  const res = await api('POST', '/api/teachers/onboard', { auth: token, body: onboardBody(null) });
  assert.equal(res.status, 200, res.text);
  const t = await readTeacher();
  assert.equal(t.govIdUrl, docUrls.govIdUrl, 'gov ID survives a re-onboard that omits it');
  assert.equal(t.degreeUrl, docUrls.degreeUrl);
  assert.equal(t.cvUrl, docUrls.cvUrl);
});

test('a profile save with blank document fields keeps the saved documents', async () => {
  const res = await api('POST', '/api/teachers/profile', {
    auth: token,
    body: { uid, govIdUrl: '', degreeUrl: '', cvUrl: '' },
  });
  assert.equal(res.status, 200, res.text);
  const t = await readTeacher();
  assert.equal(t.govIdUrl, docUrls.govIdUrl, 'gov ID survives a blank profile save');
  assert.equal(t.degreeUrl, docUrls.degreeUrl);
  assert.equal(t.cvUrl, docUrls.cvUrl);
});

test('a profile save can still REPLACE a document with a new upload', async () => {
  const newCv = await uploadDoc('cv-v2.pdf');
  const res = await api('POST', '/api/teachers/profile', {
    auth: token,
    body: { uid, cvUrl: newCv },
  });
  assert.equal(res.status, 200, res.text);
  const t = await readTeacher();
  assert.equal(t.cvUrl, newCv, 'a real new URL replaces the old one');
  assert.equal(t.govIdUrl, docUrls.govIdUrl, 'the untouched documents stay');
});

test('the upload helper reads the session token from the key the app actually writes', () => {
  const src = fs.readFileSync(new URL('../src/utils/upload.js', import.meta.url), 'utf8');
  assert.ok(src.includes("localStorage.getItem('eduvista_token')"), 'upload reads eduvista_token');
  assert.ok(!src.includes('eduvistar_token'), 'the legacy wrong key is gone');
});
