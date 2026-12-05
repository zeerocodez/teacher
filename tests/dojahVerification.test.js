// Automated identity verification, Phase 1 (Dojah) — env-gated.
//
// Pins:
//  1. Adapter: Dojah's documented auth (secret AS-IS in Authorization +
//     AppId header, NOT Bearer), sandbox base URL, and the result mapping
//     for NIN lookup / NIN+selfie face match / liveness / polling —
//     including 400 → failed, 402 → a distinct PROVIDER_BALANCE error that
//     never blames the teacher, 401/429/timeout/network/malformed → error.
//  2. Endpoints: auth required, Teacher capability required, consent
//     required, NIN/image validation, feature-off responses when the
//     DOJAH_* env vars are absent, polling refresh of a pending check.
//  3. DATA DISCIPLINE: after real flows, the stored teacher record
//     contains NO raw NIN and NO selfie bytes anywhere — with a negative
//     control proving the leak assertion itself fires.
//  4. Grade signal: a 'verified' verification record satisfies the
//     Government ID criterion in teacherGrade; review/failed/absent do
//     not. Doc reminders stop asking verified teachers for a Government ID.
//  5. Public API: the verification record never reaches public callers —
//     only the derived `identityVerified` boolean. Admin list keeps it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'dojah-verification-test-secret';
process.env.DB_ENCRYPTION_KEY = 'dojah-verification-test-key';
process.env.DOJAH_APP_ID = 'test-app-id';
process.env.DOJAH_SECRET_KEY = 'test-secret-key';
process.env.DOJAH_BASE_URL = 'https://sandbox.dojah.io';
delete process.env.GEMINI_API_KEY;

// --- Programmable fake of the Dojah HTTP transport (no network) -----------
const providerCalls = [];
let providerHandler = () => { throw new Error('provider handler not set'); };
const fakeHttp = async (url, opts) => {
  providerCalls.push({ url, method: opts.method, headers: opts.headers, body: opts.body });
  return providerHandler(url, opts);
};

const dojah = await import('../server/lib/verification/dojah.js');
dojah.__setHttpForTests(fakeHttp);
const service = await import('../server/lib/verification/service.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { getTeacherGrade, hasAutomatedIdentityVerification } = await import('../src/utils/teacherGrade.js');
const { computeMissingDocItems } = await import('../server/lib/docReminders.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `dj${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const TEACHER_A = `${RUN}_teacherA`; // full happy-path flow
const TEACHER_B = `${RUN}_teacherB`; // provider-balance flow
const TEACHER_C = `${RUN}_teacherC`; // polling flow (seeded pending)
const TEACHER_D = `${RUN}_teacherD`; // approved, publicly listed
const TEACHER_E = `${RUN}_teacherE`; // Teacher account, no teacher record
const PARENT = `${RUN}_parent`;
const ADMIN = `${RUN}_admin`;

const TEST_NIN = '70123456789'; // Dojah's documented sandbox test NIN
const TEST_SELFIE = 'FAKESELFIEBASE64DATA0123456789';
const VERIFIED_NAME = 'Adaeze Okafor';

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

// Provider behaviours -------------------------------------------------------
const ninEntity = { first_name: 'Adaeze', last_name: 'Okafor', gender: 'Female', reference_id: 'DJ-NIN-1' };
const handlers = {
  ninSuccess: (url) => {
    if (url.includes('/api/v1/kyc/nin?')) return { status: 200, body: { status: true, entity: ninEntity } };
    throw new Error(`unexpected provider URL: ${url}`);
  },
  selfieSuccess: (url) => {
    if (url.includes('/api/v1/kyc/nin/verify')) {
      return { status: 200, body: { status: true, entity: { ...ninEntity, reference_id: 'DJ-SELFIE-1', selfie_verification: { match: true, confidence_value: 96 } } } };
    }
    throw new Error(`unexpected provider URL: ${url}`);
  },
  livenessSuccess: (url) => {
    if (url.includes('/api/v1/ml/liveness')) {
      return { status: 200, body: { status: true, entity: { liveness: { liveness_check: true, liveness_probability: 0.98 } } } };
    }
    throw new Error(`unexpected provider URL: ${url}`);
  },
  balance: () => ({ status: 402, body: { status: false, message: 'Insufficient balance' } }),
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, role] of [[TEACHER_A, 'Teacher'], [TEACHER_B, 'Teacher'], [TEACHER_C, 'Teacher'], [TEACHER_D, 'Teacher'], [TEACHER_E, 'Teacher'], [PARENT, 'Parent'], [ADMIN, 'Admin']]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: uid, role, status: 'active' });
  }
  await db.insert('teachers', { uid: TEACHER_A, id: TEACHER_A, name: VERIFIED_NAME, status: 'onboarding', subjects: ['Mathematics'], rate: 500000 });
  await db.insert('teachers', { uid: TEACHER_B, id: TEACHER_B, name: 'Bala Bello', status: 'onboarding', subjects: ['English'], rate: 400000 });
  await db.insert('teachers', {
    uid: TEACHER_C, id: TEACHER_C, name: 'Poll Teacher', status: 'onboarding', subjects: ['Biology'], rate: 400000,
    verification: {
      provider: 'dojah', status: 'pending', verifiedName: null, referenceId: 'DJ-POLL-1',
      consentAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      checks: { ninSelfie: { status: 'pending', referenceId: 'DJ-POLL-1', checkedAt: new Date().toISOString(), reasonCode: 'MATCH_RESULT_PENDING' } },
    },
  });
  await db.insert('teachers', {
    // Registration-complete fixture: the public pool now features only
    // approved + complete teachers, so TEACHER_D (the publicly listed
    // teacher in §5) must carry a complete application; the
    // verification record below is the fixture-specific field.
    whatsapp: '+2348000000000',
    languages: ['English'],
    location: 'Lagos, Nigeria',
    cities: ['Lagos'],
    lessonModes: ['online'],
    yearsExperience: 6,
    qualification: 'B.Ed Mathematics',
    qualificationInstitution: 'University of Lagos',
    subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
    availability: { Monday: ['10:00 AM'] },
    interviewAnswer: 'When a student joined my class she had decided mathematics was not for her. I started every lesson with one problem she could solve, then built from there. By the end of the term she was volunteering answers. That is how I teach.',
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
    uid: TEACHER_D, id: TEACHER_D, name: VERIFIED_NAME, status: 'verified', verified: true,
    bio: 'Experienced educator with a complete professional biography for parents to read.',
    subjects: ['Mathematics'], rate: 500000,
    verification: {
      provider: 'dojah', status: 'verified', verifiedName: VERIFIED_NAME, referenceId: 'DJ-SELFIE-1',
      consentAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      checks: { ninSelfie: { status: 'verified', referenceId: 'DJ-SELFIE-1', checkedAt: new Date().toISOString(), reasonCode: null, confidence: 96 } },
    },
  });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ── 1. Adapter ─────────────────────────────────────────────────────────────

test('adapter: NIN lookup sends Dojah auth (secret as-is + AppId) to the sandbox base URL', async () => {
  providerCalls.length = 0;
  providerHandler = handlers.ninSuccess;
  const result = await dojah.verifyNin(TEST_NIN);
  assert.equal(result.outcome, 'verified');
  assert.equal(result.verifiedName, VERIFIED_NAME);
  assert.equal(result.referenceId, 'DJ-NIN-1');
  assert.equal(providerCalls.length, 1);
  const call = providerCalls[0];
  assert.equal(call.url, `https://sandbox.dojah.io/api/v1/kyc/nin?nin=${TEST_NIN}`);
  assert.equal(call.headers.Authorization, 'test-secret-key'); // as-is, NOT 'Bearer …'
  assert.equal(call.headers.AppId, 'test-app-id');
});

test('adapter: NIN lookup 400 is a result about the applicant (failed / PROVIDER_REJECTED)', async () => {
  providerHandler = () => ({ status: 400, body: { status: false, message: 'Invalid NIN' } });
  const result = await dojah.verifyNin(TEST_NIN);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.reasonCode, 'PROVIDER_REJECTED');
});

test('adapter: 402 maps to a distinct PROVIDER_BALANCE error (never a teacher failure)', async () => {
  providerHandler = handlers.balance;
  const result = await dojah.verifyNin(TEST_NIN);
  assert.equal(result.outcome, 'error');
  assert.equal(result.reasonCode, 'PROVIDER_BALANCE');
});

test('adapter: 401 / 429 / 5xx map to provider errors', async () => {
  providerHandler = () => ({ status: 401, body: {} });
  assert.equal((await dojah.verifyNin(TEST_NIN)).reasonCode, 'PROVIDER_UNAUTHORIZED');
  providerHandler = () => ({ status: 429, body: {} });
  assert.equal((await dojah.verifyNin(TEST_NIN)).reasonCode, 'PROVIDER_RATE_LIMITED');
  providerHandler = () => ({ status: 503, body: {} });
  const r = await dojah.verifyNin(TEST_NIN);
  assert.equal(r.outcome, 'error');
  assert.equal(r.reasonCode, 'PROVIDER_UNAVAILABLE');
});

test('adapter: timeout and network failures map to provider errors', async () => {
  providerHandler = () => { const e = new Error('The operation was aborted'); e.name = 'AbortError'; throw e; };
  assert.equal((await dojah.verifyNin(TEST_NIN)).reasonCode, 'PROVIDER_TIMEOUT');
  providerHandler = () => { throw new Error('socket hang up'); };
  assert.equal((await dojah.verifyNin(TEST_NIN)).reasonCode, 'PROVIDER_NETWORK');
});

test('adapter: malformed success body maps to PROVIDER_MALFORMED', async () => {
  providerHandler = () => ({ status: 200, body: null });
  const result = await dojah.verifyNin(TEST_NIN);
  assert.equal(result.outcome, 'error');
  assert.equal(result.reasonCode, 'PROVIDER_MALFORMED');
});

test('adapter: NIN + selfie — match passes with confidence; borderline goes to review; clear miss fails', async () => {
  providerCalls.length = 0;
  providerHandler = handlers.selfieSuccess;
  const ok = await dojah.verifyNinWithSelfie({ nin: TEST_NIN, selfieImage: TEST_SELFIE, firstName: 'Adaeze', lastName: 'Okafor' });
  assert.equal(ok.outcome, 'verified');
  assert.equal(ok.confidence, 96);
  assert.equal(providerCalls[0].body.nin, TEST_NIN); // NIN goes to the provider…
  assert.equal(providerCalls[0].body.selfie_image, TEST_SELFIE);

  providerHandler = () => ({ status: 200, body: { entity: { ...ninEntity, selfie_verification: { match: false, confidence_value: 80 } } } });
  const borderline = await dojah.verifyNinWithSelfie({ nin: TEST_NIN, selfieImage: TEST_SELFIE });
  assert.equal(borderline.outcome, 'review');
  assert.equal(borderline.reasonCode, 'FACE_MATCH_BORDERLINE');

  providerHandler = () => ({ status: 200, body: { entity: { ...ninEntity, selfie_verification: { match: false, confidence_value: 30 } } } });
  const miss = await dojah.verifyNinWithSelfie({ nin: TEST_NIN, selfieImage: TEST_SELFIE });
  assert.equal(miss.outcome, 'failed');
  assert.equal(miss.reasonCode, 'FACE_MATCH_FAILED');
});

test('adapter: liveness — pass, borderline review, clear fail', async () => {
  providerHandler = handlers.livenessSuccess;
  const ok = await dojah.checkLiveness({ image: TEST_SELFIE });
  assert.equal(ok.outcome, 'verified');
  assert.equal(ok.confidence, 98);

  providerHandler = () => ({ status: 200, body: { entity: { liveness: { liveness_check: false, liveness_probability: 0.6 } } } });
  assert.equal((await dojah.checkLiveness({ image: TEST_SELFIE })).outcome, 'review');

  providerHandler = () => ({ status: 200, body: { entity: { liveness: { liveness_check: false, liveness_probability: 0.1 } } } });
  const fail = await dojah.checkLiveness({ image: TEST_SELFIE });
  assert.equal(fail.outcome, 'failed');
  assert.equal(fail.reasonCode, 'LIVENESS_FAILED');
});

test('adapter: polling maps provider verification_status values', async () => {
  providerHandler = () => ({ status: 200, body: { status: true, verification_status: 'Completed', entity: { first_name: 'Poll', last_name: 'Teacher' } } });
  const done = await dojah.getVerification('DJ-POLL-1');
  assert.equal(done.outcome, 'verified');
  assert.equal(done.verifiedName, 'Poll Teacher');

  providerHandler = () => ({ status: 200, body: { status: true, verification_status: 'Pending' } });
  assert.equal((await dojah.getVerification('DJ-POLL-1')).outcome, 'pending');

  providerHandler = () => ({ status: 200, body: { status: true, verification_status: 'Abandoned' } });
  const abandoned = await dojah.getVerification('DJ-POLL-1');
  assert.equal(abandoned.outcome, 'failed');
  assert.equal(abandoned.reasonCode, 'PROVIDER_VERIFICATION_ABANDONED');
});

// ── Service: status derivation ─────────────────────────────────────────────

test('service: overall status derivation (combos, partial pass, liveness-fail guard)', () => {
  const v = (checks) => ({ ...service.emptyVerification(), checks });

  assert.equal(service.deriveOverallStatus(v({ ninSelfie: { status: 'verified' } })), 'verified');
  assert.equal(service.deriveOverallStatus(v({ nin: { status: 'verified' }, liveness: { status: 'verified' } })), 'verified');
  assert.equal(service.deriveOverallStatus(v({ nin: { status: 'verified' } })), 'pending'); // partial pass
  assert.equal(service.deriveOverallStatus(v({ ninSelfie: { status: 'pending' } })), 'pending');
  assert.equal(service.deriveOverallStatus(v({ ninSelfie: { status: 'review' } })), 'review');
  assert.equal(service.deriveOverallStatus(v({ ninSelfie: { status: 'failed' } })), 'failed');
  // A failed liveness blocks an automatic pass even with a face-match pass.
  assert.equal(service.deriveOverallStatus(v({ ninSelfie: { status: 'verified' }, liveness: { status: 'failed' } })), 'review');
  assert.equal(service.deriveOverallStatus(v({ liveness: { status: 'failed' } })), 'failed');
  assert.equal(service.deriveOverallStatus(v({ nin: { status: 'error' } })), 'none');
  assert.equal(service.deriveOverallStatus(null), 'none');

  assert.equal(service.isVerificationException(v({ ninSelfie: { status: 'review' } })), true);
  assert.equal(service.isVerificationException(v({ nin: { status: 'verified' }, liveness: { status: 'failed' } })), true);
  assert.equal(service.isVerificationException(v({ ninSelfie: { status: 'verified' } })), false);
  assert.equal(service.isVerificationException(null), false);
});

// ── 2. Endpoints ───────────────────────────────────────────────────────────

test('endpoints: status requires auth and the Teacher capability', async () => {
  assert.equal((await api('GET', '/api/verification/status')).status, 401);
  assert.equal((await api('GET', '/api/verification/status', { token: tokenFor(PARENT, 'Parent') })).status, 403);
  const ok = await api('GET', '/api/verification/status', { token: tokenFor(TEACHER_A, 'Teacher') });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.enabled, true);
});

test('endpoints: POSTs require consent and a well-formed NIN', async () => {
  const noConsent = await api('POST', '/api/verification/nin', { token: tokenFor(TEACHER_A, 'Teacher'), body: { nin: TEST_NIN } });
  assert.equal(noConsent.status, 400);
  assert.match(noConsent.json.error, /consent/i);

  const badNin = await api('POST', '/api/verification/nin', { token: tokenFor(TEACHER_A, 'Teacher'), body: { nin: '12345', consent: true } });
  assert.equal(badNin.status, 400);

  const noRecord = await api('POST', '/api/verification/nin', { token: tokenFor(TEACHER_E, 'Teacher'), body: { nin: TEST_NIN, consent: true } });
  assert.equal(noRecord.status, 404);
});

test('endpoints: full flow — NIN, then selfie match, then liveness → verified, persisted', async () => {
  providerHandler = handlers.ninSuccess;
  const ninRes = await api('POST', '/api/verification/nin', { token: tokenFor(TEACHER_A, 'Teacher'), body: { nin: TEST_NIN, consent: true } });
  assert.equal(ninRes.status, 200);
  assert.equal(ninRes.json.verification.checks.nin.status, 'verified');
  assert.equal(ninRes.json.verification.verifiedName, VERIFIED_NAME);
  assert.equal(ninRes.json.verification.status, 'pending'); // partial pass — selfie steps remain
  assert.ok(ninRes.json.verification.consentAt);

  providerHandler = handlers.selfieSuccess;
  const selfieRes = await api('POST', '/api/verification/nin-selfie', { token: tokenFor(TEACHER_A, 'Teacher'), body: { nin: TEST_NIN, selfieImage: TEST_SELFIE, consent: true } });
  assert.equal(selfieRes.status, 200);
  assert.equal(selfieRes.json.verification.checks.ninSelfie.status, 'verified');
  assert.equal(selfieRes.json.verification.status, 'verified');

  providerHandler = handlers.livenessSuccess;
  const liveRes = await api('POST', '/api/verification/liveness', { token: tokenFor(TEACHER_A, 'Teacher'), body: { image: TEST_SELFIE, consent: true } });
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.json.verification.checks.liveness.status, 'verified');
  assert.equal(liveRes.json.verification.status, 'verified');

  const stored = db.findOne('teachers', t => t.uid === TEACHER_A);
  assert.equal(stored.verification.status, 'verified');
  assert.equal(stored.verification.referenceId, 'DJ-SELFIE-1');
});

test('endpoints: provider 402 → 503 with PROVIDER_BALANCE, check recorded as error, teacher NOT failed', async () => {
  providerHandler = handlers.balance;
  const res = await api('POST', '/api/verification/nin', { token: tokenFor(TEACHER_B, 'Teacher'), body: { nin: TEST_NIN, consent: true } });
  assert.equal(res.status, 503);
  assert.equal(res.json.code, 'PROVIDER_BALANCE');
  assert.match(res.json.error, /not a problem with your details/i);
  const stored = db.findOne('teachers', t => t.uid === TEACHER_B);
  assert.equal(stored.verification.checks.nin.status, 'error');
  assert.equal(stored.verification.checks.nin.reasonCode, 'PROVIDER_BALANCE');
  assert.notEqual(stored.verification.status, 'failed');
});

test('endpoints: status polling settles a pending check from the provider', async () => {
  providerHandler = (url) => {
    if (url.includes('/api/v1/kyc/verification')) {
      return { status: 200, body: { status: true, verification_status: 'Completed', entity: { first_name: 'Poll', last_name: 'Teacher' } } };
    }
    throw new Error(`unexpected provider URL: ${url}`);
  };
  const res = await api('GET', '/api/verification/status', { token: tokenFor(TEACHER_C, 'Teacher') });
  assert.equal(res.status, 200);
  assert.equal(res.json.verification.checks.ninSelfie.status, 'verified');
  assert.equal(res.json.verification.status, 'verified');
  const stored = db.findOne('teachers', t => t.uid === TEACHER_C);
  assert.equal(stored.verification.status, 'verified');
});

test('endpoints: feature-off — no DOJAH_* env means clean off responses', async () => {
  const savedApp = process.env.DOJAH_APP_ID;
  const savedSecret = process.env.DOJAH_SECRET_KEY;
  delete process.env.DOJAH_APP_ID;
  delete process.env.DOJAH_SECRET_KEY;
  try {
    const status = await api('GET', '/api/verification/status', { token: tokenFor(TEACHER_A, 'Teacher') });
    assert.equal(status.status, 200);
    assert.deepEqual(status.json, { enabled: false });
    const post = await api('POST', '/api/verification/nin', { token: tokenFor(TEACHER_A, 'Teacher'), body: { nin: TEST_NIN, consent: true } });
    assert.equal(post.status, 503);
    assert.equal(post.json.enabled, false);
  } finally {
    process.env.DOJAH_APP_ID = savedApp;
    process.env.DOJAH_SECRET_KEY = savedSecret;
  }
});

// ── 3. Data discipline ─────────────────────────────────────────────────────

function assertNoRawIdentifiers(serialized, secrets) {
  for (const s of secrets) {
    if (serialized.includes(s)) throw new Error('raw identifier leaked into stored data');
  }
}

test('data discipline: stored verification holds no raw NIN and no selfie bytes', () => {
  const stored = db.findOne('teachers', t => t.uid === TEACHER_A);
  assert.ok(stored.verification, 'verification record exists after the flow');
  assertNoRawIdentifiers(JSON.stringify(stored.verification), [TEST_NIN, TEST_SELFIE]);
  assertNoRawIdentifiers(JSON.stringify(stored), [TEST_SELFIE]);
  // The record's shape is exactly the documented one — no stray fields.
  assert.deepEqual(
    Object.keys(stored.verification).sort(),
    ['checks', 'consentAt', 'provider', 'referenceId', 'status', 'updatedAt', 'verifiedName'],
  );
});

test('data discipline: negative control — the leak assertion fires on a doctored record', () => {
  const doctored = JSON.stringify({ checks: { nin: { status: 'verified', note: TEST_NIN } } });
  assert.throws(() => assertNoRawIdentifiers(doctored, [TEST_NIN, TEST_SELFIE]), /leaked/);
  const doctoredSelfie = JSON.stringify({ checks: { liveness: { status: 'verified', image: TEST_SELFIE } } });
  assert.throws(() => assertNoRawIdentifiers(doctoredSelfie, [TEST_NIN, TEST_SELFIE]), /leaked/);
});

// ── 4. Grade signal + doc reminders ────────────────────────────────────────

test('grade: Dojah record is a retained fact, not a grade criterion', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const base = { name: 'Criterion Teacher', status: 'onboarding', subjects: ['Mathematics'], rate: 500000, bio: 'x'.repeat(40) };
  const identityOf = (t) => getTeacherGrade(t).criteria.find(c => c.key === 'identity');

  assert.equal(hasAutomatedIdentityVerification({ verification: { status: 'verified' } }), true);
  assert.equal(hasAutomatedIdentityVerification({ verification: { status: 'review' } }), false);
  assert.equal(hasAutomatedIdentityVerification({}), false);

  // There is no identity / Government ID criterion in the new model,
  // for any Dojah status — and no document path either.
  for (const t of [
    { ...base, verification: { provider: 'dojah', status: 'verified' } },
    { ...base, verification: { provider: 'dojah', status: 'review' } },
    { ...base, verification: { provider: 'dojah', status: 'failed' } },
    { ...base, verification: { provider: 'dojah', status: 'pending' } },
    { ...base },
    { ...base, govIdUrl: 'https://files.example.com/id.pdf' },
  ]) {
    assert.equal(identityOf(t), undefined);
    assert.deepEqual(getTeacherGrade(t).criteria.map(c => c.key), ['application', 'academy']);
    // A Dojah record (or an ID document) alone earns no grade.
    assert.equal(getTeacherGrade(t).grade, null);
  }
});

test('doc reminders: a complete teacher is asked for nothing, whatever the Dojah record', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // Reminders now list unmet APPLICATION stages, not documents.
  const complete = {
    whatsapp: '+2348000000000',
    languages: ['English'],
    location: 'Lagos, Nigeria',
    cities: ['Lagos'],
    lessonModes: ['online'],
    yearsExperience: 6,
    qualification: 'B.Ed Mathematics',
    qualificationInstitution: 'University of Lagos',
    subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
    availability: { Monday: ['10:00 AM'] },
    interviewAnswer: 'When a student joined my class she had decided mathematics was not for her. I started every lesson with one problem she could solve, then built from there. By the end of the term she was volunteering answers.',
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
    name: 'Full Teacher', bio: 'Experienced educator with a complete professional biography.',
    subjects: ['Mathematics'], rate: 500000, linkedin: 'https://linkedin.com/in/fullteacher',
    avatar: 'https://cdn.example.com/photo.jpg', videoUrl: 'https://cdn.example.com/intro.mp4',
    degreeUrl: 'https://cdn.example.com/degree.pdf', cvUrl: 'https://cdn.example.com/cv.pdf',
  };
  assert.deepEqual(computeMissingDocItems({ ...complete, verification: { status: 'verified' } }), []);
  assert.deepEqual(computeMissingDocItems({ ...complete, verification: { status: 'failed' } }), []);
  assert.deepEqual(computeMissingDocItems({ ...complete }), []);
  // An incomplete teacher is asked for the outstanding stage, never
  // for a Government ID.
  const missing = computeMissingDocItems({ ...complete, interviewAnswer: '' });
  assert.ok(missing.some(item => item.startsWith('Interview answer')), `expected the interview stage to be listed, got: ${JSON.stringify(missing)}`);
  assert.ok(!missing.some(item => /Government ID/.test(item)), 'reminders must not ask for documents');
});

// ── 5. Public / admin visibility ───────────────────────────────────────────

test('public API: verification record is stripped; only identityVerified shows', async () => {
  const res = await api('GET', `/api/teachers/${TEACHER_D}`);
  assert.equal(res.status, 200);
  assert.equal(res.json.identityVerified, true);
  assert.ok(!('verification' in res.json), 'verification object must not reach public callers');
  assert.ok(!res.text.includes('DJ-SELFIE-1'), 'provider reference must not leak publicly');
});

test('admin API: the applications list keeps the verification record for the vetting view', async () => {
  const res = await api('GET', '/api/admin/teachers', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(res.status, 200);
  const row = res.json.find(t => (t.uid || t.id) === TEACHER_D);
  assert.ok(row, 'teacher row present');
  assert.equal(row.verification.status, 'verified');
  assert.equal(row.verification.referenceId, 'DJ-SELFIE-1');
});
