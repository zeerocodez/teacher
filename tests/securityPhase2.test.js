// Security phase 2 (31 Dec 2026) regression pins: owner-email admin
// promotion removed, mentor invite tokens, banned-token refusal,
// teacher dashboard IDOR, mentee ID disclosure, private uploads,
// fail-closed webhook/sandbox, CORS allowlist, public allowlists,
// enumeration, session revocation and invalid input.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import {
  isAllowedOrigin, insecureSandboxAllowed, verifyWebhookRequest,
  mintMentorInvite, verifyMentorInvite, hashInviteToken,
  mintFileAccessToken, verifyFileAccessToken, isDemoMentor,
} from '../server/lib/httpGuards.js';
import { MENTOR_INTERVIEW_QUESTIONS, lagosToday } from '../src/utils/mentorship.js';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'security-phase2-test-secret';
process.env.DB_ENCRYPTION_KEY = 'security-phase2-test-key';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_phase2_stub';
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;
delete process.env.BLOB_READ_WRITE_TOKEN;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const SECRET = process.env.JWT_SECRET;
const RUN = `sp2${Date.now().toString(36)}`;
const tokenFor = (uid, role, tv = 0) => jwt.sign(
  { uid, role, email: `${uid}@test.local`, tv }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body, headers = {} } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const ORPHAN_TEACHER = `${RUN}_orphan_teacher`;
const BANNED = `${RUN}_banned`;
const REVOKED = `${RUN}_revoked`;

before(async () => {
  await serverModule.ensureDb();
  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active', tokenVersion: 0 });
  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Parent', role: 'Parent', status: 'active', tokenVersion: 0 });
  await db.insert('users', { uid: TEACHER, email: `${TEACHER}@test.local`, displayName: 'Teacher', role: 'Teacher', status: 'active', tokenVersion: 0 });
  await db.insert('users', { uid: BANNED, email: `${BANNED}@test.local`, displayName: 'Banned', role: 'Parent', status: 'banned', tokenVersion: 0 });
  await db.insert('users', { uid: REVOKED, email: `${REVOKED}@test.local`, displayName: 'Revoked', role: 'Parent', status: 'active', tokenVersion: 3 });
  await db.insert('teachers', {
    uid: TEACHER, name: 'Teacher One', username: TEACHER, subjects: ['Mathematics'],
    subjectQualifications: { Mathematics: 'Degree in Mathematics and years teaching it' },
    whatsapp: '08030000000', nin: '12345678901', govIdUrl: '/uploads/doc-secret.pdf',
    cities: ['Lagos'], lessonModes: ['online'], yearsExperience: 6,
    qualification: 'B.Sc Mathematics', qualificationInstitution: 'University of Lagos',
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'I started tutoring after helping a struggling student find confidence in mathematics through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
    examBodies: ['WAEC'], introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true, curricula: ['WAEC'], rate: 400000, rating: null, reviewsCount: 0,
    badges: [], bio: 'A qualified mathematics teacher with years of classroom experience.',
    avatar: '', online: true, languages: ['English'], verified: true, status: 'verified',
    bankDetails: { accountNumber: '0123456789' }, futureSecretField: 'must-not-leak',
  });
  // Teacher record with no matching user record: the IDOR target.
  await db.insert('teachers', {
    uid: ORPHAN_TEACHER, name: 'Orphan Teacher', username: ORPHAN_TEACHER,
    subjects: ['English'], whatsapp: '08039999999', nin: '10987654321',
    govIdUrl: '/uploads/doc-orphan.pdf', status: 'verified', verified: true,
    rate: 400000, bio: 'Imported teacher record.', avatar: '', languages: ['English'],
  });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('unit: CORS exact hosts only, sandbox fails closed, webhook fails closed', () => {
  assert.equal(isAllowedOrigin('https://eduvistar.com', {}), true);
  assert.equal(isAllowedOrigin('https://www.eduvistar.com', {}), true);
  assert.equal(isAllowedOrigin('https://evil.eduvistar.com', {}), false);
  assert.equal(isAllowedOrigin('https://eduvistar.com.evil.example', {}), false);
  assert.equal(insecureSandboxAllowed({ NODE_ENV: 'production' }), false);
  assert.equal(insecureSandboxAllowed({}), false);
  assert.equal(insecureSandboxAllowed({ ALLOW_INSECURE_SANDBOX: 'true', VERCEL_ENV: 'production' }), false);
  assert.equal(insecureSandboxAllowed({ ALLOW_INSECURE_SANDBOX: 'true' }), true);
  assert.equal(verifyWebhookRequest({ rawBody: '{}', headers: {}, env: {} }).ok, false);
  assert.equal(verifyWebhookRequest({
    rawBody: '{}', headers: { 'x-paystack-signature': 'bad' },
    env: { PAYSTACK_SECRET_KEY: 'sk_test_x' },
  }).ok, false);
  const body = JSON.stringify({ event: 'charge.success' });
  const sig = crypto.createHmac('sha512', 'sk_test_x').update(body).digest('hex');
  assert.equal(verifyWebhookRequest({
    rawBody: body, headers: { 'x-paystack-signature': sig },
    env: { PAYSTACK_SECRET_KEY: 'sk_test_x' },
  }).ok, true);
});

test('unit: invite token hashed, expiring, single-use; file token bound and expiring', () => {
  const minted = mintMentorInvite(1000);
  const rec = { ...minted.fields };
  assert.notEqual(rec.inviteTokenHash, minted.token);
  assert.equal(rec.inviteTokenHash, hashInviteToken(minted.token));
  assert.equal(verifyMentorInvite(rec, minted.token, 2000).ok, true);
  assert.equal(verifyMentorInvite(rec, 'wrong', 2000).ok, false);
  assert.equal(verifyMentorInvite(rec, '', 2000).ok, false);
  assert.equal(verifyMentorInvite({ ...rec, inviteUsedAt: 'x' }, minted.token, 2000).ok, false);
  assert.equal(verifyMentorInvite(rec, minted.token, Date.parse(rec.inviteExpiresAt) + 1).ok, false);
  assert.equal(verifyMentorInvite({}, minted.token, 2000).ok, false);
  const grant = mintFileAccessToken('priv-a-file.txt', 'u1', 'secret', 1000);
  assert.ok(verifyFileAccessToken(grant, 'priv-a-file.txt', 'secret', 2000));
  assert.equal(verifyFileAccessToken(grant, 'priv-b-file.txt', 'secret', 2000), null);
  assert.equal(verifyFileAccessToken(grant, 'priv-a-file.txt', 'secret', 1000 + 11 * 60 * 1000), null);
  assert.equal(isDemoMentor({ firstName: 'Ada (demo)', lastName: 'Sample' }), true);
});

test('unauthenticated and wrong-role requests are rejected', async () => {
  assert.equal((await api('GET', '/api/admin/stats')).status, 401);
  assert.equal((await api('GET', '/api/admin/stats', { token: tokenFor(PARENT, 'Parent') })).status, 403);
  assert.equal((await api('GET', '/api/mentorship/admin/overview')).status, 401);
});

test('banned account token and revoked session token are rejected', async () => {
  const banned = await api('GET', `/api/users/${BANNED}`, { token: tokenFor(BANNED, 'Parent') });
  assert.equal(banned.status, 403);
  const stale = await api('GET', `/api/users/${REVOKED}`, { token: tokenFor(REVOKED, 'Parent', 2) });
  assert.equal(stale.status, 403);
  const fresh = await api('GET', `/api/users/${REVOKED}`, { token: tokenFor(REVOKED, 'Parent', 3) });
  assert.equal(fresh.status, 200, fresh.text);
  assert.equal(fresh.json.tokenVersion, undefined, 'tokenVersion never reaches the client');
});

test('owner email cannot be registered publicly and creates nothing', async () => {
  const r = await api('POST', '/api/auth/register', {
    body: { email: 'morichcare@gmail.com', displayName: 'Mallory', role: 'Parent', password: 'password123' },
  });
  assert.equal(r.status, 400);
  assert.ok(!db.findOne('users', (u) => u.email === 'morichcare@gmail.com' && u.displayName === 'Mallory'));
});

test('login answers do not enumerate accounts', async () => {
  const email = `${RUN}_login@test.local`;
  const reg = await api('POST', '/api/auth/register', {
    body: { email, displayName: 'Login User', role: 'Parent', password: 'password123' },
  });
  assert.equal(reg.status, 200, reg.text);
  const wrong = await api('POST', '/api/auth/login', { body: { email, password: 'wrong-password' } });
  const unknown = await api('POST', '/api/auth/login', { body: { email: `${RUN}_nobody@test.local`, password: 'wrong-password' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.json.error, unknown.json.error);
});

test('teacher dashboard IDOR: orphan teacher record is not readable by others', async () => {
  const cross = await api('GET', `/api/teachers/dashboard/${ORPHAN_TEACHER}`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(cross.status, 403, cross.text);
  const crossTeacher = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(crossTeacher.status, 403);
  const own = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(own.status, 200, own.text);
  assert.equal(own.json.teacher.bankDetails, undefined);
});

test('public teacher payload is an allowlist', async () => {
  const r = await api('GET', `/api/teachers/${TEACHER}`);
  assert.equal(r.status, 200, r.text);
  for (const field of ['nin', 'whatsapp', 'govIdUrl', 'bankDetails', 'futureSecretField', 'interviewAnswer']) {
    assert.equal(r.json[field], undefined, field);
  }
  assert.equal(r.json.name, 'Teacher One');
});

test('mentee duplicate discloses no id; recommend discloses no invite credential', async () => {
  const dob = new Date(); dob.setFullYear(dob.getFullYear() - 18);
  const mentee = {
    firstName: 'Ada', lastName: 'Obi', email: `${RUN}_mentee@test.local`, phone: '08030000000',
    dateOfBirth: dob.toISOString().slice(0, 10), trackId: 'career',
    goals: 'I want help choosing between medicine and computer science.',
    planId: 'growth', safeguardingAck: true,
  };
  const first = await api('POST', '/api/mentorship/mentees', { body: mentee });
  assert.equal(first.status, 201, first.text);
  const dup = await api('POST', '/api/mentorship/mentees', { body: mentee });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.menteeId, undefined);
  assert.ok(!dup.text.includes(first.json.menteeId));
});

test('mentor invite: id alone never authorizes; admin-minted token works once', async () => {
  const nomineeEmail = `${RUN}_nominee@test.local`;
  const rec = {
    id: `${RUN}_mrec`, nomineeName: 'Nominee', nomineeEmail, status: 'new',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  await db.insert('mentor_recommendations', rec);
  const mentorBody = {
    firstName: 'Tunde', lastName: 'Ade', email: nomineeEmail, phone: '0803', age: 34,
    photoUrl: 'https://res.cloudinary.com/eduvistar/image/upload/mentor.jpg',
    headline: 'Engineer', profession: 'Software Engineer', yearsExperience: 8,
    trackId: 'business', bio: 'x'.repeat(150), portfolioUrl: 'example.com/work',
    socialLinks: { linkedin: 'linkedin.com/in/tunde' },
    availabilityCalendar: { Saturday: ['10:00 AM'] },
    bankName: 'Guaranty Trust Bank (GTBank)', accountNumber: '0123456789',
    interviewAnswers: Object.fromEntries(MENTOR_INTERVIEW_QUESTIONS.map((q) => [q.key, 'A real answer with enough detail to pass.'])),
    introVideoUrl: 'https://res.cloudinary.com/eduvistar/video/upload/intro.mp4',
    introVideoDurationSeconds: 60,
    references: [
      { name: 'Ref One', relationship: 'Principal', contact: 'one@a.com' },
      { name: 'Ref Two', relationship: 'Manager', contact: 'two@a.com' },
    ],
    identityDocumentType: 'National ID / Passport', identityDocumentRef: 'NGN-123',
    cvUrl: '/uploads/doc-mentorcv-1-cv.pdf', cvFileName: 'cv.pdf',
    codeOfConductAck: true, safeguardingAck: true,
    safeguardingDeclarationAck: true,
    safeguardingDeclarationSignatureName: 'Tunde Ade',
    safeguardingDeclarationDate: lagosToday(),
    recommendationId: rec.id,
  };
  // Not invited yet, then invited but id-only: both refused.
  assert.equal((await api('POST', '/api/mentorship/mentors/apply', { body: mentorBody })).status, 403);
  const invite = await api('PATCH', `/api/mentorship/admin/recommendations/${rec.id}`, {
    token: tokenFor(ADMIN, 'Admin'), body: { status: 'invited' },
  });
  assert.equal(invite.status, 200, invite.text);
  assert.ok(invite.json.inviteToken, 'raw token returned once to admin');
  assert.equal(invite.json.recommendation.inviteTokenHash, undefined);
  const stored = db.findOne('mentor_recommendations', (r) => r.id === rec.id);
  assert.equal(stored.inviteTokenHash, hashInviteToken(invite.json.inviteToken));
  const idOnly = await api('POST', '/api/mentorship/mentors/apply', { body: mentorBody });
  assert.equal(idOnly.status, 403, idOnly.text);
  // Media token minting without the invite is refused.
  const media = await api('POST', '/api/mentorship/mentors/media-upload', { body: { recommendationId: rec.id } });
  assert.equal(media.status, 403);
  // The real invite applies, and cannot be reused.
  const applied = await api('POST', '/api/mentorship/mentors/apply', {
    body: { ...mentorBody, inviteToken: invite.json.inviteToken },
  });
  assert.equal(applied.status, 201, applied.text);
  const reuse = await api('POST', '/api/mentorship/mentors/apply', {
    body: { ...mentorBody, inviteToken: invite.json.inviteToken },
  });
  assert.notEqual(reuse.status, 201);
});

test('private upload: owner and short-lived link only, never the session token in a URL', async () => {
  const fileData = Buffer.from('homework answers').toString('base64');
  const up = await api('POST', '/api/upload', {
    token: tokenFor(PARENT, 'Parent'),
    body: { fileData, fileName: 'homework.txt', fileType: 'text/plain', purpose: 'public-media' },
  });
  assert.equal(up.status, 200, up.text);
  assert.match(up.json.url, /^\/uploads\/(priv|doc)-/, up.json.url);
  const anon = await fetch(`${base}${up.json.url}`);
  assert.equal(anon.status, 401);
  const other = await fetch(`${base}${up.json.url}`, { headers: { Authorization: `Bearer ${tokenFor(TEACHER, 'Teacher')}` } });
  assert.equal(other.status, 403);
  const owner = await fetch(`${base}${up.json.url}`, { headers: { Authorization: `Bearer ${tokenFor(PARENT, 'Parent')}` } });
  assert.equal(owner.status, 200);
  const sessionInUrl = await fetch(`${base}${up.json.url}?token=${tokenFor(PARENT, 'Parent')}`);
  assert.equal(sessionInUrl.status, 401);
  const mint = await api('POST', '/api/uploads/access', {
    token: tokenFor(PARENT, 'Parent'), body: { url: up.json.url },
  });
  assert.equal(mint.status, 200, mint.text);
  const viaLink = await fetch(`${base}${mint.json.url}`);
  assert.equal(viaLink.status, 200);
  const mintOther = await api('POST', '/api/uploads/access', {
    token: tokenFor(TEACHER, 'Teacher'), body: { url: up.json.url },
  });
  assert.equal(mintOther.status, 403);
});

test('webhook bad signature rejected; invalid public input rejected', async () => {
  const bad = await api('POST', '/api/payments/webhook', {
    body: { event: 'charge.success', data: { status: 'success', reference: 'x', amount: 100, currency: 'NGN', metadata: {} } },
    headers: { 'x-paystack-signature': 'deadbeef' },
  });
  assert.equal(bad.status, 401);
  const waitlist = await api('POST', '/api/waitlist', { body: { email: { $ne: null }, name: ['x'], role: 'Admin' } });
  assert.equal(waitlist.status, 400);
  const b2bDob = await api('POST', '/api/b2b/schools/register-bulk-students', {
    headers: { 'x-b2b-api-key': 'nope' }, body: { students: [{ name: 'Child' }] },
  });
  assert.equal(b2bDob.status, 403, 'unknown B2B key refused before anything else');
});
