// Session continuity tests (Emmanuel, 2 Dec 2026: "if a user leaves
// the tab, when he returns he should be able to continue from where
// they left off, not start from the home page again").
//
// These pin the contract of src/utils/continuity.js, the single
// mechanism every surface uses:
//  - a returning user restores their view (dashboard / directory /
//    teacher profile), their dashboard tab, their directory filters
//    and their in-progress flow drafts (request-a-tutor step + data,
//    onboarding step + data, booking selections, Academy position);
//  - a saved dashboard is only restorable with a live saved session —
//    continuity never resurrects a session on its own;
//  - payment/credential-shaped keys are stripped from flow drafts at
//    every nesting level before anything is written;
//  - sign-out and session expiry wipe the saved place
//    (expireSession() integration below);
//  - state written under a different account is dropped, never
//    served; corrupt / wrong-version / stale state reads as "no
//    saved state" and nothing throws.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// ---------- localStorage stub (same pattern as signupDataPersistence) ----------
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
// sessionExpiry's expireSession() also dispatches on window.
globalThis.window = { dispatchEvent: () => true };
globalThis.CustomEvent = class CustomEvent {
  constructor(type) { this.type = type; }
};

const continuity = await import('../src/utils/continuity.js');
const { expireSession } = await import('../src/utils/sessionExpiry.js');

const {
  CONTINUITY_KEY, NAV_TTL_MS, FLOW_TTL_MS,
  saveNavState, getRestoredNav,
  saveDashboardTab, getDashboardTab,
  saveDirectoryFilters, getDirectoryFilters,
  saveFlowDraft, getFlowDraft, patchFlowDraft, clearFlowDraft,
  draftWantsAutoresume, clearContinuity,
} = continuity;

const signInAs = (uid) => {
  globalThis.localStorage.setItem('eduvista_user', JSON.stringify({ uid, role: 'Parent' }));
  globalThis.localStorage.setItem('eduvista_token', 'test-token');
};
const signOutStorage = () => {
  globalThis.localStorage.removeItem('eduvista_user');
  globalThis.localStorage.removeItem('eduvista_token');
};

// Rewind one section's savedAt by `ms` (simulates the passage of time).
const backdateSection = (sectionName, ms) => {
  const raw = globalThis.localStorage.getItem(CONTINUITY_KEY);
  const root = JSON.parse(raw);
  root.sections[sectionName].savedAt = Date.now() - ms;
  globalThis.localStorage.setItem(CONTINUITY_KEY, JSON.stringify(root));
};

beforeEach(() => {
  store.clear();
  signOutStorage();
});

// ---------------------------------------------------------------- nav

test('nav: public views restore after a reload', () => {
  saveNavState({ view: 'tutors', profileUsername: '' });
  assert.deepEqual(getRestoredNav(), { view: 'tutors', profileUsername: '' });

  saveNavState({ view: 'teacher_profile', profileUsername: 'dorcas-english' });
  assert.deepEqual(getRestoredNav(), { view: 'teacher_profile', profileUsername: 'dorcas-english' });
});

test('nav: home is not a restorable view (today\'s default stands)', () => {
  saveNavState({ view: 'home', profileUsername: '' });
  assert.equal(getRestoredNav(), null);
});

test('nav: a teacher profile without a username restores nothing', () => {
  saveNavState({ view: 'teacher_profile', profileUsername: '' });
  assert.equal(getRestoredNav(), null);
});

test('nav: dashboard restores only with a live saved session', () => {
  saveNavState({ view: 'dashboard', profileUsername: '' });
  assert.equal(getRestoredNav(), null, 'no session — never resurrect one');
  signInAs('user_1');
  assert.deepEqual(getRestoredNav(), { view: 'dashboard', profileUsername: '' });
});

test('nav: state older than the nav bound is ignored', () => {
  signInAs('user_1');
  saveNavState({ view: 'dashboard', profileUsername: '' });
  backdateSection('nav', NAV_TTL_MS + 1000);
  assert.equal(getRestoredNav(), null);
});

// ---------------------------------------------------------- dashboards

test('dashboards: each role restores its own last tab', () => {
  signInAs('user_1');
  saveDashboardTab('Parent', 'billing');
  saveDashboardTab('Teacher', 'academy');
  saveDashboardTab('Admin', 'vetting');
  saveDashboardTab('Student', 'assignments');
  assert.equal(getDashboardTab('Parent'), 'billing');
  assert.equal(getDashboardTab('Teacher'), 'academy');
  assert.equal(getDashboardTab('Admin'), 'vetting');
  assert.equal(getDashboardTab('Student'), 'assignments');
});

test('dashboards: unknown tabs and roles are refused both ways', () => {
  signInAs('user_1');
  saveDashboardTab('Parent', 'not_a_tab');
  assert.equal(getDashboardTab('Parent'), null);
  assert.equal(getDashboardTab('SuperUser'), null);

  // Even a hand-forged stored value cannot be restored.
  saveDashboardTab('Parent', 'billing');
  const root = JSON.parse(globalThis.localStorage.getItem(CONTINUITY_KEY));
  root.sections.dashboards.Parent.tab = 'forged';
  globalThis.localStorage.setItem(CONTINUITY_KEY, JSON.stringify(root));
  assert.equal(getDashboardTab('Parent'), null);
});

// ----------------------------------------------------------- directory

test('directory: filters and search restore, sanitized', () => {
  saveDirectoryFilters({
    searchQuery: 'mathematics',
    selectedMode: 'online',
    selectedCity: 'Abuja',
    selectedStage: 'WAEC_JAMB',
    selectedSubject: 'Mathematics',
    selectedExperience: '5+ years',
    selectedGrade: 'Grade B',
    rateFilterTier: '3500_5000',
    maxHourlyRate: 5000,
    sortBy: 'rate_asc',
    viewMode: 'list',
  }, 2);
  const restored = getDirectoryFilters();
  assert.equal(restored.searchQuery, 'mathematics');
  assert.equal(restored.selectedMode, 'online');
  assert.equal(restored.selectedCity, 'Abuja');
  assert.equal(restored.selectedSubject, 'Mathematics');
  assert.equal(restored.selectedGrade, 'Grade B');
  assert.equal(restored.maxHourlyRate, 5000);
  assert.equal(restored.sortBy, 'rate_asc');
  assert.equal(restored.viewMode, 'list');
  assert.equal(restored.page, 2);
});

test('directory: values outside the known sets are dropped, not restored', () => {
  saveDirectoryFilters({
    searchQuery: 'x',
    selectedMode: 'carrier_pigeon',
    selectedCity: 'Atlantis',
    selectedStage: 'All',
    selectedSubject: 'All',
    selectedExperience: 'All',
    selectedGrade: 'All',
    rateFilterTier: 'free_please',
    maxHourlyRate: -50,
    sortBy: 'random',
    viewMode: 'carousel',
  }, 99999);
  const restored = getDirectoryFilters();
  assert.equal(restored.selectedMode, undefined);
  assert.equal(restored.selectedCity, undefined);
  assert.equal(restored.rateFilterTier, undefined);
  assert.equal(restored.sortBy, undefined);
  assert.equal(restored.viewMode, undefined);
  assert.equal(restored.maxHourlyRate, 0, 'rate is clamped into range');
  assert.equal(restored.page, 1, 'absurd pages fall back to 1');
});

// --------------------------------------------------------------- flows

test('flows: request-a-tutor draft restores step and entered data', () => {
  saveFlowDraft('requestTutor', {
    open: true, step: 3, studentClass: 'Primary (Ages 6–11)',
    selectedSubjects: ['Mathematics'], lessonMode: 'online',
    parentName: 'Mrs Adeleke', phone: '08012345678',
    email: 'parent@example.com', notes: 'Exam prep',
  });
  const draft = getFlowDraft('requestTutor');
  assert.equal(draft.step, 3);
  assert.equal(draft.parentName, 'Mrs Adeleke');
  assert.equal(draft.email, 'parent@example.com');
  assert.deepEqual(draft.selectedSubjects, ['Mathematics']);
  assert.equal(draftWantsAutoresume(draft), true);
});

test('flows: auto-resume needs open:true and a fresh stamp', () => {
  saveFlowDraft('onboarding', { open: false, step: 2 });
  assert.equal(draftWantsAutoresume(getFlowDraft('onboarding')), false);

  saveFlowDraft('onboarding', { open: true, step: 2 });
  backdateSection('flow:onboarding', 25 * 60 * 60 * 1000);
  const stale = getFlowDraft('onboarding');
  assert.ok(stale, 'draft itself is still inside the 7-day window');
  assert.equal(draftWantsAutoresume(stale), false, 'but too old to re-open unbidden');
});

test('flows: drafts older than the flow bound are ignored', () => {
  saveFlowDraft('booking', { open: true, teacherUid: 't1' });
  backdateSection('flow:booking', FLOW_TTL_MS + 1000);
  assert.equal(getFlowDraft('booking'), null);
});

test('flows: academy position round-trips', () => {
  signInAs('teacher_1');
  saveFlowDraft('academy', { activeTab: 'modules', activeModule: 7, openLesson: 'm7-l2' });
  const draft = getFlowDraft('academy');
  assert.equal(draft.activeModule, 7);
  assert.equal(draft.openLesson, 'm7-l2');
});

test('flows: patch merges halves owned by different components', () => {
  patchFlowDraft('booking', { open: true, teacherUid: 't9', studentId: 's1' });
  patchFlowDraft('booking', { selections: { bookingType: 'single', slots: [{ dateString: '2026-12-10', time: '10:00 AM' }] } });
  const draft = getFlowDraft('booking');
  assert.equal(draft.teacherUid, 't9');
  assert.equal(draft.selections.bookingType, 'single');
  assert.deepEqual(draft.selections.slots, [{ dateString: '2026-12-10', time: '10:00 AM' }]);
});

test('flows: clearing one draft leaves the rest of the saved place intact', () => {
  signInAs('user_1');
  saveNavState({ view: 'dashboard', profileUsername: '' });
  saveFlowDraft('booking', { open: true, teacherUid: 't1' });
  saveFlowDraft('requestTutor', { open: true, step: 2 });
  clearFlowDraft('booking');
  assert.equal(getFlowDraft('booking'), null);
  assert.equal(getFlowDraft('requestTutor').step, 2);
  assert.deepEqual(getRestoredNav(), { view: 'dashboard', profileUsername: '' });
});

// ------------------------------------------------- never-persist rules

test('safety: payment and credential keys are stripped at every level', () => {
  saveFlowDraft('booking', {
    open: true,
    teacherUid: 't1',
    cardNumber: '4242424242424242',
    cardCvv: '123',
    cardExpiry: '12/28',
    otpCode: '998877',
    password: 'hunter2',
    authToken: 'tok',
    selections: {
      bookingType: 'package',
      cardName: 'Should Also Go',
      nested: { secretKey: 'nope', keepMe: 'yes' },
    },
  });
  const raw = globalThis.localStorage.getItem(CONTINUITY_KEY);
  for (const leaked of ['4242424242424242', '998877', 'hunter2', 'Should Also Go', 'nope']) {
    assert.ok(!raw.includes(leaked), `stored continuity must not contain ${leaked}`);
  }
  const draft = getFlowDraft('booking');
  assert.equal(draft.teacherUid, 't1');
  assert.equal(draft.selections.bookingType, 'package');
  assert.equal(draft.selections.nested.keepMe, 'yes');
});

// ------------------------------------------------------- clearing rules

test('clearing: clearContinuity wipes the whole saved place', () => {
  signInAs('user_1');
  saveNavState({ view: 'dashboard', profileUsername: '' });
  saveDashboardTab('Parent', 'billing');
  saveFlowDraft('requestTutor', { open: true, step: 4 });
  clearContinuity();
  assert.equal(globalThis.localStorage.getItem(CONTINUITY_KEY), null);
  assert.equal(getRestoredNav(), null);
  assert.equal(getFlowDraft('requestTutor'), null);
});

test('clearing: session expiry wipes continuity with the session', () => {
  signInAs('user_1');
  saveNavState({ view: 'dashboard', profileUsername: '' });
  saveFlowDraft('booking', { open: true, teacherUid: 't1' });
  expireSession();
  assert.equal(globalThis.localStorage.getItem(CONTINUITY_KEY), null);
  assert.equal(getRestoredNav(), null, 'a dead session restores nothing');
});

test('clearing: state written under another account is dropped, never served', () => {
  signInAs('user_A');
  saveNavState({ view: 'dashboard', profileUsername: '' });
  saveFlowDraft('onboarding', { open: true, step: 3 });
  // A different account is now the stored session on this device.
  signInAs('user_B');
  assert.equal(getRestoredNav(), null);
  assert.equal(getFlowDraft('onboarding'), null);
  assert.equal(globalThis.localStorage.getItem(CONTINUITY_KEY), null, 'foreign state is dropped on read');
});

// ------------------------------------------------------------- defence

test('defence: corrupt storage reads as no saved state and never throws', () => {
  globalThis.localStorage.setItem(CONTINUITY_KEY, 'not json{{{');
  assert.equal(getRestoredNav(), null);
  assert.equal(getDashboardTab('Parent'), null);
  assert.equal(getDirectoryFilters(), null);
  assert.equal(getFlowDraft('booking'), null);
  assert.doesNotThrow(() => saveNavState({ view: 'tutors', profileUsername: '' }));
  assert.deepEqual(getRestoredNav(), { view: 'tutors', profileUsername: '' }, 'and saving still works afterwards');
});

test('defence: wrong-version and non-object entries are ignored', () => {
  globalThis.localStorage.setItem(CONTINUITY_KEY, JSON.stringify({ v: 99, sections: { nav: { view: 'tutors', savedAt: Date.now() } } }));
  assert.equal(getRestoredNav(), null);
  globalThis.localStorage.setItem(CONTINUITY_KEY, JSON.stringify(['an', 'array']));
  assert.equal(getRestoredNav(), null);
  globalThis.localStorage.setItem(CONTINUITY_KEY, JSON.stringify('a string'));
  assert.equal(getRestoredNav(), null);
});

test('defence: unknown flow names are refused', () => {
  saveFlowDraft('paymentVault', { cardNumber: '1' });
  assert.equal(getFlowDraft('paymentVault'), null);
  assert.equal(globalThis.localStorage.getItem(CONTINUITY_KEY), null, 'nothing was written at all');
});
