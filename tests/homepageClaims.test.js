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
  // NOTE: 'Matched in 4h' was delisted deliberately — Emmanuel explicitly
  // restored the pre-L5 hero (fix/restore-old-hero), whose CTA carries that
  // promise ("Request a Tutor (Matched in 4h)"). It is his product promise
  // to keep, not a fabricated claim. Do not re-add while the old hero stands.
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

test('homepage: hero is the restored pre-L5 hero (Emmanuel: "keep our old hero")', () => {
  // Headline + subhead come from i18n; pinned to the c812b5b (pre-L5) strings.
  assert.ok(i18n.includes('Find trusted private tutors'), 'old hero headline line 1 missing from i18n');
  assert.ok(i18n.includes('for online and home lessons'), 'old hero headline line 2 missing from i18n');
  assert.ok(
    i18n.includes('Secure payments, lesson tracking, and real-time progress updates for parents.'),
    'old hero subhead missing from i18n'
  );
  // The old hero's three CTAs, exactly as they were.
  assert.ok(appJsx.includes('Find Verified Tutors'), 'old hero CTA "Find Verified Tutors" missing');
  assert.ok(appJsx.includes('Request a Tutor (Matched in 4h)'), 'old hero CTA "Request a Tutor (Matched in 4h)" missing');
  assert.ok(appJsx.includes('Become a Tutor'), 'old hero CTA "Become a Tutor" missing');
  // The L5 replacement hero headline must not come back. (Its CTA wording
  // legitimately survives in the kept manifesto section, so only the
  // headline/subhead strings are pinned negatively.)
  assert.ok(!i18n.includes('Know who is teaching your child.'), 'L5 hero headline is back in i18n');
  assert.ok(!i18n.includes('And get proof of every lesson.'), 'L5 hero headline line 2 is back in i18n');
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
