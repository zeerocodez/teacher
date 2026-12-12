// Homepage pagination follow-up (Emmanuel, 4 Dec 2026: "It's loading
// all the tutors at once!! What if we have 1000 tutors?"). The homepage
// grid now pages through GET /api/teachers' server-paginated directory
// mode like the standalone directory does. These tests pin the pieces
// that are new with this change:
//   1. The `level` directory filter — the homepage's HOME_LEVELS
//      buckets (hero search + grid chips) applied server-side by
//      filterDirectoryTeachers, over curricula + subjects with the
//      curriculums fallback, so totals reflect the level-filtered set.
//   2. Level + subject + price-range params composing BEFORE
//      pagination over HTTP, with the grid's page size (12).
// The endpoint's other modes and the no-params legacy shape are
// pinned by homepageScale.test.js and stay untouched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'homepage-pagination-test-secret';
process.env.DB_ENCRYPTION_KEY = 'homepage-pagination-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { filterDirectoryTeachers } = await import('../server/lib/teacherDirectory.js');

const RUN = `hp${Date.now().toString(36)}`;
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

// ── Unit: the level filter applies the shared homepage buckets ──────
test('unit: level filter matches the HOME_LEVELS buckets over curricula + subjects', () => {
  const pool = [
    { uid: 'prim', curricula: ['Primary School Curriculum'], subjects: ['Mathematics'] },
    { uid: 'exam', curriculums: ['WAEC'], subjects: ['Physics'] }, // legacy curriculums key
    { uid: 'adult', curricula: ['British Curriculum'], subjects: ['Adult Professional English'] },
    { uid: 'none', curricula: ['Nigerian Curriculum'], subjects: ['Mathematics'] },
  ];
  const pick = (q) => filterDirectoryTeachers(pool, q).map(t => t.uid);
  assert.deepEqual(pick({ level: 'primary' }), ['prim']);
  assert.deepEqual(pick({ level: 'exams' }), ['exam'], 'curriculums fallback must feed the level matcher');
  assert.deepEqual(pick({ level: 'adult' }), ['adult']);
  assert.deepEqual(pick({ level: 'early' }), [], 'a teacher with no level evidence matches no bucket');
  assert.deepEqual(pick({}), ['prim', 'exam', 'adult', 'none'], 'no level param = no level filtering');
});

// ── Unit: declared classes decide stage buckets (12 Dec 2026 audit) ──
// Joshua Praise Oginni's live record shape: gradeLevels 2–12 declared,
// curricula naming boards (incl. Montessori), examBodies declared —
// yet level=primary returned 0 and level=early wrongly included him.
test('unit: gradeLevels declaration + examBodies feed level and stage filters', () => {
  const joshua = {
    uid: 'praise-eng',
    subjects: ['English Language', 'English Phonics', 'Literature-in-English'],
    curricula: ['Nigerian (NERDC)', 'British (Cambridge)', 'Montessori'],
    gradeLevels: ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    examBodies: ['WAEC', 'NECO', 'JAMB', 'BECE', 'Common Entrance', 'IGCSE'],
  };
  const seniorOnly = { uid: 'senior', subjects: ['Physics'], curricula: ['Primary School Curriculum'], gradeLevels: ['10', '11', '12'] };
  const pool = [joshua, seniorOnly];
  const pick = (q) => filterDirectoryTeachers(pool, q).map(t => t.uid);
  assert.deepEqual(pick({ level: 'primary' }), ['praise-eng'], 'declared Grade Levels 2–6 are Primary; a senior-only declaration is not widened by a Primary curriculum string');
  assert.deepEqual(pick({ level: 'secondary' }), ['praise-eng', 'senior']);
  assert.deepEqual(pick({ level: 'early' }), [], 'no early class declared — Montessori board alone must not widen');
  assert.deepEqual(pick({ level: 'exams' }), ['praise-eng'], 'declared examBodies are exams evidence');
  assert.deepEqual(pick({ stage: 'Primary' }), ['praise-eng']);
  assert.deepEqual(pick({ stage: 'WAEC_JAMB' }), ['praise-eng']);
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
    name: `Page ${token} Teacher ${i} ${RUN}`,
    username: `${RUN}${token}${i}`,
    bio: BIO,
    subjects: ['Mathematics'],
    curricula: ['Primary School Curriculum'],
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

test('api: level pages at the grid page size — total is the level-filtered set', async () => {
  for (let i = 0; i < 15; i++) await seedTeacher('lv', i);
  for (let i = 0; i < 3; i++) await seedTeacher('lv', `x${i}`, { curricula: ['WAEC'] });

  const p1 = await api(`/api/teachers?q=${RUN}lv&level=primary&page=1&pageSize=12`);
  assert.equal(p1.status, 200);
  assert.equal(p1.json.total, 15, 'total counts only the primary-level teachers');
  assert.equal(p1.json.page, 1);
  assert.equal(p1.json.pageSize, 12);
  assert.equal(p1.json.teachers.length, 12);

  const p2 = await api(`/api/teachers?q=${RUN}lv&level=primary&page=2&pageSize=12`);
  assert.equal(p2.json.total, 15);
  assert.equal(p2.json.teachers.length, 3, 'page 2 carries the remainder, then the set is exhausted');

  const uids = new Set([...p1.json.teachers, ...p2.json.teachers].map(t => t.uid));
  assert.equal(uids.size, 15, 'pages must not overlap or drop records');

  const exams = await api(`/api/teachers?q=${RUN}lv&level=exams&page=1&pageSize=12`);
  // Re-pinned 12 Dec 2026: declared examBodies are exams evidence, and
  // every seeded fixture declares WAEC — so all 18 match, not only the
  // 3 whose curricula string says WAEC.
  assert.equal(exams.json.total, 18);
  assert.ok(exams.json.teachers.every(t => (t.examBodies || []).includes('WAEC')));
});

test('api: level composes with subject and the price-tier range params', async () => {
  await seedTeacher('cp', 'cheap', { subjects: ['Physics'], rate: 300000 });
  await seedTeacher('cp', 'pricey', { subjects: ['Physics'], rate: 600000 });
  await seedTeacher('cp', 'maths', { subjects: ['Mathematics'], rate: 300000 });

  const phys = await api(`/api/teachers?q=${RUN}cp&level=primary&subject=Physics&page=1&pageSize=12`);
  assert.equal(phys.json.total, 2, 'subject narrows within the level set');

  // The grid's "Under ₦3,500/hr" tier is rateMax=350000 (minor units).
  const under = await api(`/api/teachers?q=${RUN}cp&level=primary&rateMax=350000&page=1&pageSize=12`);
  assert.equal(under.json.total, 2);
  assert.ok(under.json.teachers.every(t => Number(t.rate) <= 350000));

  // The "Above ₦5,000/hr" tier is rateMin=500001.
  const above = await api(`/api/teachers?q=${RUN}cp&level=primary&rateMin=500001&page=1&pageSize=12`);
  assert.equal(above.json.total, 1);
  assert.equal(above.json.teachers[0].uid, `${RUN}cppricey`);
});

test('api: a bare level param engages directory mode (paged shape, not the legacy array)', async () => {
  await seedTeacher('bare', 1);
  const r = await api(`/api/teachers?level=primary&q=${RUN}bare`);
  assert.equal(r.status, 200);
  assert.ok(!Array.isArray(r.json), 'level must engage the paged directory mode');
  assert.equal(r.json.total, 1);
  assert.equal(r.json.teachers[0].uid, `${RUN}bare1`);
});
