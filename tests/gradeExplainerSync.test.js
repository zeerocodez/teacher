// Grade-explainer sync regression tests.
// The homepage once rendered TWO grade explainers, and directory experience
// chips appended "(Grade A)"/"(Grade B)" using a 4.9-rating rule the actual
// grader does not have. These tests pin the single-source rule:
//   - grade criteria/labels come ONLY from GRADE_EXPLAINER in
//     src/utils/teacherGrade.js (the same module the grader lives in);
//   - no hand-written criteria text (invented rating thresholds, invented
//     review counts, "exam experience") may reappear anywhere else in src;
//   - every explainer surface renders from the one canonical source.
//     (Updated 3 Dec 2026: the homepage's own Teacher Grade section was
//     removed under Emmanuel's homepage-removals directive; the
//     directory and profile badge remain the explainer surfaces.)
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
test('canonical explainer: Grade B is the completed application; Grade A adds only the Academy', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const a = GRADE_EXPLAINER.find(e => e.grade === 'Grade A');
  const b = GRADE_EXPLAINER.find(e => e.grade === 'Grade B');
  assert.ok(a && b, 'GRADE_EXPLAINER must cover Grade A and Grade B');
  assert.equal(GRADE_EXPLAINER.length, 2, 'GRADE_EXPLAINER must have exactly the two grades');
  assert.ok(!/rating/i.test(b.text), 'Grade B explainer must not mention a rating requirement');
  assert.ok(!/rating|4\.8|reviews/i.test(a.text), 'Grade A explainer must not mention a rating or review path');
  assert.ok(/application/i.test(b.text), 'Grade B explainer must state the completed application');
  assert.ok(/Academy/i.test(a.text), 'Grade A explainer must state the Academy course');
  assert.ok(/only difference/i.test(a.text), 'Grade A explainer must state the Academy is the only difference');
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

// ---------- the directory carries NO grade filter (9 Dec 2026) ----------
test('TutorDirectory has no parent-facing grade filter; the canonical module keeps GRADE_EXPLAINER', () => {
  // REWRITTEN 9 Dec 2026 (Emmanuel): parents see none of the grading
  // machinery — the directory's "Teacher Grade" filter is gone, and
  // with it the directory's GRADE_EXPLAINER import. The canonical
  // data still lives in the shared module for teacher/admin
  // surfaces. (This replaces the pin that required the filter.)
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(!dir.includes('GRADE_EXPLAINER'), 'TutorDirectory must not import or render GRADE_EXPLAINER');
  // RE-PINNED 30 Dec 2026 (Modesayo Find Tutors DNG bar): the
  // directory now carries a learner "Class / Grade" select ("All
  // Grades & Levels" = the child's class, homeLevels) — that is not
  // the teacher-grading machinery this pin guards. The teacher-grade
  // filter labels must still never return.
  assert.ok(!dir.includes('Teacher Grade'), 'the teacher grade filter control must not return');
  assert.ok(dir.includes('Class / Grade'), 'the learner class select is the DNG bar axis');
  assert.ok(!dir.includes('★ Grade A — Elite Verified</option>'), 'hand-written grade option labels must not return');
  const shared = readSrc('src/utils/teacherGrade.js');
  assert.ok(shared.includes('GRADE_EXPLAINER'), 'the canonical explainer data stays in the shared module');
});

test('HowGradesWork (TeacherGradeBadge) renders GRADE_EXPLAINER, not hand-written text', () => {
  const badge = readSrc('src/components/TeacherGradeBadge.jsx');
  assert.ok(badge.includes("import { getTeacherGrade, GRADE_EXPLAINER } from '../utils/teacherGrade'"));
  assert.ok(badge.includes('GRADE_EXPLAINER.map'), 'HowGradesWork must map over GRADE_EXPLAINER');
});

test('homepage grade section removed (3 Dec 2026): App.jsx no longer renders GRADE_EXPLAINER', () => {
  // UPDATED 3 Dec 2026 (Emmanuel's homepage-removals directive): the
  // homepage Teacher Grade explainer section was removed entirely, so
  // App.jsx neither imports nor renders GRADE_EXPLAINER anymore. The
  // canonical explainer still renders on the directory and profile
  // surfaces (pinned by the tests above and below); this pin replaces
  // the previous one, which asserted the homepage section rendered it.
  const app = readSrc('src/App.jsx');
  assert.ok(!app.includes('GRADE_EXPLAINER'), 'App.jsx must not render the removed homepage grade explainer');
  assert.ok(!app.includes('Every tutor has a grade'), 'removed homepage grade explainer headline is back');
});

// ---------- no parent-facing surface renders the explainer ----------
test('no parent-facing surface renders the grades explainer (9 Dec 2026)', () => {
  // REWRITTEN 9 Dec 2026 (Emmanuel: "remove the application incomplete
  // and why this grade. It is not necessary for parents to see."):
  // the "why this grade" explainer no longer renders on ANY
  // parent-facing surface — not the homepage, not the directory, not
  // the parent dashboard that embeds the directory. Parents see the
  // grade badge as a positive signal only. The canonical explainer
  // component still exists in TeacherGradeBadge.jsx for
  // teacher/admin contexts (pinned above). This replaces the earlier
  // pins that kept the directory's explainer ON by default and had
  // the dashboard keep it.
  const app = readSrc('src/App.jsx');
  assert.ok(app.includes('<HomeTutorGrid'), 'homepage must render the live tutor grid');
  const homeGrid = readSrc('src/components/HomeTutorGrid.jsx');
  assert.ok(
    !homeGrid.includes('HowGradesWork'),
    'the homepage grid must not render the grades explainer'
  );
  const showcase = readSrc('src/components/TutorShowcase.jsx');
  assert.ok(
    !showcase.includes('HowGradesWork'),
    'the showcase must not render the grades explainer on the homepage'
  );
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(
    !dir.includes('HowGradesWork'),
    'the directory must not render the grades explainer to parents'
  );
  assert.ok(
    !dir.includes('showGradesExplainer'),
    'the explainer toggle is gone with the explainer itself'
  );
  const dash = readSrc('src/components/ParentDashboard.jsx');
  assert.ok(
    !dash.includes('HowGradesWork'),
    'the parent dashboard must not render the grades explainer either'
  );
  const profile = readSrc('src/components/TeacherPublicProfile.jsx');
  assert.ok(
    !profile.includes('HowGradesWork') && !profile.includes('GradeCriteriaList'),
    'the public profile must not render the explainer or the criteria checklist'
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
