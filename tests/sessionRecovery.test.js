// Glory Bassey session-expired refresh loop (29 Dec 2026): refresh
// kept re-presenting a dead/clobbered token, every 403 was labelled
// expiry, and expiring would have wiped the application draft.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
globalThis.window = { dispatchEvent: () => true };
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

const continuity = await import('../src/utils/continuity.js');
const { expireSession, isSessionRejectedResponse } = await import('../src/utils/sessionExpiry.js');

beforeEach(() => store.clear());

test('expireSession preserves onboarding draft for same account only', () => {
  localStorage.setItem('eduvista_user', JSON.stringify({ uid: 'glory-uid' }));
  localStorage.setItem('eduvista_token', 'dead');
  continuity.saveFlowDraft('onboarding', { open: true, step: 7, name: 'Glory Bassey', rate: 10000 });
  expireSession();
  assert.equal(localStorage.getItem('eduvista_user'), null);
  assert.equal(localStorage.getItem('eduvista_token'), null);
  assert.equal(continuity.getFlowDraft('onboarding'), null);
  const recovered = continuity.takeOnboardingRecovery('glory-uid');
  assert.equal(recovered.name, 'Glory Bassey');
  assert.equal(recovered.step, 7);
  assert.equal(continuity.takeOnboardingRecovery('glory-uid'), null, 'consumed once');
});

test('recovery draft is never served to a different account', () => {
  localStorage.setItem('eduvista_user', JSON.stringify({ uid: 'glory-uid' }));
  continuity.saveFlowDraft('onboarding', { name: 'Glory Bassey' });
  expireSession();
  assert.equal(continuity.takeOnboardingRecovery('someone-else'), null);
  assert.equal(continuity.takeOnboardingRecovery('glory-uid'), null, 'discarded after mismatch');
});

test('only true token rejection counts as session expiry', () => {
  assert.equal(isSessionRejectedResponse(403, { error: 'Invalid or expired token.' }), true);
  assert.equal(isSessionRejectedResponse(401, { error: 'Access token required.' }), true);
  assert.equal(isSessionRejectedResponse(403, { error: 'Access forbidden. Resource ownership mismatch.' }), false);
  assert.equal(isSessionRejectedResponse(403, { error: 'Access forbidden. Insufficient permissions.' }), false);
});

test('onboarding refreshes Firebase token and expires honestly', () => {
  const src = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.match(src, /getIdToken\(true\)/);
  assert.match(src, /isSessionRejectedResponse\(response\.status, err\)/);
  assert.match(src, /takeOnboardingRecovery\(currentUser\?\.uid, currentUser\?\.email\)/);
  assert.doesNotMatch(src, /response\.status === 401 \|\| response\.status === 403\s*\n?\s*\? 'Your session has expired/);
});

test('App adopts Firebase token only after profile resolves', () => {
  const src = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const listener = src.slice(src.indexOf('onAuthStateChanged(auth'));
  const adoptAt = listener.indexOf("localStorage.setItem('eduvista_token', token)");
  const profileOkAt = listener.indexOf('if (response.ok)');
  assert.ok(profileOkAt > -1 && adoptAt > profileOkAt, 'token stored only inside profile-ok branch');
  assert.match(listener, /backendSessionLive/);
});
