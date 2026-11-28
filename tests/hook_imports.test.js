// Regression guard for the TeacherGradeBadge incident (28 Nov 2026):
// the component called useState() with no React import. The Vite build
// does NOT fail on a free variable — it ships and crashes at runtime
// with "useState is not defined". This test scans every source file
// for hook calls that are neither imported nor used as React.<hook>.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const HOOKS = ['useState', 'useEffect', 'useRef', 'useMemo', 'useCallback', 'useContext', 'useReducer'];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(jsx?|tsx?)$/.test(name)) yield p;
  }
}

test('every React hook call in src is imported in its file', () => {
  const offenders = [];
  for (const file of walk(SRC)) {
    const code = readFileSync(file, 'utf8');
    for (const hook of HOOKS) {
      if (!new RegExp(`\\b${hook}\\s*\\(`).test(code)) continue;
      const imported = new RegExp(`import[^;]*\\b${hook}\\b[^;]*from\\s+['"]react['"]`).test(code);
      const viaReact = new RegExp(`React\\.${hook}\\s*\\(`).test(code);
      if (!imported && !viaReact) offenders.push(`${file.replace(SRC, 'src')}: ${hook}`);
    }
  }
  assert.deepEqual(offenders, [], `Hooks used without import:\n${offenders.join('\n')}`);
});
