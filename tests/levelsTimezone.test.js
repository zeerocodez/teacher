// Levels + timezone tests (Emmanuel, 3 Dec 2026, from his phone
// screenshots of the Request a Tutor modal):
//   1. "Students grade level should have teens/adult As seperate
//      entries" — the old list lumped "Coding, AI & Tech Skills
//      (Kids & Teens)" and framed every adult as "Adult Literacy /
//      Yoruba / Igbo / Hausa". The canonical taxonomy now lives in
//      src/utils/gradeLevels.js: children / teens / tracks / adults
//      are distinct groups, there is a general Adults entry, and every
//      pre-existing stored value stays valid (values preserved
//      verbatim; legacy sibling-select strings map, never orphan).
//   2. "Add time zones... Students and teachers might be in different
//      time zones" — the request captures the requester's zone
//      (validated, Lagos fallback), sessions capture the TEACHER's
//      stored zone at booking on both payment paths, and displays
//      convert/label with the zone. The lesson-timing engine itself
//      stays zone-naive by design (see utils/lessonTime.js) — these
//      tests pin capture + store + display conversion only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'levels-timezone-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const {
  GRADE_LEVEL_GROUPS, GRADE_LEVELS, SIBLING_LEVEL_GROUPS,
  ADULT_LEVEL_VALUE, LEGACY_LEVEL_VALUES,
  isKnownLevel, levelLabel, normalizeLevelValue,
} = await import('../src/utils/gradeLevels.js');
const { convertZoneTime, convertWatTimeToLocal, isValidTimeZone, sessionZoneAbbr } = await import('../src/utils/timezone.js');

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `lt${Date.now().toString(36)}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const modalSource = read('src/components/RequestTutorModal.jsx');
const bookingModalSource = read('src/components/BookingModal.jsx');
const parentDashboardSource = read('src/components/ParentDashboard.jsx');
const teacherDashboardSource = read('src/components/TeacherDashboard.jsx');
const serverSource = read('server/server.js');
const paymentsSource = read('server/routes/payments.js');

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

const TEACHER_NBO = `${RUN}_teacher_nbo`;
const TEACHER_LAG = `${RUN}_teacher_lag`;
const RATE = 500000;
let parentAccount;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const reg = await api('POST', '/api/auth/register', {
    body: {
      email: `${RUN}_parent@test.local`,
      displayName: 'Zone Parent',
      role: 'Parent',
      country: 'United Kingdom',
      password: '<redacted>',
    },
  });
  assert.equal(reg.status, 200, `parent register succeeds (got ${reg.status}: ${reg.text})`);
  parentAccount = reg.json;

  // A teacher based outside Nigeria (diaspora-facing supply) and one
  // with no stored zone at all (the pre-existing majority).
  await db.insert('users', { uid: TEACHER_NBO, email: `${RUN}_nbo@test.local`, displayName: 'Nairobi Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_NBO, name: 'Nairobi Teacher', status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'], timezone: 'Africa/Nairobi' });
  await db.insert('wallets', { uid: TEACHER_NBO, balance: 0, escrow: 0 });
  await db.insert('users', { uid: TEACHER_LAG, email: `${RUN}_lag@test.local`, displayName: 'Lagos Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_LAG, name: 'Lagos Teacher', status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'] });
  await db.insert('wallets', { uid: TEACHER_LAG, balance: 0, escrow: 0 });

  const wallet = db.findOne('wallets', (w) => w.uid === parentAccount.uid);
  await db.update('wallets', wallet.id, { balance: 10000000 });
  await db.insert('students', { uid: `${RUN}_student`, parentUid: parentAccount.uid, name: 'Test Learner', subjects: ['Mathematics'] });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

// ── Taxonomy ────────────────────────────────────────────────────────────────
test('taxonomy: teens and adults are separate groups; children distinct', () => {
  const ids = GRADE_LEVEL_GROUPS.map(g => g.id);
  assert.ok(ids.includes('children'), 'children group exists');
  assert.ok(ids.includes('teens'), 'teens group exists as its own group');
  assert.ok(ids.includes('adults'), 'adults group exists as its own group');
  const teens = GRADE_LEVEL_GROUPS.find(g => g.id === 'teens');
  assert.ok(teens.levels.length >= 2, 'teens group carries real entries');
  assert.ok(teens.levels.some(l => l.value === 'Teens (Ages 13–17)'), 'a general teens entry exists');
});

test('taxonomy: no label lumps kids with teens; the adult catch-all is gone', () => {
  for (const l of GRADE_LEVELS) {
    assert.ok(!l.label.includes('Kids & Teens'), `label must not lump kids+teens: ${l.label}`);
    assert.ok(!l.label.includes('Adult Literacy / Yoruba / Igbo / Hausa'), 'the old adult catch-all label is gone');
  }
});

test('taxonomy: a proper general Adults entry exists (not literacy-only)', () => {
  const adults = GRADE_LEVEL_GROUPS.find(g => g.id === 'adults');
  const general = adults.levels.find(l => l.value === ADULT_LEVEL_VALUE);
  assert.ok(general, 'the general Adults entry is in the adults group');
  assert.ok(general.label.startsWith('Adults (18+)'), 'labelled as the general adult entry');
  assert.ok(!/literacy/i.test(general.label), 'the general entry is not literacy-framed');
  assert.ok(adults.levels.some(l => l.value === 'Adult Literacy'), 'literacy survives as its own specific entry');
});

test('taxonomy: teens have their own tech-skills entry, unbundled from kids', () => {
  const tracks = GRADE_LEVEL_GROUPS.find(g => g.id === 'tracks');
  assert.ok(tracks.levels.some(l => l.value === 'Coding, AI & Tech Skills (Teens)'), 'teens tech entry exists');
  const kids = tracks.levels.find(l => l.value === 'Coding, AI & Robotics');
  assert.ok(kids && /Kids/.test(kids.label) && !/Teens/.test(kids.label), 'the kids tech entry no longer claims teens');
});

test('backward compatibility: every pre-existing stored value stays canonical', () => {
  const legacyMainValues = [
    'Early Childhood (Ages 3–5)',
    'Primary (Ages 6–11)',
    'Common Entrance & Checkpoint',
    'Junior Secondary (JSS 1–3 / BECE)',
    'Senior Secondary (SSS 1–3 / WAEC / JAMB)',
    'British Curriculum (Cambridge IGCSE)',
    'Coding, AI & Robotics',
    'Adult Education / Languages',
  ];
  for (const v of legacyMainValues) {
    assert.ok(isKnownLevel(v), `legacy value still canonical: ${v}`);
    assert.equal(normalizeLevelValue(v), v, 'canonical values pass through unchanged');
  }
});

test('backward compatibility: legacy sibling-select strings map and display, never orphan', () => {
  for (const [legacy, canonical] of Object.entries(LEGACY_LEVEL_VALUES)) {
    assert.equal(normalizeLevelValue(legacy), canonical, `${legacy} normalises to ${canonical}`);
    assert.ok(isKnownLevel(canonical), 'the normalisation target is canonical');
    assert.ok(levelLabel(legacy).length > 0, `${legacy} still displays a label`);
  }
  // Unknown / free-text values display as themselves rather than blanking.
  assert.equal(levelLabel('Some Older Level'), 'Some Older Level');
  assert.equal(levelLabel(''), '');
  assert.equal(levelLabel(undefined), '');
  // Canonical labels resolve through levelLabel.
  assert.equal(levelLabel(ADULT_LEVEL_VALUE), 'Adults (18+) — Languages, Skills & Career Growth');
  assert.equal(levelLabel('Junior Secondary (JSS 1–3)'), 'Junior Secondary (JSS 1–3 / BECE)');
});

test('sibling picker offers children + teens only (no adult entries)', () => {
  const ids = SIBLING_LEVEL_GROUPS.map(g => g.id);
  assert.deepEqual(ids.sort(), ['children', 'teens']);
});

// ── Timezone conversion (display) ───────────────────────────────────────────
test('convertZoneTime converts wall times between zones on a fixed date', () => {
  // December: London is on GMT, Lagos UTC+1 → 4:00 PM Lagos = 3:00 PM London.
  const lon = convertZoneTime('4:00 PM', '2026-12-15', 'Africa/Lagos', 'Europe/London');
  assert.equal(lon.localTime, '3:00 PM');
  assert.equal(lon.sourceTime, '4:00 PM');
  assert.equal(lon.isSourceZone, false);
  // Nairobi (UTC+3) 4:00 PM = 2:00 PM Lagos.
  const lag = convertZoneTime('4:00 PM', '2026-12-15', 'Africa/Nairobi', 'Africa/Lagos');
  assert.equal(lag.localTime, '2:00 PM');
  // Lagos 4:00 PM = 10:00 AM New York in December (EST, UTC-5).
  const ny = convertZoneTime('4:00 PM', '2026-12-15', 'Africa/Lagos', 'America/New_York');
  assert.equal(ny.localTime, '10:00 AM');
});

test('convertZoneTime: same zone is identity; junk zones fall back safely', () => {
  const same = convertZoneTime('9:00 AM', '2026-12-15', 'Africa/Lagos', 'Africa/Lagos');
  assert.equal(same.localTime, '9:00 AM');
  assert.equal(same.isSourceZone, true);
  const junk = convertZoneTime('9:00 AM', '2026-12-15', 'Mars/Olympus', 'Africa/Lagos');
  assert.equal(junk.localTime, '9:00 AM', 'an unresolvable source zone falls back to Lagos arithmetic');
  assert.equal(isValidTimeZone('Europe/London'), true);
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
});

test('convertWatTimeToLocal keeps its original shape for existing callers', () => {
  const z = convertWatTimeToLocal('4:00 PM', '2026-12-15', 'America/New_York');
  assert.equal(z.localTime, '10:00 AM');
  assert.equal(z.watTime, '4:00 PM');
  assert.equal(z.isWat, false);
  const home = convertWatTimeToLocal('4:00 PM', '2026-12-15', 'Africa/Lagos');
  assert.equal(home.isWat, true);
  assert.equal(home.localTime, '4:00 PM');
});

test('sessionZoneAbbr labels a session with its stored zone, Lagos by default', () => {
  assert.equal(sessionZoneAbbr({ timezone: 'Africa/Lagos' }), sessionZoneAbbr({}));
  assert.ok(sessionZoneAbbr({ timezone: 'Africa/Nairobi' }).length > 0);
  assert.notEqual(sessionZoneAbbr({ timezone: 'Africa/Nairobi' }), sessionZoneAbbr({ timezone: 'Africa/Lagos' }));
});

// ── API: request timezone capture ───────────────────────────────────────────
const requestBody = (overrides = {}) => ({
  parentName: 'Zone Parent',
  phone: `0803${RUN}${Math.floor(Math.random() * 900 + 100)}`,
  email: `${RUN}_parent@test.local`,
  studentClass: 'Senior Secondary (SSS 1–3 / WAEC / JAMB)',
  subjects: ['Mathematics'],
  lessonMode: 'Online Tutoring (Global)',
  locationCity: 'London',
  budget: 'standard',
  ...overrides,
});

test('tutor request stores the requester timezone verbatim', async () => {
  const res = await api('POST', '/api/tutor-requests', { body: requestBody({ timezone: 'Europe/London' }) });
  assert.equal(res.status, 200, `request succeeds (got ${res.status}: ${res.text})`);
  const stored = db.findOne('tutor_requests', (r) => r.id === res.json.requestId);
  assert.equal(stored.timezone, 'Europe/London');
});

test('tutor request without a timezone defaults to Africa/Lagos; junk falls back too', async () => {
  const noTz = await api('POST', '/api/tutor-requests', { body: requestBody() });
  assert.equal(noTz.status, 200);
  assert.equal(db.findOne('tutor_requests', (r) => r.id === noTz.json.requestId).timezone, 'Africa/Lagos');

  const junk = await api('POST', '/api/tutor-requests', { body: requestBody({ timezone: 'Mars/Olympus Mons' }) });
  assert.equal(junk.status, 200, 'a junk zone never rejects the request');
  assert.equal(db.findOne('tutor_requests', (r) => r.id === junk.json.requestId).timezone, 'Africa/Lagos');
});

test('legacy level strings are still accepted and stored verbatim on requests', async () => {
  for (const studentClass of ['Adult Education / Languages', 'Junior Secondary (JSS 1–3)', 'Coding, AI & Robotics']) {
    const res = await api('POST', '/api/tutor-requests', { body: requestBody({ studentClass }) });
    assert.equal(res.status, 200, `legacy level accepted: ${studentClass}`);
    const stored = db.findOne('tutor_requests', (r) => r.id === res.json.requestId);
    assert.equal(stored.studentClass, studentClass, 'stored verbatim — never orphaned');
  }
});

test('GET /api/tutor-requests/mine surfaces the stored timezone', async () => {
  const res = await api('GET', '/api/tutor-requests/mine', { token: parentAccount.token });
  assert.equal(res.status, 200);
  const london = res.json.find(r => r.timezone === 'Europe/London');
  assert.ok(london, 'the London request carries its zone in the parent-facing projection');
});

// ── API: session timezone capture at booking ────────────────────────────────
const bookWith = async (teacherId) => api('POST', '/api/sessions/book', {
  token: parentAccount.token,
  body: {
    teacherId,
    teacherName: 'Teacher',
    parentId: parentAccount.uid,
    studentId: `${RUN}_student`,
    studentName: 'Test Learner',
    subject: 'Mathematics',
    slots: [{ day: 'Mon, Feb 1, 2027', dateString: '2027-02-01', time: '9:00 AM' }],
  },
});

test('booking captures the TEACHER timezone on the session (wallet path)', async () => {
  const res = await bookWith(TEACHER_NBO);
  assert.equal(res.status, 200, `booking succeeds (got ${res.status}: ${res.text})`);
  const sessions = db.find('sessions', (s) => s.parentId === parentAccount.uid && s.teacherId === TEACHER_NBO);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].timezone, 'Africa/Nairobi', 'the session carries the teacher zone, not the parent zone');
});

test('booking with a teacher who has no stored zone defaults the session to Africa/Lagos', async () => {
  const res = await bookWith(TEACHER_LAG);
  assert.equal(res.status, 200, `booking succeeds (got ${res.status}: ${res.text})`);
  const sessions = db.find('sessions', (s) => s.parentId === parentAccount.uid && s.teacherId === TEACHER_LAG);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].timezone, 'Africa/Lagos');
});

// ── Source pins ─────────────────────────────────────────────────────────────
test('modal: levels come from the canonical taxonomy; the lumps are gone', () => {
  assert.ok(modalSource.includes("from '../utils/gradeLevels'"), 'modal imports the canonical taxonomy');
  assert.ok(modalSource.includes('GRADE_LEVEL_GROUPS'), 'step 1 renders the grouped taxonomy');
  assert.ok(!modalSource.includes('Kids & Teens'), 'no kids+teens lump anywhere in the modal');
  assert.ok(!modalSource.includes('Adult Literacy / Yoruba / Igbo / Hausa'), 'the adult catch-all is gone from the modal');
  assert.ok(modalSource.includes('setStudentClass(ADULT_LEVEL_VALUE)'), 'the For Myself fork lands on the general Adults entry');
  assert.ok(modalSource.includes('SIBLING_LEVEL_GROUPS'), 'the sibling picker shares the canonical taxonomy');
});

test('modal: timezone is captured, persisted in the draft, and sent', () => {
  assert.ok(modalSource.includes('getUserTimezone()'), 'timezone defaults to the detected zone');
  assert.ok(modalSource.includes('COMMON_TIMEZONES'), 'the selector offers the curated zone list');
  assert.ok(modalSource.includes('learnerType, timezone,'), 'the continuity draft persists the zone');
  assert.ok(modalSource.includes('preferredTime,\n      timezone,'), 'the submit payload carries the zone');
  assert.ok(modalSource.includes('Times in your timezone'), 'schedule options are labelled with the chosen zone');
});

test('modal mobile pass: level/time rows and controls meet tap-target minimums', () => {
  assert.ok(modalSource.includes('min-h-[48px]'), 'level rows, time rows, timezone select and primary actions are ≥48px');
  assert.ok(modalSource.includes('min-h-[44px]'), 'chips, inputs and nav buttons are ≥44px');
  assert.ok(modalSource.includes('role="radiogroup"'), 'short pickers render as in-context rows, not native select overlays');
});

test('server: request + both session-creation paths store the timezone', () => {
  assert.ok(serverSource.includes('timezone: requestTimezone'), 'tutor requests store the validated zone');
  assert.ok(serverSource.includes("timezone: teacherProfile.timezone || 'Africa/Lagos'"), 'wallet-path sessions capture the teacher zone');
  assert.ok(paymentsSource.includes("timezone: (teacherRec && teacherRec.timezone) || 'Africa/Lagos'"), 'card-path sessions capture the teacher zone');
});

test('dashboards label scheduled times with the session zone; levels display via levelLabel', () => {
  assert.ok(parentDashboardSource.includes('sessionZoneAbbr(session)'), 'parent session rows carry the zone label');
  assert.ok(parentDashboardSource.includes('sessionZoneAbbr(nextSession)'), 'the parent next-session hero carries the zone label');
  assert.ok(teacherDashboardSource.includes('sessionZoneAbbr(request)'), 'teacher booking requests carry the zone label');
  assert.ok(teacherDashboardSource.includes('sessionZoneAbbr(session)'), 'teacher session rows carry the zone label');
  assert.ok(parentDashboardSource.includes('levelLabel(r.studentClass)'), 'parent request history displays levels through the label map');
});

test('booking modal converts from the TEACHER zone, not hardcoded WAT', () => {
  assert.ok(bookingModalSource.includes("teacher?.timezone || 'Africa/Lagos'"), 'the teacher zone drives the conversion');
  assert.ok(bookingModalSource.includes('convertZoneTime(slot.time, slot.dateString, teacherTimezone, userTimezone)'), 'slots convert teacher-zone → visitor-zone');
  assert.ok(bookingModalSource.includes('fromTz: teacherTimezone'), 'calendar invites use the teacher zone');
  assert.ok(!bookingModalSource.includes('Tutor WAT (Lagos UTC+1)'), 'the hardcoded WAT ribbon is gone');
  assert.ok(bookingModalSource.includes('min-h-[52px]'), 'slot buttons meet the tap-target minimum');
});
