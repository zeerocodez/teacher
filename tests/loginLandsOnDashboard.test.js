// Login → straight to dashboard (Emmanuel, 4 Dec 2026, from the live
// money-loop run): "Login lands straight on the dashboard for every role —
// no homepage stop, no GO TO DASHBOARD click." Before this change,
// handleAuthSuccess sent Admins, Teachers and newly-registered Parents to
// the dashboard, but a Parent LOGIN (and Student auth) fell through to
// setCurrentView('home') — exactly the homepage stop Emmanuel hit with the
// parent test account. Now every successful auth (email or Google, every
// role) lands on the dashboard; the pending-booking continuation still
// takes precedence, and the header's public-site toggle still lets a
// signed-in user browse the public site by choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function authSuccessBody(app) {
  const start = app.indexOf('const handleAuthSuccess');
  assert.notEqual(start, -1, 'handleAuthSuccess must exist in App.jsx');
  const end = app.indexOf('const handleAuthSubmit', start);
  assert.notEqual(end, -1, 'handleAuthSubmit must follow handleAuthSuccess');
  return app.slice(start, end);
}

test('every successful auth lands on the dashboard — no role falls through to home', () => {
  const body = authSuccessBody(readSrc('src/App.jsx'));
  // The dashboard landing is unconditional once the pending-booking
  // continuation has had its chance to return early.
  assert.match(body, /setCurrentView\('dashboard'\);\s*\n\s*\};/);
  // The old homepage-stop fallthrough is gone.
  assert.doesNotMatch(body, /keep the home page alive/);
  assert.doesNotMatch(body, /setCurrentView\('home'\)/);
  // A Parent login is no longer treated differently from a registration.
  assert.doesNotMatch(body, /options\.isRegistration/);
});

test('pending booking still takes precedence over the dashboard landing', () => {
  const body = authSuccessBody(readSrc('src/App.jsx'));
  const pendingAt = body.indexOf('if (pendingBooking && pendingBooking.teacher)');
  const dashboardAt = body.lastIndexOf("setCurrentView('dashboard')");
  assert.ok(pendingAt !== -1, 'pending-booking continuation must remain');
  assert.ok(pendingAt < dashboardAt, 'pending booking must be handled before the dashboard landing');
  assert.match(body, /setIsBookingOpen\(true\);\s*\n\s*return;/);
});

test('teacher auth clears onboarding flag and gate verdict (13 Dec gate rule)', () => {
  const body = authSuccessBody(readSrc('src/App.jsx'));
  assert.match(body, /cleanUser\.role === 'Teacher'\) \{\s*\n\s*\/\/ Emmanuel's rule \(13 Dec 2026\)[\s\S]*?setIsTutorOnboarding\(false\);[\s\S]*?setTeacherGate\(null\);/);
});

test('all AuthModal success paths (email + Google) funnel into handleAuthSuccess', () => {
  const app = readSrc('src/App.jsx');
  assert.match(app, /onSuccess=\{handleAuthSuccess\}/);
  const modal = readSrc('src/components/AuthModal.jsx');
  const calls = modal.match(/onSuccess\(/g) || [];
  assert.ok(calls.length >= 5, `expected the modal's email/Google/fallback paths to call onSuccess, found ${calls.length}`);
});

test('the public-site toggle for signed-in users still exists (browse by choice)', () => {
  const app = readSrc('src/App.jsx');
  assert.match(app, /setCurrentView\(currentView === 'dashboard' \? 'home' : 'dashboard'\)/);
});
