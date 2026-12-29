// Sign-up data persistence — Emmanuel's direction after live-testing
// PR #35 (1 Dec): "these documents should be requested after sign up.
// all the information from the first signup screen is not saved, asking
// to provide them again."
//
// This suite pins the fixed flow:
//   - the sign-up wizard persists EVERY field it collects at register
//     time (buildTeacherRegisterPayload → POST /api/auth/register) and
//     attempts NO document/video upload — sign-up completes file-free;
//   - the shared username rules are enforced on the sign-up path;
//   - TeacherOnboarding prefills from the persisted teacher record
//     (onboardingStateFromTeacher) and its submit payload can never
//     clobber saved values with blanks (buildOnboardPayload);
//   - onboarding updates the SAME teacher record in place.
//
// The uploadFileHosted no-token pin from the retired PR #35 suite is
// carried over unchanged: document uploads remain token-gated by
// design — they just happen later now, inside onboarding.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'signup-data-persistence-test-secret';
process.env.DB_ENCRYPTION_KEY = 'signup-data-persistence-test-key';

const { buildTeacherRegisterPayload, runTeacherSignup } = await import('../src/utils/teacherSignup.js');
const { onboardingStateFromTeacher, buildOnboardPayload } = await import('../src/utils/onboardingPrefill.js');
const { uploadFileHosted } = await import('../src/utils/upload.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `sd${Date.now().toString(36)}`;

let server;
let base;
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

before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

// ---------- localStorage stub ----------
function stubLocalStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
  };
  return store;
}

// ---------- wizard fixture ----------
const WIZARD = {
  email: `${RUN}full@example.com`,
  name: 'Adaeze Okafor',
  username: `${RUN}adaeze`, // RUN-scoped: the test DB persists between runs
  country: 'Nigeria',
  password: 'password123',
  referredBy: undefined,
  uid: undefined,
  eliteCertificate: 'Cambridge CELTA',
  whatsapp: '+2348012345678',
  linkedin: 'https://www.linkedin.com/in/adaeze-okafor',
  socialLinks: { instagram: 'https://instagram.com/adaeze', x: '', facebook: '', tiktok: '', youtube: '' },
  rate: 4500, // MAJOR units, as the wizard collects it
  yearsExperience: 10, // compulsory at sign-up since item 10 (4 Dec 2026)
  currency: 'NGN',
  timezone: 'Africa/Lagos',
  classroomLink: 'https://meet.google.com/adaeze-class',
  recordingTool: 'loom',
};

// ---------- 1. the register payload carries everything ----------
test('buildTeacherRegisterPayload carries every wizard field and no file fields', () => {
  const p = buildTeacherRegisterPayload(WIZARD);
  assert.equal(p.email, WIZARD.email);
  assert.equal(p.displayName, 'Adaeze Okafor');
  assert.equal(p.username, `${RUN}adaeze`);
  assert.equal(
    buildTeacherRegisterPayload({ ...WIZARD, username: '  Adaeze-Okafor ' }).username,
    'adaeze-okafor',
    'username is normalised by the shared rules'
  );
  assert.equal(p.role, 'Teacher');
  assert.equal(p.country, 'Nigeria');
  assert.equal(p.password, 'password123');
  assert.equal(p.eliteCertificate, 'Cambridge CELTA');
  assert.equal(p.whatsapp, '+2348012345678');
  assert.ok(!('nin' in p), 'sign-up never sends a NIN — ID numbers are collected after sign-up, in verification');
  assert.equal(p.linkedin, WIZARD.linkedin);
  assert.deepEqual(p.socialLinks, { ...WIZARD.socialLinks, linkedin: WIZARD.linkedin });
  assert.equal(p.rate, 4500, 'rate travels in major units — register converts to minor');
  assert.equal(p.yearsExperience, 10, 'years of experience travels in canonical numeric form (item 10)');
  assert.equal(p.currency, 'NGN');
  assert.equal(p.timezone, 'Africa/Lagos');
  assert.equal(p.classroomLink, WIZARD.classroomLink);
  assert.equal(p.recordingTool, 'loom');
  assert.ok(!('referredBy' in p) && !('uid' in p), 'absent optionals are omitted, not sent undefined');
  // Documents and the intro video are NOT part of sign-up any more.
  for (const key of ['avatar', 'govIdUrl', 'degreeUrl', 'cvUrl', 'videoUrl', 'videoStandardMet', 'photoStandardMet', 'files', 'uploadedUrls']) {
    assert.ok(!(key in p), `register payload must not carry ${key}`);
  }
});

// ---------- 2. sign-up performs no uploads at all ----------
test('runTeacherSignup registers then stores the token — and makes no other network call', async () => {
  stubLocalStorage();
  const order = [];
  const fetchCalls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => { fetchCalls.push(String(args[0])); throw new Error('network disabled in this test'); };
  try {
    const session = { uid: 'uid-1', token: 'tok-1', data: { uid: 'uid-1', role: 'Teacher' } };
    const result = await runTeacherSignup({
      registerAccount: async () => { order.push('register'); return session; },
      storeToken: (t) => { order.push('storeToken'); globalThis.localStorage.setItem('eduvista_token', t); },
    });
    assert.deepEqual(order, ['register', 'storeToken']);
    assert.equal(result.session, session);
    assert.equal(globalThis.localStorage.getItem('eduvista_token'), 'tok-1');
    assert.deepEqual(fetchCalls, [], 'sign-up must not call /api/upload or /api/teachers/profile — there is nothing to upload');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runTeacherSignup aborts when registration fails — no token is stored', async () => {
  stubLocalStorage();
  await assert.rejects(
    runTeacherSignup({
      registerAccount: async () => { throw new Error('This email is already registered.'); },
      storeToken: (t) => globalThis.localStorage.setItem('eduvista_token', t),
    }),
    /already registered/
  );
  assert.equal(globalThis.localStorage.getItem('eduvista_token'), null);
});

test('runTeacherSignup refuses a sessionless register result', async () => {
  stubLocalStorage();
  await assert.rejects(
    runTeacherSignup({
      registerAccount: async () => ({ uid: 'uid-x', data: {} }),
      storeToken: (t) => globalThis.localStorage.setItem('eduvista_token', t),
    }),
    /did not return a session/
  );
  assert.equal(globalThis.localStorage.getItem('eduvista_token'), null);
});

// ---------- 3. uploads stay token-gated (pin carried from PR #35) ----------
test('uploadFileHosted still refuses to run without a session token (documents upload later, in onboarding)', async () => {
  stubLocalStorage(); // no eduvista_token stored
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error('must not be called'); };
  try {
    await assert.rejects(
      uploadFileHosted(new Blob(['x'], { type: 'application/pdf' }), { type: 'raw' }),
      /session has expired/
    );
    assert.equal(fetchCalled, false, 'the refusal happens before any network request');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------- 4. the server saves the full payload at register ----------
let savedUid;
let savedToken;
test('POST /api/auth/register persists the full wizard payload on the teacher record', async () => {
  const payload = buildTeacherRegisterPayload(WIZARD);
  const reg = await api('POST', '/api/auth/register', { body: payload });
  assert.equal(reg.status, 200, reg.text);
  savedUid = reg.json.uid;
  savedToken = reg.json.token;
  assert.ok(savedUid && savedToken);

  const dash = await api('GET', `/api/teachers/dashboard/${savedUid}`, { token: savedToken });
  assert.equal(dash.status, 200, dash.text);
  const t = dash.json.teacher;
  assert.equal(t.username, `${RUN}adaeze`);
  assert.equal(t.name, 'Adaeze Okafor');
  assert.equal(t.whatsapp, '+2348012345678');
  assert.equal(t.nin, '', 'no NIN is collected at sign-up — the record carries an empty nin until post-sign-up verification');
  assert.equal(t.linkedin, WIZARD.linkedin);
  assert.equal(t.socialLinks.instagram, 'https://instagram.com/adaeze');
  assert.equal(t.socialLinks.linkedin, WIZARD.linkedin);
  assert.equal(t.location, 'Nigeria', 'location comes from the sign-up country');
  assert.equal(t.rate, 450000, 'rate stored in minor units (4500 major × 100)');
  assert.equal(t.yearsExperience, 10, 'years of experience stored at registration (item 10)');
  assert.equal(t.currency, 'NGN');
  assert.equal(t.timezone, 'Africa/Lagos');
  assert.equal(t.classroomLink, WIZARD.classroomLink);
  assert.equal(t.recordingTool, 'loom');
  assert.equal(t.status, 'pending_approval', 'documents-pending is the normal pending application state');
  assert.equal(t.govIdUrl, '');
  assert.equal(t.degreeUrl, '');
  assert.equal(t.cvUrl, '');
  assert.equal(t.videoUrl, '');
  assert.equal(t.avatar, '');
});

// ---------- 5. username rules are enforced on the sign-up path ----------
test('register rejects usernames that break the shared rules, with the rule errors verbatim', async () => {
  const basePayload = buildTeacherRegisterPayload({ ...WIZARD, email: `${RUN}gate@example.com` });
  const cases = [
    { username: 'ab', pattern: /between 3 and 30 characters/ },
    { username: '1abc', pattern: /start with a letter/ },
    { username: 'admin', pattern: /reserved/ },
    { username: `${RUN}adaeze`, pattern: /username is taken/i },
  ];
  for (const { username, pattern } of cases) {
    // A fresh email per case: the handler creates the user record
    // before the teacher-branch username gate runs, so a shared email
    // would fail later cases with "already exists" instead.
    const res = await api('POST', '/api/auth/register', { body: { ...basePayload, email: `${RUN}gate-${username}@example.com`, username } });
    assert.equal(res.status, 400, `${username}: ${res.text}`);
    assert.match(res.json.error, pattern, `${username} should fail with ${pattern}`);
  }
});

// ---------- 6. onboarding prefill maps the record field-by-field ----------
test('onboardingStateFromTeacher prefills every persisted field', () => {
  const record = {
    name: 'Adaeze Okafor',
    username: 'adaeze-okafor',
    location: 'Nigeria',
    whatsapp: '+2348012345678',
    linkedin: '',
    socialLinks: { instagram: 'https://instagram.com/adaeze', x: '', facebook: '', tiktok: '', youtube: '', linkedin: WIZARD.linkedin },
    bio: 'A bio written earlier in the dashboard.',
    avatar: 'https://files.example.com/avatar.jpg',
    subjects: ['Mathematics'],
    curricula: ['British'],
    currency: 'NGN',
    lessonModes: ['online', 'in-person'],
    timezone: 'Africa/Lagos',
    classroomLink: WIZARD.classroomLink,
    recordingTool: 'loom',
    rate: 450000,
    availability: { Wednesday: ['3:00 PM'], Tomorrow: ['4:00 PM'] },
    videoUrl: 'https://files.example.com/intro.mp4',
    govIdUrl: 'https://files.example.com/id.pdf',
    degreeUrl: 'https://files.example.com/degree.pdf',
    cvUrl: 'https://files.example.com/cv.pdf',
    videoStandardMet: true,
  };
  const s = onboardingStateFromTeacher(record, { displayName: 'Ignored', avatar: '' });
  assert.equal(s.name, 'Adaeze Okafor');
  assert.equal(s.username, 'adaeze-okafor');
  assert.equal(s.location, 'Nigeria');
  assert.equal(s.whatsapp, '+2348012345678');
  assert.equal(s.linkedin, WIZARD.linkedin, 'linkedin falls back to the merged socialLinks copy');
  assert.equal(s.socialLinks.instagram, 'https://instagram.com/adaeze');
  assert.ok(!('linkedin' in s.socialLinks), 'the form keeps linkedin in its own field');
  assert.equal(s.bio, record.bio);
  assert.equal(s.avatar, record.avatar);
  assert.deepEqual(s.subjects, ['Mathematics']);
  assert.deepEqual(s.curricula, ['British']);
  assert.equal(s.currency, 'NGN');
  assert.deepEqual(s.lessonModes, ['online', 'in-person']);
  assert.equal(s.timezone, 'Africa/Lagos');
  assert.equal(s.classroomLink, WIZARD.classroomLink);
  assert.equal(s.recordingTool, 'loom');
  assert.equal(s.rate, 4500, 'minor units convert back to major for the form');
  assert.deepEqual(s.availability.Wednesday, ['3:00 PM']);
  assert.ok(!('Tomorrow' in s.availability), 'non-weekday keys are not form state');
  assert.deepEqual(Object.keys(s.availability).sort(), ['Friday', 'Monday', 'Saturday', 'Sunday', 'Thursday', 'Tuesday', 'Wednesday']);
  assert.equal(s.videoUrl, record.videoUrl);
  assert.equal(s.govIdUrl, record.govIdUrl);
  assert.equal(s.degreeUrl, record.degreeUrl);
  assert.equal(s.cvUrl, record.cvUrl);
  assert.equal(s.videoStandardMet, true);
});

test('onboardingStateFromTeacher with no record yields the blank-form defaults', () => {
  const s = onboardingStateFromTeacher(null, { displayName: 'New Teacher', avatar: 'https://x/y.jpg' });
  assert.equal(s.name, 'New Teacher');
  assert.equal(s.avatar, 'https://x/y.jpg');
  assert.equal(s.username, '');
  assert.equal(s.location, 'Lagos, Nigeria');
  assert.equal(s.rate, 4000);
  assert.deepEqual(s.lessonModes, ['online']);
});

// ---------- 7. the submit payload never clobbers with blanks ----------
const PERSISTED = {
  username: 'adaeze-okafor',
  whatsapp: '+2348012345678',
  linkedin: WIZARD.linkedin,
  socialLinks: { instagram: 'https://instagram.com/adaeze', linkedin: WIZARD.linkedin },
  location: 'Nigeria',
  classroomLink: WIZARD.classroomLink,
  recordingTool: 'loom',
  avatar: 'https://files.example.com/avatar.jpg',
  videoUrl: 'https://files.example.com/intro.mp4',
  govIdUrl: 'https://files.example.com/id.pdf',
  degreeUrl: 'https://files.example.com/degree.pdf',
  cvUrl: 'https://files.example.com/cv.pdf',
  availability: { Wednesday: ['3:00 PM'] },
};

test('buildOnboardPayload falls back to the persisted record for every blank field', () => {
  const blankForm = {
    uid: savedUid || 'uid-1',
    name: 'Adaeze Okafor',
    username: '',
    location: '',
    whatsapp: '',
    linkedin: '',
    socialLinks: { instagram: '', x: '', facebook: '', tiktok: '', youtube: '' },
    videoStandardMet: false,
    currency: 'NGN',
    rate: 5000,
    timezone: 'Africa/Lagos',
    classroomLink: '',
    recordingTool: '',
    bio: 'A sufficiently long bio for onboarding.',
    subjects: ['Mathematics'],
    curricula: [],
    availability: { Monday: [], Tuesday: [], Wednesday: [], Thursday: [], Friday: [], Saturday: [], Sunday: [] },
    lessonModes: ['online'],
    videoUrl: '',
    avatar: '',
    govIdUrl: '',
    degreeUrl: '',
    cvUrl: '',
  };
  const p = buildOnboardPayload(blankForm, PERSISTED);
  assert.equal(p.username, 'adaeze-okafor');
  assert.equal(p.whatsapp, '+2348012345678');
  assert.equal(p.linkedin, WIZARD.linkedin);
  assert.equal(p.socialLinks.instagram, 'https://instagram.com/adaeze');
  assert.equal(p.socialLinks.linkedin, WIZARD.linkedin);
  assert.equal(p.location, 'Nigeria');
  assert.equal(p.classroomLink, WIZARD.classroomLink);
  assert.equal(p.recordingTool, 'loom');
  assert.equal(p.avatar, PERSISTED.avatar);
  assert.equal(p.photoStandardMet, true, 'photo standard follows the surviving avatar');
  assert.equal(p.videoUrl, PERSISTED.videoUrl);
  assert.equal(p.govIdUrl, PERSISTED.govIdUrl);
  assert.equal(p.degreeUrl, PERSISTED.degreeUrl);
  assert.equal(p.cvUrl, PERSISTED.cvUrl);
  assert.deepEqual(p.availability, PERSISTED.availability, 'an untouched availability grid keeps the saved slots');
  assert.equal(p.rate, 500000, 'the form rate (major) converts to minor units');
  assert.deepEqual(p.languages, ['English']);
});

test('buildOnboardPayload lets real form values win over the persisted record', () => {
  const form = {
    uid: 'uid-1',
    name: 'Adaeze Okafor',
    username: 'adaeze-maths',
    location: 'Lagos, Nigeria',
    whatsapp: '+2349099999999',
    linkedin: 'https://www.linkedin.com/in/new',
    socialLinks: { instagram: 'https://instagram.com/new', x: '', facebook: '', tiktok: '', youtube: '' },
    videoStandardMet: true,
    currency: 'NGN',
    rate: 6000,
    timezone: 'Africa/Lagos',
    classroomLink: 'https://zoom.us/new',
    recordingTool: 'zoom-cloud',
    bio: 'A sufficiently long bio for onboarding.',
    subjects: ['Physics'],
    curricula: ['Nigerian'],
    availability: { Monday: ['9:00 AM'] },
    lessonModes: ['online'],
    videoUrl: 'https://files.example.com/new-intro.mp4',
    avatar: 'https://files.example.com/new-avatar.jpg',
    govIdUrl: 'https://files.example.com/new-id.pdf',
    degreeUrl: 'https://files.example.com/new-degree.pdf',
    cvUrl: 'https://files.example.com/new-cv.pdf',
  };
  const p = buildOnboardPayload(form, PERSISTED);
  assert.equal(p.username, 'adaeze-maths');
  assert.equal(p.whatsapp, '+2349099999999');
  assert.equal(p.socialLinks.instagram, 'https://instagram.com/new');
  assert.equal(p.socialLinks.linkedin, 'https://www.linkedin.com/in/new');
  assert.equal(p.avatar, form.avatar);
  assert.equal(p.cvUrl, form.cvUrl);
  assert.deepEqual(p.availability, form.availability);
  assert.equal(p.rate, 600000);
});

// ---------- 8. onboarding updates the same record — no duplicate ----------
test('POST /api/teachers/onboard updates the register-created record in place', async () => {
  const dash = await api('GET', `/api/teachers/dashboard/${savedUid}`, { token: savedToken });
  const persisted = dash.json.teacher;
  const payload = buildOnboardPayload({
    uid: savedUid,
    agreedToTerms: true,
    name: persisted.name,
    username: '', // blank form state — must not clobber
    location: '',
    whatsapp: '', // blank form state — must not clobber
    linkedin: '',
    socialLinks: { instagram: '', x: '', facebook: '', tiktok: '', youtube: '' },
    videoStandardMet: false,
    currency: 'NGN',
    rate: 4500,
    timezone: 'Africa/Lagos',
    classroomLink: '',
    recordingTool: '',
    bio: 'Experienced mathematics tutor, ten years in Lagos classrooms.',
    subjects: ['Mathematics', 'Further Mathematics'],
    curricula: ['Nigerian'],
    availability: { Monday: ['9:00 AM'], Tuesday: [], Wednesday: [], Thursday: [], Friday: [], Saturday: [], Sunday: [] },
    lessonModes: ['online'],
    videoUrl: '',
    avatar: '',
    govIdUrl: '',
    degreeUrl: '',
    cvUrl: '',
  }, persisted);

  const res = await api('POST', '/api/teachers/onboard', { token: savedToken, body: payload });
  assert.equal(res.status, 200, res.text);
  // The endpoint returns the updated teacher record directly.
  assert.equal(res.json.whatsapp, '+2348012345678', 'saved WhatsApp survives the submit');
  assert.equal(res.json.username, `${RUN}adaeze`);
  assert.deepEqual(res.json.subjects, ['Mathematics', 'Further Mathematics']);
  assert.equal(res.json.status, 'pending_approval');

  const records = db.find('teachers', (t) => t.uid === savedUid);
  assert.equal(records.length, 1, 'onboarding must update in place — never a duplicate record');
});

// ---------- 9. component wiring ----------
test('AuthModal: documents/video are out of sign-up; the full payload and username rules are in', () => {
  const src = fs.readFileSync(new URL('../src/components/AuthModal.jsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('heldFiles'), 'the PR #35 held-file machinery is retired');
  assert.ok(!src.includes('handleSignupFileSelect'));
  assert.ok(!src.includes('PhotoConfirmModal'));
  assert.ok(!src.includes('STEP 4'), 'no documents step remains in the wizard');
  assert.ok(src.includes('Step {signupStep} of 3'), 'step labelling is honest: 3 steps');
  assert.ok(src.includes('buildTeacherRegisterPayload'), 'sign-up persists via the full-payload builder');
  assert.ok(src.includes('validateUsername'), 'sign-up validates the username with the shared rules');
  assert.ok(src.includes("signupStep === 3"), 'the final wizard step submits the teacher sign-up');
  assert.ok(!src.includes('National ID (NIN)'), 'the NIN / Gov ID number field is out of sign-up — it is collected after sign-up, in verification');
  assert.ok(!src.includes('setNin'), 'no NIN state remains in the wizard');
  assert.ok(!src.includes('NIN are required'), 'step 2 no longer gates on a NIN');
});

test('TeacherOnboarding: prefill + protected submit are wired to the persisted record', () => {
  const src = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.ok(src.includes('/teachers/application-record'), 'the form loads the persisted teacher record');
  assert.ok(src.includes('onboardingStateFromTeacher'), 'prefill goes through the field mapper');
  assert.ok(src.includes('buildOnboardPayload'), 'submit goes through the no-clobber payload builder');
  assert.ok(src.includes('!recordLoaded'), 'submit stays disabled until the saved record has loaded');
});

// ---------- 10. scheme-less social URLs are normalised before storage ----------
// Emmanuel (1 Dec, same build as the NIN deferral): teachers type
// "www.linkedin.com/in/name" or "linkedin.com/in/name" without the
// https:// scheme — sign-up and onboarding must accept those and store
// the canonical full URL.
test('buildTeacherRegisterPayload normalises scheme-less social URLs to canonical https:// URLs', () => {
  const p = buildTeacherRegisterPayload({
    ...WIZARD,
    linkedin: 'www.linkedin.com/in/adaeze-okafor',
    socialLinks: { instagram: 'instagram.com/adaeze', x: '', facebook: '', tiktok: '', youtube: '' },
  });
  assert.equal(p.linkedin, 'https://www.linkedin.com/in/adaeze-okafor', 'www.-prefixed input gains the scheme, host preserved as typed');
  assert.equal(p.socialLinks.linkedin, 'https://www.linkedin.com/in/adaeze-okafor');
  assert.equal(p.socialLinks.instagram, 'https://instagram.com/adaeze', 'bare-domain input gains the scheme');
  assert.equal(p.socialLinks.x, '', 'blank fields stay blank');
});

test('buildTeacherRegisterPayload leaves full https:// social URLs byte-identical', () => {
  const p = buildTeacherRegisterPayload(WIZARD);
  assert.equal(p.linkedin, WIZARD.linkedin);
  assert.equal(p.socialLinks.instagram, 'https://instagram.com/adaeze');
  assert.deepEqual(p.socialLinks, { ...WIZARD.socialLinks, linkedin: WIZARD.linkedin });
});

test('POST /api/auth/register stores scheme-less socials in canonical form', async () => {
  const payload = buildTeacherRegisterPayload({
    ...WIZARD,
    email: `${RUN}schemeless@example.com`,
    username: `${RUN}adaezetwo`,
    linkedin: 'linkedin.com/in/adaeze-okafor',
    socialLinks: { instagram: 'www.instagram.com/adaeze', x: '', facebook: '', tiktok: '', youtube: '' },
  });
  const reg = await api('POST', '/api/auth/register', { body: payload });
  assert.equal(reg.status, 200, reg.text);
  const dash = await api('GET', `/api/teachers/dashboard/${reg.json.uid}`, { token: reg.json.token });
  assert.equal(dash.status, 200, dash.text);
  assert.equal(dash.json.teacher.linkedin, 'https://linkedin.com/in/adaeze-okafor');
  assert.equal(dash.json.teacher.socialLinks.instagram, 'https://www.instagram.com/adaeze');
  assert.equal(dash.json.teacher.socialLinks.linkedin, 'https://linkedin.com/in/adaeze-okafor');
});

test('buildOnboardPayload normalises scheme-less form socials and round-trips canonical persisted values unchanged', () => {
  const form = {
    uid: 'uid-1',
    name: 'Adaeze Okafor',
    username: 'adaeze-maths',
    location: 'Lagos, Nigeria',
    whatsapp: '+2349099999999',
    linkedin: 'www.linkedin.com/in/new',
    socialLinks: { instagram: 'instagram.com/new', x: '', facebook: '', tiktok: '', youtube: '' },
    videoStandardMet: true,
    currency: 'NGN',
    rate: 6000,
    timezone: 'Africa/Lagos',
    classroomLink: 'https://zoom.us/new',
    recordingTool: 'zoom-cloud',
    bio: 'A sufficiently long bio for onboarding.',
    subjects: ['Physics'],
    curricula: ['Nigerian'],
    availability: { Monday: ['9:00 AM'] },
    lessonModes: ['online'],
    videoUrl: '',
    avatar: '',
    govIdUrl: '',
    degreeUrl: '',
    cvUrl: '',
  };
  const p = buildOnboardPayload(form, PERSISTED);
  assert.equal(p.linkedin, 'https://www.linkedin.com/in/new', 'scheme-less form LinkedIn is stored canonical');
  assert.equal(p.socialLinks.instagram, 'https://instagram.com/new', 'bare-domain form Instagram is stored canonical');

  // Prefill round-trip: canonical persisted values come back through
  // onboardingStateFromTeacher → buildOnboardPayload byte-identical.
  const state = onboardingStateFromTeacher(PERSISTED, null);
  const roundTripped = buildOnboardPayload({ ...form, linkedin: state.linkedin, socialLinks: state.socialLinks }, PERSISTED);
  assert.equal(roundTripped.linkedin, WIZARD.linkedin);
  assert.equal(roundTripped.socialLinks.instagram, 'https://instagram.com/adaeze');
});
