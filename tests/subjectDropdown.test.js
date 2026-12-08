// Subject dropdowns — regression coverage (Emmanuel, 5 Dec 2026).
//
// The teacher subject pickers rendered the whole 47-subject catalogue
// as a wall of pill buttons (six groups tall on a phone). They now
// render the shared SubjectGroupPicker: one multi-select dropdown
// per catalogue category, chosen subjects as removable chips, and
// off-catalogue selections (legacy records, free-text additions)
// kept visible and removable. Stored values are the canonical
// catalogue strings, unchanged — the catalogue module itself is not
// touched by this build.
//
// Pinned here: the picker's structure (dropdown per group, checkbox
// rows, chips, ≥44px targets, the off-catalogue row), both teacher
// surfaces rendering it with their existing toggle state, and the
// catalogue's shape (six groups incl. Digital, AI & Sales — the
// commission named five categories; the catalogue's sixth group is
// real and its 11 subjects stay offered).
//
// RE-PINNED 7 Dec 2026 (subject taxonomy expansion, Emmanuel: "expand
// the subjects with what we already have"): the catalogue gained ONE
// subject — 'Early Literacy & Numeracy' in School Subjects — so the
// shape pin below moves 47 → 48. Nothing else about the catalogue or
// the picker changed; spec: teacher-fixes/SUBJECT_TAXONOMY_EXPANSION.md.
//
// RE-PINNED 8 Dec 2026 (catalogue expansion, Emmanuel: "expand our
// skill and subject catalogues", with the pre-primary/primary level
// focus): the catalogue grew 48 → 69 (22 new names, the combined
// coding entry split into two), so the shape pin below moves 48 → 69.
// The picker's structure is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { SUBJECT_GROUPS, ALL_SUBJECTS } = await import('../src/utils/subjectCatalogue.js');

test('the catalogue: six groups, 69 canonical subjects (48 + the 8 Dec 2026 expansion)', () => {
  assert.deepEqual(
    SUBJECT_GROUPS.map((g) => g.label),
    ['School Subjects', 'Languages', 'Music', 'Tech & Skills', 'Exams & Certifications', 'Digital, AI & Sales'],
  );
  assert.equal(ALL_SUBJECTS.length, 69);
  assert.equal(new Set(ALL_SUBJECTS).size, 69, 'no duplicates introduced');
});

test('the shared picker renders one dropdown per category with checkbox rows', () => {
  const src = readSrc('src/components/SubjectGroupPicker.jsx');
  assert.match(src, /SUBJECT_GROUPS\.map/);
  assert.match(src, /aria-expanded=\{open\}/, 'each category header is a dropdown toggle');
  assert.match(src, /type="checkbox"/, 'options are multi-select checkboxes');
  assert.match(src, /checked=\{selected\.includes\(s\)\}/);
  assert.match(src, /onChange=\{\(\) => onToggle\(s\)\}/, 'toggling goes through the caller state — stored values stay canonical');
});

test('chosen subjects render as removable chips, including off-catalogue values', () => {
  const src = readSrc('src/components/SubjectGroupPicker.jsx');
  assert.match(src, /aria-label=\{`Remove \$\{s\}`\}/, 'every chip is a remove control');
  assert.match(src, /customSelected = selected\.filter\(\(s\) => !known\.has\(s\)\)/);
  assert.match(src, /Other subjects/, 'off-catalogue selections get their own visible row');
  assert.match(src, /groupSelected\.map\(chip\)/, 'in-catalogue selections chip under their category');
});

test('every picker control keeps the 44px touch-target standard', () => {
  const src = readSrc('src/components/SubjectGroupPicker.jsx');
  const targets = src.match(/min-h-\[44px\]/g) || [];
  assert.ok(targets.length >= 3, 'dropdown header, checkbox rows and chips are all ≥44px');
});

test('onboarding and dashboard both render the shared picker with their toggle state', () => {
  for (const rel of ['src/components/TeacherOnboarding.jsx', 'src/components/TeacherDashboard.jsx']) {
    const src = readSrc(rel);
    assert.match(src, /<SubjectGroupPicker selected=\{selectedSubjects\} onToggle=\{toggleSubject\}/, `${rel} must use the shared picker`);
    assert.equal(src.includes('SUBJECT_GROUPS.map(group'), false, `${rel} no longer renders the pill wall itself`);
  }
});
