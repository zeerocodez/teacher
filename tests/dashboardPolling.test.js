// Live dashboard polling (persona review §8, Emmanuel 5 Dec 2026:
// "we need to keep refreshing to see changes. can this be done
// automatically"). Parent + teacher dashboards poll their existing
// fetch on a ~30s cadence + on focus/visibility return, pause in
// hidden tabs, and — the HARD RULE — skip (never defer-and-apply)
// any tick that would land while a modal is open, an action is in
// flight, or the user is typing. The teacher poll additionally
// fetches without the profile form, so unsaved edits can never be
// overwritten by a refresh.
//
// The controller is environment-injected, so these are fake-timer
// tests: the interval callback is captured and fired by hand.
// The no-clobber guarantee for scroll position and open-modal
// content is structural — polls merge through the SAME fetch
// functions and setState paths as mount (no remount, no key
// changes) — and is pinned by the wiring scans below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { createDashboardPoller, isEditableFocus } = await import('../src/utils/useDashboardPolling.js');

function fakeEnv() {
  const listeners = {};
  let intervalFn = null;
  let intervalMs = null;
  let clearCount = 0;
  const env = {
    hidden: false,
    editable: false,
    isHidden: () => env.hidden,
    isEditableFocus: () => env.editable,
    setInterval: (fn, ms) => { intervalFn = fn; intervalMs = ms; return 7; },
    clearInterval: () => { clearCount++; intervalFn = null; },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
  };
  return {
    env,
    listeners,
    fireInterval: () => { if (intervalFn) intervalFn(); },
    intervalMs: () => intervalMs,
    clearCount: () => clearCount,
    hasInterval: () => intervalFn !== null,
  };
}

function setup({ shouldSkip } = {}) {
  const fx = fakeEnv();
  let calls = 0;
  const poller = createDashboardPoller({
    refetch: () => { calls++; },
    shouldSkip: shouldSkip || (() => false),
    env: fx.env,
  });
  return { fx, poller, calls: () => calls };
}

test('cadence: start arms a 30s interval; each tick refetches', () => {
  const { fx, poller, calls } = setup();
  poller.start();
  assert.equal(fx.intervalMs(), 30000);
  fx.fireInterval();
  fx.fireInterval();
  assert.equal(calls(), 2);
  poller.stop();
});

test('hidden tab pauses: interval ticks do nothing while hidden', () => {
  const { fx, poller, calls } = setup();
  poller.start();
  fx.env.hidden = true;
  fx.fireInterval();
  assert.equal(calls(), 0);
  poller.stop();
});

test('returning to the tab refetches immediately (visibilitychange + focus)', () => {
  const { fx, poller, calls } = setup();
  poller.start();
  fx.env.hidden = true;
  fx.listeners.visibilitychange(); // still hidden: no refetch
  assert.equal(calls(), 0);
  fx.env.hidden = false;
  fx.listeners.visibilitychange(); // visible again: refetch now
  assert.equal(calls(), 1);
  fx.listeners.focus();
  assert.equal(calls(), 2);
  poller.stop();
});

test('a tick is SKIPPED (not deferred) while shouldSkip holds — modal open / action in flight', () => {
  let skip = true;
  const { fx, poller, calls } = setup({ shouldSkip: () => skip });
  poller.start();
  fx.fireInterval();
  fx.listeners.focus();
  assert.equal(calls(), 0);
  skip = false;
  fx.fireInterval(); // next regular tick works; nothing stale is replayed
  assert.equal(calls(), 1);
  poller.stop();
});

test('typing focus blocks ticks: editable focus is never clobbered', () => {
  const { fx, poller, calls } = setup();
  poller.start();
  fx.env.editable = true;
  fx.fireInterval();
  fx.listeners.focus();
  assert.equal(calls(), 0);
  poller.stop();
});

test('isEditableFocus recognises text entry surfaces only', () => {
  const doc = (el) => ({ activeElement: el });
  assert.equal(isEditableFocus(doc({ tagName: 'INPUT' })), true);
  assert.equal(isEditableFocus(doc({ tagName: 'TEXTAREA' })), true);
  assert.equal(isEditableFocus(doc({ tagName: 'SELECT' })), true);
  assert.equal(isEditableFocus(doc({ tagName: 'DIV', isContentEditable: true })), true);
  assert.equal(isEditableFocus(doc({ tagName: 'BUTTON' })), false);
  assert.equal(isEditableFocus(doc(null)), false);
  assert.equal(isEditableFocus(null), false);
});

test('stop disarms the interval and listeners; later ticks are inert', () => {
  const { fx, poller, calls } = setup();
  poller.start();
  poller.stop();
  assert.equal(fx.hasInterval(), false);
  assert.equal(fx.clearCount(), 1);
  assert.equal(fx.listeners.visibilitychange, undefined);
  assert.equal(fx.listeners.focus, undefined);
  poller.tick();
  assert.equal(calls(), 0);
});

test('both dashboards poll through their existing fetch — no new endpoints, no second render path', () => {
  const parent = readSrc('src/components/ParentDashboard.jsx');
  const teacher = readSrc('src/components/TeacherDashboard.jsx');
  const util = readSrc('src/utils/useDashboardPolling.js');
  assert.match(parent, /useDashboardPolling\(fetchDashboard, \{/);
  assert.match(teacher, /useDashboardPolling\(\(\) => fetchData\(\{ includeProfileForm: false \}\), \{/);
  assert.equal(parent.includes('/poll'), false);
  assert.equal(teacher.includes('/poll'), false);
  assert.match(util, /intervalMs = 30000/);
});

test('the teacher poll can never write the profile form: setters are gated on includeProfileForm', () => {
  const teacher = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(teacher, /const fetchData = async \(\{ includeProfileForm = true \} = \{\}\)/);
  const formBlock = teacher.indexOf('if (includeProfileForm) {');
  assert.ok(formBlock !== -1);
  const bioAt = teacher.indexOf('setBio(data.teacher.bio');
  assert.ok(bioAt > formBlock, 'profile form setters sit inside the includeProfileForm gate');
  assert.match(teacher, /if \(includeProfileForm\) \{\s*setTeacherProfile\(\{\s*uid: currentUser\.uid/,
    'the offline zero-state fallback is also gated, so a failed poll keeps the last good state');
});

test('each dashboard’s skip predicate names its modals and in-flight actions', () => {
  const parent = readSrc('src/components/ParentDashboard.jsx');
  for (const flag of ['isDisputeOpen', 'isReviewOpen', 'reschedulingSession', 'isSubmittingReschedule', 'topupLoading']) {
    assert.ok(parent.includes(flag), `parent skip predicate missing ${flag}`);
  }
  const teacher = readSrc('src/components/TeacherDashboard.jsx');
  for (const flag of ['isCommBookModalOpen', 'isLessonNoteOpen', 'commSubmitting', 'lessonSaving', 'submittingClassLink']) {
    assert.ok(teacher.includes(flag), `teacher skip predicate missing ${flag}`);
  }
});
