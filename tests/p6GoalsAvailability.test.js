// Phase 6 — goal-first entry + availability filters.
//
// Part A (goals): adults think in goals, not catalogue subjects. Every
// goal in src/utils/goals.js must map onto the CANONICAL subject
// catalogue and exactly one real directory landing (a subject filter
// or the WAEC_JAMB stage pill), may pre-select only a canonical
// request-form level, and must never promise an outcome — the sweep
// below bans guarantee language from goal copy and from the rendered
// homepage section.
//
// Part B (availability): the directory's Evenings / Weekends filters
// read ONLY the teacher's own stored weekly grid
// (teacher.availability — the grid picked in onboarding and edited in
// the dashboard). The trap these tests pin shut: the public-record
// builder substitutes a full default grid (evenings + weekends
// included) for teachers who declared nothing — filtering on that
// would list every teacher as evening/weekend available. Declared
// matches are in, undeclared are out, and the mapped-record flag
// (availabilityDeclared) keeps the client honest.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'p6-goals-availability-test-secret';
process.env.DB_ENCRYPTION_KEY = 'p6-goals-availability-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

// localStorage stub for the continuity round-trip (same pattern as
// tests/continuity.test.js).
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};

const { GOALS, GOAL_GROUPS, goalById, requestLevelForStage } = await import('../src/utils/goals.js');
const { ALL_SUBJECTS } = await import('../src/utils/subjectCatalogue.js');
const { isKnownLevel, ADULT_LEVEL_VALUE } = await import('../src/utils/gradeLevels.js');
const {
  parseSlotHour, hasDeclaredAvailability, availabilityFacetsOf,
  matchesAvailability, parseAvailabilityParam, cleanAvailabilitySelection,
} = await import('../src/utils/availability.js');
const { filterDirectoryTeachers } = await import('../server/lib/teacherDirectory.js');
const { saveDirectoryFilters, getDirectoryFilters } = await import('../src/utils/continuity.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const readSrc = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

// ── Part A: the goal map ────────────────────────────────────────────────────

test('goals: every goal maps onto real catalogue subjects only', () => {
  assert.ok(GOALS.length >= 10, 'the goal set should span exams, skills and careers');
  const ids = new Set();
  for (const goal of GOALS) {
    assert.ok(!ids.has(goal.id), `duplicate goal id: ${goal.id}`);
    ids.add(goal.id);
    assert.ok(Array.isArray(goal.subjects) && goal.subjects.length > 0, `${goal.id} names no subjects`);
    for (const subject of goal.subjects) {
      assert.ok(ALL_SUBJECTS.includes(subject), `${goal.id} maps to non-catalogue subject: ${subject}`);
    }
    // Exactly one directory landing: a catalogue subject filter or a
    // stage the directory actually has.
    const hasSubject = typeof goal.directory?.subject === 'string';
    const hasStage = typeof goal.directory?.stage === 'string';
    assert.ok(hasSubject !== hasStage, `${goal.id} must land on exactly one of subject/stage`);
    if (hasSubject) assert.ok(ALL_SUBJECTS.includes(goal.directory.subject), `${goal.id} directory subject is not in the catalogue`);
    if (hasStage) assert.ok(['Primary', 'WAEC_JAMB', 'Phonics', 'STEM', 'Commercial'].includes(goal.directory.stage), `${goal.id} lands on an unknown stage`);
    // The primary request subject is the directory subject when there is one.
    if (hasSubject) assert.ok(goal.subjects.includes(goal.directory.subject), `${goal.id} directory subject missing from its subjects`);
    // A pre-selected request level must be a canonical taxonomy value.
    if (goal.requestLevel != null) {
      assert.ok(isKnownLevel(goal.requestLevel), `${goal.id} requestLevel is not canonical: ${goal.requestLevel}`);
    }
  }
});

test('goals: the commissioned set is present (exams, skills, careers)', () => {
  for (const id of ['waec', 'jamb', 'ielts', 'sat', 'piano', 'guitar', 'french', 'coding']) {
    assert.ok(goalById(id), `missing goal: ${id}`);
  }
  const groups = new Map(GOAL_GROUPS.map(g => [g.id, g.goals.length]));
  assert.ok(groups.get('exams') >= 4, 'exam goals group too small');
  assert.ok(groups.get('skills') >= 4, 'skill goals group too small');
  assert.ok(groups.get('career') >= 3, 'career goals group too small');
  // Career goals come from the Digital, AI & Sales catalogue and land
  // adults on the Adults level when they end up requesting.
  for (const goal of GOALS.filter(g => g.group === 'career')) {
    assert.equal(goal.requestLevel, ADULT_LEVEL_VALUE, `${goal.id} should pre-select the Adults level`);
  }
  // WAEC/JAMB land on the stage pill and pre-select senior secondary.
  assert.equal(goalById('waec').directory.stage, 'WAEC_JAMB');
  assert.equal(requestLevelForStage('WAEC_JAMB'), goalById('waec').requestLevel);
  assert.equal(requestLevelForStage('STEM'), null, 'stages without an unambiguous level seed nothing');
});

test('goals: no outcome guarantees anywhere in goal copy or the homepage section', () => {
  const banned = [
    'guarantee', 'Guarantee', 'guaranteed', '100%', 'you will pass',
    'pass guaranteed', 'we promise', 'assured success', 'success rate',
    'band 7', 'Band 7', 'get a job', 'job guaranteed',
  ];
  for (const goal of GOALS) {
    for (const phrase of banned) {
      assert.ok(!goal.label.includes(phrase), `goal ${goal.id} label carries banned claim: ${phrase}`);
      assert.ok(!goal.detail.includes(phrase), `goal ${goal.id} detail carries banned claim: ${phrase}`);
    }
  }
  // UPDATED 4 Dec 2026 (Emmanuel's italki-pattern homepage
  // redesign): the homepage goal-cards section was removed — goal
  // entry now happens through the hero search (subject + level) and
  // the directory's own stage/subject filters, whose honest empty
  // states route into the request form. The goal copy bans above
  // (over utils/goals.js) are unchanged; the homepage-side pins flip
  // to absence so the section cannot creep back with its claims.
  const appJsx = readSrc('src/App.jsx');
  assert.ok(!appJsx.includes('START FROM YOUR GOAL'), 'removed homepage goal section is back');
  assert.ok(!appJsx.includes('data-goal-id'), 'removed homepage goal cards are back');
});

test('goals: wiring — App seeds the directory, the directory applies the seed, the modal takes a level', () => {
  // UPDATED 4 Dec 2026 (italki-pattern redesign): the homepage goal
  // cards that produced the seed were removed, so App no longer
  // imports the goal map or hands a seed to the directory (the
  // directory opens unseeded, on its own filters). The directory's
  // seed machinery and the modal's level handling stay in place and
  // stay pinned below — they are shared infrastructure, and the
  // directory's own goal/stage entry points still use them.
  const appJsx = readSrc('src/App.jsx');
  assert.ok(!appJsx.includes('openGoalDirectory'), 'removed goal landing handler is back in App');
  assert.ok(!appJsx.includes('directorySeed={directorySeed}'), 'App must not seed the directory without goal cards');

  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(dir.includes('directorySeed'), 'directory must accept the goal seed');
  assert.ok(dir.includes('seedRequestLevelRef'), 'directory must carry the seed level to the empty state');

  const modal = readSrc('src/components/RequestTutorModal.jsx');
  assert.ok(modal.includes('requestSeed.level'), 'modal must read the seed level');
  assert.ok(modal.includes('isKnownLevel(requestSeed.level)'), 'modal must validate the seed level against the taxonomy');
});

// ── Part B: slot parsing + facets ───────────────────────────────────────────

test('availability: slot strings parse to 24h hours, unreadable slots prove nothing', () => {
  assert.equal(parseSlotHour('9:00 AM'), 9);
  assert.equal(parseSlotHour('5:00 PM'), 17);
  assert.equal(parseSlotHour('6:00 PM'), 18);
  assert.equal(parseSlotHour('12:00 PM'), 12);
  assert.equal(parseSlotHour('12:00 AM'), 0);
  assert.equal(parseSlotHour('11:00 AM'), 11);
  assert.equal(parseSlotHour('14:30'), 14);
  assert.equal(parseSlotHour('7pm'), 19);
  assert.equal(parseSlotHour('whenever suits'), null);
  assert.equal(parseSlotHour(''), null);
  assert.equal(parseSlotHour(null), null);
  assert.equal(parseSlotHour(42), null);
  assert.equal(parseSlotHour('25:00'), null);
});

const weekdayMornings = { uid: 'wm', availability: { Monday: ['9:00 AM', '11:00 AM'], Wednesday: ['10:00 AM'] } };
const weekdayEvenings = { uid: 'we', availability: { Tuesday: ['2:00 PM', '6:00 PM'], Friday: ['4:00 PM'] } };
const weekendOnly = { uid: 'wo', availability: { Saturday: ['10:00 AM'], Sunday: ['2:00 PM'] } };
const eveningsAndWeekends = { uid: 'ew', availability: { Saturday: ['6:00 PM'], Monday: ['9:00 AM'] } };
const undeclared = { uid: 'un', availability: {} };
const noGrid = { uid: 'ng' };
// A mapped public record for a teacher who declared NOTHING: the
// builder substituted the full default grid (evenings + weekends) and
// flagged it undeclared. It must match nothing.
const defaultedPublicRecord = {
  uid: 'df',
  availabilityDeclared: false,
  availability: {
    Monday: ['9:00 AM', '6:00 PM'], Tuesday: ['9:00 AM', '6:00 PM'],
    Saturday: ['10:00 AM'], Sunday: ['2:00 PM'],
  },
};

test('availability: facets derive only from the declared grid', () => {
  assert.deepEqual(availabilityFacetsOf(weekdayMornings), { declared: true, evenings: false, weekends: false });
  assert.deepEqual(availabilityFacetsOf(weekdayEvenings), { declared: true, evenings: true, weekends: false });
  assert.deepEqual(availabilityFacetsOf(weekendOnly), { declared: true, evenings: false, weekends: true });
  assert.deepEqual(availabilityFacetsOf(eveningsAndWeekends), { declared: true, evenings: true, weekends: true });
  assert.deepEqual(availabilityFacetsOf(undeclared), { declared: false, evenings: false, weekends: false });
  assert.deepEqual(availabilityFacetsOf(noGrid), { declared: false, evenings: false, weekends: false });
  assert.deepEqual(availabilityFacetsOf({ uid: 'ea', availability: { Monday: [], Friday: [] } }),
    { declared: false, evenings: false, weekends: false }, 'a grid of empty days is not a declaration');
  // The fabrication trap: defaulted grid + undeclared flag = nothing.
  assert.equal(hasDeclaredAvailability(defaultedPublicRecord), false);
  assert.deepEqual(availabilityFacetsOf(defaultedPublicRecord), { declared: false, evenings: false, weekends: false });
  // A weekend slot proves the weekend even when its time is unreadable;
  // it cannot prove an evening.
  const fuzzy = { uid: 'fz', availability: { Saturday: ['morning, flexible'] } };
  assert.deepEqual(availabilityFacetsOf(fuzzy), { declared: true, evenings: false, weekends: true });
  // A 'Tomorrow' key (legacy booking shorthand) is not a weekend.
  const tomorrow = { uid: 'tm', availability: { Tomorrow: ['6:00 PM'] } };
  assert.deepEqual(availabilityFacetsOf(tomorrow), { declared: true, evenings: true, weekends: false });
});

test('availability: matching — declared in, undeclared out, facets compose with AND', () => {
  const pool = [weekdayMornings, weekdayEvenings, weekendOnly, eveningsAndWeekends, undeclared, noGrid, defaultedPublicRecord];
  const pick = (sel) => pool.filter(t => matchesAvailability(t, sel)).map(t => t.uid);
  assert.deepEqual(pick([]), pool.map(t => t.uid), 'no selection filters nobody out');
  assert.deepEqual(pick(['evenings']), ['we', 'ew']);
  assert.deepEqual(pick(['weekends']), ['wo', 'ew']);
  assert.deepEqual(pick(['evenings', 'weekends']), ['ew'], 'both facets selected = both must hold');
  assert.deepEqual(pick(['bogus']), pool.map(t => t.uid), 'unknown facet ids are ignored, not a match-nothing trap');
});

test('availability: the query param parses to canonical facets', () => {
  assert.deepEqual(parseAvailabilityParam('evenings'), ['evenings']);
  assert.deepEqual(parseAvailabilityParam('weekends,evenings'), ['evenings', 'weekends']);
  assert.deepEqual(parseAvailabilityParam(' Evenings '), ['evenings']);
  assert.deepEqual(parseAvailabilityParam('bogus'), []);
  assert.deepEqual(parseAvailabilityParam(''), []);
  assert.deepEqual(parseAvailabilityParam(undefined), []);
  assert.deepEqual(cleanAvailabilitySelection(['weekends', 'bogus', 'evenings', 'weekends']), ['evenings', 'weekends']);
  assert.deepEqual(cleanAvailabilitySelection('evenings'), []);
});

// ── Part B: the server directory filter ─────────────────────────────────────

test('availability: filterDirectoryTeachers applies facets to the RAW pool and composes with subject', () => {
  const pool = [
    { ...weekdayMornings, subjects: ['Mathematics'] },
    { ...weekdayEvenings, subjects: ['Mathematics'] },
    { ...weekendOnly, subjects: ['Physics'] },
    { ...eveningsAndWeekends, subjects: ['Mathematics'] },
    { ...undeclared, subjects: ['Mathematics'] },
    { ...noGrid, subjects: ['Mathematics'] },
  ];
  const pick = (q) => filterDirectoryTeachers(pool, q).map(t => t.uid);
  assert.deepEqual(pick({ availability: 'evenings' }), ['we', 'ew']);
  assert.deepEqual(pick({ availability: 'weekends' }), ['wo', 'ew']);
  assert.deepEqual(pick({ availability: 'evenings,weekends' }), ['ew']);
  assert.deepEqual(pick({ availability: 'evenings', subject: 'Mathematics' }), ['we', 'ew'], 'availability composes with the subject filter');
  assert.deepEqual(pick({ availability: 'evenings', subject: 'Physics' }), [], 'an honest no-match stays empty');
  assert.equal(pick({ availability: 'bogus' }).length, pool.length, 'a param naming no facet is no filter');
  assert.equal(pick({}).length, pool.length, 'no param, no filter');
});

// ── Part B: continuity round-trip ───────────────────────────────────────────

test('availability: the selection persists through directory continuity, sanitized', () => {
  const base = {
    searchQuery: '', selectedMode: 'all', selectedCity: 'All', selectedStage: 'All',
    selectedSubject: 'All', selectedExperience: 'All', selectedGrade: 'All',
    rateFilterTier: 'All', maxHourlyRate: 15000, sortBy: 'recommended', viewMode: 'grid',
  };
  saveDirectoryFilters({ ...base, selectedAvailability: ['weekends', 'evenings', 'whenever'] }, 1);
  assert.deepEqual(getDirectoryFilters().selectedAvailability, ['evenings', 'weekends']);
  saveDirectoryFilters({ ...base }, 1);
  assert.equal(getDirectoryFilters().selectedAvailability, undefined, 'an unsaved selection restores as unset');
});

// ── Part B: API end-to-end ──────────────────────────────────────────────────

const RUN = `p6${Date.now().toString(36)}`;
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

const BIO = 'Dedicated tutor with a long record of helping students excel in class and in external examinations.';
const seedTeacher = async (token, overrides = {}) => {
  const uid = `${RUN}${token}`;
  await db.insert('teachers', {
    uid, id: uid,
    name: `Phase Six ${token} Teacher ${RUN}`,
    username: `${RUN}${token}`,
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
    ...overrides,
  });
  return uid;
};

test('api: availability param filters on the stored grid — and engages directory mode on its own', async () => {
  await seedTeacher('eve', { availability: { Tuesday: ['6:00 PM'] } });
  await seedTeacher('morn', { availability: { Tuesday: ['9:00 AM'] } });
  await seedTeacher('none', {});

  // availability ALONE (no page params) must engage the filtered,
  // paginated directory mode — not fall through to the legacy list.
  const evenings = await api(`/api/teachers?q=${RUN}&availability=evenings`);
  assert.equal(evenings.status, 200);
  assert.ok(!Array.isArray(evenings.json), 'availability param must engage directory mode');
  assert.deepEqual(evenings.json.teachers.map(t => t.uid), [`${RUN}eve`]);

  const weekends = await api(`/api/teachers?q=${RUN}&availability=weekends&page=1`);
  assert.equal(weekends.json.total, 0, 'nobody declared a weekend: honest empty, not the default grid');

  const both = await api(`/api/teachers?q=${RUN}&availability=evenings,weekends&page=1`);
  assert.equal(both.json.total, 0);
});

test('api: legacy records carry availabilityDeclared so the client filter stays honest', async () => {
  const r = await api('/api/teachers');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json));
  const eve = r.json.find(t => t.uid === `${RUN}eve`);
  const none = r.json.find(t => t.uid === `${RUN}none`);
  assert.ok(eve && none, 'seeded teachers are listed');
  assert.equal(eve.availabilityDeclared, true);
  assert.deepEqual(eve.availability, { Tuesday: ['6:00 PM'] }, 'a declared grid is served as stored');
  assert.equal(none.availabilityDeclared, false, 'an undeclared teacher is flagged, whatever grid the mapping displays');
  // The client matcher, fed the legacy records, agrees with the server.
  assert.equal(matchesAvailability(eve, ['evenings']), true);
  assert.equal(matchesAvailability(none, ['evenings']), false);
  assert.equal(matchesAvailability(none, ['weekends']), false);
});

// ── Client wiring pins ──────────────────────────────────────────────────────

test('client: directory wires the availability facets end to end', () => {
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(dir.includes("params.set('availability'"), 'server mode must send the availability param');
  assert.ok(dir.includes('matchesAvailability(t, selectedAvailability)'), 'legacy mode must apply the shared matcher');
  assert.ok(dir.includes('AVAILABILITY_FACETS.map'), 'the facet toggles must render from the shared facet list');
  assert.ok(dir.includes('min-h-[44px]'), 'facet toggles must meet the 44px tap-target rule');
  assert.ok(dir.includes('never listed as available'), 'the UI must state the declared-only rule honestly');
  assert.ok(dir.includes('selectedAvailability'), 'the selection must join continuity persistence');
});
