// Request-card parent name (Emmanuel, 5 Dec 2026, live): the
// teacher's incoming-request card rendered "(Parent: Parent)" —
// the session record carried the role label 'Parent' where the
// name belongs, and the card printed it as a person. The settled
// rule: the card shows the parent's REAL name; a role label is
// not a name, so it (and a blank) falls back to the neutral
// 'A parent', and the "(Parent: …)" presentation is gone entirely.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { parentDisplayName } = await import('../src/utils/parentName.js');

test('a session whose parent record carries a name renders that name', () => {
  assert.equal(parentDisplayName({ parentName: 'Nuel Effiong' }), 'Nuel Effiong');
  assert.equal(parentDisplayName({ parentName: '  Adaeze Okafor  ' }), 'Adaeze Okafor');
  assert.equal(parentDisplayName('Mary Johnson'), 'Mary Johnson');
});

test('a role label or a blank renders the neutral fallback, never the role as a name', () => {
  assert.equal(parentDisplayName({ parentName: 'Parent' }), 'A parent');
  assert.equal(parentDisplayName({ parentName: 'parent' }), 'A parent');
  assert.equal(parentDisplayName({ parentName: 'Verified Parent' }), 'A parent');
  assert.equal(parentDisplayName({ parentName: '' }), 'A parent');
  assert.equal(parentDisplayName({ parentName: '   ' }), 'A parent');
  assert.equal(parentDisplayName({}), 'A parent');
  assert.equal(parentDisplayName(null), 'A parent');
  assert.equal(parentDisplayName(undefined), 'A parent');
});

test('both teacher card surfaces resolve the name through parentDisplayName', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(dash, /Class with \{request\.studentName\} · Parent: \{parentDisplayName\(request\)\}/);
  assert.match(dash, /\{session\.studentName\} · Parent: \{parentDisplayName\(session\)\}/);
  assert.match(dash, /import \{ parentDisplayName \} from '\.\.\/utils\/parentName';/);
});

test('the string "(Parent:" appears in no render path in the teacher dashboard', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.equal(dash.includes('(Parent:'), false);
  assert.equal(dash.includes("|| 'Parent'"), false, 'no fallback may substitute the role label for a name');
});
