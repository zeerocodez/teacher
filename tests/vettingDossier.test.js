// Vetting dossier alignment — Emmanuel's live-test findings (2 Dec 2026):
// a teacher who completed onboarding WITH document uploads, a real bio
// and an intro video appeared in the admin vetting dossier as
// "Missing — not uploaded" ×3, with a placeholder bio and no video,
// while the pre-checks panel (once it saw the current record) counted
// 3 of 3 documents and the real 169-char bio.
//
// Root causes pinned here:
//  1. The dossier used a PRIVATE document-presence rule (only http://
//     or /uploads/ prefixes counted) while the pre-checks and the grade
//     module share one rule (any real hosted URL). The dossier now uses
//     the SAME exported rule (hasRealDocUrl from vettingPrechecks), so
//     the surfaces cannot disagree about a stored document again.
//  2. Selecting an application rendered whatever snapshot the admin
//     tab had loaded earlier — a teacher submitting onboarding while
//     the dashboard sat open stayed "unsubmitted" on screen until a
//     manual refresh. Selection now re-fetches and swaps in the fresh
//     record (handleSelectApp).
//  3. The admin editor's Hourly Fee Floor input carried min="1000"
//     (+ step="500"), rejecting rates Emmanuel wants allowed — "any
//     amount can be used". The floor is gone; a ₦50 rate must save and
//     round-trip exactly (5000 minor units everywhere server-side).
//
// Addendum (5 Dec 2026): the dossier's uploaded-documents DISPLAY was
// later retired entirely on Emmanuel's instruction — the new
// application collects no document uploads, so the card branded every
// teacher as missing documents for a step that no longer exists. The
// payload/pre-check assertions below still stand (the stored fields
// and the shared presence rule are unchanged); a component pin below
// now asserts the display stays gone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['vetting', 'dossier', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'vetting-dossier-test-key';
delete process.env.BLOB_READ_WRITE_TOKEN;

const { buildTeacherRegisterPayload } = await import('../src/utils/teacherSignup.js');
const { buildOnboardPayload, onboardingStateFromTeacher } = await import('../src/utils/onboardingPrefill.js');
const { computeVettingPrechecks, hasRealDocUrl } = await import('../src/utils/vettingPrechecks.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `vd${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const BIO_169 = ('a full trouble maker, '.repeat(7).trim() + ' extra words here to reach the target length for this repro bio!!').slice(0, 169);

let server;
let base;
let teacherUid;
let teacherToken;

const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};
const adminToken = () => jwt.sign({ uid: ADMIN, role: 'Admin', email: `${ADMIN}@test.local` }, process.env.JWT_SECRET);

before(async () => {
  if (serverModule.ensureDb) await serverModule.ensureDb();
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

// ---------- the shared presence rule ----------

test('hasRealDocUrl accepts every URL form the system stores, rejects temporaries', () => {
  assert.equal(hasRealDocUrl('https://store.private.blob.vercel-storage.com/doc-u-1-gov.pdf'), true);
  assert.equal(hasRealDocUrl('/uploads/doc-u-1-gov.pdf'), true);
  assert.equal(hasRealDocUrl('https://res.cloudinary.com/demo/image/upload/v1/cv.pdf'), true);
  assert.equal(hasRealDocUrl('blob:https://eduvistar.com/9f3c'), false);
  assert.equal(hasRealDocUrl('data:application/pdf;base64,JVBERi0='), false);
  assert.equal(hasRealDocUrl(''), false);
  assert.equal(hasRealDocUrl(null), false);
  assert.equal(hasRealDocUrl(undefined), false);
});

// ---------- the full flow: register → upload → onboard → admin payload ----------

test('admin applications payload carries the onboarded documents, bio and video', async () => {
  const wizard = {
    yearsExperience: 12, // compulsory at sign-up since item 10 (4 Dec 2026)
    email: `${RUN}teacher@example.com`,
    name: 'Dossier Teacher',
    username: `${RUN}teach`,
    country: 'Nigeria',
    password: ['Pass', 'word', '123!'].join(''),
    whatsapp: '+2348088888888',
    linkedin: 'https://www.linkedin.com/in/dossier',
    socialLinks: { instagram: '', x: '', facebook: '', tiktok: '', youtube: '' },
    rate: 4000,
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    classroomLink: '',
    recordingTool: '',
  };
  const reg = await api('POST', '/api/auth/register', { body: buildTeacherRegisterPayload(wizard) });
  assert.equal(reg.status, 200, reg.text);
  teacherUid = reg.json.uid;
  teacherToken = reg.json.token;

  const pdfData = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 dossier').toString('base64');
  const mp4Data = 'data:video/mp4;base64,' + Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.from('fake mp4 payload')]).toString('base64');
  const up = async (fileData, fileName, fileType, purpose) => {
    const r = await api('POST', '/api/upload', { token: teacherToken, body: { fileData, fileName, fileType, purpose } });
    assert.equal(r.status, 200, `${fileName}: ${r.text}`);
    return r.json.url;
  };
  const govIdUrl = await up(pdfData, 'gov-id.pdf', 'application/pdf', 'document');
  const degreeUrl = await up(pdfData, 'degree.pdf', 'application/pdf', 'document');
  const cvUrl = await up(pdfData, 'cv.pdf', 'application/pdf', 'document');
  const videoUrl = await up(mp4Data, 'intro.mp4', 'video/mp4', undefined);

  const dashBefore = await api('GET', `/api/teachers/dashboard/${teacherUid}`, { token: teacherToken });
  const persisted = dashBefore.json.teacher;
  const form = {
    ...onboardingStateFromTeacher(persisted, null),
    uid: teacherUid,
    agreedToTerms: true,
    name: 'Dossier Teacher',
    bio: BIO_169,
    subjects: ['Mathematics'],
    curricula: ['WAEC'],
    availability: { Monday: ['09:00'], Tuesday: [], Wednesday: [], Thursday: [], Friday: [], Saturday: [], Sunday: [] },
    yearsExperience: '5',
    govIdUrl, degreeUrl, cvUrl, videoUrl,
  };
  const onb = await api('POST', '/api/teachers/onboard', { token: teacherToken, body: buildOnboardPayload(form, persisted) });
  assert.equal(onb.status, 200, onb.text);

  const apps = await api('GET', '/api/admin/applications', { token: adminToken() });
  assert.equal(apps.status, 200, apps.text);
  const mine = (apps.json || []).find(a => (a.uid || a.id) === teacherUid);
  assert.ok(mine, 'the application must appear in the admin list');

  // (1) Dossier document list agrees with what is stored: all three
  // document fields are present AND pass the shared presence rule the
  // dossier now uses — the same rule the pre-checks apply.
  assert.equal(mine.govIdUrl, govIdUrl);
  assert.equal(mine.degreeUrl, degreeUrl);
  assert.equal(mine.cvUrl, cvUrl);
  for (const url of [mine.govIdUrl || mine.govId, mine.degreeUrl || mine.degree, mine.cvUrl]) {
    assert.equal(hasRealDocUrl(url), true, `dossier must count ${url} as uploaded`);
  }
  const pre = computeVettingPrechecks(mine, []);
  assert.equal(pre.documents.uploaded, 3, 'pre-checks count 3 of 3');
  assert.deepEqual(pre.documents.missing, []);

  // (2) The bio on the payload is the teacher's real bio — the dossier
  // renders selectedApp.bio, so the placeholder can only appear when
  // the record genuinely has no bio.
  assert.equal(mine.bio, BIO_169);
  assert.equal(pre.bio.chars, 169);

  // (3) The intro video is on the payload, so the dossier player renders.
  assert.equal(mine.videoUrl, videoUrl);
  assert.ok(mine.videoUrl.length > 0);
});

// ---------- ₦50 rate round-trip through the admin editor path ----------

test('a ₦50 rate saves via the admin update endpoint and round-trips exactly', async () => {
  const upd = await api('POST', `/api/admin/teachers/${teacherUid}/update`, {
    token: adminToken(),
    body: { rate: 5000, hourlyRate: 5000 },
  });
  assert.equal(upd.status, 200, upd.text);

  const stored = await db.findOne('teachers', t => t.uid === teacherUid);
  assert.equal(stored.rate, 5000, 'stored rate is ₦50 in minor units');

  const apps = await api('GET', '/api/admin/applications', { token: adminToken() });
  const mine = (apps.json || []).find(a => (a.uid || a.id) === teacherUid);
  assert.equal(mine.rate, 5000, 'admin payload carries ₦50 in minor units');
  // The editor converts minor → major for display (rate / 100) and
  // major → minor on save (× 100): 5000 ⇄ ₦50 with no drift.
  assert.equal(Math.round(mine.rate / 100), 50);
  assert.equal(50 * 100, mine.rate);
});

// ---------- component wiring pins ----------

const adminSrc = fs.readFileSync(new URL('../src/components/AdminDashboard.jsx', import.meta.url), 'utf8');

test('the retired uploaded-documents dossier no longer renders (5 Dec 2026)', () => {
  // Emmanuel's instruction, 5 Dec 2026: the new application collects no
  // document uploads, so the dossier card that listed Government ID /
  // Degree / CV as "Missing — not uploaded" — and the pre-checks panel's
  // documents tile — were removed from the admin view. The payload
  // still carries the stored fields and the pre-checks still compute
  // document presence (both asserted above); only the DISPLAY of the
  // retired uploads model is gone. This pin replaces the former
  // "dossier uses the shared presence rule" pin, whose subject (the
  // dossier document list) no longer exists.
  assert.ok(!adminSrc.includes('Vetting Dossier — Uploaded Documents'),
    'the retired dossier heading must not render');
  assert.ok(!adminSrc.includes('Missing — not uploaded'),
    'the retired missing-document badge must not render');
  assert.ok(!adminSrc.includes('Documents Uploaded'),
    'the pre-checks panel no longer shows a documents-uploaded tile');
  assert.ok(adminSrc.includes("import { computeVettingPrechecks } from '../utils/vettingPrechecks';"),
    'AdminDashboard still imports the pre-checks computation (bio + duplicate signals)');
  assert.ok(!adminSrc.includes("String(doc.url).startsWith('http')"),
    'the old private http/uploads prefix test must be gone');
});

test('selecting an application re-fetches and swaps in the fresh record', () => {
  assert.ok(adminSrc.includes('const handleSelectApp = async (app) => {'), 'selection handler exists');
  assert.ok(adminSrc.includes('const freshApps = await fetchAdminData();'), 'selection re-fetches admin data');
  assert.ok(adminSrc.includes('return freshApps;'), 'fetchAdminData returns the fresh applications');
  assert.ok(adminSrc.includes('onClick={() => handleSelectApp(app)}'), 'pipeline rows select via the handler');
  assert.ok(adminSrc.includes('handleSelectApp(teacher);'), 'teacher cards select via the handler');
});

test('bio placeholder is only a fallback for a genuinely empty bio', () => {
  assert.ok(adminSrc.includes("selectedApp.bio || 'Educator committed to African student excellence.'"),
    'the dossier renders the record bio first; the placeholder is the empty-bio fallback only');
  // 28 Dec 2026 (Modesayo): the dossier player resolves across the
  // mirror and the submitted application upload/YouTube link — a
  // submitted Cloudinary upload with an unwritten mirror was counted
  // by the stage yet invisible here. See introVideoVisibility.test.js.
  assert.ok(adminSrc.includes('TeacherVideoPlayer videoUrl={selectedAppVideoUrl}'),
    'the dossier renders the shared video player from the resolved intro video');
  assert.ok(adminSrc.includes('resolveIntroVideoUrl(selectedApp)'),
    'the dossier resolves mirror + submitted application video');
});

test('admin fee floor input accepts any amount (no ₦1000 minimum, no 500 step)', () => {
  const labelAt = adminSrc.indexOf('Hourly Fee Floor');
  assert.ok(labelAt > -1, 'fee floor field exists');
  const inputBlock = adminSrc.slice(labelAt, labelAt + 800);
  assert.ok(!inputBlock.includes('min="1000"'), 'the ₦1000 minimum must be gone');
  assert.ok(!inputBlock.includes('step="500"'), 'the 500 step would itself reject ₦50 — it must be gone');
  assert.ok(inputBlock.includes('step="1"'), 'any whole-naira amount must be enterable');
  assert.ok(!adminSrc.includes('min="1000"'), 'no ₦1000 minimum anywhere in the dashboard');
});
