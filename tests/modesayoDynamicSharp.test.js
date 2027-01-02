import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('copyright year is dynamic everywhere it is shown', () => {
  for (const file of ['src/App.jsx', 'src/components/PrivacyModal.jsx', 'src/components/TutorAgreementModal.jsx']) {
    const src = read(file);
    assert.match(src, /© \{new Date\(\)\.getFullYear\(\)\}/, file);
    assert.doesNotMatch(src, /© 2026/, file);
  }
});

test('colours stay sharp: no dulling noise overlay, EduVistar palette motion', () => {
  const css = read('src/index.css');
  assert.doesNotMatch(css, /body::after\s*\{[^}]*feTurbulence/s);
  assert.match(css, /#33A8DC/);
  assert.match(css, /#104760/);
  assert.match(css, /saturate\(1\.12\) contrast\(1\.05\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.dynamic-footer::before/);
});
