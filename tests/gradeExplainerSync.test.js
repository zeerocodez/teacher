// Grade-explainer sync regression tests.
// The homepage once rendered TWO grade explainers, and directory experience
// chips appended "(Grade A)"/"(Grade B)" using a 4.9-rating rule the actual
// grader does not have. These tests pin the single-source rule:
//   - grade criteria/labels come ONLY from GRADE_EXPLAINER in
//     src/utils/teacherGrade.js (the same module the grader lives in);
//   - no hand-written criteria text (invented rating thresholds, invented
//     review counts, "exam experience") may reappear anywhere else in src;
//   - the homepage shows the explainer once (App.jsx's Teacher Grade
//     section), not again inside the embedded TutorDirectory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const { GRADE_EXPLAINER } = await import('../src/utils/teacherGrade.js');

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function listSrcFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listSrcFiles(full, out);
    else if (/\.(js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}
const CANONICAL = path.join(ROOT, 'src/utils/teacherGrade.js');
const allSrcExceptCanonical = listSrcFiles(path.join(ROOT, 'src'))
  .filter(f => f !== CANONICAL);

// ---------- canonical explainer: the grader's real rules ----------
test('canonical explainer: Grade B requires NO rating; Grade A uses 4.8+ / 10 reviews', () => {
  const a = GRADE_EXPLAINER.find(e => e.grade === 'Grade A');
  const b = GRADE_EXPLAINER.find(e => e.grade === 'Grade B');
  assert.ok(a && b, 'GRADE_EXPLAINER must cover Grade A and Grade B');
  assert.ok(!/rating/i.test(b.text), 'Grade B explainer must not mention a rating requirement');
  assert.ok(a.text.includes('4.8+'), 'Grade A explainer must state the real 4.8+ rating path');
  assert.ok(a.text.includes('at least 10'), 'Grade A explainer must state the real 10-review minimum');
});

// ---------- no hand-written contradicting criteria anywhere in src ----------
test('no contradicting grade criteria text outside teacherGrade.js', () => {
  const forbidden = [
    'at least 5 parent reviews',
    '4.5+',
    '4.5 rating',
    'exam experience',
    'photo ID confirmed',
  ];
  for (const file of allSrcExceptCanonical) {
    const text = fs.readFileSync(file, 'utf8');
    for (const s of forbidden) {
      assert.ok(
        !text.includes(s),
        `${path.relative(ROOT, file)} contains hand-written grade criteria that contradict the grader: "${s}"`
      );
    }
  }
});

// ---------- every explainer surface renders from GRADE_EXPLAINER ----------
test('TutorDirectory imports GRADE_EXPLAINER and builds its grade filter from it', () => {
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(
    dir.includes("import { getTeacherGrade, GRADE_EXPLAINER } from '../utils/teacherGrade'"),
    'TutorDirectory must import GRADE_EXPLAINER from the canonical module'
  );
  assert.ok(dir.includes('GRADE_EXPLAINER.map'), 'grade filter options must be built from GRADE_EXPLAINER');
  assert.ok(!dir.includes('★ Grade A — Elite Verified</option>'), 'hand-written grade option labels must not return');
});

test('HowGradesWork (TeacherGradeBadge) renders GRADE_EXPLAINER, not hand-written text', () => {
  const badge = readSrc('src/components/TeacherGradeBadge.jsx');
  assert.ok(badge.includes("import { getTeacherGrade, GRADE_EXPLAINER } from '../utils/teacherGrade'"));
  assert.ok(badge.includes('GRADE_EXPLAINER.map'), 'HowGradesWork must map over GRADE_EXPLAINER');
});

test('homepage grade section (App.jsx) renders GRADE_EXPLAINER', () => {
  const app = readSrc('src/App.jsx');
  assert.ok(app.includes("import { GRADE_EXPLAINER } from './utils/teacherGrade'"));
  assert.ok(app.includes('GRADE_EXPLAINER.map'), 'the L5 Teacher Grade section must render GRADE_EXPLAINER');
});

// ---------- homepage shows the explainer once, not twice ----------
test('homepage suppresses the directory copy of the explainer; dashboard keeps it', () => {
  // Homepage scale redesign (owner directive): the homepage no longer
  // embeds TutorDirectory — it renders TutorShowcase, which carries no
  // grades explainer at all, so the homepage's own grade section remains
  // the single copy. The standalone directory view and the parent
  // dashboard keep the directory's explainer at its default ON.
  const app = readSrc('src/App.jsx');
  assert.ok(app.includes('<TutorShowcase'), 'homepage must render the tutor showcase');
  const showcase = readSrc('src/components/TutorShowcase.jsx');
  assert.ok(
    !showcase.includes('HowGradesWork'),
    'the showcase must not render a second grades explainer on the homepage'
  );
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(dir.includes('showGradesExplainer = true'), 'TutorDirectory must default the explainer ON');
  assert.ok(
    dir.includes('{showGradesExplainer && ('),
    'the HowGradesWork block must be gated on showGradesExplainer'
  );
  const dash = readSrc('src/components/ParentDashboard.jsx');
  assert.ok(
    !dash.includes('showGradesExplainer={false}'),
    'ParentDashboard has no other grade explainer, so it must keep the directory one'
  );
});

// ---------- experience chips must not restate a grade ----------
test('directory experience labels never append a grade derived from non-grader rules', () => {
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(!dir.includes('(Grade A)'), 'experience label must not append "(Grade A)"');
  assert.ok(!dir.includes('(Grade B)'), 'experience label must not append "(Grade B)"');
  assert.ok(
    !/rating >= 4\.9/.test(dir),
    'a 4.9-rating rule must not promote a teacher to a senior/Grade-A experience label'
  );
});
