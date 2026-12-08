// Subject catalogue expansion tests.
// Owner directive (Emmanuel, 2 Dec 2026): "expand the tutoring offers
// available to include these" — the adult/self-learner pursuits — extended
// the same evening with a fifth group of top digital skills ("include AI,
// AI image and video generation, remote sales, tech sales etc. include top
// rated digital skills") and "AI Automation" added minutes later.
//
// The catalogue now lives in ONE canonical module
// (src/utils/subjectCatalogue.js) imported by every surface that offers or
// filters by subjects — before this build each surface kept its own copy
// of the list. The expansion adds 26 subjects in 5 groups on top of the
// untouched 21-subject school catalogue:
//   Languages:               French Language, Spanish Language, German Language
//   Music:                   Piano & Keyboard, Guitar, Violin,
//                            Singing & Voice Training, Music Theory
//   Tech & Skills:           Python Programming, Web Development,
//                            Data Analysis, Public Speaking & Communication
//   Exams & Certifications:  IELTS Preparation, SAT Preparation,
//                            Accounting (ACCA/ICAN)
//   Digital, AI & Sales:     Artificial Intelligence (AI), AI Automation,
//                            AI Image & Video Generation, Digital Marketing,
//                            Social Media Marketing & Management,
//                            Content Creation & Video Editing, Graphic Design,
//                            UI/UX Design, Copywriting, Remote Sales, Tech Sales
//
// New subjects initially have few or no teachers: they are REQUESTABLE
// (demand capture through the request-a-tutor flow), never presented as
// staffed availability. The directory empty state for a specific subject
// routes to the request form with that subject pre-selected.
//
// Amendment (8 Dec 2026, catalogue expansion): the catalogue grew again
// at Emmanuel's direction — 48 → 69 subjects, the school group ordered
// by level (Pre-Primary → Primary → Post-Primary), the combined coding
// entry split in two, and nine more expansion subjects across Languages,
// Music, Tech & Skills and Exams & Certifications. The pins below were
// re-pinned with the new lists; the demand-capture contract above is
// unchanged and covers the new subjects the same way.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'subject-expansion-test-secret';
process.env.DB_ENCRYPTION_KEY = 'subject-expansion-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const { SUBJECT_GROUPS, ALL_SUBJECTS, EXPANSION_SUBJECTS } = await import('../src/utils/subjectCatalogue.js');
const { STANDARD_SUBJECTS, matchesSubjectFilter } = await import('../server/lib/teacherDirectory.js');
const { matchTutorsForRequest } = await import('../server/lib/matching.js');

// RE-PINNED 7 Dec 2026 (subject taxonomy expansion): 'Early Literacy &
// Numeracy' added after 'Quantitative Reasoning' at Emmanuel's
// direction — the one genuinely new subject from the concept-list
// review (spec: teacher-fixes/SUBJECT_TAXONOMY_EXPANSION.md §5). The
// school list is otherwise in its original order.
// RE-PINNED AGAIN 8 Dec 2026 (catalogue expansion, Emmanuel: "expand
// our skill and subject catalogues" + "Our focus at the start are pre
// primary, and primary courses. Then post primary courses, etc"): the
// school list is now ordered BY LEVEL — Pre-Primary, Primary,
// Post-Primary — and gained Geography, History, Social Studies, Civic
// Education, Agricultural Science, Business Studies, Home Economics,
// Financial Accounting, Computer Studies & ICT, Creative Writing and
// Verbal Reasoning; the combined coding entry split into 'Coding &
// Programming' + 'Robotics' (the combined value survives as a legacy
// form in the server/Marketplace standard lists). The expansion groups
// gained Chinese (Mandarin), Arabic, Drums & Percussion, Financial
// Literacy, Entrepreneurship, Photography, TOEFL Preparation, GMAT
// Preparation and GRE Preparation. 48 → 69 subjects total.
const SCHOOL_SUBJECTS = [
  'Early Literacy & Numeracy', 'English Phonics',
  'Mathematics', 'English Language', 'Quantitative Reasoning', 'Verbal Reasoning',
  'Basic Science', 'Social Studies', 'Civic Education', 'Nigerian Culture & Heritage',
  'Christian Religious Studies', 'Yoruba Language', 'Igbo Language', 'Hausa Language',
  'Efik Language', 'Ibibio Language', 'Computer Studies & ICT', 'Creative Writing',
  'Home Economics', 'Agricultural Science',
  'Further Mathematics', 'Physics', 'Chemistry', 'Biology', 'Literature-in-English',
  'Economics', 'Commerce', 'Government', 'Geography', 'History', 'Business Studies',
  'Financial Accounting', 'Coding & Programming', 'Robotics'
];

const EXPANSION = [
  'French Language', 'Spanish Language', 'German Language', 'Chinese (Mandarin)', 'Arabic',
  'Piano & Keyboard', 'Guitar', 'Violin', 'Singing & Voice Training', 'Music Theory',
  'Drums & Percussion',
  'Python Programming', 'Web Development', 'Data Analysis', 'Public Speaking & Communication',
  'Financial Literacy', 'Entrepreneurship', 'Photography',
  'IELTS Preparation', 'SAT Preparation', 'Accounting (ACCA/ICAN)',
  'TOEFL Preparation', 'GMAT Preparation', 'GRE Preparation',
  'Artificial Intelligence (AI)', 'AI Automation', 'AI Image & Video Generation',
  'Digital Marketing', 'Social Media Marketing & Management',
  'Content Creation & Video Editing', 'Graphic Design', 'UI/UX Design',
  'Copywriting', 'Remote Sales', 'Tech Sales'
];

// ── The canonical catalogue ─────────────────────────────────────────────────
test('catalogue: six groups with the directed labels, school first', () => {
  assert.deepEqual(
    SUBJECT_GROUPS.map(g => g.label),
    ['School Subjects', 'Languages', 'Music', 'Tech & Skills', 'Exams & Certifications', 'Digital, AI & Sales']
  );
});

test('catalogue: school subjects first, in level order (Pre-Primary, Primary, Post-Primary — 8 Dec 2026)', () => {
  assert.deepEqual(SUBJECT_GROUPS[0].subjects, SCHOOL_SUBJECTS);
  assert.deepEqual(ALL_SUBJECTS.slice(0, SCHOOL_SUBJECTS.length), SCHOOL_SUBJECTS);
});

test('catalogue: all 35 expansion subjects present verbatim; 69 unique subjects total (8 Dec 2026)', () => {
  assert.deepEqual(EXPANSION_SUBJECTS, EXPANSION);
  assert.equal(ALL_SUBJECTS.length, 69);
  assert.equal(new Set(ALL_SUBJECTS).size, 69, 'no duplicate subject names');
  for (const s of EXPANSION) assert.ok(ALL_SUBJECTS.includes(s), `catalogue is missing "${s}"`);
});

test('catalogue: "Islamic Studies" stays removed (owner direction, 1 Dec 2026)', () => {
  assert.ok(!ALL_SUBJECTS.includes('Islamic Studies'));
  assert.ok(!ALL_SUBJECTS.some(s => s.toLowerCase().includes('islamic')), 'no Islamic Studies variant may be offered');
});

// ── Every surface reads the canonical list ──────────────────────────────────
test('surfaces: onboarding + dashboard pickers render the catalogue grouped', () => {
  // Re-pinned 5 Dec 2026 (subject dropdowns): the grouped rendering
  // moved into the shared SubjectGroupPicker (one dropdown per
  // category + removable chips, replacing the pill wall). The
  // surfaces render that component; the component is what reads the
  // catalogue grouped. The invariant — pickers offer exactly the
  // canonical catalogue, grouped — is unchanged.
  for (const rel of ['src/components/TeacherOnboarding.jsx', 'src/components/TeacherDashboard.jsx']) {
    const src = readSrc(rel);
    assert.ok(src.includes("from '../utils/subjectCatalogue'"), `${rel} must import the canonical catalogue`);
    assert.ok(src.includes('<SubjectGroupPicker'), `${rel} must render the shared grouped subject picker`);
    assert.ok(src.includes('ALL_SUBJECTS'), `${rel} must derive its offered list from ALL_SUBJECTS`);
  }
  const picker = readSrc('src/components/SubjectGroupPicker.jsx');
  assert.ok(picker.includes("from '../utils/subjectCatalogue'"), 'the shared picker must import the canonical catalogue');
  assert.ok(picker.includes('SUBJECT_GROUPS.map'), 'the shared picker must render the subjects grouped');
});

test('surfaces: directory filter is catalogue-driven and grouped', () => {
  const src = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(src.includes("from '../utils/subjectCatalogue'"), 'TutorDirectory must import the canonical catalogue');
  assert.ok(src.includes('<optgroup'), 'directory subject filter must render grouped options');
  assert.ok(src.includes('defaultList = [...ALL_SUBJECTS]'), 'directory defaults must be the full catalogue');
});

test('surfaces: request form renders the expansion groups and honours the seed', () => {
  const src = readSrc('src/components/RequestTutorModal.jsx');
  assert.ok(src.includes('EXPANSION_GROUPS'), 'request form must render the expansion groups');
  assert.ok(src.includes('setSelectedSubjects(requestSeed.subjects)'), 'request form must apply the demand-capture seed');
});

test('surfaces: homepage offers expansion subjects in the grid dropdown; the request chip wall is gone', () => {
  // RE-PINNED 4 Dec 2026 (homepage prune, Emmanuel: "repeats makes
  // the place crowded"): the homepage "New subjects you can
  // request" card — a second wall of grouped chips — was removed.
  // The expansion subjects are now offered as FILTERS in the tutor
  // grid's grouped Subject dropdown (the canonical catalogue's
  // groups, so a subject with live tutors is found by filtering,
  // never also presented as request-only on the same page), and
  // anything unlisted is covered by the grid's single request line
  // into the same request form, which still renders
  // EXPANSION_GROUPS (pinned above).
  const src = readSrc('src/App.jsx');
  assert.ok(src.includes("from './utils/subjectCatalogue'"), 'App must import the canonical catalogue');
  assert.ok(!src.includes('EXPANSION_GROUPS.map'), 'removed homepage request chip wall is back');
  assert.ok(!src.includes('New subjects you can request'), 'removed homepage request card is back');
  assert.ok(src.includes('requestSeed={requestSeed}'), 'App must pass the seed to the request modal');
  const grid = readSrc('src/components/HomeTutorGrid.jsx');
  assert.ok(grid.includes('SUBJECT_GROUPS'), 'grid subject dropdown must render the canonical groups');
  assert.ok(grid.includes("Don't see your subject?"), 'grid must carry the single request line');
});

test('surfaces: marketplace chips list every expansion subject; standardSubjects derives from the catalogue', () => {
  // RE-PINNED 7 Dec 2026 (subject taxonomy build): Marketplace's
  // hand-copied standardSubjects literal was replaced by a derivation
  // from the canonical catalogue (ALL_SUBJECTS + legacy short forms),
  // closing the drift the taxonomy spec found — the literal had missed
  // six school subjects entirely. The guarantee is unchanged: every
  // expansion subject is standard in Marketplace (matched by its own
  // chip, never bucketed as 'Others'). It is now pinned where it
  // lives: the chips stay literal in the component, and the standard
  // list is pinned by the catalogue import + derivation.
  const src = readSrc('src/components/Marketplace.jsx');
  assert.ok(src.includes("from '../utils/subjectCatalogue'"), 'Marketplace must import the canonical catalogue');
  assert.ok(src.includes('...ALL_SUBJECTS.filter'), 'Marketplace standardSubjects must derive from ALL_SUBJECTS');
  for (const s of EXPANSION) {
    assert.ok(src.includes(`'${s}'`), `Marketplace filter chips are missing '${s}'`);
  }
});

test('surfaces: admin revenue filter offers every expansion subject', () => {
  // RE-PINNED 3 Dec 2026 (admin dashboard simplification, Phase 3): the
  // admin revenue chart whose subject filter this test pinned was a
  // hard-coded drawing with invented figures (₦6.8M/month, ₦1.15M
  // projected commission) and was removed with the fake panels. The
  // guarantee that matters survives where the filter drew from: every
  // expansion subject is a first-class entry in the canonical
  // catalogue. The chart filter itself must stay gone.
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  for (const s of EXPANSION) {
    assert.ok(catalogue.includes(`'${s}'`), `subjectCatalogue is missing "${s}"`);
  }
  const admin = readSrc('src/components/AdminDashboard.jsx');
  assert.ok(!admin.includes('revenueSubjectFilter'), 'the removed revenue chart filter must not return');
});

test('surfaces: server directory standard list is built from the catalogue', () => {
  const src = readSrc('server/lib/teacherDirectory.js');
  assert.ok(src.includes("from '../../src/utils/subjectCatalogue.js'"), 'server directory must import the canonical catalogue');
  for (const s of ALL_SUBJECTS) {
    assert.ok(STANDARD_SUBJECTS.includes(s), `STANDARD_SUBJECTS is missing catalogue subject "${s}"`);
  }
});

// ── Filter behaviour: new subjects match exactly, never via Others ────────
test('filter: a teacher offering only a new subject matches it directly, not Others', () => {
  const guitarTeacher = { subjects: ['Guitar'] };
  assert.equal(matchesSubjectFilter(guitarTeacher, 'Guitar'), true);
  assert.equal(matchesSubjectFilter(guitarTeacher, 'Others'), false);
  const salesTeacher = { subjects: ['Remote Sales'] };
  assert.equal(matchesSubjectFilter(salesTeacher, 'remote sales'), true, 'matching stays case-insensitive');
  assert.equal(matchesSubjectFilter(salesTeacher, 'Others'), false);
});

test('filter: free-form subjects still fall into Others; school behaviour unchanged', () => {
  assert.equal(matchesSubjectFilter({ subjects: ['Underwater Basket Weaving'] }, 'Others'), true);
  assert.equal(matchesSubjectFilter({ subjects: ['Mathematics'] }, 'Mathematics'), true);
  assert.equal(matchesSubjectFilter({ subjects: ['Mathematics'] }, 'Others'), false);
  assert.equal(matchesSubjectFilter({ subjects: ['Mathematics'] }, 'Guitar'), false);
});

// ── Matching: a request for a new subject matches its teacher, and an
//    unstaffed subject simply matches nobody (demand capture, not error) ────
const mkTeacher = (overrides = {}) => ({
  uid: 't_base',
  name: 'Base Teacher',
  subjects: ['Mathematics'],
  curricula: ['WAEC', 'Primary (Ages 6-11)'],
  rate: 600000,
  rating: 4.8,
  reviewsCount: 15,
  verified: true,
  status: 'verified',
  lessonModes: ['home', 'online'],
  cities: ['Lagos', 'Online'],
  neighborhoods: ['Lekki Phase 1'],
  location: 'Lagos, Nigeria',
  availability: { Monday: ['9:00 AM'] },
  bio: 'Experienced teacher with a long, complete professional biography.',
  avatar: 'https://lh3.googleusercontent.com/a/teacher=s400-c',
  ...overrides,
});

test('matching: an IELTS Preparation request matches the teacher who offers it', () => {
  const request = {
    subjects: ['IELTS Preparation'],
    lessonMode: 'Online Tutoring (Global)',
    locationCity: 'Lagos',
    locationArea: '',
    studentClass: 'Adult Education / Languages',
    budget: 'standard',
  };
  const out = matchTutorsForRequest(request, [mkTeacher({ uid: 'ielts1', subjects: ['IELTS Preparation'] })]);
  assert.deepEqual(out.map(m => m.teacherId), ['ielts1']);
});

test('matching: an unstaffed new subject matches nobody and never throws', () => {
  const request = {
    subjects: ['AI Automation'],
    lessonMode: 'Online Tutoring (Global)',
    locationCity: 'Lagos',
    locationArea: '',
    studentClass: 'Adult Education / Languages',
    budget: 'standard',
  };
  assert.deepEqual(matchTutorsForRequest(request, [mkTeacher({})]), []);
  assert.deepEqual(matchTutorsForRequest(request, []), []);
});

// ── Demand capture: the directory empty state routes to the request form ────
test('demand capture: directory empty state offers a subject-seeded request', () => {
  const src = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(src.includes('onRequestTutor(selectedSubject)'), 'empty state must open the request form with the filtered subject');
  assert.ok(src.includes('Request a {selectedSubject} Tutor'), 'empty state CTA must name the subject');
  const app = readSrc('src/App.jsx');
  // RE-PINNED 4 Dec 2026 (homepage prune): the literal
  // openRequestTutor(subject) call lived on the removed Browse by
  // Subject chips. The forwarding guarantee is unchanged — both
  // the directory view and the homepage grid pass their seed
  // through the same wiring into the request seed.
  assert.ok(app.includes('openRequestTutor(seed)'), 'App must forward the subject seed into the request flow');
});

// ── Server: a request for an unstaffed new subject is stored, not rejected ──
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const RUN = `sx${Date.now().toString(36)}`;
let server;
let base;
const api = async (method, url, { body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { if (server) server.close(); });

test('server: POST /api/tutor-requests accepts an unstaffed expansion subject as demand', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Expansion Demand Parent',
      phone: `0803${RUN}`,
      email: `${RUN}_demand@test.local`,
      studentClass: 'Adult Education / Languages',
      subjects: ['AI Automation'],
      lessonMode: 'Online Tutoring (Global)',
      locationCity: 'Lagos',
      budget: 'standard',
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  const stored = db.find('tutor_requests', (r) => r.id === res.json.requestId);
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].subjects, ['AI Automation']);
  assert.equal(stored[0].matchCount, 0, 'no teacher offers it yet — zero matches is the honest result, not an error');
});
