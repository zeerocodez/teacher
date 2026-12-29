// Joy Akhaze submit (29 Dec 2026): complete profile, agreement
// ticked, submit died "Access forbidden. Resource ownership
// mismatch." The token identity must govern autosave/submit/profile;
// a client-presented uid in any variant form (duplicate record under
// the same email, Firebase uid, storage id, even another user's id)
// can never strand or redirect a tutor's own application.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'tutor-submit-identity-test-secret';
process.env.DB_ENCRYPTION_KEY = 'tutor-submit-identity-test-key';

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `joy${Date.now().toString(36)}`;
const EMAIL = `${RUN}@example.com`;
const UID_A = `${RUN}_user_a`;
const UID_B = `${RUN}_user_b`; // duplicate record, same email
const UID_X = `${RUN}_user_x`; // someone else entirely
const BIO = 'Experienced tutor with years in Nigerian classrooms, focused on calm structured lessons that build real understanding, confidence and strong examination results for every learner.';
const token = jwt.sign({ uid: UID_A, role: 'Teacher', email: EMAIL }, process.env.JWT_SECRET, { expiresIn: '1h' });

let server; let base;
const api = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
};
const onboardBody = (uid, extra = {}) => ({
  uid, name: 'Akhaze Joy Omonigho', username: `${RUN}joy`, location: 'Lagos, Nigeria',
  whatsapp: '08030000000', bio: BIO, subjects: ['Mathematics'], curricula: ['WAEC'],
  languages: ['English'], lessonModes: ['online'], timezone: 'Africa/Lagos',
  currency: 'NGN', rate: 400000, yearsExperience: 6,
  qualification: 'B.Ed', qualificationInstitution: 'University of Lagos',
  subjectQualifications: { Mathematics: 'B.Ed Mathematics, 6 years teaching' },
  interviewAnswer: 'I teach because '.repeat(12),
  tutorQuestionAnswers: {},
  introVideoUploadUrl: 'https://res.cloudinary.com/eduvistar/video/upload/joy-intro.mp4',
  introVideoUploadDurationSeconds: 90,
  avatar: 'https://files.example.com/joy.jpg',
  availability: { Monday: ['9:00 AM'] },
  agreedToTerms: true,
  ...extra,
});

before(async () => {
  await serverModule.ensureDb();
  await new Promise((resolve) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  await db.insert('users', { id: UID_A, uid: UID_A, email: EMAIL, displayName: 'Akhaze Joy', role: 'Teacher', roles: ['Teacher', 'Parent'] });
  await db.insert('users', { id: UID_B, uid: UID_B, email: EMAIL, displayName: 'Akhaze Joy', role: 'Teacher', roles: ['Teacher', 'Parent'] });
  await db.insert('users', { id: UID_X, uid: UID_X, email: `${RUN}x@example.com`, displayName: 'Other', role: 'Teacher', roles: ['Teacher', 'Parent'] });
  await db.insert('teachers', { id: `${RUN}_doc`, uid: UID_A, email: EMAIL, name: 'Akhaze Joy Omonigho', username: `${RUN}joy`, status: 'onboarding', verified: false, subjects: [], rate: 0, bio: '' });
});
after(async () => { if (server) await new Promise((r) => server.close(r)); });

test('autosave with duplicate-record uid saves to own record, username included', async () => {
  const res = await api('POST', '/api/teachers/application-autosave', {
    uid: UID_B, username: `${RUN}joy`, name: 'Akhaze Joy Omonigho', event: { type: 'autosave', step: 1 },
  });
  assert.equal(res.status, 200, res.text);
  const t = db.findOne('teachers', x => x.uid === UID_A);
  assert.equal(t.username, `${RUN}joy`);
});

test('submit with duplicate-record uid succeeds and stamps agreement', async () => {
  const res = await api('POST', '/api/teachers/onboard', onboardBody(UID_B));
  assert.equal(res.status, 200, res.text);
  const t = db.findOne('teachers', x => x.uid === UID_A);
  assert.ok(t.agreementAcceptedAt, 'agreement acceptance recorded');
  assert.equal(t.rate, 400000);
  assert.equal(db.findOne('teachers', x => x.uid === UID_B), null, 'no duplicate teacher record created');
});

test('submit presenting another user uid is refused and writes nowhere', async () => {
  const before = db.findOne('teachers', x => x.uid === UID_A).updatedAt;
  const res = await api('POST', '/api/teachers/onboard', onboardBody(UID_X, { name: 'Akhaze Joy Omonigho' }));
  assert.equal(res.status, 403, res.text);
  assert.equal(db.findOne('teachers', x => x.uid === UID_X), null, 'never writes to the presented stranger');
  assert.equal(db.findOne('teachers', x => x.uid === UID_A).updatedAt, before);
});

test('explicit agreement refusal is rejected, data preserved', async () => {
  const res = await api('POST', '/api/teachers/onboard', onboardBody(UID_A, { agreedToTerms: false }));
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /Independent Contractor Agreement/);
  const t = db.findOne('teachers', x => x.uid === UID_A);
  assert.equal(t.name, 'Akhaze Joy Omonigho');
});
