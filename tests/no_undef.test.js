// Runs the no-undef ESLint gate (eslint.no-undef.mjs) over the whole
// source tree. Any identifier used without an import or declaration —
// the exact bug class behind the TeacherGradeBadge homepage crash and
// the BookingModal ShieldCheck crash — fails this test instead of
// reaching production.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('no undefined identifiers anywhere in src, server.js or api', () => {
  const eslintBin = join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'eslint.cmd' : 'eslint');
  let out = '';
  try {
    execFileSync(eslintBin, ['--no-config-lookup', '-c', 'eslint.no-undef.mjs', 'src', 'server.js', 'api'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    out = `${e.stdout || ''}${e.stderr || ''}`;
    assert.fail(`no-undef gate failed:\n${out}`);
  }
});
