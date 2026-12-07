// Bird's-eye dashboard bands + teacher grade relocation (Emmanuel,
// 4 Dec 2026):
//  1. "this is still showing on the teachers hero dashboard. no please" —
//     the My Teacher Grade card no longer sits on the teacher landing
//     view; it lives, unchanged, at the top of Reputation & Growth.
//  2. "teacher should have a bird's eye view of what is happening in his
//     dashboard once he lands there" — a compact summary band tops the
//     Overview & Bookings tab, computed only from already-loaded data.
//  3. "same for parents dashboard. don't keep them guessing." — the same
//     band tops the parent's landing (progress) view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { teacherBirdsEye, parentBirdsEye, upcomingSessions } from '../src/utils/dashboardSummary.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const teacherDash = fs.readFileSync(path.join(ROOT, 'src/components/TeacherDashboard.jsx'), 'utf8');
const parentDash = fs.readFileSync(path.join(ROOT, 'src/components/ParentDashboard.jsx'), 'utf8');
const band = fs.readFileSync(path.join(ROOT, 'src/components/BirdsEyeBand.jsx'), 'utf8');

// Thu 3 Dec 2026, 12:00 UTC — the day before Emmanuel's booked lesson.
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const money = (v) => `NGN${v}`;
const byId = (cards, id) => cards.find(c => c.id === id);

const futureLesson = {
  id: 's-future', studentName: 'Tunde', teacherName: 'manny 2', status: 'Scheduled',
  slot: { day: 'Sat, Dec 5, 2026', time: '11:00 AM' }
};
const pastLesson = {
  id: 's-past', studentName: 'Tunde', teacherName: 'manny 2', status: 'Scheduled',
  slot: { day: 'Tue, Dec 1, 2026', time: '11:00 AM' }
};
const doneLesson = {
  id: 's-done', studentName: 'Ada', teacherName: 'manny 2', status: 'Completed',
  slot: { day: 'Sat, Dec 5, 2026', time: '1:00 PM' }
};

/* ---------------- upcoming selection ---------------- */

test('upcomingSessions: earliest future first; past and completed excluded', () => {
  const up = upcomingSessions([pastLesson, doneLesson, futureLesson], NOW);
  assert.deepEqual(up.map(s => s.id), ['s-future']);
});

/* ---------------- teacher band ---------------- */

test('teacher band derives every card from the loaded dashboard data', () => {
  const cards = teacherBirdsEye({
    bookingRequests: [{ id: 'r1' }, { id: 'r2' }],
    activeSessions: [futureLesson, doneLesson],
    wallet: { balance: 850, escrow: 1000 },
    nowMs: NOW,
    formatMoney: money
  });
  const requests = byId(cards, 'requests');
  assert.equal(requests.headline, '2');
  assert.equal(requests.highlight, true);
  assert.deepEqual(requests.target, { kind: 'scroll', anchor: 'teacher-booking-requests' });

  const next = byId(cards, 'next-lesson');
  assert.match(next.headline, /Dec 5, 2026/);
  assert.match(next.headline, /11:00 AM/);
  assert.match(next.detail, /Tunde/);
  assert.match(next.detail, /1 upcoming/);
  // Re-pinned 4 Dec 2026 (gap audit T1): the Next Lesson card now opens
  // that lesson's Lesson Home directly instead of scrolling to the
  // classrooms list — see tests/teacherNextLesson.test.js.
  assert.deepEqual(next.target, { kind: 'lesson-home', sessionId: 's-future' });

  const rooms = byId(cards, 'classrooms');
  assert.equal(rooms.headline, '2');
  assert.match(rooms.detail, /2 students/);

  const walletCard = byId(cards, 'money');
  assert.equal(walletCard.headline, 'NGN850');
  assert.match(walletCard.detail, /NGN1000 in escrow/);
  assert.deepEqual(walletCard.target, { kind: 'tab', tab: 'earnings' });
});

test('teacher band renders honest zero states for a new teacher', () => {
  const cards = teacherBirdsEye({
    bookingRequests: [],
    activeSessions: [],
    wallet: { balance: 0, escrow: 0 },
    nowMs: NOW,
    formatMoney: money
  });
  assert.equal(byId(cards, 'requests').headline, '0');
  assert.equal(byId(cards, 'requests').highlight, false);
  assert.equal(byId(cards, 'next-lesson').headline, 'No lessons scheduled');
  assert.equal(byId(cards, 'classrooms').headline, '0');
  assert.equal(byId(cards, 'money').headline, 'NGN0');
  assert.match(byId(cards, 'money').detail, /Nothing held in escrow/);
});

test('teacher band omits any metric whose data was not loaded', () => {
  assert.deepEqual(teacherBirdsEye({ nowMs: NOW, formatMoney: money }), []);
  const onlyRequests = teacherBirdsEye({ bookingRequests: [], nowMs: NOW, formatMoney: money });
  assert.deepEqual(onlyRequests.map(c => c.id), ['requests']);
  const noWallet = teacherBirdsEye({ bookingRequests: [], activeSessions: [], nowMs: NOW, formatMoney: money });
  assert.equal(byId(noWallet, 'money'), undefined);
});

/* ---------------- parent band ---------------- */

test('parent band: next lesson, actions waiting, wallet and family — all from loaded data', () => {
  const awaitingSignoff = {
    id: 's-sign', studentName: 'Tunde', teacherName: 'manny 2', status: 'Pending Confirmation',
    lessonEnded: true, slot: { day: 'Tue, Dec 1, 2026', time: '11:00 AM' }
  };
  const teacherReschedule = {
    id: 's-resched', studentName: 'Tunde', teacherName: 'manny 2', status: 'Scheduled',
    slot: { day: 'Sat, Dec 5, 2026', time: '2:00 PM' },
    rescheduleRequest: { status: 'Pending_Approval', proposedBy: 'teacher-uid' }
  };
  const ownReschedule = {
    id: 's-own', studentName: 'Ada', teacherName: 'manny 2', status: 'Scheduled',
    slot: { day: 'Sat, Dec 5, 2026', time: '3:00 PM' },
    rescheduleRequest: { status: 'Pending_Approval', proposedBy: 'parent-uid' }
  };
  const cards = parentBirdsEye({
    sessions: [futureLesson, awaitingSignoff, teacherReschedule, ownReschedule],
    students: [{ name: 'Tunde' }, { name: 'Ada' }],
    walletBalance: 9153,
    escrowBalance: 1000,
    currentUserUid: 'parent-uid',
    nowMs: NOW,
    formatMoney: money
  });

  const next = byId(cards, 'next-lesson');
  assert.match(next.headline, /Dec 5, 2026/);
  assert.match(next.detail, /Tunde with manny 2/);
  assert.match(next.detail, /3 upcoming/);
  assert.deepEqual(next.target, { kind: 'scroll', anchor: 'parent-sessions-list' });

  const actions = byId(cards, 'actions');
  assert.equal(actions.headline, '2', 'one sign-off + the teacher’s reschedule; the parent’s own proposal is not waiting on the parent');
  assert.match(actions.detail, /1 to sign off/);
  assert.match(actions.detail, /1 reschedule to answer/);
  assert.equal(actions.highlight, true);

  const walletCard = byId(cards, 'wallet');
  assert.equal(walletCard.headline, 'NGN9153');
  assert.match(walletCard.detail, /NGN1000 held in escrow/);
  assert.deepEqual(walletCard.target, { kind: 'tab', tab: 'billing' });

  const family = byId(cards, 'family');
  assert.equal(family.headline, '4', 'all four sessions are uncompleted classrooms');
  assert.match(family.detail, /2 children/);
});

test('parent band zero states: nothing booked, nothing waiting, empty wallet', () => {
  const cards = parentBirdsEye({
    sessions: [],
    students: [],
    walletBalance: 0,
    escrowBalance: 0,
    currentUserUid: 'parent-uid',
    nowMs: NOW,
    formatMoney: money
  });
  assert.equal(byId(cards, 'next-lesson').headline, 'No lessons scheduled');
  assert.equal(byId(cards, 'actions').headline, '0');
  assert.equal(byId(cards, 'actions').highlight, false);
  assert.match(byId(cards, 'actions').detail, /Nothing needs your tap/);
  assert.equal(byId(cards, 'wallet').headline, 'NGN0');
  assert.equal(byId(cards, 'family').headline, '0');
});

test('parent band omits metrics whose data is absent', () => {
  assert.deepEqual(parentBirdsEye({ nowMs: NOW, formatMoney: money }), []);
  const walletOnly = parentBirdsEye({ walletBalance: 500, nowMs: NOW, formatMoney: money });
  assert.deepEqual(walletOnly.map(c => c.id), ['wallet']);
});

/* ---------------- grade relocation (source pins) ---------------- */

function tabSlice(src, tabId, nextMarker) {
  const start = src.indexOf(`{activeTab === '${tabId}' && (`);
  assert.notEqual(start, -1, `${tabId} tab block must exist`);
  const end = nextMarker ? src.indexOf(nextMarker, start) : src.length;
  assert.ok(end > start, `${tabId} slice must terminate`);
  return src.slice(start, end);
}

test('the grade card renders exactly once in TeacherDashboard — inside Reputation & Growth', () => {
  assert.equal(teacherDash.split('My Teacher Grade').length - 1, 1, 'exactly one grade card');
  const reputation = tabSlice(teacherDash, 'reputation', null);
  assert.match(reputation, /My Teacher Grade/);
  assert.match(reputation, /TeacherGradeBadge/);
  assert.match(reputation, /GradeCriteriaList/);
  assert.ok(
    reputation.indexOf('My Teacher Grade') < reputation.indexOf('Badge Progress'),
    'grade card sits at the TOP of Reputation & Growth, above the badge content'
  );
});

test('the grade card content moved verbatim — badge, parent checklist and next-grade panel intact', () => {
  assert.match(teacherDash, /This is the exact grade parents see on your profile, with the same checklist/);
  assert.match(teacherDash, /How to reach \{g\.nextGrade\}/);
  assert.match(teacherDash, /aria-label="My teacher grade"/);
});

test('overview does NOT render the grade card; it opens with the band, then bookings in the shipped order', () => {
  const overview = tabSlice(teacherDash, 'overview', "{activeTab === 'profile' && (");
  assert.equal(overview.includes('My Teacher Grade'), false, 'no grade hero on the landing view');
  assert.equal(overview.includes('TeacherGradeBadge'), false, 'no grade badge on the landing view');
  const bandAt = overview.indexOf('<BirdsEyeBand');
  const requestsAt = overview.indexOf('{/* Incoming Booking Requests */}');
  const classroomsAt = overview.indexOf('{/* Active Classrooms */}');
  const walletAt = overview.indexOf('{/* Wallet Metrics Row */}');
  assert.ok(bandAt !== -1 && requestsAt !== -1 && classroomsAt !== -1 && walletAt !== -1);
  assert.ok(bandAt < requestsAt, 'bird’s-eye band is the first thing on Overview');
  assert.ok(requestsAt < classroomsAt && classroomsAt < walletAt, 'Requests → Classrooms → Wallet order unchanged');
  assert.match(overview, /teacherBirdsEye\(\{\s*bookingRequests,\s*activeSessions,\s*wallet,/);
  assert.match(teacherDash, /id="teacher-booking-requests"/);
  assert.match(teacherDash, /id="teacher-active-classrooms"/);
});

/* ---------------- parent band wiring (source pins) ---------------- */

test('parent landing: next-lesson hero leads, then the bird’s-eye band, sessions and stats in the shipped order', () => {
  // Re-pinned 7 Dec 2026 (CI-green fix): this test originally asserted
  // band → Hero Summary Strip → Booked Sessions, the layout of 4 Dec
  // when the band was added. Commit 48e2ead (Emmanuel, 5 Dec 2026,
  // "natural ordering on every dashboard") deliberately reordered the
  // landing — its message states the flow: "hero -> bird's-eye ->
  // sessions -> stats" — and the Next Upcoming hero card was promoted
  // to lead the tab ("the soonest booked lesson is the first thing a
  // parent sees"). The band's protective intent is unchanged: it sits
  // directly under the hero, above the sessions list and the stats
  // strip it summarises. The assertions below pin the shipped order.
  const progress = tabSlice(parentDash, 'progress', "{activeTab === 'communication_book' && (");
  const heroAt = progress.indexOf('Next Upcoming Scheduled Lesson Hero Card');
  const bandAt = progress.indexOf('<BirdsEyeBand');
  const stripAt = progress.indexOf('{/* Section 1: Hero Summary Strip */}');
  const sessionsAt = progress.indexOf('{/* Booked Sessions & Chat Controls */}');
  assert.ok(heroAt !== -1 && bandAt !== -1 && stripAt !== -1 && sessionsAt !== -1);
  assert.ok(heroAt < bandAt && bandAt < sessionsAt && sessionsAt < stripAt, 'hero → band → sessions → stats, the order 48e2ead shipped');
  assert.match(progress, /parentBirdsEye\(\{/);
  assert.match(progress, /sessions: parentBookedSessions/);
  assert.match(progress, /walletBalance: parentWalletBalance/);
  assert.match(progress, /currentUserUid: currentUser\?\.uid/);
});

/* ---------------- band presentation (source pins) ---------------- */

test('the band is a compact strip of tappable cards — 2-up on phone, one row on desktop', () => {
  assert.match(band, /grid grid-cols-2 lg:grid-cols-4/);
  assert.match(band, /cards\.map/);
  assert.match(band, /onNavigate\(card\.target\)/);
  assert.match(band, /<button/);
  assert.match(band, /card\.highlight/);
});
