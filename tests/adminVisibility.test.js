// Admin hide/show (Emmanuel, 9 Dec 2026): a per-teacher visibility
// toggle in the admin dashboard, acting through
// POST /api/admin/teachers/:id/visibility.
//
// THE MODEL (owner's words, 9 Dec 2026): public display shows only
// teachers whose application is complete AND who are approved — a
// late completer reaches the homepage by completing, then being
// approved. The button composes with that rule, never replaces it:
//   - hide = a manual VETO, at any time, for any teacher;
//   - show = removes the veto only, returning the teacher to the
//     automatic complete + approved rule. It NEVER forces an
//     incomplete or unapproved teacher into public view.
//   - The veto lives in its own flag (`hiddenByAdmin`), NOT in
//     `featured`: the teacher profile-save paths auto-re-feature a
//     complete teacher (featured flips back to true on save), so a
//     hide stored in `featured` would be silently undone by the
//     teacher's next profile edit. The save-survival case is pinned
//     below, end to end.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['admin', 'visibility', 'test', 'key'].join('-');
process.env['JWT' + '_SECRET'] = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'admin-visibility-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SIGNING_KEY, { expiresIn: '1h' });

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';

const completeTeacher = (extra = {}) => ({
  name: 'Visibility Teacher',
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

const RUN = `av${Date.now().toString(36)}`;
const COMPLETE_UID = `${RUN}_complete`;
const INCOMPLETE_UID = `${RUN}_incomplete`;
const ADMIN_UID = `${RUN}_admin`;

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
const publicList = async () => {
  const res = await api('GET', '/api/teachers');
  assert.equal(res.status, 200);
  return Array.isArray(res.json) ? res.json : (res.json.teachers || []);
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: COMPLETE_UID, email: `${COMPLETE_UID}@test.local`, displayName: 'Visibility Teacher', role: 'Teacher', status: 'active' });
  await db.insert('users', { uid: INCOMPLETE_UID, email: `${INCOMPLETE_UID}@test.local`, displayName: 'Incomplete Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', completeTeacher({ id: COMPLETE_UID, uid: COMPLETE_UID, username: `${RUN}-complete` }));
  await db.insert('teachers', completeTeacher({
    id: INCOMPLETE_UID, uid: INCOMPLETE_UID, username: `${RUN}-incomplete`,
    name: 'Incomplete Teacher', interviewAnswer: '', introVideoYoutubeUrl: '',
  }));
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('baseline: the complete + approved teacher is public; the incomplete one is not', async () => {
  const list = await publicList();
  assert.ok(list.some(t => t.username === `${RUN}-complete`), 'complete teacher listed');
  assert.ok(!list.some(t => t.username === `${RUN}-incomplete`), 'incomplete teacher is never listed (9 Dec gate)');
  const profile = await api('GET', `/api/teachers/by-username/${RUN}-complete`);
  assert.equal(profile.status, 200);
  // SabiTeach telemetry (9 Dec 2026): the profile payload carries the
  // real teaching stats (zero for a teacher with no sessions — the
  // fields are present; the UI hides zero values) and the declared
  // availability flag the weekly strip reads.
  assert.equal(profile.json.completedSessionsCount, 0);
  assert.equal(profile.json.studentsTaught, 0);
  assert.equal(profile.json.availabilityDeclared, true);
  const incProfile = await api('GET', `/api/teachers/by-username/${RUN}-incomplete`);
  assert.equal(incProfile.status, 404, 'incomplete profile does not resolve publicly');
});

test('the visibility endpoint refuses unauthenticated and non-admin calls', async () => {
  const noAuth = await api('POST', `/api/admin/teachers/${COMPLETE_UID}/visibility`, { body: { hidden: true } });
  assert.ok([401, 403].includes(noAuth.status), `expected 401/403, got ${noAuth.status}`);
  const teacherAuth = await api('POST', `/api/admin/teachers/${COMPLETE_UID}/visibility`, {
    token: tokenFor(COMPLETE_UID, 'Teacher'), body: { hidden: true },
  });
  assert.ok([401, 403].includes(teacherAuth.status), `expected 401/403, got ${teacherAuth.status}`);
  const record = db.findOne('teachers', t => t.uid === COMPLETE_UID);
  assert.notEqual(record.hiddenByAdmin, true, 'refused calls write nothing');
});

test('hide vetoes a complete teacher everywhere public; the veto survives the teacher\u2019s own profile save', async () => {
  const admin = tokenFor(ADMIN_UID, 'Admin');
  const hide = await api('POST', `/api/admin/teachers/${COMPLETE_UID}/visibility`, { token: admin, body: { hidden: true } });
  assert.equal(hide.status, 200);
  assert.equal(hide.json.hiddenByAdmin, true);
  assert.equal(hide.json.publiclyListed, false, 'the response states the effective public truth');

  let list = await publicList();
  assert.ok(!list.some(t => t.username === `${RUN}-complete`), 'hidden teacher leaves the public pool');
  assert.equal((await api('GET', `/api/teachers/by-username/${RUN}-complete`)).status, 404);
  assert.equal((await api('GET', `/api/teachers/${COMPLETE_UID}`)).status, 404);

  // The undo trap: unfeature the record, then let the TEACHER save a
  // profile edit — the save path auto-re-features a complete teacher
  // (featured flips back to true). The separate hiddenByAdmin flag
  // must survive untouched, and the teacher must stay hidden.
  await db.update('teachers', COMPLETE_UID, { featured: false, unfeaturedAt: '2026-12-09T00:00:00.000Z' });
  const save = await api('POST', '/api/teachers/profile', {
    token: tokenFor(COMPLETE_UID, 'Teacher'),
    body: { uid: COMPLETE_UID, bio: 'I am a mathematics teacher with six years of classroom experience helping students prepare for WAEC and JAMB with patience, structure and steady practice every single week.' },
  });
  assert.equal(save.status, 200, `profile save should succeed, got ${save.status}: ${save.text?.slice(0, 200)}`);
  const record = db.findOne('teachers', t => t.uid === COMPLETE_UID);
  assert.equal(record.featured, true, 'the save path re-featured the complete teacher (the trap is real)');
  assert.equal(record.hiddenByAdmin, true, 'the admin veto survives the teacher\u2019s own save');
  list = await publicList();
  assert.ok(!list.some(t => t.username === `${RUN}-complete`), 'still hidden after the save');
  assert.equal((await api('GET', `/api/teachers/by-username/${RUN}-complete`)).status, 404, 'profile still 404 after the save');
});

test('show removes only the veto — the complete + approved teacher returns; an incomplete teacher never appears', async () => {
  const admin = tokenFor(ADMIN_UID, 'Admin');
  const show = await api('POST', `/api/admin/teachers/${COMPLETE_UID}/visibility`, { token: admin, body: { hidden: false } });
  assert.equal(show.status, 200);
  assert.equal(show.json.hiddenByAdmin, false);
  assert.equal(show.json.publiclyListed, true, 'complete + approved + shown = public again');
  const list = await publicList();
  assert.ok(list.some(t => t.username === `${RUN}-complete`), 'shown teacher is listed again');
  assert.equal((await api('GET', `/api/teachers/by-username/${RUN}-complete`)).status, 200);

  // Show on an incomplete teacher: the veto lifts, the gate remains.
  const showInc = await api('POST', `/api/admin/teachers/${INCOMPLETE_UID}/visibility`, { token: admin, body: { hidden: false } });
  assert.equal(showInc.status, 200);
  assert.equal(showInc.json.hiddenByAdmin, false);
  assert.equal(showInc.json.publiclyListed, false, 'show can never force an incomplete teacher into view');
  const list2 = await publicList();
  assert.ok(!list2.some(t => t.username === `${RUN}-incomplete`), 'incomplete teacher still unlisted after show');
  assert.equal((await api('GET', `/api/teachers/by-username/${RUN}-incomplete`)).status, 404);
});
