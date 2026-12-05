// Real parent name on booking cards (Emmanuel, 4 Dec 2026, live money-loop
// run): the teacher dashboard's booking-request card hardcoded
// "(Parent: Ngozi A.)" as fixed JSX text — every teacher saw that invented
// name for every booking, while the underlying session record carried the
// real parent (the morning's booking correctly named Nuel Effiong in the
// data and in the teacher's email). The card now binds the session's
// parentName, with the neutral fallback "Parent" when a record has none —
// never an invented name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dash = fs.readFileSync(path.join(ROOT, 'src/components/TeacherDashboard.jsx'), 'utf8');

test('no hardcoded parent name remains anywhere in the teacher dashboard', () => {
  assert.equal(dash.includes('Ngozi'), false);
});

test('the booking-request card binds the real parent name with a neutral fallback', () => {
  // Re-pinned 5 Dec 2026 (persona dashboard review): the original
  // binding rendered "(Parent: Parent)" live when a session record
  // carried the role label 'Parent' as its parentName. The card now
  // resolves the name through parentDisplayName (real name, else the
  // neutral 'A parent') and the "(Parent: …)" presentation is gone;
  // the dedicated coverage lives in tests/requestCardParentName.test.js.
  assert.match(
    dash,
    /Class with \{request\.studentName\} · Parent: \{parentDisplayName\(request\)\}/
  );
});

test('booking requests are session records (the same objects that carry parentName)', () => {
  assert.match(dash, /setBookingRequests\(teacherSessions\.filter\(s => s\.status === 'Pending Confirmation'\)\)/);
});
