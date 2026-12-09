// Relist Cohort (Emmanuel, 7 Dec 2026 — "Relist all 22 now"): the gate
// override for the 22 re-registration-cohort teachers unfeatured by the
// 5 Dec 2026 purge.
//   - Exactly the 22 cohort records (reregistration_recipients.csv,
//     manny2 excluded) can be relisted; nobody else — a `relisted`
//     flag on a non-cohort record does nothing.
//   - The relist writes ONLY relisted/relistedAt/featured/unfeaturedAt.
//     Application data is never touched: completeness and grades stay
//     derived, so a relisted-but-incomplete teacher holds NO grade and
//     public payloads state registrationComplete: false (never a
//     hardcoded true).
//   - Approval and the profile basics still gate: a blocked cohort
//     record is reported, never written.
//   - The operation is idempotent; dry-run writes nothing.
//   - The docs_incomplete reminder email must not tell a relisted
//     teacher they are not featured — they are listed while they finish.
//
// REVERSAL (Emmanuel, 9 Dec 2026): the gate override above is RETIRED.
// Public display follows the derived grade alone — a relisted teacher
// whose application is incomplete is NOT publicly listed, their
// profile does not resolve, and the reminder email's not-featured
// wording is true for them again. The relist OPERATION (plan/execute,
// cohort bookkeeping, idempotency) is unchanged and still pinned
// below; what changed is only what the public gate does with the
// flag — nothing. The affected assertions were rewritten to the new
// truth and say so where they stand.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['relist', 'cohort', 'test', 'key'].join('-');
process.env['JWT' + '_SECRET'] = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'relist-cohort-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SIGNING_KEY, { expiresIn: '1h' });

const {
  RELIST_COHORT,
  isRelistCohortMember,
  isRelistedTeacher,
  isPubliclyListable,
  teacherDataGaps,
  planRelistCohort,
  executeRelistCohort,
} = await import('../server/lib/relistCohort.js');
const { sendTransactionalEmail } = await import('../server/services/email.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';

const completeTeacher = (extra = {}) => ({
  name: 'Complete Teacher',
  username: 'complete-teacher',
  whatsapp: '+2348000000000',
  languages: ['English'],
  location: 'Lagos, Nigeria',
  photoStandardMet: true,
  lessonModes: ['online'],
  cities: ['Lagos'],
  yearsExperience: 6,
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  subjects: ['Mathematics'],
  curricula: ['Nigerian (NERDC)'],
  examBodies: ['WAEC'],
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  bio: 'I am a mathematics teacher with six years of classroom experience helping students prepare for WAEC and JAMB with patience, structure and steady practice every single week.',
  rate: 500000,
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER,
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  status: 'verified',
  verified: true,
  ...extra,
});

// A cohort record as the purge left it: approved with the profile
// basics, application incomplete (interview + YouTube video missing,
// a legacy uploaded video on file), featured flipped off.
const EZEKIEL_UID = 'AgCxp8tahWYTd0DJDPLN6rg62Vy1'; // cohort member (CSV)
const cohortRecord = (extra = {}) => completeTeacher({
  id: EZEKIEL_UID,
  uid: EZEKIEL_UID,
  username: 'ezekiel',
  name: 'Ezekiel Chidinma Ahika',
  interviewAnswer: '',
  introVideoYoutubeUrl: '',
  videoUrl: 'https://res.cloudinary.com/eduvistar/video/upload/intro.mp4',
  featured: false,
  unfeaturedAt: '2026-12-05T00:00:00.000Z',
  ...extra,
});

// ── Cohort definition ───────────────────────────────────────────────────────

test('the cohort is exactly the 22 — manny2 and the never-cohort six are not in it', () => {
  assert.equal(RELIST_COHORT.length, 22);
  assert.equal(new Set(RELIST_COHORT.map(c => c.uid)).size, 22, 'uids unique');
  assert.ok(!RELIST_COHORT.some(c => c.uid === 'user_1796374620179_c65f8964'), 'manny2 is already listed — not part of the 22');
  assert.ok(!RELIST_COHORT.some(c => c.username === 'manny2'));
  for (const outsider of ['desayo', 'daniel', 'gabriel-cyril']) {
    assert.ok(!RELIST_COHORT.some(c => c.username === outsider), `${outsider} must not be in the cohort`);
  }
});

test('isRelistedTeacher needs BOTH the flag and cohort membership', () => {
  assert.equal(isRelistedTeacher(cohortRecord({ relisted: true })), true);
  assert.equal(isRelistedTeacher(cohortRecord()), false, 'cohort without the flag is not relisted');
  assert.equal(
    isRelistedTeacher(completeTeacher({ relisted: true, uid: 'someone-else', id: 'someone-else', username: 'someone-else' })),
    false,
    'the flag alone on a non-cohort record does nothing',
  );
  assert.equal(isRelistCohortMember({ username: 'mukura-maths' }), true, 'username match counts');
  assert.equal(isRelistCohortMember({ uid: 'xEDuyElEK1Pjvp1glwsGqzOCy5h2' }), true, 'uid match counts');
});

// ── Plan + execute (lib level, in-memory) ───────────────────────────────────

test('plan targets the cohort member; execute flips ONLY the four bookkeeping fields; re-plan is empty', async () => {
  const record = cohortRecord();
  const writes = [];
  const plan = planRelistCohort([record], { sessions: [], wallets: [] });
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.changes[0].uid, EZEKIEL_UID);
  assert.equal(plan.missing.length, 21, 'the other 21 cohort members are reported missing, never invented');
  assert.equal(plan.blocked.length, 0);

  const applied = await executeRelistCohort(plan, async (id, patch) => {
    writes.push({ id, patch });
    Object.assign(record, patch);
  });
  assert.equal(applied.length, 1);
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(writes[0].patch).sort(), ['featured', 'relisted', 'relistedAt', 'unfeaturedAt']);
  assert.equal(writes[0].patch.relisted, true);
  assert.equal(writes[0].patch.featured, true);
  assert.equal(writes[0].patch.unfeaturedAt, null);
  // Application data untouched: still incomplete, still no grade facts.
  assert.equal(record.interviewAnswer, '');
  // 9 Dec 2026: the relist flag no longer makes anyone publicly
  // listable — the gate is completeness alone (the override-era
  // assertion here expected true).
  assert.equal(isPubliclyListable(record), false);

  const replan = planRelistCohort([record], { sessions: [], wallets: [] });
  assert.equal(replan.changes.length, 0, 'idempotent — a second apply plans zero changes');
  assert.equal(replan.alreadyRelisted.length, 1);
});

test('plan never touches non-cohort teachers and reports blocked cohort records without writing them', () => {
  const outsider = completeTeacher({ id: 'outsider', uid: 'outsider', username: 'outsider', interviewAnswer: '', introVideoYoutubeUrl: '', featured: false });
  const blockedMember = cohortRecord({ uid: '3oiO9WgLveU6BlcuwAV3sEYMkp73', id: '3oiO9WgLveU6BlcuwAV3sEYMkp73', username: 'ifocsa', status: 'pending_approval', verified: false });
  const plan = planRelistCohort([outsider, blockedMember], { sessions: [], wallets: [] });
  assert.equal(plan.changes.length, 0);
  assert.equal(plan.blocked.length, 1);
  assert.match(plan.blocked[0].blockedReason, /not approved/);
  assert.ok(![...plan.changes, ...plan.alreadyRelisted, ...plan.alreadyListed].some(e => e.uid === 'outsider'));
});

test('teacherDataGaps reports the real gaps of a legacy record', () => {
  const gaps = teacherDataGaps(cohortRecord());
  assert.equal(gaps.registrationComplete, false);
  const missingKeys = gaps.missingStages.map(s => s.key);
  assert.ok(missingKeys.includes('interview'), JSON.stringify(missingKeys));
  assert.ok(missingKeys.includes('video'), JSON.stringify(missingKeys));
  assert.equal(gaps.hasYouTubeIntro, false);
  assert.equal(gaps.hasPlayableVideo, true, 'the legacy upload is real media on the profile — reported, not hidden');
  assert.equal(gaps.hasPhoto, false, 'no avatar on the fixture record — initials fallback will show');
  assert.equal(gaps.hasRate, true);
  assert.equal(gaps.subjectsCount, 1);
});

// ── Reminder email honesty ──────────────────────────────────────────────────

test('docs_incomplete email: one truthful standing for every incomplete teacher (9 Dec 2026)', () => {
  // Rewritten 9 Dec 2026: while the relist override lived, the
  // template carried a relisted variant claiming the teacher was
  // "listed in the directory while you finish". The override is
  // retired, the variant is gone, and a relisted teacher now gets the
  // same true wording as everyone else — not featured, parents cannot
  // find them — even if a stale caller still passes the flag.
  const to = `relist_${Date.now().toString(36)}@test.local`;
  const record = sendTransactionalEmail(to, 'Complete your EduVistar teacher application', 'docs_incomplete', {
    displayName: 'Ezekiel Chidinma Ahika',
    missingItems: ['Interview answer', 'Intro video'],
    relisted: true,
  });
  assert.match(record.body, /not featured in the directory/);
  assert.match(record.body, /parents cannot find you/);
  assert.ok(!/listed in the directory while you finish/.test(record.body), 'the retired relist claim must not return');

  const plain = sendTransactionalEmail(to.replace('relist_', 'plain_'), 'Complete your EduVistar teacher application', 'docs_incomplete', {
    displayName: 'Other Teacher',
    missingItems: ['Interview answer'],
  });
  assert.match(plain.body, /not featured in the directory/, 'non-relisted teachers get the same true wording');
});

// ── Endpoint level: the gate override end to end ────────────────────────────

const RUN = `rl${Date.now().toString(36)}`;
const COMPLETE_UID = `${RUN}_complete`;
const OUTSIDER_UID = `${RUN}_outsider`;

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
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: EZEKIEL_UID, email: 'ezekiel@test.local', displayName: 'Ezekiel Chidinma Ahika', role: 'Teacher', status: 'active' });
  await db.insert('users', { uid: COMPLETE_UID, email: `${COMPLETE_UID}@test.local`, displayName: 'Complete Teacher', role: 'Teacher', status: 'active' });
  await db.insert('users', { uid: OUTSIDER_UID, email: `${OUTSIDER_UID}@test.local`, displayName: 'Outsider Teacher', role: 'Teacher', status: 'active' });

  await db.insert('teachers', cohortRecord());
  // The fixture uses the cohort member's REAL username (not a
  // run-prefixed one): the dev store can carry the record across test
  // processes, and a run-prefixed username would leave the assertions
  // looking at a stale copy under last run's name.
  // The dev store can carry state across test processes (an earlier
  // run's apply persists) — reset the fixture to the exact post-purge
  // state so the endpoint assertions below are deterministic.
  await db.update('teachers', EZEKIEL_UID, { relisted: false, relistedAt: null, featured: false, unfeaturedAt: '2026-12-05T00:00:00.000Z' });
  await db.insert('teachers', completeTeacher({ id: COMPLETE_UID, uid: COMPLETE_UID, username: `${RUN}-complete` }));
  // Non-cohort, incomplete, flag manually set + featured on: the gate
  // must STILL exclude it — cohort membership is half the predicate.
  await db.insert('teachers', completeTeacher({
    id: OUTSIDER_UID, uid: OUTSIDER_UID, username: `${RUN}-outsider`,
    interviewAnswer: '', introVideoYoutubeUrl: '', relisted: true, featured: true,
  }));
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('before the relist: the cohort teacher is gated out, the complete teacher is in', async () => {
  const res = await api('GET', '/api/teachers');
  assert.equal(res.status, 200);
  const list = Array.isArray(res.json) ? res.json : (res.json.teachers || []);
  const usernames = list.map(t => t.username);
  assert.ok(usernames.includes(`${RUN}-complete`));
  assert.ok(!usernames.includes('ezekiel'), 'cohort teacher gated out before the relist');
  assert.ok(!usernames.includes(`${RUN}-outsider`), 'flag-without-cohort must stay gated out');
  const profile = await api('GET', `/api/teachers/by-username/ezekiel`);
  assert.equal(profile.status, 404);
});

test('relist-cohort endpoint refuses unauthenticated and non-admin calls', async () => {
  const noAuth = await api('POST', '/api/admin/teachers/relist-cohort', { body: {} });
  assert.ok([401, 403].includes(noAuth.status), `expected 401/403, got ${noAuth.status}`);
  const teacherAuth = await api('POST', '/api/admin/teachers/relist-cohort', { token: tokenFor(EZEKIEL_UID, 'Teacher'), body: { apply: true } });
  assert.ok([401, 403].includes(teacherAuth.status), `expected 401/403, got ${teacherAuth.status}`);
});

test('dry-run plans the cohort teacher with gaps and writes nothing', async () => {
  const res = await api('POST', '/api/admin/teachers/relist-cohort', { token: tokenFor(`${RUN}_admin`, 'Admin'), body: {} });
  assert.equal(res.status, 200);
  assert.equal(res.json.apply, false);
  const change = res.json.changes.find(c => c.uid === EZEKIEL_UID);
  assert.ok(change, 'cohort teacher is in the plan');
  assert.ok(change.gaps.missingStages.some(s => s.key === 'video'));
  assert.ok(!res.json.missing.some(m => m.uid === EZEKIEL_UID), 'the seeded cohort record is found, not missing');
  const list = await api('GET', '/api/teachers');
  const arr = Array.isArray(list.json) ? list.json : (list.json.teachers || []);
  assert.ok(!arr.map(t => t.username).includes('ezekiel'), 'dry-run must not list anyone');
});

test('apply still writes the relist bookkeeping, but the public gate ignores it (9 Dec 2026); second apply is a no-op', async () => {
  // Rewritten 9 Dec 2026: the relist OPERATION is unchanged — apply
  // writes the cohort flags and stays idempotent. What the override
  // era asserted next (the teacher appearing in /api/teachers with
  // grade null, the profile resolving) is exactly what Emmanuel
  // reversed: an incomplete application is not displayed publicly,
  // whatever flags the record carries.
  const admin = tokenFor(`${RUN}_admin`, 'Admin');
  const res = await api('POST', '/api/admin/teachers/relist-cohort', { token: admin, body: { apply: true } });
  assert.equal(res.status, 200);
  assert.ok(res.json.updated >= 1, 'at least the seeded cohort teacher was relisted');

  const record = db.findOne('teachers', t => t.uid === EZEKIEL_UID);
  assert.equal(record.relisted, true, 'the bookkeeping write still lands');
  assert.equal(record.featured, true, 'the relist still restores the featured flag');

  const listRes = await api('GET', '/api/teachers');
  const list = Array.isArray(listRes.json) ? listRes.json : (listRes.json.teachers || []);
  assert.ok(!list.map(t => t.username).includes('ezekiel'), 'relisted but incomplete ⇒ NOT listed (9 Dec gate)');
  assert.ok(!list.map(t => t.username).includes(`${RUN}-outsider`), 'outsider still gated out after the apply');

  const profile = await api('GET', `/api/teachers/by-username/ezekiel`);
  assert.equal(profile.status, 404, 'an incomplete profile does not resolve, relist flag or not');
  const byUid = await api('GET', `/api/teachers/${EZEKIEL_UID}`);
  assert.equal(byUid.status, 404);

  const again = await api('POST', '/api/admin/teachers/relist-cohort', { token: admin, body: { apply: true } });
  assert.equal(again.json.updated, 0, 'idempotent');
});
