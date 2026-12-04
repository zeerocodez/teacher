// Booking respond errors surface (Emmanuel, 4 Dec 2026, live money-loop
// run): handleBookingRespond had no non-200 branch — when the first
// CONFIRM click failed server-side, the teacher saw nothing at all: no
// success message, no error, the request simply stayed. The sibling
// series handler (handleSeriesRespond) already surfaced the server's
// error; the single-booking handler now mirrors it. Local state only
// changes on success (fetchData runs only in the ok branch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dash = fs.readFileSync(path.join(ROOT, 'src/components/TeacherDashboard.jsx'), 'utf8');

function handlerBody(name, nextMarker) {
  const start = dash.indexOf(`const ${name} = async`);
  assert.notEqual(start, -1, `${name} must exist`);
  const end = dash.indexOf(nextMarker, start);
  assert.notEqual(end, -1, `${name} body must be sliceable`);
  return dash.slice(start, end);
}

test('handleBookingRespond surfaces the server error on a non-200 response', () => {
  const body = handlerBody('handleBookingRespond', 'const handleSeriesRespond');
  assert.match(body, /\} else \{\s*\n\s*\/\/ A non-200 used to be swallowed silently[\s\S]*?const data = await response\.json\(\)\.catch\(\(\) => \(\{}\)\);/);
  assert.match(body, /alert\(data\.error \|\| `Could not \$\{action === 'Confirm' \? 'confirm' : 'reject'\} the booking\. Please try again\.`\);/);
});

test('handleBookingRespond only refreshes state on success', () => {
  const body = handlerBody('handleBookingRespond', 'const handleSeriesRespond');
  const okAt = body.indexOf('if (response.ok) {');
  const elseAt = body.indexOf('} else {');
  const fetchAt = body.indexOf('fetchData();');
  assert.ok(okAt !== -1 && elseAt !== -1 && fetchAt > okAt && fetchAt < elseAt,
    'fetchData (the only state refresh) must sit inside the ok branch, before the else');
  // The network-failure alert is unchanged.
  assert.match(body, /alert\('⚠️ Network error: Could not process booking response\. Please check your network and retry\.'\);/);
});

test('the two respond handlers now share the same error-surfacing shape', () => {
  const series = handlerBody('handleSeriesRespond', 'const toggleSubject');
  assert.match(series, /const data = await response\.json\(\)\.catch\(\(\) => \(\{}\)\);/);
  assert.match(series, /alert\(data\.error \|\|/);
});
