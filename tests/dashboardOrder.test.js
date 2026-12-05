// Dashboard ordering + live-state chip/pill — regression coverage
// (Emmanuel, 5 Dec 2026: "rearrange the dashboards — let them flow
// naturally into each other"; countdown chip + status pill widening).
//
// Pinned here:
//   - the countdown chip follows LIVE state: a lesson clocked in
//     before its slot renders NO countdown (the 18:04 live evidence:
//     IN PROGRESS + ✓ CLOCKED IN + "STARTS IN 05:47");
//   - the status pill follows live state: ended-but-unsigned reads
//     ENDED · AWAITING SIGN-OFF, Completed only after sign-off;
//   - the parent session list order (live/needs-attention → upcoming
//     soonest-first → past) and the hero's soonest-upcoming pick;
//   - the section/tab order of every dashboard (source pins).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { countdownChipState, sessionStatusPillLabel } = await import('../src/utils/lessonHome.js');
const { orderSessionsForDashboard, nextUpcomingSession } = await import('../src/utils/lessonTime.js');

// Saturday 5 Dec 2026. 16:30 UTC = 17:30 Lagos; the 6:00 PM slot is
// 18:00 Lagos = 17:00 UTC.
const NOW = Date.UTC(2026, 11, 5, 16, 30);
const slot = (time) => ({ day: 'Sat, Dec 5, 2026', dateString: '2026-12-05', time });

// ── Countdown chip ──────────────────────────────────────────────────────────

test('chip: a session clocked in before its slot renders no countdown', () => {
  const early = { status: 'In Progress', clockedIn: true, clockInTime: '2026-12-05T16:51:00.000Z', slot: slot('6:00 PM') };
  assert.equal(countdownChipState(early, NOW), 'live');
  const earlyHandshake = { status: 'Scheduled', handshakeVerified: true, slot: slot('6:00 PM') };
  assert.equal(countdownChipState(earlyHandshake, NOW), 'live');
});

test('chip: before start (not begun) counts down; in window is live; ended is ended', () => {
  assert.equal(countdownChipState({ status: 'Scheduled', slot: slot('6:00 PM') }, NOW), 'starts_in');
  assert.equal(countdownChipState({ status: 'Scheduled', slot: slot('5:00 PM') }, NOW), 'live'); // 17:00 Lagos start, in its hour
  assert.equal(countdownChipState({ status: 'In Progress', lessonEnded: true, slot: slot('5:00 PM') }, NOW), 'ended');
  assert.equal(countdownChipState({ status: 'Completed', slot: slot('5:00 PM') }, NOW), 'hidden');
  assert.equal(countdownChipState({ status: 'Scheduled', slot: slot('2:00 PM') }, NOW), 'over');
});

test('LessonTimer renders from the shared chip state', () => {
  const src = readSrc('src/components/LessonTimer.jsx');
  assert.match(src, /countdownChipState\(session, now\)/);
  assert.match(src, /Lesson in progress/);
});

// ── Status pill ─────────────────────────────────────────────────────────────

test('pill: an ended-but-unsigned session reads ENDED · AWAITING SIGN-OFF', () => {
  assert.equal(sessionStatusPillLabel({ status: 'In Progress', lessonEnded: true }), 'Ended · Awaiting Sign-Off');
  assert.equal(sessionStatusPillLabel({ status: 'In Progress' }), '✓ In Progress');
  assert.equal(sessionStatusPillLabel({ status: 'Completed', lessonEnded: true }), '✓ Completed', 'Completed only after sign-off');
  assert.equal(sessionStatusPillLabel({ status: 'Reschedule_Pending' }), '⏳ Reschedule pending');
});

test('the teacher card renders the shared pill label', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(dash, /sessionStatusPillLabel\(session\)/);
});

// ── Parent ordering ─────────────────────────────────────────────────────────

const sess = (id, time, extra = {}) => ({ id, status: 'Scheduled', slot: slot(time), ...extra });

test('parent list: live first, upcoming soonest-first, past most-recent-first', () => {
  const ordered = orderSessionsForDashboard([
    sess('past-done', '9:00 AM', { status: 'Completed' }),
    sess('later', '8:00 PM'),
    sess('live', '5:00 PM', { status: 'In Progress', clockedIn: true }),
    sess('soon', '6:00 PM'),
    sess('ended-unsigned', '3:00 PM', { status: 'In Progress', lessonEnded: true }),
  ], NOW).map((s) => s.id);
  assert.deepEqual(ordered, ['ended-unsigned', 'live', 'soon', 'later', 'past-done']);
});

test('hero pick: the soonest upcoming session, begun lessons included, elapsed lessons excluded', () => {
  const pick = nextUpcomingSession([
    sess('elapsed', '2:00 PM'), // fully past, never begun — belongs to the sign-off flow, not the hero
    sess('later', '8:00 PM'),
    sess('soon', '6:00 PM'),
  ], NOW);
  assert.equal(pick.id, 'soon');
  const begun = nextUpcomingSession([
    sess('later', '8:00 PM'),
    sess('begun-early', '6:00 PM', { status: 'In Progress', clockedIn: true }),
  ], NOW);
  assert.equal(begun.id, 'begun-early');
  assert.equal(nextUpcomingSession([sess('done', '9:00 AM', { status: 'Completed' })], NOW), null);
});

// ── Section / tab order per dashboard (source pins) ────────────────────────

test('parent dashboard: hero leads, then what-needs-you, sessions, then the progress record grouped', () => {
  const src = readSrc('src/components/ParentDashboard.jsx');
  const at = (needle) => src.indexOf(needle);
  assert.ok(at('Next Upcoming Scheduled Lesson Hero Card — leads') > -1);
  assert.ok(at('Next Upcoming Scheduled Lesson Hero Card — leads') < at("Bird's-eye band"), 'soonest lesson leads');
  assert.ok(at("Bird's-eye band") < at('Booked Sessions & Chat Controls'), 'what-needs-you before the session list');
  assert.ok(at('Booked Sessions & Chat Controls') < at('Section 1: Hero Summary Strip'), 'sessions before the stats strip');
  assert.ok(at('Section 1: Hero Summary Strip') < at('Assessment & Score Trends grid'), 'progress record grouped after');
  // Nav mirrors the flow: progress → billing (money) → marketplace
  // (book/find) → communication book (record) → disputes (support).
  const nav = src.slice(at('Primary Dashboard Navigation Bar'), at('Primary Dashboard Navigation Bar') + 2600);
  const ids = [...nav.matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['progress', 'billing', 'marketplace', 'communication_book', 'disputes']);
  assert.match(src, /nextUpcomingSession\(parentBookedSessions/);
  assert.match(src, /orderSessionsForDashboard\(\(dashboardData\?\.sessions/);
});

test('teacher dashboard: requests and classrooms lead the overview; tabs follow the settled order', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  const nav = src.slice(src.indexOf("id: 'overview'") - 100, src.indexOf("id: 'academy'") + 100);
  const ids = [...nav.matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['overview', 'earnings', 'profile', 'students', 'reputation', 'academy']);
  assert.ok(src.indexOf('teacher-active-classrooms') > -1, 'active classrooms block present');
});

test('student portal: next lesson leads the overview, then the guide, then progress', () => {
  const src = readSrc('src/components/StudentPortal.jsx');
  assert.ok(src.indexOf('Upcoming scheduled sessions — leads') < src.indexOf('Student Interactive Onboarding Checklist'));
  assert.ok(src.indexOf('Student Interactive Onboarding Checklist') < src.indexOf('Subject Mastery Progress Bars'));
});

test('admin: overview is queues → money loop → snapshot; the payout queue sits inside the money flow', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.ok(src.indexOf('What needs you') < src.indexOf("TODAY'S MONEY LOOP"), 'action queues first');
  assert.ok(src.indexOf("TODAY'S MONEY LOOP") < src.indexOf('Held in Live Escrow'), 'money loop before the money snapshot');
  const finance = src.slice(src.indexOf('SECTION 1: FINANCIALS'), src.indexOf('SECTION 2: TEACHERS'));
  assert.ok(finance.indexOf('MONEY VIEW') < finance.indexOf('Payout approval queue'), 'payout queue inside the money flow, right after the money view');
  assert.ok(finance.indexOf('Payout approval queue') < finance.indexOf('Withdraw Platform Commission Card'), 'the queue precedes the commission withdrawal — no three-level hunt');
});
