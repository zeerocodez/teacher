// Teacher dashboard lands on bookings (Emmanuel, 4 Dec 2026, from the live
// money-loop run): "what we need is the teacher to see his bookings once he
// gets to his dashboard" — he had hit the "Set Up Your Teacher Account"
// checklist wall first. The Overview tab now opens with Incoming Booking
// Requests, then Active Classrooms (upcoming bookings); wallet metrics,
// the profile summary and the onboarding checklist follow below. The
// checklist is NOT removed: it still renders in the overview and the
// header "Complete Your Application" pill still prompts while the
// application is incomplete — it just no longer stands in front of the
// bookings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dash = fs.readFileSync(path.join(ROOT, 'src/components/TeacherDashboard.jsx'), 'utf8');

function overviewSlice() {
  const start = dash.indexOf("{activeTab === 'overview' && (");
  const end = dash.indexOf("{activeTab === 'profile' && (", start);
  assert.ok(start !== -1 && end !== -1 && end > start, 'overview tab block must exist');
  return dash.slice(start, end);
}

test('overview opens with booking requests, then classrooms — before metrics, profile and checklist', () => {
  const ov = overviewSlice();
  const at = (needle) => {
    const i = ov.indexOf(needle);
    assert.notEqual(i, -1, `overview must contain ${needle}`);
    return i;
  };
  const requests = at('{/* Incoming Booking Requests */}');
  const classrooms = at('{/* Active Classrooms */}');
  const wallet = at('{/* Wallet Metrics Row */}');
  const profile = at('{/* Quick Profile Summary & Fast Edit Card */}');
  const checklist = at('Set Up Your Teacher Account');
  assert.ok(requests < classrooms, 'booking requests first, classrooms second');
  assert.ok(classrooms < wallet, 'bookings come before the wallet metrics');
  assert.ok(wallet < profile && profile < checklist, 'checklist sits below metrics + profile summary');
});

test('the onboarding checklist still renders and still prompts when incomplete', () => {
  const ov = overviewSlice();
  assert.match(ov, /Set Up Your Teacher Account/);
  assert.match(ov, /teacherSteps\.map/);
  // The header-level prompt (outside the overview) is untouched.
  assert.match(dash, /applicationGaps\.length > 0/);
  assert.match(dash, /Complete Your Application/);
});

test('overview is still the default tab when no tab was saved', () => {
  assert.match(dash, /useState\(\(\) => getDashboardTab\('Teacher'\) \|\| 'overview'\)/);
});
