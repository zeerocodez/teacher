// Sign-up data carries through — queue item 10(b) (Emmanuel, 4 Dec
// 2026): "all prefilled records disappear… once you open any of the
// tabs, all prefilled records disappear."
//
// The mechanism: TeacherOnboarding's continuity draft is saved
// CONTINUOUSLY from the form state, so a wizard that was merely opened
// (record fetch slow or failed, teacher closed it) leaves a draft full
// of blanks and defaults. On the next open, the persisted record is
// applied first and the draft is applied over it — and the old overlay
// rule let ANY draft string (including '') and ANY draft array
// (including []) win, wiping the record's username, WhatsApp, bio,
// document URLs and subjects back to blank, and the draft's default
// ₦4,000 rate shadowed the teacher's real rate.
//
// The rule now (draftStrValue / draftArrValue in onboardingPrefill.js,
// the same non-blank-wins rule the submit payload has always used):
// a draft field wins only when it carries an actual edit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';

const { draftStrValue, draftArrValue, hasAnySlot, onboardingStateFromTeacher } = await import('../src/utils/onboardingPrefill.js');

test('a blank draft string never shadows a real value', () => {
  assert.equal(draftStrValue('', 'manny2'), 'manny2');
  assert.equal(draftStrValue('   ', 'manny2'), 'manny2');
  assert.equal(draftStrValue(undefined, 'manny2'), 'manny2');
  assert.equal(draftStrValue(null, 'manny2'), 'manny2');
  assert.equal(draftStrValue(42, 'manny2'), 'manny2');
});

test('a draft string carrying an edit wins', () => {
  assert.equal(draftStrValue('manny-two', 'manny2'), 'manny-two');
  assert.equal(draftStrValue('https://files.example.com/new-id.pdf', 'https://files.example.com/old-id.pdf'), 'https://files.example.com/new-id.pdf');
});

test('an empty draft array never shadows saved entries', () => {
  assert.deepEqual(draftArrValue([], ['Further Mathematics']), ['Further Mathematics']);
  assert.deepEqual(draftArrValue(undefined, ['Further Mathematics']), ['Further Mathematics']);
  assert.deepEqual(draftArrValue('Mathematics', ['Further Mathematics']), ['Further Mathematics']);
  assert.deepEqual(draftArrValue(['Mathematics'], ['Further Mathematics']), ['Mathematics']);
});

test('hasAnySlot reads a draft grid honestly', () => {
  assert.equal(hasAnySlot({ Monday: [], Tuesday: [] }), false);
  assert.equal(hasAnySlot({ Monday: ['9:00 AM'] }), true);
  assert.equal(hasAnySlot({}), false);
  assert.equal(hasAnySlot(null), false);
});

test('the reported sequence: record applied, blank draft over it — the record survives', () => {
  // The persisted record (what registration saved for manny2).
  const record = {
    name: 'manny 2',
    username: 'manny2',
    whatsapp: '+2348012345678',
    bio: 'Further Mathematics tutor in Lagos.',
    subjects: ['Further Mathematics'],
    govIdUrl: 'https://files.example.com/id.pdf',
    degreeUrl: 'https://files.example.com/degree.pdf',
    cvUrl: 'https://files.example.com/cv.pdf',
    videoUrl: 'https://files.example.com/intro.mp4',
  };
  const s = onboardingStateFromTeacher(record, {});
  // The draft a merely-opened wizard leaves behind: blanks everywhere.
  const blankDraft = { username: '', whatsapp: '', bio: '', govIdUrl: '', degreeUrl: '', cvUrl: '', videoUrl: '', selectedSubjects: [] };
  assert.equal(draftStrValue(blankDraft.username, s.username), 'manny2');
  assert.equal(draftStrValue(blankDraft.whatsapp, s.whatsapp), '+2348012345678');
  assert.equal(draftStrValue(blankDraft.govIdUrl, s.govIdUrl), record.govIdUrl);
  assert.equal(draftStrValue(blankDraft.degreeUrl, s.degreeUrl), record.degreeUrl);
  assert.equal(draftStrValue(blankDraft.cvUrl, s.cvUrl), record.cvUrl);
  assert.equal(draftStrValue(blankDraft.videoUrl, s.videoUrl), record.videoUrl);
  assert.deepEqual(draftArrValue(blankDraft.selectedSubjects, s.subjects), ['Further Mathematics']);
  // And a draft carrying real edits still wins, field by field.
  assert.equal(draftStrValue('manny-two', s.username), 'manny-two');
  assert.deepEqual(draftArrValue(['Mathematics'], s.subjects), ['Mathematics']);
});

test('TeacherOnboarding wires the shared overlay rule and guards rate/years/availability', () => {
  const src = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.ok(src.includes('draftStrValue'), 'the wizard imports the shared draft rule');
  assert.ok(!src.includes("typeof v === 'string' ? v : fallback"), 'the old blank-wins overlay is gone');
  assert.ok(src.includes('hasAnySlot(d.availability)'), 'an all-empty draft grid cannot wipe saved availability');
  assert.ok(src.includes('persistedTeacher?.rate'), 'the draft default rate cannot shadow the record rate');
  assert.ok(src.includes('String(d.yearsExperience).trim()'), 'a blank draft years value cannot wipe the saved one');
});
