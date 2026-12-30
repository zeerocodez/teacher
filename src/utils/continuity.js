// Session continuity: remembering where a user was, so leaving the
// tab and coming back — or a phone browser discarding and reloading
// the tab, which mobile browsers do routinely — returns them to
// their place instead of resetting the app to the homepage
// (Emmanuel, 2 Dec 2026: "if a user leaves the tab, when he returns
// he should be able to continue from where they left off, not start
// from the home page again").
//
// Mechanism: ONE versioned localStorage entry (`eduvista_continuity_v1`)
// holding small, separately-timestamped sections:
//
//   nav        { view, profileUsername }        — App-level view state
//   dashboards { Parent|Teacher|Student: {tab}, Admin: {section} }
//   directory  { filters: {...}, page }         — tutor directory state
//   flows      { requestTutor, onboarding, booking, academy } drafts
//
// Staleness bounds (deliberate choices):
//   - nav / dashboards / directory: 30 days. Where someone "lives" in
//     the app changes slowly; a month-old tab choice is still a
//     better landing than the homepage.
//   - flow drafts: 7 days. A half-finished request or booking older
//     than a week is more likely abandoned than interrupted.
//   - overlay auto-resume: 24 hours. A modal or wizard that was OPEN
//     when the tab died re-opens itself only within a day; after
//     that its draft still restores when the user re-opens the flow
//     manually within the 7-day draft window.
// A section older than its bound is ignored on read.
//
// Hard rules:
//   - NEVER persisted: passwords, payment/card details, OTPs, auth
//     tokens. Call sites pass only navigation/selection/form fields,
//     and as defence-in-depth every flow draft is stripped of any key
//     matching FORBIDDEN_KEY_PATTERN before it is written — a future
//     call-site mistake cannot leak card data into storage.
//   - clearContinuity() wipes the entry. It runs on sign-out (App's
//     uid-transition watch covers every logout path) and from
//     expireSession() in utils/sessionExpiry.js, so an expired
//     session can never be "resumed" past the sign-in screen.
//   - The entry is stamped with the uid it was written under. If a
//     different account is signed in, the entry is treated as absent
//     and dropped — one user's place is never another's.
//   - Everything is defensive: unreadable/corrupt/wrong-version
//     storage reads as "no saved state" and every reader falls back
//     to the app's previous behaviour. Nothing in here may throw.

export const CONTINUITY_KEY = 'eduvista_continuity_v1';
const CONTINUITY_VERSION = 1;

export const NAV_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const FLOW_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const AUTORESUME_TTL_MS = 24 * 60 * 60 * 1000;

const FORBIDDEN_KEY_PATTERN = /card|cvv|cvc|otp|password|passwd|token|secret|pin/i;

function storage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function currentSessionUid() {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem('eduvista_user');
    if (!raw) return null;
    const user = JSON.parse(raw);
    return user && typeof user.uid === 'string' && user.uid ? user.uid : null;
  } catch {
    return null;
  }
}

// Raw read with every structural guard. Returns the parsed root
// object or null. Enforces the uid stamp: state written under a
// different signed-in account is dropped, never served.
function readRoot() {
  const store = storage();
  if (!store) return null;
  let raw;
  try {
    raw = store.getItem(CONTINUITY_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let root;
  try {
    root = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return null;
  if (root.v !== CONTINUITY_VERSION) return null;
  const sessionUid = currentSessionUid();
  if (root.uid && sessionUid && root.uid !== sessionUid) {
    clearContinuity();
    return null;
  }
  return root;
}

function writeRoot(root) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(CONTINUITY_KEY, JSON.stringify(root));
  } catch {
    // Storage full/blocked: continuity is a nicety, never an error.
  }
}

function freshRoot() {
  return { v: CONTINUITY_VERSION, uid: currentSessionUid(), sections: {} };
}

// Merge-write one section with a fresh timestamp. `value === null`
// removes the section. Flow drafts pass through the forbidden-key
// strip before anything touches storage.
function writeSection(name, value, { isFlow = false } = {}) {
  let root = readRoot();
  if (!root) root = freshRoot();
  if (!root.sections || typeof root.sections !== 'object') root.sections = {};
  root.uid = currentSessionUid() || root.uid || null;
  if (value === null) {
    delete root.sections[name];
  } else {
    const clean = isFlow ? stripForbiddenKeys(value) : value;
    root.sections[name] = { ...clean, savedAt: Date.now() };
  }
  writeRoot(root);
}

function readSection(name, ttlMs) {
  const root = readRoot();
  if (!root || !root.sections || typeof root.sections !== 'object') return null;
  const section = root.sections[name];
  if (!section || typeof section !== 'object') return null;
  if (typeof section.savedAt !== 'number') return null;
  if (Date.now() - section.savedAt > ttlMs) return null;
  return section;
}

// Deep-clean a flow draft: any key that smells like payment or
// credential material is dropped at every nesting level, so no call
// site can ever persist card data, an OTP, a password or a token.
function stripForbiddenKeys(value) {
  if (Array.isArray(value)) return value.map(stripForbiddenKeys);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) continue;
    out[key] = stripForbiddenKeys(v);
  }
  return out;
}

export function clearContinuity() {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(CONTINUITY_KEY);
  } catch {
    // Nothing to do — a blocked store holds nothing readable either.
  }
}

// ------------------------------------------------------------------
// Navigation (App view state)
// ------------------------------------------------------------------

const RESTORABLE_VIEWS = new Set(['dashboard', 'tutors', 'teacher_profile']);

export function saveNavState({ view, profileUsername } = {}) {
  writeSection('nav', {
    view: typeof view === 'string' ? view : 'home',
    profileUsername: typeof profileUsername === 'string' ? profileUsername : '',
  });
}

// The view a fresh boot should restore, or null to keep today's
// behaviour (homepage / URL-driven). A saved dashboard is only
// restorable with a live saved session — continuity never resurrects
// a session on its own.
export function getRestoredNav() {
  const section = readSection('nav', NAV_TTL_MS);
  if (!section || !RESTORABLE_VIEWS.has(section.view)) return null;
  if (section.view === 'dashboard' && !currentSessionUid()) return null;
  if (section.view === 'teacher_profile') {
    const username = typeof section.profileUsername === 'string' ? section.profileUsername : '';
    if (!username) return null;
    return { view: 'teacher_profile', profileUsername: username };
  }
  return { view: section.view, profileUsername: '' };
}

// ------------------------------------------------------------------
// Dashboard tabs (per role, validated against each dashboard's own
// tab list — an unknown value can never be restored)
// ------------------------------------------------------------------

const DASHBOARD_TABS = {
  Parent: ['progress', 'communication_book', 'marketplace', 'billing', 'disputes'],
  Teacher: ['overview', 'profile', 'students', 'lesson-tools', 'earnings', 'reputation', 'academy'],
  Student: ['overview', 'assignments', 'portfolio'],
  Admin: ['financials', 'vetting', 'disputes', 'groups', 'compliance', 'b2b', 'config', 'moderation'],
};

export function getDashboardTab(role) {
  const allowed = DASHBOARD_TABS[role];
  if (!allowed) return null;
  const section = readSection('dashboards', NAV_TTL_MS);
  const entry = section && section[role];
  if (!entry || typeof entry !== 'object') return null;
  return allowed.includes(entry.tab) ? entry.tab : null;
}

export function saveDashboardTab(role, tab) {
  const allowed = DASHBOARD_TABS[role];
  if (!allowed || !allowed.includes(tab)) return;
  const section = readSection('dashboards', NAV_TTL_MS) || {};
  const { savedAt: _drop, ...rest } = section;
  writeSection('dashboards', { ...rest, [role]: { tab } });
}

// ------------------------------------------------------------------
// Tutor directory filters
// ------------------------------------------------------------------

const DIRECTORY_ENUMS = {
  selectedMode: ['all', 'home', 'online'],
  selectedCity: ['All', 'Lagos_Island', 'Lagos_Mainland', 'Abuja', 'PortHarcourt', 'Online'],
  selectedStage: ['All', 'Primary', 'WAEC_JAMB', 'Phonics', 'STEM', 'Commercial'],
  selectedExperience: ['All'],
  rateFilterTier: ['All', 'under_3500', '3500_5000', 'above_5000', 'custom'],
  sortBy: ['recommended', 'rate_asc', 'rate_desc', 'rating', 'experience'],
  viewMode: ['grid', 'list'],
};

function cleanString(value, max = 120) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

// Returns a sanitized filters object (only known fields, enums
// validated, strings clamped) or null when nothing usable was saved.
export function getDirectoryFilters() {
  const section = readSection('directory', NAV_TTL_MS);
  if (!section || !section.filters || typeof section.filters !== 'object') return null;
  const saved = section.filters;
  const out = {};
  for (const [key, allowed] of Object.entries(DIRECTORY_ENUMS)) {
    if (key === 'selectedExperience') continue; // free-form values — handled below
    if (allowed.includes(saved[key])) out[key] = saved[key];
  }
  // Availability facets (Phase 6): only the two known facet ids can
  // restore, in canonical order — anything else is dropped.
  if (Array.isArray(saved.selectedAvailability)) {
    const facets = ['evenings', 'weekends'].filter((id) => saved.selectedAvailability.includes(id));
    if (facets.length > 0) out.selectedAvailability = facets;
  }
  if (typeof saved.selectedExperience === 'string') out.selectedExperience = cleanString(saved.selectedExperience, 60);
  if (typeof saved.selectedSubject === 'string') out.selectedSubject = cleanString(saved.selectedSubject, 80);
  if (typeof saved.searchQuery === 'string') out.searchQuery = cleanString(saved.searchQuery, 120);
  if (typeof saved.selectedGrade === 'string') out.selectedGrade = cleanString(saved.selectedGrade, 40);
  if (typeof saved.selectedExamBody === 'string') out.selectedExamBody = cleanString(saved.selectedExamBody, 40);
  if (typeof saved.selectedCountry === 'string') out.selectedCountry = cleanString(saved.selectedCountry, 60);
  if (typeof saved.selectedCurriculum === 'string') out.selectedCurriculum = cleanString(saved.selectedCurriculum, 80);
  if (typeof saved.selectedClass === 'string') out.selectedClass = cleanString(saved.selectedClass, 20);
  if (typeof saved.selectedLanguage === 'string') out.selectedLanguage = cleanString(saved.selectedLanguage, 60);
  if (saved.specialNeedsOnly === true) out.specialNeedsOnly = true;
  if (Number.isFinite(saved.maxHourlyRate)) {
    out.maxHourlyRate = Math.min(Math.max(Math.round(saved.maxHourlyRate), 0), 1000000);
  }
  const page = Number.isFinite(section.page) ? Math.floor(section.page) : 1;
  out.page = page >= 1 && page <= 500 ? page : 1;
  return out;
}

export function saveDirectoryFilters(filters, page) {
  if (!filters || typeof filters !== 'object') return;
  writeSection('directory', {
    filters: {
      searchQuery: filters.searchQuery,
      selectedMode: filters.selectedMode,
      selectedCity: filters.selectedCity,
      selectedStage: filters.selectedStage,
      selectedSubject: filters.selectedSubject,
      selectedExperience: filters.selectedExperience,
      selectedGrade: filters.selectedGrade,
      selectedExamBody: filters.selectedExamBody,
      rateFilterTier: filters.rateFilterTier,
      maxHourlyRate: filters.maxHourlyRate,
      sortBy: filters.sortBy,
      viewMode: filters.viewMode,
      selectedAvailability: Array.isArray(filters.selectedAvailability) ? filters.selectedAvailability : [],
      selectedCountry: filters.selectedCountry,
      selectedCurriculum: filters.selectedCurriculum,
      selectedClass: filters.selectedClass,
      selectedLanguage: filters.selectedLanguage,
      specialNeedsOnly: filters.specialNeedsOnly === true,
    },
    page: Number.isFinite(page) ? Math.floor(page) : 1,
  });
}

// ------------------------------------------------------------------
// In-progress flow drafts (request-a-tutor, onboarding, booking,
// academy position)
// ------------------------------------------------------------------

const FLOW_NAMES = new Set(['requestTutor', 'onboarding', 'booking', 'academy']);

export function getFlowDraft(name) {
  if (!FLOW_NAMES.has(name)) return null;
  return readSection(`flow:${name}`, FLOW_TTL_MS);
}

export function saveFlowDraft(name, draft) {
  if (!FLOW_NAMES.has(name)) return;
  if (draft === null) {
    writeSection(`flow:${name}`, null);
    return;
  }
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return;
  writeSection(`flow:${name}`, draft, { isFlow: true });
}

export function clearFlowDraft(name) {
  if (!FLOW_NAMES.has(name)) return;
  writeSection(`flow:${name}`, null);
}

// Merge-write a few fields into an existing draft (used when two
// components own different halves of one flow — e.g. App owns the
// booking's teacher/student/open fields, BookingModal owns the
// selections). A missing/expired draft starts from just these fields.
export function patchFlowDraft(name, fields) {
  if (!FLOW_NAMES.has(name)) return;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return;
  const existing = getFlowDraft(name) || {};
  const { savedAt: _drop, ...rest } = existing;
  saveFlowDraft(name, { ...rest, ...fields });
}

// True when a draft says its overlay was open AND it was saved
// recently enough to re-open itself unbidden on boot.
export function draftWantsAutoresume(draft) {
  if (!draft || typeof draft !== 'object') return false;
  if (draft.open !== true) return false;
  if (typeof draft.savedAt !== 'number') return false;
  return Date.now() - draft.savedAt <= AUTORESUME_TTL_MS;
}

// ------------------------------------------------------------------
// Onboarding recovery across session expiry (Glory Bassey, 29 Dec
// 2026): expireSession() wipes continuity, which used to destroy the
// tutor application draft the expiry message promised was "kept on
// this device". The draft is stashed separately, stamped with its
// owner's uid, and only ever handed back to that same account after
// sign-in. A different account signing in deletes it unread.
// ------------------------------------------------------------------
export const ONBOARDING_RECOVERY_KEY = 'eduvista_onboarding_recovery_v1';

export function stashOnboardingRecovery() {
  const store = storage();
  if (!store) return false;
  const ownerUid = currentSessionUid();
  let ownerEmail = '';
  try { ownerEmail = String(JSON.parse(store.getItem('eduvista_user') || '{}').email || '').trim().toLowerCase(); } catch { /* ignore */ }
  const draft = getFlowDraft('onboarding');
  if (!ownerUid || !draft) return false;
  try {
    store.setItem(ONBOARDING_RECOVERY_KEY, JSON.stringify({ ownerUid, ownerEmail, draft, savedAt: Date.now() }));
    return true;
  } catch { return false; }
}

export function takeOnboardingRecovery(ownerUid, ownerEmail) {
  const store = storage();
  if (!store || !ownerUid) return null;
  let raw;
  try { raw = store.getItem(ONBOARDING_RECOVERY_KEY); } catch { return null; }
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  // Consumed or discarded either way: never serve it twice, never
  // serve it to a different account, never serve it stale.
  try { store.removeItem(ONBOARDING_RECOVERY_KEY); } catch { /* ignore */ }
  const emailMatch = parsed && parsed.ownerEmail && ownerEmail
    && String(parsed.ownerEmail).trim().toLowerCase() === String(ownerEmail).trim().toLowerCase();
  if (!parsed || (parsed.ownerUid !== ownerUid && !emailMatch)) return null;
  if (!Number.isFinite(parsed.savedAt) || Date.now() - parsed.savedAt > FLOW_TTL_MS) return null;
  return parsed.draft && typeof parsed.draft === 'object' ? parsed.draft : null;
}
