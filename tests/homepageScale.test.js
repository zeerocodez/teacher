// Homepage scale redesign — the homepage must not load/render every
// teacher at once. These tests pin the three GET /api/teachers modes:
//   1. Legacy (no params): full public records, plain array — unchanged.
//   2. Showcase (?showcase=1): up to 8 SLIM records in a deterministic
//      daily rotation (seeded only by the Africa/Lagos date), weighted
//      Grade A > Grade B > Freemium, with the whole pool cycling through.
//   3. Directory (?page=&pageSize=&filters): filters run BEFORE
//      pagination; the response is { teachers: [slim], total, page,
//      pageSize }; subject=Others mirrors Marketplace's Others bucket.
// Plus source pins for the client wiring (showcase on the homepage,
// 'tutors' view, booking hydration for slim records).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'homepage-scale-test-secret';
process.env.DB_ENCRYPTION_KEY = 'homepage-scale-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const {
  selectShowcaseTeachers,
  filterDirectoryTeachers,
  parseDirectoryPagination,
  toSlimTeacherRecord,
  experienceLevelOf,
  sortDirectoryTeachers,
  lagosDateString,
} = await import('../server/lib/teacherDirectory.js');

const RUN = `hs${Date.now().toString(36)}`;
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

// ── Showcase selection: pure-function behaviour ─────────────────────────────
const syntheticPool = () => {
  const pool = [];
  for (let i = 0; i < 30; i++) {
    const grade = i < 10 ? 'Grade A' : i < 20 ? 'Grade B' : 'Freemium';
    pool.push({ uid: `pool-${String(i).padStart(2, '0')}`, _grade: grade });
  }
  return pool;
};
const gradeOfSynthetic = (t) => t._grade;
const dayString = (offset) => new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10);

test('showcase: same date always selects the same set (deterministic)', () => {
  const pool = syntheticPool();
  const a = selectShowcaseTeachers(pool, { dateString: '2026-12-01', gradeOf: gradeOfSynthetic });
  const b = selectShowcaseTeachers(pool, { dateString: '2026-12-01', gradeOf: gradeOfSynthetic });
  assert.deepEqual(a.map(t => t.uid), b.map(t => t.uid));
  assert.equal(a.length, 8);
  // Pool order must not matter — instances may load records in any order.
  const shuffled = [...pool].reverse();
  const c = selectShowcaseTeachers(shuffled, { dateString: '2026-12-01', gradeOf: gradeOfSynthetic });
  assert.deepEqual(c.map(t => t.uid), a.map(t => t.uid));
});

test('showcase: the selection rotates across days', () => {
  const pool = syntheticPool();
  const sets = new Set();
  for (let d = 0; d < 10; d++) {
    const picked = selectShowcaseTeachers(pool, { dateString: dayString(d), gradeOf: gradeOfSynthetic });
    sets.add(picked.map(t => t.uid).join(','));
  }
  assert.ok(sets.size > 1, 'ten consecutive days must not all show the identical set');
});

test('showcase: Grade A surfaces more than Grade B, Grade B more than Freemium', () => {
  const pool = syntheticPool();
  const counts = { 'Grade A': 0, 'Grade B': 0, 'Freemium': 0 };
  for (let d = 0; d < 120; d++) {
    const picked = selectShowcaseTeachers(pool, { dateString: dayString(d), gradeOf: gradeOfSynthetic });
    for (const t of picked) counts[t._grade] += 1;
  }
  assert.ok(counts['Grade A'] > counts['Grade B'], `Grade A (${counts['Grade A']}) should out-surface Grade B (${counts['Grade B']})`);
  assert.ok(counts['Grade B'] > counts['Freemium'], `Grade B (${counts['Grade B']}) should out-surface Freemium (${counts['Freemium']})`);
});

test('showcase: every pooled teacher appears within a simulated window', () => {
  const pool = syntheticPool();
  const seen = new Set();
  for (let d = 0; d < 120; d++) {
    const picked = selectShowcaseTeachers(pool, { dateString: dayString(d), gradeOf: gradeOfSynthetic });
    for (const t of picked) seen.add(t.uid);
  }
  assert.equal(seen.size, 30, 'all 30 teachers should appear within 120 days of rotation');
});

test('showcase: a pool at or below the cap is returned whole', () => {
  const pool = syntheticPool().slice(0, 5);
  const picked = selectShowcaseTeachers(pool, { dateString: '2026-12-01', gradeOf: gradeOfSynthetic });
  assert.equal(picked.length, 5);
});

test('lagosDateString: dates resolve in Africa/Lagos, not UTC', () => {
  assert.equal(lagosDateString(new Date('2026-12-01T10:00:00Z')), '2026-12-01');
  assert.equal(lagosDateString(new Date('2026-12-01T23:30:00Z')), '2026-12-02');
});

// ── Directory filters / slim records: pure-function behaviour ───────────────
test('filters: subject=Others matches only subjects outside the standard list', () => {
  // Fixture note (2 Dec 2026, subject expansion): teacher 'c' previously
  // carried 'Yoruba Language' as its outside-list subject and was expected
  // in Others — but that encoded a drift bug: the server's standard list
  // had only 13 entries and omitted school subjects the client catalogue
  // (and Marketplace's standardSubjects) always treated as standard, so
  // the server and the client disagreed on Others. STANDARD_SUBJECTS is
  // now built from the canonical catalogue (src/utils/subjectCatalogue.js),
  // 'Yoruba Language' is standard on the server too, and 'c' here carries
  // a genuinely non-catalogue subject instead. Both assertions below are
  // unchanged from the original test.
  const pool = [
    { uid: 'a', subjects: ['Mathematics'] },
    { uid: 'b', subjects: ['Astrology'] },
    { uid: 'c', subjects: ['Mathematics', 'Astrology'] },
    { uid: 'd', subjects: ['Others'] },
  ];
  const others = filterDirectoryTeachers(pool, { subject: 'Others' }).map(t => t.uid);
  assert.deepEqual(others.sort(), ['b', 'c', 'd']);
  const maths = filterDirectoryTeachers(pool, { subject: 'mathematics' }).map(t => t.uid);
  assert.deepEqual(maths.sort(), ['a', 'c']);
  // The drift fix, pinned: a catalogue-subject teacher is never Others.
  const yoruba = filterDirectoryTeachers([{ uid: 'y', subjects: ['Yoruba Language'] }], { subject: 'Others' });
  assert.deepEqual(yoruba, []);
});

test('filters: experience levels mirror the card derivation', () => {
  assert.equal(experienceLevelOf({ yearsExperience: 8 }), 'senior');
  assert.equal(experienceLevelOf({ yearsExperience: 4 }), 'intermediate');
  assert.equal(experienceLevelOf({ yearsExperience: 1 }), 'foundation');
  const pool = [
    { uid: 's', yearsExperience: 9 },
    { uid: 'f', yearsExperience: 2 },
  ];
  assert.deepEqual(filterDirectoryTeachers(pool, { experience: 'senior' }).map(t => t.uid), ['s']);

  // PR #53 honesty rule (refresh-merge alignment): unknown experience
  // derives NO level — it is never inferred from grade, tier or
  // verification status — and matches NO experience filter bucket,
  // exactly as the client's getTutorExperience treats it.
  assert.equal(experienceLevelOf(null), null);
  assert.equal(experienceLevelOf({}), null);
  assert.equal(experienceLevelOf({ tier: 'Grade A', verified: true }), null);
  assert.equal(experienceLevelOf({ tier: 'Grade B', verified: true, bio: 'Passionate about teaching mathematics.' }), null);
  const mixed = [
    { uid: 's', yearsExperience: 9 },
    { uid: 'u', tier: 'Grade B', verified: true },
  ];
  for (const level of ['senior', 'intermediate', 'foundation']) {
    assert.deepEqual(
      filterDirectoryTeachers(mixed, { experience: level }).map(t => t.uid),
      level === 'senior' ? ['s'] : [],
      `unknown experience must match no bucket (${level})`
    );
  }
  // …and weighs 0 in the "Most Experienced" sort, below every stated level.
  const sorted = sortDirectoryTeachers([
    { uid: 'u', tier: 'Grade B', verified: true },
    { uid: 'f', yearsExperience: 2 },
  ], 'experience');
  assert.deepEqual(sorted.map(t => t.uid), ['f', 'u']);
});

test('pagination params: defaults are page 1 / 24, pageSize is capped', () => {
  assert.deepEqual(parseDirectoryPagination({}), { page: 1, pageSize: 24 });
  assert.deepEqual(parseDirectoryPagination({ page: '3', pageSize: '10' }), { page: 3, pageSize: 10 });
  assert.deepEqual(parseDirectoryPagination({ page: '-2', pageSize: '500' }), { page: 1, pageSize: 100 });
});

test('slim records: heavy fields excluded, card + grade fields kept', () => {
  const full = {
    uid: 'x', id: 'x', username: 'x', name: 'X Teacher',
    subjects: ['Mathematics'], curricula: ['WAEC'], cities: ['Lagos'], location: 'Lagos, Nigeria',
    rate: 400000, rating: 4.5, reviewsCount: 3, avatar: 'https://img.example/x.png',
    videoUrl: '', lessonModes: ['online'], online: true, verified: true, status: 'verified',
    tier: 'Grade B', badges: [], trustShield: { identityVerified: true },
    yearsExperience: 6, bio: 'A real bio that is long enough to matter.',
    availability: { Monday: ['9:00 AM'] }, neighborhoods: ['Lekki'], linkedin: 'https://linkedin.example/x',
  };
  const slim = toSlimTeacherRecord(full, { includeBio: true });
  assert.ok(!('availability' in slim), 'availability grid must be excluded');
  assert.ok(!('neighborhoods' in slim), 'neighbourhoods must be excluded');
  assert.ok(!('linkedin' in slim), 'linkedin must be excluded');
  assert.equal(slim.bio, full.bio);
  assert.equal(slim.yearsExperience, 6);
  assert.deepEqual(slim.trustShield, { identityVerified: true });
  const noBio = toSlimTeacherRecord(full);
  assert.ok(!('bio' in noBio), 'bio is opt-in');
});

// ── API behaviour against the seeded database ───────────────────────────────
const BIO = 'Dedicated tutor with a long record of helping students excel in class and in external examinations.';
const INTERVIEW_ANSWER = 'When I was in secondary school a teacher stayed after class to help me understand mathematics using examples from everyday life, and that patience changed how I saw learning. I have carried that lesson into my own tutoring: when a student loses interest, I connect the topic to their world, break it into small wins, and build confidence step by step until curiosity returns.';
const seedTeacher = async (token, i, overrides = {}) => {
  const uid = `${RUN}${token}${i}`;
  // Completed application (5 Dec 2026 verification redesign): the public
  // pool features only registration-complete teachers, so seeded fixtures
  // carry every application field; each fixture's own overrides win.
  const record = {
    uid, id: uid,
    name: `Scale ${token} Teacher ${i} ${RUN}`,
    username: `${RUN}${token}${i}`,
    bio: BIO,
    subjects: ['Mathematics'],
    curricula: ['WAEC'],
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

test('api: no-params response keeps the legacy shape (array of full records)', async () => {
  await seedTeacher('lg', 1);
  const r = await api('/api/teachers');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json), 'legacy mode must return a plain array');
  assert.ok(r.headers.get('x-total-count'), 'legacy mode keeps X-Total-Count');
  const mine = r.json.find(t => t.uid === `${RUN}lg1`);
  assert.ok(mine, 'seeded teacher is listed');
  assert.ok(mine.availability && typeof mine.availability === 'object', 'full records still carry availability');
});

test('api: pagination math — total reflects the filtered set, pages slice it', async () => {
  for (let i = 0; i < 30; i++) await seedTeacher('pg', i);
  const p1 = await api(`/api/teachers?q=${RUN}pg&page=1&pageSize=24`);
  assert.equal(p1.status, 200);
  assert.equal(p1.json.total, 30);
  assert.equal(p1.json.page, 1);
  assert.equal(p1.json.pageSize, 24);
  assert.equal(p1.json.teachers.length, 24);
  const p2 = await api(`/api/teachers?q=${RUN}pg&page=2&pageSize=24`);
  assert.equal(p2.json.total, 30);
  assert.equal(p2.json.teachers.length, 6);
  const uids = new Set([...p1.json.teachers, ...p2.json.teachers].map(t => t.uid));
  assert.equal(uids.size, 30, 'pages must not overlap or drop records');
});

test('api: filters run before pagination (subject + Others)', async () => {
  for (let i = 0; i < 4; i++) await seedTeacher('fl', `p${i}`, { subjects: ['Physics'] });
  for (let i = 0; i < 2; i++) await seedTeacher('fl', `a${i}`, { subjects: ['Astrology'] });
  const phys = await api(`/api/teachers?q=${RUN}fl&subject=Physics&page=1&pageSize=2`);
  assert.equal(phys.json.total, 4, 'total counts the filtered set, not the page');
  assert.equal(phys.json.teachers.length, 2);
  const phys2 = await api(`/api/teachers?q=${RUN}fl&subject=Physics&page=2&pageSize=2`);
  assert.equal(phys2.json.teachers.length, 2);
  const others = await api(`/api/teachers?q=${RUN}fl&subject=Others&page=1&pageSize=24`);
  assert.equal(others.json.total, 2, 'Others = the non-standard-subject teachers only');
  assert.ok(others.json.teachers.every(t => t.subjects.includes('Astrology')));
});

test('api: mode, experience and city-hub filters', async () => {
  await seedTeacher('md', 'h1', { lessonModes: ['home'] });
  await seedTeacher('md', 'h2', { lessonModes: ['home', 'online'] });
  await seedTeacher('md', 'o1', { lessonModes: ['online'] });
  const home = await api(`/api/teachers?q=${RUN}md&mode=home&page=1`);
  assert.equal(home.json.total, 2);

  await seedTeacher('xp', 's', { yearsExperience: 9 });
  await seedTeacher('xp', 'f', { yearsExperience: 1 });
  const senior = await api(`/api/teachers?q=${RUN}xp&experience=senior&page=1`);
  assert.equal(senior.json.total, 1);
  assert.equal(senior.json.teachers[0].uid, `${RUN}xps`);

  await seedTeacher('ct', 'lekki', { neighborhoods: ['Lekki Phase 1'] });
  const island = await api(`/api/teachers?q=${RUN}ct&city=Lagos_Island&page=1`);
  assert.equal(island.json.total, 1);
  const abuja = await api(`/api/teachers?q=${RUN}ct&city=Abuja&page=1`);
  assert.equal(abuja.json.total, 0);
});

test('api: directory records are slim (no availability grid)', async () => {
  const r = await api(`/api/teachers?q=${RUN}pg&page=1&pageSize=3`);
  assert.ok(r.json.teachers.length > 0);
  for (const t of r.json.teachers) {
    assert.ok(!('availability' in t), 'slim records must not carry the availability grid');
    assert.ok(!('neighborhoods' in t), 'slim records must not carry neighbourhoods');
    assert.equal(typeof t.bio, 'string', 'directory slim records keep the bio excerpt');
  }
});

test('api: showcase returns at most 8 slim records, deterministically', async () => {
  const a = await api('/api/teachers?showcase=1');
  assert.equal(a.status, 200);
  assert.ok(Array.isArray(a.json));
  assert.ok(a.json.length >= 1 && a.json.length <= 8);
  assert.ok(Number(a.headers.get('x-total-count')) >= 30, 'X-Total-Count carries the full pool size');
  for (const t of a.json) assert.ok(!('availability' in t), 'showcase records are slim');
  const b = await api('/api/teachers?showcase=1');
  assert.deepEqual(b.json.map(t => t.uid), a.json.map(t => t.uid), 'same day, same set, any instance');
});

// ── Client wiring pins ──────────────────────────────────────────────────────
const readSrc = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

test('client: homepage renders the showcase; the directory is its own view', () => {
  // UPDATED 4 Dec 2026 (Emmanuel's italki-pattern redesign): the
  // homepage no longer renders the rotating 8-tutor showcase — it
  // renders the full live tutor grid (HomeTutorGrid, fed by
  // GET /api/teachers) because "the marketplace IS the homepage".
  // The directory remains its own server-paginated view, and the
  // grid wires View All Tutors into it exactly as the showcase did.
  const app = readSrc('src/App.jsx');
  assert.ok(app.includes('<HomeTutorGrid'), 'homepage must render the live tutor grid');
  assert.ok(!app.includes('<TutorShowcase'), 'the rotating showcase must not return to the homepage');
  assert.ok(app.includes("currentView === 'tutors'"), 'the directory must be a currentView');
  assert.ok(app.includes('serverPaginated'), 'the directory view must use server pagination');
  assert.ok(app.includes('onViewAll={handleViewAllTutors}'), 'the grid must wire View All Tutors');
});

test('client: booking hydrates slim records before the modal sees them', () => {
  const app = readSrc('src/App.jsx');
  assert.ok(app.includes('ensureFullTeacherRecord'), 'booking must hydrate the full record');
  // Re-pinned 7 Dec 2026 (CI-green fix): this test originally pinned
  // the literal '/teachers/${uid}' fetch inside App.jsx. Commit
  // 98ed661 (Commission 9, 5 Dec 2026) deliberately factored that
  // fetch into the shared helper src/utils/freshTeacherRecord.js so
  // the booking modal and the slot pickers share one
  // always-refetch rule (a stale grid had hidden a teacher's new
  // slot from a parent's reschedule picker). ensureFullTeacherRecord
  // now delegates to the helper; the single-teacher endpoint literal
  // lives there. Both halves of the rule are pinned below.
  assert.ok(app.includes('fetchFreshTeacherRecord'), 'hydration must delegate to the shared fresh-record helper');
  const helper = readSrc('src/utils/freshTeacherRecord.js');
  assert.ok(helper.includes('/teachers/${teacherId}'), 'hydration must use the single-teacher endpoint');
});

test('client: directory fetches pages and keeps an Others subject option', () => {
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(dir.includes("params.set('page'"), 'directory must send page params');
  assert.ok(dir.includes("'Others'"), 'directory subject options must include Others');
  const showcase = readSrc('src/components/TutorShowcase.jsx');
  assert.ok(showcase.includes('showcase=1'), 'showcase must fetch the showcase mode');
  assert.ok(showcase.includes('View All Tutors'), 'showcase must offer the full directory');
});
