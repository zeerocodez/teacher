import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const auth = readFileSync(new URL('../src/components/AuthModal.jsx', import.meta.url), 'utf8');

test('signup account role says Tutor (non-teachers may teach), internal role value unchanged', () => {
  assert.match(auth, /setRole\('Teacher'\)/);
  assert.doesNotMatch(auth, />\s*Teacher\s*</);
  assert.equal((auth.match(/^\s+Tutor$/gm) || []).length, 2);
  assert.match(auth, /Tutor Application/);
});

test('signup role and learner-fork buttons are text only, no icons', () => {
  for (const label of ['Parent', 'Tutor', 'Student', 'My child', 'Myself']) {
    assert.match(auth, new RegExp(`^\\s+${label}$`, 'm'), label);
  }
  assert.doesNotMatch(auth, /<span>[^<]*<\/span> (Parent|Teacher|Tutor|Student|My child|Myself)/);
});
