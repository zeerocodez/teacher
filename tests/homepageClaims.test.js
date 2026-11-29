// L5 marketing homepage honesty tests.
// The homepage may only claim what the product actually does. This scan
// keeps fabricated claims from creeping back into the landing sources
// (src/App.jsx renders the whole public homepage; src/locales/i18n.js
// carries the hero strings). Every banned phrase below was live on the
// homepage before the L5 rewrite and traced to NO real feature:
//   - guarantee/refund language for refunds the platform never promised
//     (escrow release suspension + disputes are the real mechanism)
//   - acceptance-rate inventions ("top 20%", "fewer than 1 in 5")
//   - a mandatory "4-week training" no tutor actually undergoes
//     (Academy certification is a Grade A criterion, not a mandate)
//   - "Biometric Verification" / "SECURED BY GEMINI AI" (no such systems)
//   - fabricated parent testimonials (invented names and quotes)
//   - a fake placeholder WhatsApp number (2340000000000)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const appJsx = readSrc('src/App.jsx');
const i18n = readSrc('src/locales/i18n.js');
const homepageSources = { 'src/App.jsx': appJsx, 'src/locales/i18n.js': i18n };

const BANNED_PHRASES = [
  'guaranteed results',
  'Guaranteed Results',
  'Money-Back Guarantee',
  'money-back guarantee',
  '100% Refundable Guarantee',
  '100% Tutor Fit',
  '100% Vetted',
  'no questions asked',
  'Full refund, no',
  'Your risk is zero',
  'zero-risk',
  'zero risk',
  'top 20%',
  '1 in 5 applicants',
  'Fewer than 1 in 5',
  '4-week',
  'Biometric Verification',
  'biometric verification',
  'SECURED BY GEMINI AI',
  '2340000000000',
  'Ngozi A.',
  'Damilola S.',
  'Matched in 4h',
  'under 5 minutes',
  "Africa's Best Teachers",
  'First lesson money-back',
];

test('homepage: no fabricated-claim phrases in landing sources', () => {
  for (const [file, source] of Object.entries(homepageSources)) {
    for (const phrase of BANNED_PHRASES) {
      assert.ok(!source.includes(phrase), `${file} contains banned fabricated claim: "${phrase}"`);
    }
  }
});

test('homepage: no invented fixed-price lesson packages remain', () => {
  // Teachers set their own rates; there is no purchasable bundle product.
  for (const fake of ['Starter Session', 'Performance Bundle', 'Academic Prep', 'Begin Academic Acceleration']) {
    assert.ok(!appJsx.includes(fake), `App.jsx still markets the nonexistent product: ${fake}`);
  }
});

test('homepage: grade explainer renders the canonical wording from teacherGrade.js', () => {
  assert.ok(appJsx.includes('GRADE_EXPLAINER'), 'grade section must render GRADE_EXPLAINER, not hand-written grade copy');
  assert.ok(appJsx.includes("from './utils/teacherGrade'"), 'App.jsx must import the shared grade module');
});

test('homepage: hero speaks the USP — vetting visible, escrow, written report', () => {
  assert.ok(i18n.includes('Know who is teaching your child.'), 'hero headline missing from i18n');
  assert.ok(i18n.includes('escrow'), 'hero subhead must name the escrow mechanism');
  assert.ok(i18n.includes('written report'), 'hero subhead must name the lesson report');
});

test('homepage: FAQ answers the real parent objections', () => {
  for (const q of [
    "What happens if the tutor doesn't show up?",
    "What if my child isn't improving?",
    "Can I change my child's tutor?",
    'How do I pay?',
    'How do I know the tutor is really qualified?',
    'Is it safe for a tutor to come to my home?',
  ]) {
    assert.ok(appJsx.includes(q), `FAQ is missing the parent objection: ${q}`);
  }
});

test('homepage: anchors the brief requires still exist', () => {
  assert.ok(appJsx.includes('id="marketplace"'), '#marketplace directory anchor missing');
  assert.ok(appJsx.includes('id="protocol"'), '#protocol anchor missing');
  assert.ok(appJsx.includes('id="pricing"'), '#pricing anchor missing');
  assert.ok(appJsx.includes('<TutorDirectory'), 'directory integration must stay on the homepage');
});
