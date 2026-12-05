// Phase 3 — Reviews & Trust Signals tests.
// Contract under test:
//   - HONEST DISPLAY: a teacher with no reviews has rating null on every
//     public surface (directory list, slim directory records, leaderboard)
//     — never a numeric 5.0. A teacher with reviews shows the true
//     average (either stored score field) + the real count, and the real
//     completed-lessons count.
//   - COLLECTION: POST /api/reviews writes a real review, stamps the
//     session, refuses a second review of the same lesson (409) and a
//     review of someone else's lesson (403). Sign-off WITHOUT a rating
//     records no rating — the old default wrote a fabricated 5.
//   - NUDGE: the review-nudge sweep emails exactly once per completed,
//     unreviewed lesson (stamp on the session), stops the moment a
//     review exists, and stamps nothing when no mail provider is set.
//   - PART C: the teacher dashboard payload never carries arrivalPin.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['p3', 'reviews', 'test', 'jwt'].join('-');
process.env.DB_ENCRYPTION_KEY = 'p3-reviews-test-key';
process.env.CRON_SECRET = ['p3', 'reviews', 'test', 'cron'].join('-');
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { db } = await import('../server/db.js');
const { reviewScoreOf, honestTeacherRating } = await import('../server/lib/reviews.js');
const {
  runReviewNudge,
  isReviewNudgeDue,
  buildReviewNudgeData,
  reviewNudgeSubject,
  REVIEW_NUDGE_MIN_AGE_MS,
} = await import('../server/lib/reviewNudge.js');
const { sendTransactionalEmail } = await import('../server/services/email.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `p3${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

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

const PARENT = `${RUN}_parent`;
const PARENT2 = `${RUN}_parent2`;
const UNRATED = `${RUN}_unrated_teacher`;   // stored legacy shape: rating 5.0, 0 reviews
const RATED = `${RUN}_rated_teacher`;       // two real reviews: 5 and 4
const LEGACY = `${RUN}_legacy_teacher`;     // one legacy review: overallRating only
const COST = 500000;

const teacherRecord = (uid, name, overrides = {}) => ({
  uid,
  name,
  username: uid,
  location: 'Lagos, Nigeria',
  subjects: ['Mathematics'],
  // Complete staged application (5 Dec 2026 verification redesign) —
  // the public pool features only registration-complete teachers, so
  // these behaviour fixtures carry every application stage.
  subjectQualifications: { Mathematics: 'Degree in Mathematics and years teaching it' },
  whatsapp: '08030000000',
  cities: ['Lagos'],
  lessonModes: ['online'],
  yearsExperience: 6,
  qualification: 'B.Sc Mathematics',
  qualificationInstitution: 'University of Lagos',
  availability: { Monday: ['9:00 AM'] },
  interviewAnswer: 'I started tutoring after helping a struggling student find confidence in mathematics through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
  examBodies: ['WAEC'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  photoStandardMet: true,
  curricula: ['WAEC'],
  rate: 400000,
  rating: 5.0,
  reviewsCount: 0,
  badges: [],
  bio: 'A qualified mathematics teacher with years of classroom experience.',
  avatar: '',
  online: true,
  languages: ['English'],
  verified: true,
  status: 'verified',
  ...overrides,
});

const ids = {};
before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, name, role] of [
    [PARENT, 'Pat Parent', 'Parent'],
    [PARENT2, 'Paul Parent', 'Parent'],
    [UNRATED, 'Uma Unrated', 'Teacher'],
    [RATED, 'Rita Rated', 'Teacher'],
    [LEGACY, 'Leo Legacy', 'Teacher'],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role, status: 'active' });
  }
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: COST * 10 });
  await db.insert('wallets', { uid: UNRATED, balance: 0, escrow: 0 });

  await db.insert('teachers', teacherRecord(UNRATED, 'Uma Unrated'));
  await db.insert('teachers', teacherRecord(RATED, 'Rita Rated'));
  await db.insert('teachers', teacherRecord(LEGACY, 'Leo Legacy'));

  // Real reviews for RATED (modern field) — average 4.5.
  await db.insert('reviews', { teacherId: RATED, parentId: PARENT, parentName: 'Pat Parent', rating: 5, comment: 'Excellent.', date: new Date().toISOString() });
  await db.insert('reviews', { teacherId: RATED, parentId: PARENT2, parentName: 'Paul Parent', rating: 4, comment: 'Good.', date: new Date().toISOString() });
  // One legacy review for LEGACY (overallRating field only).
  await db.insert('reviews', { teacherId: LEGACY, parentId: PARENT, parentName: 'Pat Parent', overallRating: 3, comment: 'Okay.', createdAt: new Date().toISOString() });

  // Completed lessons: 3 for RATED, 0 for UNRATED.
  for (let i = 0; i < 3; i += 1) {
    await db.insert('sessions', {
      teacherId: RATED, teacherName: 'Rita Rated', parentId: PARENT, studentName: 'Kid',
      subject: 'Mathematics', cost: COST, status: 'Completed',
      completedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      slot: { day: 'Monday', time: '9:00 AM', durationMinutes: 60 },
    });
  }

  // The lesson the parent will review through the API (UNRATED's first).
  const reviewTarget = await db.insert('sessions', {
    teacherId: UNRATED, teacherName: 'Uma Unrated', parentId: PARENT, studentName: 'Kid',
    subject: 'Mathematics', cost: COST, status: 'Completed',
    completedAt: new Date(Date.now() - 26 * 3600 * 1000).toISOString(),
    slot: { day: 'Tuesday', time: '10:00 AM', durationMinutes: 60 },
    arrivalPin: '4321',
  });
  ids.reviewTarget = reviewTarget.id;

  // A live lesson for the sign-off honesty check.
  const signoffTarget = await db.insert('sessions', {
    teacherId: UNRATED, teacherName: 'Uma Unrated', parentId: PARENT, studentName: 'Kid',
    subject: 'Mathematics', cost: COST, status: 'In Progress', fundingSource: 'wallet',
    handshakeVerified: true, clockedIn: true, clockInTime: new Date(Date.now() - 30 * 60000).toISOString(),
    clockLog: [], arrivalPin: '8765',
    slot: { day: 'Test Day', dateString: new Date().toISOString().slice(0, 10), time: '9:00 AM', durationMinutes: 60 },
  });
  ids.signoffTarget = signoffTarget.id;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: score + rating honesty ----------
test('unit: reviewScoreOf reads either score field and never invents one', () => {
  assert.equal(reviewScoreOf({ rating: 4 }), 4);
  assert.equal(reviewScoreOf({ overallRating: 3 }), 3);
  assert.equal(reviewScoreOf({ rating: 5, overallRating: 2 }), 5);
  assert.equal(reviewScoreOf({}), null);
  assert.equal(reviewScoreOf({ rating: 0 }), null);
  assert.equal(reviewScoreOf({ rating: 'abc' }), null);
  assert.equal(reviewScoreOf(null), null);
});

test('unit: honestTeacherRating — no reviews means NO rating, whatever is stored', () => {
  // The production shape today: stored 5.0 with zero reviews.
  assert.deepEqual(honestTeacherRating({ rating: 5.0, reviewsCount: 0 }, []), { rating: null, reviewsCount: 0 });
  assert.deepEqual(honestTeacherRating({ rating: null, reviewsCount: 0 }, []), { rating: null, reviewsCount: 0 });
  // True average of real reviews, either field.
  assert.deepEqual(honestTeacherRating({ rating: 5.0, reviewsCount: 0 }, [{ rating: 5 }, { rating: 4 }]), { rating: 4.5, reviewsCount: 2 });
  assert.deepEqual(honestTeacherRating({}, [{ overallRating: 3 }]), { rating: 3, reviewsCount: 1 });
  // Stored aggregate is honoured only when it records real reviews.
  assert.deepEqual(honestTeacherRating({ rating: 4.2, reviewsCount: 7 }, []), { rating: 4.2, reviewsCount: 7 });
});

// ---------- integration: public surfaces ----------
test('api: directory shows null rating for unrated, true average + lessons for rated', async () => {
  const res = await api('GET', '/api/teachers');
  assert.equal(res.status, 200);
  const list = Array.isArray(res.json) ? res.json : [];
  const unrated = list.find(t => t.uid === UNRATED);
  const rated = list.find(t => t.uid === RATED);
  const legacy = list.find(t => t.uid === LEGACY);
  assert.ok(unrated && rated && legacy, 'seeded teachers are in the public pool');
  assert.equal(unrated.rating, null, 'unrated teacher must not carry a numeric rating');
  assert.equal(unrated.reviewsCount, 0);
  assert.equal(rated.rating, 4.5);
  assert.equal(rated.reviewsCount, 2);
  assert.equal(rated.completedSessionsCount, 3, 'lessons taught is the real completed count');
  assert.equal(legacy.rating, 3, 'legacy overallRating reviews count toward the average');
  assert.equal(legacy.reviewsCount, 1);
});

test('api: slim directory records carry the same honesty + the lessons count', async () => {
  const res = await api('GET', '/api/teachers?page=1&pageSize=100');
  assert.equal(res.status, 200);
  const unrated = (res.json.teachers || []).find(t => t.uid === UNRATED);
  const rated = (res.json.teachers || []).find(t => t.uid === RATED);
  assert.ok(unrated && rated);
  assert.equal(unrated.rating, null);
  assert.equal(rated.rating, 4.5);
  assert.equal(rated.completedSessionsCount, 3);
});

test('api: leaderboard never publishes a default rating for the unrated', async () => {
  const res = await api('GET', '/api/leaderboard');
  assert.equal(res.status, 200);
  const unrated = (res.json || []).find(t => t.uid === UNRATED);
  assert.ok(unrated);
  assert.equal(unrated.rating, null);
  assert.equal(unrated.reviewsCount, 0);
});

// ---------- integration: collection ----------
test('api: the first real review replaces the fabricated default with the truth', async () => {
  const token = tokenFor(PARENT, 'Parent');
  const res = await api('POST', '/api/reviews', {
    token,
    body: { teacherId: UNRATED, sessionId: ids.reviewTarget, rating: 4, comment: 'Solid lesson.' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.avgRating, 4);
  assert.equal(res.json.totalReviews, 1);

  const session = db.findOne('sessions', s => s.id === ids.reviewTarget);
  assert.ok(session.reviewId, 'session is stamped with its review');
  assert.equal(session.reviewId, res.json.review.id);

  const dir = await api('GET', '/api/teachers');
  const unrated = (dir.json || []).find(t => t.uid === UNRATED);
  assert.equal(unrated.rating, 4, 'public rating is now the one real review');
  assert.equal(unrated.reviewsCount, 1);

  const pub = await api('GET', `/api/teachers/${UNRATED}/reviews`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.reviews.length, 1);
  assert.equal(pub.json.reviews[0].comment, 'Solid lesson.');
  assert.equal(pub.json.reviews[0].parentName, 'Pat Parent');
  assert.equal(pub.json.reviews[0].parentId, undefined, 'public payload never exposes the parent uid');
});

test('api: one review per lesson — duplicate refused, another parent refused', async () => {
  const dup = await api('POST', '/api/reviews', {
    token: tokenFor(PARENT, 'Parent'),
    body: { teacherId: UNRATED, sessionId: ids.reviewTarget, rating: 5, comment: 'Again!' },
  });
  assert.equal(dup.status, 409);

  const other = await api('POST', '/api/reviews', {
    token: tokenFor(PARENT2, 'Parent'),
    body: { teacherId: UNRATED, sessionId: ids.reviewTarget, rating: 5, comment: 'Not my lesson.' },
  });
  assert.equal(other.status, 403);

  const rows = db.find('reviews', r => r.sessionId === ids.reviewTarget);
  assert.equal(rows.length, 1, 'still exactly one review for the lesson');
});

test('api: sign-off without a rating records NO rating and NO canned feedback', async () => {
  const res = await api('POST', `/api/sessions/${ids.signoffTarget}/departure/signoff`, {
    token: tokenFor(PARENT, 'Parent'),
    body: {},
  });
  assert.equal(res.status, 200);
  const session = db.findOne('sessions', s => s.id === ids.signoffTarget);
  assert.equal(session.status, 'Completed');
  assert.equal(session.rating, undefined, 'sign-off must not default the session rating to 5');
  assert.notEqual(session.parentFeedback, 'Excellent lesson delivery');
  assert.ok(!session.parentFeedback, 'no fabricated feedback text is stored');
});

// ---------- integration: Part C — PIN strip ----------
test('api: teacher dashboard payload never carries the arrival PIN', async () => {
  const res = await api('GET', `/api/teachers/dashboard/${UNRATED}`, { token: tokenFor(UNRATED, 'Teacher') });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json.sessions) && res.json.sessions.length > 0);
  for (const s of res.json.sessions) {
    assert.ok(!('arrivalPin' in s), `session ${s.id} leaked its arrivalPin to the teacher payload`);
  }
  // The record itself keeps the PIN — only the teacher's payload drops it.
  const raw = db.findOne('sessions', s => s.id === ids.reviewTarget);
  assert.equal(raw.arrivalPin, '4321');
});

// ---------- unit: nudge selection ----------
const HOUR = 3600 * 1000;
const NOW = new Date('2026-12-03T06:00:00.000Z');
const mkSession = (overrides = {}) => ({
  id: 's_1',
  parentId: 'p_1',
  teacherId: 't_1',
  teacherName: 'Uma Unrated',
  subject: 'Mathematics',
  status: 'Completed',
  completedAt: new Date(NOW.getTime() - 26 * HOUR).toISOString(),
  slot: { day: 'Tuesday', time: '10:00 AM' },
  ...overrides,
});

test('unit: nudge is due only for old, completed, unreviewed, unstamped lessons', () => {
  const none = new Set();
  assert.equal(isReviewNudgeDue(mkSession(), none, NOW), true);
  assert.equal(isReviewNudgeDue(mkSession({ completedAt: new Date(NOW.getTime() - 1 * HOUR).toISOString() }), none, NOW), false, 'too fresh');
  assert.equal(isReviewNudgeDue(mkSession(), new Set(['s_1']), NOW), false, 'already reviewed');
  assert.equal(isReviewNudgeDue(mkSession({ reviewNudgeSentAt: NOW.toISOString() }), none, NOW), false, 'already nudged');
  assert.equal(isReviewNudgeDue(mkSession({ status: 'Scheduled' }), none, NOW), false, 'not completed');
  assert.equal(isReviewNudgeDue(mkSession({ completedAt: undefined }), none, NOW), false, 'no completion stamp');
  assert.ok(REVIEW_NUDGE_MIN_AGE_MS > 0);
});

test('unit: nudge data builder is snake_case and complete', () => {
  const data = buildReviewNudgeData({ parent: { displayName: 'Pat Parent' }, session: mkSession() });
  // learner_type joined the contract in the self-learner copy pass
  // (3 Dec 2026): it carries the account's "For Myself" fork value.
  assert.deepEqual(Object.keys(data).sort(), ['learner_type', 'parent_name', 'slot_label', 'subject', 'teacher_name']);
  assert.equal(data.learner_type, 'child', 'no fork value → the original audience');
  assert.equal(data.parent_name, 'Pat Parent');
  assert.equal(data.teacher_name, 'Uma Unrated');
  assert.equal(data.slot_label, 'Tuesday at 10:00 AM');
  assert.match(reviewNudgeSubject(mkSession()), /Uma Unrated/);
});

test('render: the nudge email renders real values, never "undefined"', () => {
  const data = buildReviewNudgeData({ parent: { displayName: 'Pat Parent' }, session: mkSession() });
  const record = sendTransactionalEmail('pat@example.com', reviewNudgeSubject(mkSession()), 'review_nudge', data);
  for (const rendered of [record.body, record.htmlBody]) {
    assert.ok(rendered.includes('Uma Unrated'), 'teacher name renders');
    assert.ok(rendered.includes('Pat'), 'parent first name renders');
    assert.ok(!rendered.includes('undefined'), 'no undefined fields');
  }
});

// ---------- unit: nudge sweep exactly-once ----------
const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
  update: async (name, id, updates) => {
    const rows = collections[name] || [];
    const idx = rows.findIndex((r) => r.id === id || r.uid === id);
    if (idx === -1) return null;
    rows[idx] = { ...rows[idx], ...updates };
    return rows[idx];
  },
});

test('sweep: sends once, stamps the session, stops when a review exists', async () => {
  const collections = {
    users: [{ id: 'p_1', uid: 'p_1', email: 'pat@example.com', displayName: 'Pat Parent', role: 'Parent', status: 'active' }],
    sessions: [mkSession(), mkSession({ id: 's_2', completedAt: new Date(NOW.getTime() - 30 * HOUR).toISOString() })],
    reviews: [{ id: 'r_1', sessionId: 's_2', teacherId: 't_1', rating: 5 }],
  };
  const sent = [];
  const sendEmail = ({ to, session }) => { sent.push({ to, sessionId: session.id }); return true; };

  const first = await runReviewNudge({ db: fakeDb(collections), now: NOW, sendEmail, mailConfigured: true });
  assert.equal(first.sent, 1, 'only the unreviewed lesson is nudged');
  assert.equal(sent[0].sessionId, 's_1');
  assert.ok(collections.sessions[0].reviewNudgeSentAt, 'the send is stamped on the session');

  const second = await runReviewNudge({ db: fakeDb(collections), now: NOW, sendEmail, mailConfigured: true });
  assert.equal(second.sent, 0, 'a stamped lesson is never nudged twice');

  // A review arriving for a fresh due lesson stops its nudge entirely.
  collections.sessions.push(mkSession({ id: 's_3', completedAt: new Date(NOW.getTime() - 40 * HOUR).toISOString() }));
  collections.reviews.push({ id: 'r_2', sessionId: 's_3', teacherId: 't_1', rating: 4 });
  const third = await runReviewNudge({ db: fakeDb(collections), now: NOW, sendEmail, mailConfigured: true });
  assert.equal(third.sent, 0, 'reviewed lessons are never nudged');
});

test('sweep: with no mail provider, nothing is sent and nothing is stamped', async () => {
  const collections = {
    users: [{ id: 'p_1', uid: 'p_1', email: 'pat@example.com', displayName: 'Pat Parent', role: 'Parent', status: 'active' }],
    sessions: [mkSession()],
    reviews: [],
  };
  let calls = 0;
  const summary = await runReviewNudge({
    db: fakeDb(collections),
    now: NOW,
    sendEmail: () => { calls += 1; return true; },
    mailConfigured: false,
  });
  assert.equal(calls, 0);
  assert.equal(summary.sent, 0);
  assert.equal(summary.skippedNoProvider, 1);
  assert.equal(collections.sessions[0].reviewNudgeSentAt, undefined, 'no stamp without a send — a later run can still deliver');
});

// ---------- source pins ----------
test('source pins: the fabricated defaults and the dead review flow are gone', () => {
  const server = readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  assert.ok(!server.includes('rating: 5.0'), 'no teacher record is created with a 5.0 rating');
  assert.ok(!server.includes('dimensions: { Punctuality'), 'no copied dimension scores are written');
  assert.ok(server.includes('maybeRunReviewNudge'), 'the nudge sweep is wired into the cron');

  const parent = readFileSync(new URL('../src/components/ParentDashboard.jsx', import.meta.url), 'utf8');
  assert.ok(!parent.includes('rating: 5, feedback:'), 'sign-off no longer sends a canned 5-star review payload');
  assert.ok(parent.includes('openReviewForSession(session)'), 'sign-off opens the review step');
  assert.ok(parent.includes('onLeaveReview'), 'the lesson home can hand over to the review step');
  assert.ok(!parent.includes("|| 'https://eduvistar.com/classroom'"), 'no placeholder classroom fallback remains');

  const directory = readFileSync(new URL('../src/components/TutorDirectory.jsx', import.meta.url), 'utf8');
  assert.ok(directory.includes('No reviews yet'), 'directory shows the honest unrated state');
  assert.ok(!directory.includes("tutor.rating ? Number(tutor.rating).toFixed(1) : 'New'"), 'directory no longer renders a fallback rating');

  const teacherDash = readFileSync(new URL('../src/components/TeacherDashboard.jsx', import.meta.url), 'utf8');
  assert.ok(!teacherDash.includes('Ratings Breakdown (5 dimensions)'), 'the invented dimension breakdown is gone');
  assert.ok(!teacherDash.includes('teacherProfile.rating || 5.0'), 'teacher dashboard has no 5.0 fallback');
});
