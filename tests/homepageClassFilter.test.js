// Homepage Grade Level (children's class) filter (Emmanuel, 4 Dec
// 2026: "No not teachers grades. The children class." — options in
// Grade Level terms: Early Years + Grade Level 1–12).
//
// The coverage derivation these tests pin (src/utils/homeLevels.js):
// tutor records declare STAGE BANDS, never individual classes, so a
// Grade Level matches the band that spans it — Primary ⇒ GL 1–6,
// JSS ⇒ GL 7–9, SS ⇒ GL 10–12, Early Years band ⇒ Early Years. A
// tutor covers every Grade Level inside a declared band (no fake
// per-class precision), and a tutor with no stage evidence matches
// no Grade Level at all. Filtering runs server-side in
// filterDirectoryTeachers BEFORE pagination, so totals and pages
// reflect the class-filtered set exactly, and the class param
// composes with subject / level / price like the other filters.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'homepage-class-filter-test-secret';
process.env.DB_ENCRYPTION_KEY = 'homepage-class-filter-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { filterDirectoryTeachers } = await import('../server/lib/teacherDirectory.js');
const { matchesGradeLevel, stageBandsOf, GRADE_LEVEL_OPTIONS } = await import('../src/utils/homeLevels.js');

const RUN = `cf${Date.now().toString(36)}`;
let server;
let base;
const api = async (url) => {
  const res = await fetch(`${base}${url}`);
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ── Unit: the options are Emmanuel's terms ──────────────────────────
test('unit: grade level options are Early Years + Grade Level 1–12', () => {
  assert.deepEqual(GRADE_LEVEL_OPTIONS.map(o => o.id),
    ['All', 'early', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
  assert.equal(GRADE_LEVEL_OPTIONS[1].label, 'Early Years');
  assert.equal(GRADE_LEVEL_OPTIONS[2].label, 'Grade Level 1');
  assert.equal(GRADE_LEVEL_OPTIONS[13].label, 'Grade Level 12');
});

// ── Unit: the stage-band derivation over real declaration strings ───
test('unit: stage bands derive from the strings tutors actually declare', () => {
  const bands = (t) => [...stageBandsOf(t)].sort();
  assert.deepEqual(bands({ curricula: ['Primary (Ages 6-11)'] }), ['primary']);
  assert.deepEqual(bands({ curricula: ['Middle School (Ages 12-14)'] }), ['junior']);
  assert.deepEqual(bands({ curricula: ['Junior Secondary (JSS 1–3 / BECE)'] }), ['junior']);
  assert.deepEqual(bands({ curricula: ['WAEC', 'High School (Ages 15-18)'] }), ['senior']);
  assert.deepEqual(bands({ curricula: ['Senior Secondary (SSS 1–3 / WAEC / JAMB)'] }), ['senior']);
  assert.deepEqual(bands({ curricula: ['Early Years (EYFS)'] }), ['early']);
  assert.deepEqual(bands({ curricula: ['Common Entrance'] }), ['primary']);
  // UBE is Nigeria's 9-year basic education: Primary 1–6 + JSS 1–3.
  assert.deepEqual(bands({ curricula: ['Universal Basic Education (UBE)'] }), ['junior', 'primary']);
  // A curriculum SYSTEM alone (Cambridge, NERDC) states no stage.
  assert.deepEqual(bands({ curricula: ['Cambridge'] }), []);
  assert.deepEqual(bands({ curricula: ['Nigerian (NERDC)'], subjects: ['Mathematics'] }), []);
  // A bare 'secondary' spans both secondary bands.
  assert.deepEqual(bands({ curricula: ['Secondary (12–18)'] }), ['junior', 'senior']);
  // Cross-band subjects: Basic Science is upper-Primary AND JSS in
  // Nigeria; phonics sits across Early Years and early Primary.
  assert.deepEqual(bands({ curricula: [], subjects: ['Basic Science'] }), ['junior', 'primary']);
  assert.deepEqual(bands({ curricula: [], subjects: ['English Phonics'] }), ['early', 'primary']);
  assert.deepEqual(bands({ curricula: [], subjects: ['Junior Secondary Studies'] }), ['junior']);
});

test('unit: a grade level matches exactly the band that spans it', () => {
  const primary = { curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'] };
  for (const gl of ['1', '2', '3', '4', '5', '6']) assert.equal(matchesGradeLevel(primary, gl), true, `GL${gl}`);
  for (const gl of ['7', '8', '9', '10', '11', '12', 'early']) assert.equal(matchesGradeLevel(primary, gl), false, `GL${gl}`);
  const senior = { curricula: ['WAEC'], subjects: ['Physics'] };
  for (const gl of ['10', '11', '12']) assert.equal(matchesGradeLevel(senior, gl), true, `GL${gl}`);
  assert.equal(matchesGradeLevel(senior, '9'), false);
  const none = { curricula: ['Nigerian (NERDC)'], subjects: ['Mathematics'] };
  for (const gl of ['early', '1', '6', '7', '9', '10', '12']) {
    assert.equal(matchesGradeLevel(none, gl), false, 'no stage evidence = no class match');
  }
  assert.equal(matchesGradeLevel(none, 'All'), true, 'All = no filtering');
  assert.equal(matchesGradeLevel(primary, 'All'), true);
});

// ── Unit: the directory filter applies class before pagination ─────
test('unit: filterDirectoryTeachers filters by class over curricula + subjects (curriculums fallback)', () => {
  const pool = [
    { uid: 'prim', curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'] },
    { uid: 'jss', curriculums: ['Junior Secondary (Ages 11-14)'], subjects: ['English Language'] }, // legacy key
    { uid: 'ss', curricula: ['WAEC'], subjects: ['Physics'] },
    { uid: 'none', curricula: ['Cambridge'], subjects: ['Mathematics'] },
  ];
  const pick = (q) => filterDirectoryTeachers(pool, q).map(t => t.uid);
  assert.deepEqual(pick({ class: '4' }), ['prim']);
  assert.deepEqual(pick({ class: '8' }), ['jss'], 'curriculums fallback must feed the class matcher');
  assert.deepEqual(pick({ class: '12' }), ['ss']);
  assert.deepEqual(pick({ class: 'early' }), []);
  assert.deepEqual(pick({}), ['prim', 'jss', 'ss', 'none'], 'no class param = no class filtering');
  assert.deepEqual(pick({ class: '4', subject: 'Physics' }), [], 'class composes with subject');
  assert.deepEqual(pick({ class: '12', subject: 'Physics' }), ['ss']);
});

// ── API behaviour against the seeded database ───────────────────────
const BIO = 'Dedicated tutor with a long record of helping students excel in class and in external examinations.';
const INTERVIEW_ANSWER = 'When I was in secondary school a teacher stayed after class to help me understand mathematics using examples from everyday life, and that patience changed how I saw learning. I have carried that lesson into my own tutoring: when a student loses interest, I connect the topic to their world, break it into small wins, and build confidence step by step until curiosity returns.';
const seedTeacher = async (token, i, overrides = {}) => {
  const uid = `${RUN}${token}${i}`;
  // Completed application (5 Dec 2026 verification redesign): the public
  // pool features only registration-complete teachers, so seeded fixtures
  // carry every application field; each fixture's own overrides win.
  const record = {
    uid, id: uid,
    name: `Class ${token} Teacher ${i} ${RUN}`,
    username: `${RUN}${token}${i}`,
    bio: BIO,
    subjects: ['Mathematics'],
    curricula: ['Primary (Ages 6-11)'],
    rate: 400000,
    status: 'verified',
    verified: true,
    cities: ['Lagos'],
    neighborhoods: ['Ikeja'],
    location: 'Lagos, Nigeria',
    lessonModes: ['online'],
    online: true,
    whatsapp: '08030001122',
    languages: ['English'],
    avatar: 'https://res.cloudinary.com/eduvistar/image/upload/teacher-photo.jpg',
    photoStandardMet: true,
    yearsExperience: 5,
    qualification: 'B.Ed Mathematics',
    qualificationInstitution: 'University of Lagos',
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: INTERVIEW_ANSWER,
    examBodies: ['WAEC'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ...overrides,
  };
  if (!overrides.subjectQualifications) {
    record.subjectQualifications = Object.fromEntries(
      (record.subjects || []).map(s => [s, `Degree and classroom experience teaching ${s}`])
    );
  }
  await db.insert('teachers', record);
  return uid;
};

test('api: class pages at the grid page size — total is the class-filtered set', async () => {
  for (let i = 0; i < 15; i++) await seedTeacher('gl', i);
  for (let i = 0; i < 3; i++) await seedTeacher('gl', `s${i}`, { curricula: ['WAEC'] });

  const p1 = await api(`/api/teachers?q=${RUN}gl&class=4&page=1&pageSize=12`);
  assert.equal(p1.status, 200);
  assert.equal(p1.json.total, 15, 'Grade Level 4 counts the Primary-band teachers');
  assert.equal(p1.json.teachers.length, 12);

  const p2 = await api(`/api/teachers?q=${RUN}gl&class=4&page=2&pageSize=12`);
  assert.equal(p2.json.total, 15);
  assert.equal(p2.json.teachers.length, 3, 'page 2 carries the remainder');
  const uids = new Set([...p1.json.teachers, ...p2.json.teachers].map(t => t.uid));
  assert.equal(uids.size, 15, 'pages must not overlap or drop records');

  // Every Grade Level inside the Primary band returns the same set —
  // the record does not narrow within a band.
  const g1 = await api(`/api/teachers?q=${RUN}gl&class=1&page=1&pageSize=12`);
  const g6 = await api(`/api/teachers?q=${RUN}gl&class=6&page=1&pageSize=12`);
  assert.equal(g1.json.total, 15);
  assert.equal(g6.json.total, 15);

  const senior = await api(`/api/teachers?q=${RUN}gl&class=11&page=1&pageSize=12`);
  assert.equal(senior.json.total, 3, 'Grade Level 11 counts only the SS-band (WAEC) teachers');

  const junior = await api(`/api/teachers?q=${RUN}gl&class=8&page=1&pageSize=12`);
  assert.equal(junior.json.total, 0, 'no JSS-band teachers were seeded');
});

test('api: class composes with subject, level and the price-tier range params', async () => {
  await seedTeacher('cp', 'cheap', { subjects: ['Physics'], rate: 300000 });
  await seedTeacher('cp', 'pricey', { subjects: ['Physics'], rate: 600000 });
  await seedTeacher('cp', 'senior', { subjects: ['Physics'], curricula: ['WAEC'], rate: 300000 });

  const phys = await api(`/api/teachers?q=${RUN}cp&class=3&subject=Physics&page=1&pageSize=12`);
  assert.equal(phys.json.total, 2, 'subject narrows within the class set (the WAEC tutor is not Primary band)');

  const under = await api(`/api/teachers?q=${RUN}cp&class=3&rateMax=350000&page=1&pageSize=12`);
  assert.equal(under.json.total, 1);
  assert.equal(under.json.teachers[0].uid, `${RUN}cpcheap`);

  const withLevel = await api(`/api/teachers?q=${RUN}cp&class=3&level=primary&page=1&pageSize=12`);
  assert.equal(withLevel.json.total, 2, 'class composes with the existing level filter');
  const crossed = await api(`/api/teachers?q=${RUN}cp&class=3&level=secondary&page=1&pageSize=12`);
  assert.equal(crossed.json.total, 0, 'a Primary-band tutor does not leak into a secondary level + primary class crossing');
});

test('api: a bare class param engages directory mode (paged shape, not the legacy array)', async () => {
  await seedTeacher('bare', 1);
  const r = await api(`/api/teachers?class=2&q=${RUN}bare`);
  assert.equal(r.status, 200);
  assert.ok(!Array.isArray(r.json), 'class must engage the paged directory mode');
  assert.equal(r.json.total, 1);
  assert.equal(r.json.teachers[0].uid, `${RUN}bare1`);
});
