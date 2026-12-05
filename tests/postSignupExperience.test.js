// Post-sign-up experience — Emmanuel's two directions of 1 Dec 2026:
//
// Part A (stale-session chunk recovery): Emmanuel hit the error boundary
// live on production — "Failed to fetch dynamically imported module:
// …/TeacherDashboard-*.js" — because his browser session predated that
// morning's deploys. The fix detects exactly that failure class and
// reloads ONCE (guarded by a session timestamp); anything else keeps
// the existing error-boundary behaviour.
//
// Part B (sign-up lands on the dashboard): "once a teacher signs up,
// they should be redirected to their dashboard". The old gate forced
// every teacher auth success into the full-page onboarding wizard (the
// auth user object never carries subjects, so the no-subjects condition
// always fired) and a background status fetch could also force it.
// Now sign-up AND login land on the dashboard, and onboarding — still
// where documents + intro video are completed — is reached from the
// dashboard's "Complete Your Application" entry while the application
// is incomplete.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const {
  isChunkLoadError,
  createChunkRecovery,
  CHUNK_RELOAD_WINDOW_MS,
  CHUNK_RELOAD_STORAGE_KEY,
} = await import('../src/utils/chunkRecovery.js');
const { teacherApplicationGaps, isTeacherApplicationIncomplete } = await import('../src/utils/applicationCompleteness.js');

// ── Part A: detection ──────────────────────────────────────────────────────

test('A: chunk detection matches the real stale-chunk messages', () => {
  // The exact error Emmanuel saw on production (TeacherDashboard chunk).
  assert.equal(
    isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://eduvistar.com/assets/TeacherDashboard-DaTcMmcv.js')),
    true
  );
  assert.equal(isChunkLoadError(new Error('Failed to load dynamically imported module')), true);
  assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true); // Safari
  assert.equal(isChunkLoadError(new Error('Loading chunk 1234 failed.')), true);
  const named = new Error('whatever');
  named.name = 'ChunkLoadError';
  assert.equal(isChunkLoadError(named), true);
});

test('A: chunk detection matches the lazy-boundary default-export TypeError (4 Dec 2026 live crash)', () => {
  // The exact error from Emmanuel's phone (11:54 and again 17:25, 4 Dec
  // 2026). Root cause found the same day: NOT a stale bundle — when a
  // lazy chunk's fetch failed, Vite's preload helper let this app's own
  // 'vite:preloadError' listener preventDefault the failure, which
  // RESOLVED the import to undefined; React.lazy stored the undefined as
  // the loaded module and threw reading `.default`. The listener no
  // longer preventDefaults and lazyWithRecovery converts an undefined
  // resolution into a chunk error, but sessions still running the
  // pre-fix build manufacture this signature — it must keep classifying
  // as a chunk failure so those sessions get the one-reload recovery.
  assert.equal(
    isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'default')")),
    true
  );
  // Older Chrome wording for the same failure.
  assert.equal(
    isChunkLoadError(new TypeError("Cannot read property 'default' of undefined")),
    true
  );
  // …but other undefined-property reads are app bugs, not chunk failures:
  // they keep the error-boundary behaviour (already pinned above for
  // 'map'; 'length' pinned here as a second witness).
  assert.equal(
    isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'length')")),
    false
  );
});

test('A: chunk detection does NOT match generic errors', () => {
  assert.equal(isChunkLoadError(new Error('Failed to fetch')), false);
  assert.equal(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')")), false);
  assert.equal(isChunkLoadError(new Error('Request failed with status code 500')), false);
  assert.equal(isChunkLoadError(new Error('Rendered fewer hooks than expected')), false);
  assert.equal(isChunkLoadError(null), false);
  assert.equal(isChunkLoadError(undefined), false);
  assert.equal(isChunkLoadError({}), false);
});

// ── Part A: the guarded one-reload decision ────────────────────────────────

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    map,
  };
}

const CHUNK_ERR = () => new TypeError('Failed to fetch dynamically imported module: https://eduvistar.com/assets/TeacherDashboard-AbCdEfGh.js');

test('A: first chunk failure reloads once; a repeat inside the window is refused', () => {
  const storage = fakeStorage();
  let now = 1_000_000;
  let reloads = 0;
  const recovery = createChunkRecovery({ storage, now: () => now, reload: () => { reloads += 1; } });

  assert.equal(recovery.tryRecover(CHUNK_ERR()), true);
  assert.equal(reloads, 1);
  assert.equal(storage.map.get(CHUNK_RELOAD_STORAGE_KEY), String(1_000_000));

  // The chunk fails again right after the reload (genuinely broken
  // build): the guard refuses, so the error boundary gets it — no loop.
  now += 5_000;
  assert.equal(recovery.tryRecover(CHUNK_ERR()), false);
  assert.equal(reloads, 1);

  // A fresh recovery instance over the same session storage (i.e. the
  // app as reloaded) is still inside the guard window.
  const afterReload = createChunkRecovery({ storage, now: () => now, reload: () => { reloads += 1; } });
  assert.equal(afterReload.tryRecover(CHUNK_ERR()), false);
  assert.equal(reloads, 1);

  // Once the window has passed, a new stale-chunk failure may recover.
  now += CHUNK_RELOAD_WINDOW_MS + 1;
  assert.equal(afterReload.tryRecover(CHUNK_ERR()), true);
  assert.equal(reloads, 2);
});

test('A: the default-export TypeError gets ONE guarded reload, then the guard refuses', () => {
  const storage = fakeStorage();
  let now = 5_000_000;
  let reloads = 0;
  const recovery = createChunkRecovery({ storage, now: () => now, reload: () => { reloads += 1; } });
  const lazyErr = () => new TypeError("Cannot read properties of undefined (reading 'default')");

  assert.equal(recovery.tryRecover(lazyErr()), true);
  assert.equal(reloads, 1);

  // Still failing after the reload (genuinely broken build): no loop —
  // the error boundary's panel takes it from here.
  now += 5_000;
  assert.equal(recovery.tryRecover(lazyErr()), false);
  assert.equal(reloads, 1);
});

test('A: non-chunk errors never reload and never consume the guard', () => {
  const storage = fakeStorage();
  let reloads = 0;
  const recovery = createChunkRecovery({ storage, now: () => 42_000, reload: () => { reloads += 1; } });

  assert.equal(recovery.tryRecover(new Error('Something else broke')), false);
  assert.equal(reloads, 0);
  assert.equal(storage.map.has(CHUNK_RELOAD_STORAGE_KEY), false);

  // …and the one allowed reload is still available for a real chunk error.
  assert.equal(recovery.tryRecover(CHUNK_ERR()), true);
  assert.equal(reloads, 1);
});

// ── Part A: wiring pins ────────────────────────────────────────────────────

test('A: every lazy site in App.jsx goes through lazyWithRecovery', () => {
  const app = readSrc('src/App.jsx');
  const wrapped = app.match(/lazyWithRecovery\(\(\) => import\(/g) || [];
  // 14: the italki-pattern homepage redesign (4 Dec 2026) removed the
  // TutorShowcase and Academy lazy sites with their homepage sections
  // and added the HomeTutorGrid lazy site for the homepage tutor grid.
  // (Was 15 after the homepage scale redesign added TutorShowcase;
  // 14 before that, when de-duplication removed the Marketplace lazy
  // site from App.jsx; Marketplace is still imported directly by
  // ParentDashboard.)
  assert.equal(wrapped.length, 14);
  assert.equal(/=\s*lazy\(\(\) => import\(/.test(app), false);
});

test('A: the preloadError listener is installed and the boundary tries recovery first', () => {
  assert.match(readSrc('src/main.jsx'), /installChunkRecovery\(\)/);
  const boundary = readSrc('src/components/ErrorBoundary.jsx');
  assert.match(boundary, /tryRecoverFromChunkError\(error\)/);
});

// ── Part A2: the undefined-resolution root cause (4 Dec 2026, 17:25) ─────
// Emmanuel's phone crashed on a PLAIN homepage load in the then-current
// bundle: the carrier aborted the HomeTutorGrid chunk fetch, Vite's
// preload helper dispatched 'vite:preloadError', this app's listener
// preventDefault()ed it (Vite then RESOLVES the import to undefined),
// React.lazy stored undefined as the module and threw
// "Cannot read properties of undefined (reading 'default')" — and the
// boundary's recovery was refused because the listener had already spent
// the one guarded reload. The pins below lock the two-part fix: the
// listener never preventDefaults, and lazyWithRecovery treats an
// undefined/null resolution as the chunk failure it really is. Fresh
// module imports (query-string cache-busts) give each test its own
// default recovery instance, so the one-reload guard starts clean.

const flushAsync = async () => {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
};

// One React.lazy read pass, in Suspense terms: { kind: 'value' } when the
// module's default export comes back, { kind: 'throw' } with the thrown
// thenable (still loading / recovering) or error (failed) otherwise.
function driveLazy(component) {
  try {
    return { kind: 'value', value: component._init(component._payload) };
  } catch (thrown) {
    return { kind: 'throw', value: thrown };
  }
}

test('A2: chunkRecovery never calls preventDefault (source pin for the root cause)', () => {
  assert.equal(/\.preventDefault\s*\(/.test(readSrc('src/utils/chunkRecovery.js')), false);
});

test('A2: the preloadError listener starts recovery but leaves the event unprevented', async () => {
  const fresh = await import('../src/utils/chunkRecovery.js?case=listener');
  let handler = null;
  const fakeWin = {
    addEventListener: (name, fn) => { if (name === 'vite:preloadError') handler = fn; },
  };
  assert.equal(fresh.installChunkRecovery(fakeWin), true);
  assert.equal(typeof handler, 'function');

  let preventDefaultCalls = 0;
  const event = {
    payload: CHUNK_ERR(),
    defaultPrevented: false,
    preventDefault() { preventDefaultCalls += 1; this.defaultPrevented = true; },
  };
  handler(event);

  // Vite resolves the import to undefined when the event is prevented —
  // the listener must let the real chunk error throw instead.
  assert.equal(preventDefaultCalls, 0);
  assert.equal(event.defaultPrevented, false);
  // …while still doing its recovery job: the listener consumed the one
  // guarded reload (a no-op navigation in Node, but the guard stamped),
  // so a second recovery attempt inside the window is refused.
  assert.equal(fresh.tryRecoverFromChunkError(CHUNK_ERR()), false);
});

test('A2: a lazy import resolving to undefined suspends under recovery — never the default TypeError', async () => {
  const fresh = await import('../src/utils/chunkRecovery.js?case=lazy-undefined-recover');
  const Comp = fresh.lazyWithRecovery(() => Promise.resolve(undefined));

  const first = driveLazy(Comp);
  assert.equal(first.kind, 'throw');
  assert.equal(typeof first.value?.then, 'function'); // pending promise, per Suspense protocol

  await flushAsync();
  const second = driveLazy(Comp);
  // The recovery reload was triggered and the payload left pending
  // (never-settling promise): still suspending — NOT a resolved
  // component, and NOT the manufactured 'default' TypeError that
  // stranded the user on the error panel.
  assert.equal(second.kind, 'throw');
  assert.equal(typeof second.value?.then, 'function');
  assert.doesNotMatch(String(second.value?.message || ''), /reading 'default'/);
});

test('A2: a lazy import resolving to undefined surfaces a classified chunk error once the guard is spent', async () => {
  const fresh = await import('../src/utils/chunkRecovery.js?case=lazy-undefined-spent');
  // Spend the one guarded reload up front (e.g. the reload already
  // happened and the carrier aborted the chunk again).
  assert.equal(fresh.tryRecoverFromChunkError(CHUNK_ERR()), true);

  const Comp = fresh.lazyWithRecovery(() => Promise.resolve(undefined));
  driveLazy(Comp);
  await flushAsync();
  const settled = driveLazy(Comp);
  assert.equal(settled.kind, 'throw');
  assert.ok(settled.value instanceof Error);
  assert.match(settled.value.message, /Failed to fetch dynamically imported module/);
  assert.equal(isChunkLoadError(settled.value), true);
  assert.doesNotMatch(settled.value.message, /reading 'default'/);
});

test('A2: a lazy import resolving to a real module still returns its default export', async () => {
  const fresh = await import('../src/utils/chunkRecovery.js?case=lazy-ok');
  const Real = () => null;
  const Comp = fresh.lazyWithRecovery(() => Promise.resolve({ default: Real }));
  driveLazy(Comp);
  await flushAsync();
  const settled = driveLazy(Comp);
  assert.equal(settled.kind, 'value');
  assert.equal(settled.value, Real);
});

// ── Part B: application completeness (the dashboard entry condition) ──────

const COMPLETE = {
  subjects: ['Mathematics'],
  bio: 'I have taught WAEC mathematics for a decade and love it.',
  govIdUrl: 'https://blob.example/gov-id.pdf',
  degreeUrl: 'https://blob.example/degree.pdf',
  cvUrl: 'https://blob.example/cv.pdf',
  videoUrl: 'https://res.cloudinary.com/example/video.mp4',
};

test('B: a fresh register-shaped record is missing everything onboarding collects', () => {
  const fresh = { subjects: [], bio: '', govIdUrl: '', degreeUrl: '', cvUrl: '', videoUrl: '' };
  assert.deepEqual(teacherApplicationGaps(fresh), [
    'Subjects',
    'Bio',
    'Government ID',
    'Degree / qualification',
    'CV',
    'Intro video',
  ]);
  assert.equal(isTeacherApplicationIncomplete(fresh), true);
  assert.equal(isTeacherApplicationIncomplete(null), true);
});

test('B: a complete application has no gaps; partial records name only what is missing', () => {
  assert.deepEqual(teacherApplicationGaps(COMPLETE), []);
  assert.equal(isTeacherApplicationIncomplete(COMPLETE), false);

  assert.deepEqual(teacherApplicationGaps({ ...COMPLETE, videoUrl: '' }), ['Intro video']);
  // A blob: video URL is dead outside the uploader's browser — not provided.
  assert.deepEqual(teacherApplicationGaps({ ...COMPLETE, videoUrl: 'blob:https://eduvistar.com/abc' }), ['Intro video']);
  assert.deepEqual(teacherApplicationGaps({ ...COMPLETE, subjects: [] }), ['Subjects']);
});

// ── Part B: routing pins ───────────────────────────────────────────────────

test('B: auth success no longer force-routes teachers into onboarding', () => {
  const app = readSrc('src/App.jsx');
  // The two old forcing conditions are gone: the auth-success heuristic
  // (user object status / no-subjects) and the background status fetch.
  assert.equal(app.includes("cleanUser.status === 'onboarding'"), false);
  assert.equal(app.includes("data.status === 'onboarding'"), false);
  // Teachers land on the dashboard with the onboarding flag cleared.
  // (Re-pinned 4 Dec 2026: the dashboard landing moved out of the Teacher
  // branch when Emmanuel's login rule was generalised to EVERY role —
  // the flag is still cleared in the branch and the unconditional
  // setCurrentView('dashboard') now follows it in handleAuthSuccess.
  // Behaviour unchanged for teachers; see loginLandsOnDashboard.test.js.)
  assert.match(app, /cleanUser\.role === 'Teacher'\) \{\s*\n\s*\/\/ Emmanuel's rule \(1 Dec 2026\)[\s\S]*?setIsTutorOnboarding\(false\);/);
  assert.match(app, /\/\/ Emmanuel's rule \(4 Dec 2026\): after ANY successful login or\s*\n\s*\/\/ registration[\s\S]*?setCurrentView\('dashboard'\);\s*\n\s*\};/);
});

test('B: onboarding stays deliberately reachable, including from the dashboard', () => {
  const app = readSrc('src/App.jsx');
  // The wizard still renders and deliberate entries still open it
  // (Become a Tutor, the header buttons, and the new dashboard entry).
  assert.match(app, /<TeacherOnboarding/);
  assert.ok((app.match(/setIsTutorOnboarding\(true\)/g) || []).length >= 3);
  assert.match(app, /onCompleteApplication=\{\(\) => setIsTutorOnboarding\(true\)\}/);

  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(dash, /Complete Your Application/);
  assert.match(dash, /teacherApplicationGaps\(teacherProfile\)/);
  assert.match(dash, /applicationGaps\.length > 0/);
});

test('B: sign-up copy promises the dashboard, not an immediate onboarding screen', () => {
  const auth = readSrc('src/components/AuthModal.jsx');
  assert.match(auth, /you will land on your teacher dashboard/);
  assert.equal(auth.includes('Next, after your account is created:'), false);
});

// ── Part C: approval is the single key to the dashboard ────────────────────
// Emmanuel (1 Dec 2026): "once a teacher is approved, grant them access
// to all items on their dashboard." Investigation (see
// POST_SIGNUP_REPORT.md) found approval was ALREADY the only key: every
// dashboard tab renders unconditionally, every dashboard action endpoint
// is gated by role + ownership only, the dashboard data endpoint returns
// the full payload at any status, and admin approval writes BOTH fields
// the readers use (status:'verified' + verified:true). These tests boot
// the real server and pin that behaviour so a future change cannot
// quietly re-lock an approved teacher — or widen a pending one.

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
// Part C exercises the pre-existing academy enrolment flow, which is an
// active-mode flow since the PR #39 launch gate — same declared harness
// change launchBlockers.test.js carries. This file's branch predated the
// gate, so the header was missing and test C failed ACADEMY_INACTIVE on
// main. Harness only: no test logic changes.
process.env.ACADEMY_ACTIVE = 'true';
process.env.JWT_SECRET = ['post-signup', 'experience', 'test', 'key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'post-signup-experience-test-key';

const jwt = (await import('jsonwebtoken')).default;
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const C_SECRET = process.env.JWT_SECRET;
const C_RUN = `psc${Date.now().toString(36)}`;
const cToken = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, C_SECRET, { expiresIn: '1h' });

let cServer;
let cBase;
const cApi = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${cBase}${url}`, {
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

const C_ADMIN = `${C_RUN}_admin`;
const C_PARENT = `${C_RUN}_parent`;
const C_PENDING = `${C_RUN}_pending`;
const C_APPROVED = `${C_RUN}_approved`;
const C_DECISION = `${C_RUN}_decision`;
const C_RATE = 500000;
const C_BIO = 'I teach mathematics and physics to WAEC candidates.';

async function seedTeacher(uid, name, status, verified) {
  await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active' });
  // Completed application in every other respect (5 Dec 2026 verification
  // redesign): the public profile route now also requires a complete
  // application, so the fixtures carry every application field — the
  // approval fields under test (status + verified) stay exactly as the
  // caller sets them, so pending still reads 404 and approved reads 200
  // purely on the admin decision.
  await db.insert('teachers', {
    uid, name, status, verified, rate: C_RATE, yearsExperience: 7,
    subjects: ['Mathematics'], curricula: ['WAEC'], bio: C_BIO, languages: ['English'],
    whatsapp: '08030001122',
    location: 'Lagos, Nigeria',
    cities: ['Lagos'],
    lessonModes: ['online'],
    avatar: 'https://res.cloudinary.com/eduvistar/image/upload/teacher-photo.jpg',
    photoStandardMet: true,
    qualification: 'B.Ed Mathematics',
    qualificationInstitution: 'University of Lagos',
    subjectQualifications: { Mathematics: 'Degree and classroom experience teaching Mathematics' },
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'When I was in secondary school a teacher stayed after class to help me understand mathematics using examples from everyday life, and that patience changed how I saw learning. I have carried that lesson into my own tutoring: when a student loses interest, I connect the topic to their world, break it into small wins, and build confidence step by step until curiosity returns.',
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  await db.insert('wallets', { uid, balance: 100000, escrow: 0 });
}

before(async () => {
  await serverModule.ensureDb();
  cServer = app.listen(0);
  await new Promise((r) => cServer.once('listening', r));
  cBase = `http://127.0.0.1:${cServer.address().port}`;

  await db.insert('users', { uid: C_ADMIN, email: `${C_ADMIN}@test.local`, displayName: 'Acting Admin', role: 'Admin', status: 'active' });
  await db.insert('users', { uid: C_PARENT, email: `${C_PARENT}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: C_PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: C_PARENT, balance: 10000000, escrow: 0 });

  await seedTeacher(C_PENDING, 'Pending Teacher', 'pending_approval', false);
  await seedTeacher(C_APPROVED, 'Approved Teacher', 'verified', true);
  await seedTeacher(C_DECISION, 'Decision Teacher', 'pending_approval', false);
});

after(async () => {
  if (cServer) await new Promise((r) => cServer.close(r));
});

test('C: admin approval writes BOTH fields every reader uses (status + verified)', async () => {
  // While pending, the public profile route refuses (F-04 gate).
  const beforePublic = await cApi('GET', `/api/teachers/${C_DECISION}`);
  assert.equal(beforePublic.status, 404);

  const decision = await cApi('POST', '/api/admin/applications/respond', {
    token: cToken(C_ADMIN, 'Admin'),
    body: { teacherUid: C_DECISION, action: 'ApproveGradeB' },
  });
  assert.equal(decision.status, 200, decision.text);

  const record = db.findOne('teachers', (t) => t.uid === C_DECISION);
  assert.equal(record.status, 'verified', 'approval sets the status the server-side gate reads');
  assert.equal(record.verified, true, 'approval sets the flag the dashboard reads');

  const afterPublic = await cApi('GET', `/api/teachers/${C_DECISION}`);
  assert.equal(afterPublic.status, 200, 'the newly approved teacher is publicly readable');
});

test('C: dashboard data and actions behave identically for pending and approved teachers', async () => {
  for (const [uid, expectedStatus] of [[C_PENDING, 'pending_approval'], [C_APPROVED, 'verified']]) {
    const token = cToken(uid, 'Teacher');

    // Dashboard data: full payload at either status.
    const dash = await cApi('GET', `/api/teachers/dashboard/${uid}`, { token });
    assert.equal(dash.status, 200, `dashboard data for ${expectedStatus}: ${dash.text}`);
    assert.equal(dash.json.teacher.status, expectedStatus);
    assert.ok(Array.isArray(dash.json.sessions));
    assert.equal(typeof dash.json.walletBalance, 'number');

    // Edit Profile & Subjects save.
    const save = await cApi('POST', '/api/teachers/profile', {
      token,
      body: { uid, name: dash.json.teacher.name, bio: C_BIO, subjects: ['Mathematics', 'Physics'] },
    });
    assert.equal(save.status, 200, `profile save for ${expectedStatus}: ${save.text}`);

    // Earnings & Payouts: request a payout from a funded wallet.
    // Since Build 4 (3 Dec 2026) a teacher payout requires the
    // Paystack-verified bank account on file, so it is seeded directly
    // here as setup — the same treatment the enrolled state gets below;
    // the verification flow itself is covered end to end in
    // tests/teacherBankAccount.test.js. The parity point of this test
    // stands: pending and approved teachers are treated identically.
    const payoutTeacher = db.findOne('teachers', t => t.uid === uid);
    await db.update('teachers', payoutTeacher.id, {
      bankDetails: { accountNumber: '0123456789', accountName: 'Seeded Teacher', bankCode: '058', bankName: 'Guaranty Trust Bank (GTBank)', verifiedAt: new Date().toISOString() },
    });
    const payout = await cApi('POST', '/api/payout/request', { token, body: { amount: 10000, payoutMethod: 'Paystack Bank Account' } });
    assert.equal(payout.status, 200, `payout request for ${expectedStatus}: ${payout.text}`);
    assert.equal(payout.json.success, true);

    // AI Academy: status, enrolment and module content — enrolment is
    // the only key, and it is open at either approval status.
    // Since 2 Dec 2026 enrolment is a verified ₦50,000 payment (the
    // legacy mock enroll endpoint was deleted; the payment flow is
    // covered end to end in tests/academyPayment.test.js). This test
    // exercises the post-signup LEARNING surface, so the enrolled
    // state is seeded directly as setup.
    const academyStatus = await cApi('GET', `/api/academy/status/${uid}`, { token });
    assert.equal(academyStatus.status, 200, `academy status for ${expectedStatus}`);
    const teacherRecord = db.findOne('teachers', t => t.uid === uid);
    await db.update('teachers', teacherRecord.id, { academyEnrolled: true, academyEnrolledAt: new Date().toISOString() });
    const modules = await cApi('GET', '/api/academy/modules', { token });
    assert.equal(modules.status, 200, `academy modules for ${expectedStatus}`);

    // Overview & Bookings: respond to a booking request on an own session.
    const session = await db.insert('sessions', {
      teacherId: uid, teacherName: dash.json.teacher.name, parentId: C_PARENT,
      studentName: 'Kid', cost: C_RATE, status: 'Pending Confirmation',
      slot: { day: 'Monday', dateString: '2026-03-02', time: '9:00 AM' },
    });
    const respond = await cApi('POST', '/api/sessions/respond', { token, body: { sessionId: session.id, action: 'Confirm' } });
    assert.equal(respond.status, 200, `booking respond for ${expectedStatus}: ${respond.text}`);
    assert.equal(db.findOne('sessions', (s) => s.id === session.id).status, 'Scheduled');
  }
});

test('C: the public bookability boundary is unchanged — pending stays unbookable, approved books', async () => {
  const parentToken = cToken(C_PARENT, 'Parent');
  const book = (teacherId, dateString) => cApi('POST', '/api/sessions/book', {
    token: parentToken,
    body: {
      teacherId, teacherName: 'Teacher', parentId: C_PARENT, studentName: 'Kid',
      slots: [{ day: 'Monday', dateString, time: '9:00 AM' }],
    },
  });

  const pendingAttempt = await book(C_PENDING, '2026-03-09');
  assert.equal(pendingAttempt.status, 403, pendingAttempt.text);
  assert.match(pendingAttempt.json.error, /not currently approved for bookings/);

  const approvedAttempt = await book(C_APPROVED, '2026-03-09');
  assert.equal(approvedAttempt.status, 200, approvedAttempt.text);
  const created = db.findOne('sessions', (s) => s.teacherId === C_APPROVED && s.parentId === C_PARENT && s.fundingSource === 'wallet');
  assert.ok(created, 'approved teacher booking created a session');
  assert.equal(created.status, 'Pending Confirmation');
});

test('C: client pins — all six dashboard tabs render unconditionally; no control is approval-disabled', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');

  for (const tab of ['overview', 'profile', 'students', 'earnings', 'reputation', 'academy']) {
    assert.match(dash, new RegExp(`activeTab === '${tab}' && \\(`), `tab section for ${tab} renders on selection only`);
  }
  for (const label of ['Overview & Bookings', 'Edit Profile & Subjects', 'Students & Grading', 'Earnings & Payouts', 'Reputation & Growth', 'AI Academy']) {
    assert.ok(dash.includes(label), `tab switcher lists ${label}`);
  }
  // No disabled attribute anywhere in the dashboard is computed from the
  // teacher's approval state (operational disables — in-flight, empty
  // roster, zero balance — are unaffected and intentional).
  assert.equal(/disabled=\{[^}]*?(verified|teacherProfile\?\.status|status === 'pending)/.test(dash), false);
  // The approval-keyed renders that DO exist are display-only: the
  // vetting banner and the Verified/Review Pending chip.
  assert.match(dash, /teacherProfile && !teacherProfile\.verified/);
});
