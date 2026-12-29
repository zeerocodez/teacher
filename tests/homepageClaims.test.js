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
import { INDICATIVE_FX_RATES, formatIndicativeEquivalent } from '../src/utils/fxEquivalents.js';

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
  '100% money-back',
  'money-back escrow',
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
  // NOTE (updated 2 Dec 2026): 'Matched in 4h' was once Emmanuel's own
  // product promise, restored with the pre-L5 hero and deliberately kept
  // off this list. On 2 Dec 2026 he REVERSED that decision — verbatim:
  // "Can we remove the request a tutor matched in 4hrs? We might not be
  // able to achieve that." The 4-hour matching promise is now banned like
  // every other claim the product does not guarantee. Do not re-add.
  'Matched in 4h',
  'matched in 4h',
  'within 4 hours',
  'SLA MATCH IN 4 HOURS',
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

test('homepage: grade explainer section removed; canonical wording lives on in directory/badge (3 Dec 2026)', () => {
  // UPDATED 3 Dec 2026 (Emmanuel's homepage-removals directive): the
  // homepage Teacher Grade explainer section was removed outright, so
  // App.jsx no longer renders GRADE_EXPLAINER at all. The canonical
  // wording itself is NOT gone — GRADE_EXPLAINER in teacherGrade.js
  // remains the single source for the directory and profile surfaces
  // (pinned in tests/gradeExplainerSync.test.js). This pin replaces the
  // previous one, which asserted the homepage section rendered it.
  assert.ok(!appJsx.includes('GRADE_EXPLAINER'), 'homepage must not render the removed grade explainer');
  assert.ok(!appJsx.includes('Every tutor has a grade'), 'removed grade explainer headline is back');
  assert.ok(!appJsx.includes('THE EDUVISTAR TEACHER GRADE'), 'removed grade explainer eyebrow is back');
});

test('homepage: hero keeps the two-CTAs layout; child-only headline, no subhead, no verified-tutors nav link (3 Dec 2026)', () => {
  // UPDATED 3 Dec 2026 (Emmanuel's homepage-removals directive, given
  // with annotated screenshots). History: line 2 and the subhead were
  // re-pinned on 2 Dec 2026 under his dual-audience directive (hero
  // naming parents AND adults booking for themselves). On 3 Dec he
  // circled the additions and ordered them removed: the "— or for you"
  // tail is gone from line 2 in all three locales (child-only again),
  // the hero subhead is removed entirely (the heroSubText key is
  // deleted from every locale and nothing renders it), and the
  // "Find Verified Tutors" header nav / mobile-menu link is removed.
  // The two-CTA pin below is unchanged and still stands.
  // — UPDATED 4 Dec 2026 (italki-pattern redesign): the hero gained
  // ONE subline under the new design, carried by a NEW i18n key,
  // heroStrapline (the banned heroSubText key stays deleted, and
  // the pins below still hold). The hero's actions are now the
  // search bar; "Request a Tutor" and "Become a Tutor" remain on
  // the page (grid concierge strip / slim header) as pinned below.
  // — UPDATED 4 Dec 2026 (global positioning pass; Emmanuel's own
  // hero copy, locked by him): line 1 is "An extraordinary tutor"
  // (his wording — the generic "Find trusted private tutors" is
  // gone: trusted is table stakes every competitor claims). The
  // strapline IS his crystallized statement line and nothing else:
  // "School is not enough — our children deserve more." (his merge
  // of "school is not enough" + "our children deserve more than
  // what they get in school"). One-home rule: the mechanism proof
  // (public grade/rate/vetting, escrow, sign-off) lives only in
  // How It Works and on the profiles — hero = promise + feeling,
  // steps = mechanism. The statement appears once only, here.
  // — CORRECTED later 4 Dec 2026 (Emmanuel, 20:28 WAT, from his
  // phone screenshot of the live hero: "Where is my find?"): line 1
  // is "Find an extraordinary tutor" — HIS agreed copy from 19:23
  // the same evening. The positioning pass shipped a Zeero
  // recommendation ("An extraordinary tutor", the "Find" dropped)
  // over it on an ambiguous approval; he corrected the record and
  // the "Find" is restored verbatim. The generic-claim discipline
  // stands — what changed is whose wording the headline carries.
  // — RE-PINNED 7 Dec 2026 (concept visual match, Emmanuel: "the
  // site was meant to look like the eduvistar.ai.studio copy. same
  // design etc — make it look identical"): the hero headline is now
  // the concept's own headline, which supersedes the 4 Dec agreed
  // copy pinned above ("Find an extraordinary tutor / for your
  // child"). The strapline pins below are unchanged — Emmanuel's
  // statement line still runs under the headline. FR/SW carry
  // translations of the concept headline.
  // — RE-PINNED again later 7 Dec 2026 (hero copy, Emmanuel's own
  // words sent 15:32 WAT with a screenshot of the live hero):
  // the headline is now HIS sentence — "Your child deserves more
  // than they get in classrooms!" — carried across the two i18n
  // lines, superseding the concept headline pinned above. The
  // strapline is REMOVED entirely (the heroStrapline key is
  // deleted from every locale and nothing renders it): his
  // standing no-repetitions rule — the new headline already
  // carries the statement line's sentiment ("deserve more"), so
  // the line now appears NOWHERE on the homepage. The hero pill
  // CTA carries his wording too: "Find an Extraordinary Online
  // Tutor". FR/SW carry translations of the new headline.
  // — RE-PINNED 28 Dec 2026 (Modesayo correction, relayed by
  // Emmanuel): her "The right tutor for your child. Peace of mind
  // for you." copy was NOT meant to replace the hero — the hero is
  // restored to Emmanuel's 25 Dec "Every step of their journey…
  // We are here!" copy, and Modesayo's copy heads its own section
  // below the stats band (peaceTitleFirst/Second + peaceSubText).
  // The exact guitar-teacher hero photo stays (pinned in
  // modesayoFeedback).
  assert.ok(i18n.includes('heroTitleFirst: "Every step of their journey and every stage of their growth."'), 'hero headline line 1 ("We are here" copy) missing');
  assert.ok(i18n.includes('heroTitleSecond: "We are here!"'), 'hero headline line 2 missing');
  assert.ok(i18n.includes('heroSubText: "From finding the right tutor to preparing for examinations, discovering new skills and connecting with mentors, we are here, connecting your child to the very best!"'), 'hero subtext missing');
  assert.ok(i18n.includes('peaceTitleFirst: "The right tutor for your child."'), 'peace-of-mind section headline line 1 missing');
  assert.ok(i18n.includes('peaceTitleSecond: "Peace of mind for you."'), 'peace-of-mind section headline line 2 missing');
  assert.ok(i18n.includes('peaceSubText: "From focused national exam prep to digital skills mentoring, EduVistar makes finding and managing great tuition simple."'), 'peace-of-mind section subtext missing');
  assert.ok(!i18n.includes('Find trusted private tutors'), 'generic trusted-tutors hero headline is back in i18n');
  assert.ok(!i18n.includes('heroStrapline'), 'removed hero strapline key is back in i18n');
  assert.ok(!appJsx.includes('heroStrapline'), 'App.jsx renders the removed hero strapline again');
  assert.ok(!i18n.includes('School is not enough — our children deserve more.'), 'removed hero strapline statement line is back in i18n');
  assert.ok(!appJsx.includes('School is not enough'), 'removed strapline statement line is back in App.jsx');
  assert.ok(i18n.includes('heroTitleFirst: "À chaque étape de leur parcours et de leur croissance."'), 'hero headline line 1 (FR) missing');
  assert.ok(i18n.includes('heroTitleSecond: "Nous sommes là !"'), 'hero headline line 2 (FR) missing');
  assert.ok(i18n.includes('heroTitleFirst: "Kila hatua ya safari yao na kila hatua ya ukuaji wao."'), 'hero headline line 1 (SW) missing');
  assert.ok(i18n.includes('heroTitleSecond: "Tuko hapa!"'), 'hero headline line 2 (SW) missing');
  assert.ok(i18n.includes('peaceTitleFirst: "Le bon tuteur pour votre enfant."'), 'peace headline line 1 (FR) missing');
  assert.ok(i18n.includes('peaceTitleFirst: "Mwalimu sahihi kwa mtoto wako."'), 'peace headline line 1 (SW) missing');
  assert.ok(appJsx.includes('Find an Extraordinary Online Tutor'), 'hero pill CTA (Emmanuel\'s wording, 7 Dec 2026) missing from App.jsx');
  assert.ok(!i18n.includes('— or for you'), 'dual-audience hero headline tail (EN) is back in i18n');
  assert.ok(!i18n.includes('— ou pour vous'), 'dual-audience hero headline tail (FR) is back in i18n');
  assert.ok(!i18n.includes('au kwa ajili yako mwenyewe'), 'dual-audience hero headline tail (SW) is back in i18n');
  assert.ok(appJsx.includes("t('heroSubText')"), 'App.jsx does not render hero subtext');
  assert.ok(!i18n.includes('real-time progress updates for parents'), 'parent-only hero subhead is back in i18n');
  // The hero carries exactly two action buttons — "Request a Tutor" and
  // "Become a Tutor" (Emmanuel, 2 Dec 2026: the homepage had ~10 buttons;
  // Log in / Sign up live in the header). The "(Matched in 4h)" promise
  // is gone entirely.
  assert.ok(!appJsx.includes('Find Verified Tutors'), '"Find Verified Tutors" nav/menu link is back');
  assert.ok(appJsx.includes('Request a Tutor'), 'hero CTA "Request a Tutor" missing');
  assert.ok(!appJsx.includes('(Matched in 4h)'), 'hero CTA must not carry the removed "(Matched in 4h)" promise');
  assert.ok(appJsx.includes('Become a Tutor'), 'old hero CTA "Become a Tutor" missing');
  // The L5 replacement hero headline must not come back. (Only the
  // headline/subhead strings are pinned negatively here.)
  assert.ok(!i18n.includes('Know who is teaching your child.'), 'L5 hero headline is back in i18n');
  assert.ok(!i18n.includes('And get proof of every lesson.'), 'L5 hero headline line 2 is back in i18n');
});

test('homepage: offers sections removed, pre-offers content restored (2 Dec 2026); manifesto + grade sections removed entirely (3 Dec 2026); pipeline cards + recruitment banner removed (4 Dec 2026)', () => {
  // Emmanuel viewed the offers build's homepage sections live on his
  // phone and reversed the placement the same evening: "remove these,
  // and restore our old contents." The homepage went back to its
  // pre-offers-build state — the A1 Protected First Lesson band was
  // deleted outright, and the Trust Manifesto headline, the Teacher
  // Grade intro, the How It Works Communication Book card and the
  // Educator Recruitment Banner carried their pre-offers copy again.
  // This test REPLACED the offers presence pins that stood here (they
  // asserted the removed content was live); the bans below are kept.
  // — UPDATED 3 Dec 2026 (Emmanuel's homepage-removals directive): the
  // restored Trust Manifesto section and Teacher Grade explainer were
  // then removed ENTIRELY, so their presence pins below flipped to
  // absence pins. The Educator Recruitment Banner was in the same
  // screenshots but Emmanuel corrected himself the same day ("keep the
  // are you an experienced educator") — the banner STAYS, and its pins
  // remain positive. The How It Works Communication Book card is
  // untouched and stays pinned present.
  // — Removed offers content must stay gone:
  assert.ok(!appJsx.includes('Check the tutor. Control the money.'), 'offers positioning line is back in the manifesto headline');
  assert.ok(!appJsx.includes('THE PROTECTED FIRST LESSON'), 'A1 offer band is back');
  assert.ok(!appJsx.includes("If it doesn't happen, you don't pay."), 'A1 headline is back');
  assert.ok(!appJsx.includes('Teachers Keep 85'), 'A3 Keep 85 banner is back');
  assert.ok(!appJsx.includes('You keep 85%'), 'A3 headline is back');
  assert.ok(!appJsx.includes('A Report After Every Lesson'), 'A4 offer heading is back');
  // — Sections removed entirely on 3 Dec 2026 must stay gone:
  assert.ok(!appJsx.includes('You can check the tutor. You control the money.'), 'removed Trust Manifesto headline is back');
  assert.ok(!appJsx.includes('And you read the report after every lesson.'), 'removed Trust Manifesto headline second line is back');
  assert.ok(!appJsx.includes('Most platforms call every tutor "verified"'), 'removed grade-section intro is back');
  // — UPDATED 4 Dec 2026 (Emmanuel's italki-pattern homepage
  // redesign): the Onboarding Pipeline section that carried the
  // Communication Book card, and the Educator Recruitment Banner,
  // were removed with the rest of the layered homepage sections —
  // the pins below flip to absence. Tutor recruitment now lives in
  // the slim header ("Become a Tutor"); the Communication Book
  // itself is untouched product (it lives in the dashboards).
  assert.ok(!appJsx.includes('Your Communication Book &amp; Dashboard'), 'removed pipeline Communication Book card is back');
  assert.ok(!appJsx.includes('JOIN OUR TEACHER NETWORK'), 'removed recruitment banner eyebrow is back');
  assert.ok(!appJsx.includes('Are you an experienced educator?'), 'removed recruitment banner headline is back');
  // — Bans kept from the pins this test replaces: the Academy is a
  // PAID ₦50,000 certification (Emmanuel's 2 Dec reversal of offers
  // decision 6.8) and the bundled-free claim must never come back;
  // A5 Priority Rematch stays unpublished until it is staffed.
  assert.ok(!appJsx.includes('bundled free with your registration'), 'homepage must not claim the Academy is bundled free with registration');
  assert.ok(!appJsx.includes('Priority Rematch'), 'A5 Priority Rematch must stay unpublished until staffed');
});

test('academy guest copy: paid certification framing, no bundled-free claim (2 Dec 2026 reversal)', () => {
  // Companion pin to the A3 reversal above: the Academy guest CTA box
  // previously told visitors certification was "bundled with tutor
  // registration, at no separate fee" and the button read "Academy
  // Included". Both are reversed — the Academy is a ₦50,000 paid
  // certification, and the guest copy must say so.
  const academy = readSrc('src/components/Academy.jsx');
  assert.ok(!academy.includes('Academy Included'), 'guest CTA must not claim the Academy is included');
  assert.ok(!academy.includes('bundled with tutor registration'), 'guest copy must not claim the Academy is bundled with registration');
  assert.ok(!academy.includes('no separate fee'), 'guest copy must not claim there is no separate Academy fee');
  assert.ok(academy.includes('Academy certification is a paid programme — ₦50,000'), 'guest paid-Academy framing missing');
  // Copy-clarity amendment (Emmanuel, 2 Dec 19:37 — "register as a
  // tutor FREE. BUT GETTING CERTIFIED IS N50,000"): the fused CTA
  // "Register as a Tutor — Academy Certification: ₦50,000" could be
  // misread as charging for registration, so the two facts are now
  // stated separately — the CTA says registration is free, and the
  // certification price stands on its own line beside it.
  assert.ok(!academy.includes('Register as a Tutor — Academy Certification: ₦50,000'), 'guest CTA must not fuse registration and the certification price');
  assert.ok(academy.includes('Register as a Tutor — Free'), 'guest CTA must state registration is free');
  assert.ok(academy.includes('Academy Certification (₦50,000) is paid separately'), 'guest copy must state the certification price separately');
});

test('directory & showcase: no blanket verification claims (A2 honesty)', () => {
  // Background clearance is a Grade A criterion, not a platform-wide
  // fact, and Provisional tutors are never "verified" — directory and
  // showcase copy must use the grade/checklist framing instead.
  const directory = readSrc('src/components/TutorDirectory.jsx');
  const showcase = readSrc('src/components/TutorShowcase.jsx');
  for (const [file, source] of Object.entries({ 'TutorDirectory.jsx': directory, 'TutorShowcase.jsx': showcase })) {
    assert.ok(!source.includes('background-checked'), `${file} still claims blanket background checks`);
    assert.ok(!source.includes('Verified Tutor Directory'), `${file} still blanket-labels the directory verified`);
    assert.ok(!source.includes('Meet Our Verified Tutors'), `${file} still blanket-labels tutors verified`);
    assert.ok(!source.includes('100% escrow payment protection guaranteed'), `${file} still carries the old guarantee wording`);
  }
  // 9 Dec 2026: Emmanuel removed the checklist/grade framing from
  // the directory header entirely — parents see none of the grading
  // machinery. The header now states the two facts that remain true
  // and sufficient: every listed tutor completed the full
  // application, and payment runs through escrow.
  // 29 Dec 2026 (Modesayo): the DATABASE REGISTRY / Tutor Directory
  // heading block was removed entirely — it must not return.
  assert.ok(!directory.includes('DATABASE REGISTRY'), 'removed directory heading eyebrow is back');
  assert.ok(!directory.includes('Every tutor here completed the full application'), 'removed directory heading copy is back');
  assert.ok(!directory.includes('We show you the checklist'), 'the retired checklist framing must not return');
  assert.ok(!directory.includes('Grades in the Open'), 'the retired grades headline must not return');
});

test('request modal: no money-back overclaim; approved escrow framing instead (2 Dec 2026)', () => {
  // The Request a Tutor modal carried the last surviving sibling of the
  // claims the offers build deleted: "All lessons are backed by 100%
  // money-back escrow protection." Escrow is a hold-and-release
  // mechanism, not a money-back guarantee. The approved framing states
  // the mechanism plainly. Sweep is case-insensitive and covers both
  // hyphenation styles so the claim cannot creep back in any variant.
  const modal = readSrc('src/components/RequestTutorModal.jsx');
  const lower = modal.toLowerCase();
  assert.ok(!lower.includes('money-back'), 'modal still carries a money-back claim');
  assert.ok(!lower.includes('money back'), 'modal still carries a money-back claim');
  assert.ok(
    modal.includes('held in escrow and only released when you confirm the lesson'),
    'approved escrow framing missing from the request modal'
  );
  assert.ok(
    modal.includes("if the lesson doesn't happen, you don't pay"),
    'approved no-lesson-no-pay framing missing from the request modal'
  );
});

test('homepage: FAQ answers the real parent objections (trimmed to six, 4 Dec 2026)', () => {
  // UPDATED 4 Dec 2026 (italki-pattern redesign): the FAQ was
  // trimmed from ten entries to six. The four parent objections
  // below stay verbatim. The two dropped ones are not lost: "isn't
  // improving" is answered by How It Works step 3 (a written report
  // after every lesson) and the dashboard progress surfaces, and
  // home safety is answered inside the kept home-or-online entry
  // (the arrival PIN). (The trust strip this note also cited was
  // removed in the 4 Dec 2026 homepage prune — it restated the
  // steps; the FAQ entry carries the point alone now.)
  for (const q of [
    "What happens if the tutor doesn't show up?",
    "Can I change my child's tutor?",
    'How do I pay?',
    'How do I know the tutor is really qualified?',
  ]) {
    assert.ok(appJsx.includes(q), `FAQ is missing the parent objection: ${q}`);
  }
});

test('homepage: dual-audience copy — adults learning for themselves (Emmanuel, 2 Dec 2026; section removed 4 Dec 2026)', () => {
  // The homepage addresses adult self-learners as a first-class
  // audience, on top of the For Myself mechanics (learnerType fork +
  // auto-created self profile).
  // — UPDATED 4 Dec 2026 (italki-pattern redesign): the dedicated
  // Learning for Yourself section was removed with the other layered
  // sections. Adults are now addressed where the design puts them:
  // the hero's self-learner line (routing into the same Request a
  // Tutor flow, whose first question is who the lessons are for) and
  // two kept FAQ entries. The pursuit categories themselves live in
  // the canonical subject catalogue (requestable via the homepage's
  // "New subjects you can request" chips), still at category level —
  // never a claim that a tutor is available for each today.
  assert.ok(!appJsx.includes('LEARNING FOR YOURSELF'), 'removed adult-learners section eyebrow is back');
  assert.ok(!appJsx.includes('Not every learner is a child.'), 'removed adult-learners section heading is back');
  assert.ok(!appJsx.includes('Things you can learn for yourself'), 'removed adult pursuits label is back');
  assert.ok(!appJsx.includes('Proof of your own progress'), 'removed adult report card is back');
  // UPDATED 13 Dec 2026 (Emmanuel): hero eyebrow + self-learner line
  // removed for a simpler hero. Adults still reach the flow via FAQ
  // and the Request a Tutor who-is-it-for fork.
  assert.ok(!appJsx.includes('request a tutor for yourself'), 'removed hero self-learner line is back');
  assert.ok(!appJsx.includes('Live one-to-one online lessons'), 'removed hero eyebrow is back');
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  assert.ok(catalogue.includes('IELTS Preparation'), 'adult pursuit categories missing from the canonical catalogue');
  for (const q of [
    'Can I book lessons for myself, as an adult?',
    // UPDATED 4 Dec 2026 (global positioning pass): the home-or-
    // online question is asked online-first now — "Are lessons
    // online, or can the tutor come to my home?" — and its answer
    // leads with live online, home lessons as the offered extra.
    'Are lessons online, or can the tutor come to my home?',
  ]) {
    assert.ok(appJsx.includes(q), `FAQ is missing the adult-learner question: ${q}`);
  }
});

test('homepage: anchors the brief requires still exist (redesign, 4 Dec 2026)', () => {
  // UPDATED 4 Dec 2026 (italki-pattern redesign): #marketplace still
  // wraps the tutor grid (now the homepage grid itself); the header's
  // How It Works link lands on #how-it-works. The #protocol and
  // #pricing anchors went with their removed sections. The full
  // directory remains integrated as its own view.
  assert.ok(appJsx.includes('id="marketplace"'), '#marketplace directory anchor missing');
  assert.ok(appJsx.includes('id="how-it-works"'), '#how-it-works anchor missing');
  assert.ok(!appJsx.includes('id="protocol"'), 'removed #protocol anchor is back');
  assert.ok(!appJsx.includes('id="pricing"'), 'removed #pricing anchor is back');
  assert.ok(appJsx.includes('<TutorDirectory'), 'directory integration must stay on the homepage');
});

test('parent surfaces: no blanket background-checked / verified-tutor claims (Build 4 sweep, 3 Dec 2026)', () => {
  // The offers build swept the homepage/directory/modal; the same claim
  // family survived on the remaining parent-facing surfaces. Background
  // clearance is a per-teacher Grade A criterion and "verified" is a
  // per-teacher status — blanket versions of either are overclaims.
  // Fixed in this sweep: the PrivacyModal's "background-checked tutors",
  // the parent guide's "Browse verified tutors", the Communication Book
  // "Browse & Book Verified Tutors" button and its unconditional
  // "Verified Tutor ✓" entry chip, the "your verified tutor" diary
  // intro, the marketplace tab's "Verified Educators" subtitle, the
  // request modal's "roster of verified educators", and the
  // 'Verified Tutor' image-alt fallbacks. Per-teacher CONDITIONAL uses
  // (Marketplace pills gated on the teacher's own criteria, the grade
  // module's checklist wording) are the honest framing and stay.
  const surfaces = {
    'src/components/PrivacyModal.jsx': readSrc('src/components/PrivacyModal.jsx'),
    'src/components/ParentDashboard.jsx': readSrc('src/components/ParentDashboard.jsx'),
    'src/components/RequestTutorModal.jsx': readSrc('src/components/RequestTutorModal.jsx'),
    'src/components/BookingModal.jsx': readSrc('src/components/BookingModal.jsx'),
    'src/components/TeacherPublicProfile.jsx': readSrc('src/components/TeacherPublicProfile.jsx'),
  };
  const banned = [
    'background-checked',
    'Browse verified tutors',
    'Browse & Book Verified Tutors',
    'Verified Tutor ✓',
    'your verified tutor',
    'Verified Educators',
    'roster of verified educators',
    "|| 'Verified Tutor'",
    "|| 'Verified Educator'",
  ];
  for (const [file, source] of Object.entries(surfaces)) {
    for (const phrase of banned) {
      assert.ok(!source.includes(phrase), `${file} still contains blanket claim: "${phrase}"`);
    }
  }
  // The honest replacement framing is present where the claims were:
  assert.ok(surfaces['src/components/PrivacyModal.jsx'].includes('public grade and vetting checklist'), 'PrivacyModal must carry the grade/checklist framing');
  assert.ok(surfaces['src/components/ParentDashboard.jsx'].includes('Browse tutors by grade and vetting checklist'), 'parent guide must carry the grade/checklist framing');
  assert.ok(surfaces['src/components/RequestTutorModal.jsx'].includes('grade and vetting checklist is public'), 'request modal must carry the grade/checklist framing');
});

test('homepage: international section — diaspora front door, capability framing (3 Dec 2026)', () => {
  // The Phase 1 front door from the international expansion plan,
  // adapted onto the homepage (Emmanuel chose to upgrade this page
  // rather than launch a separate diaspora page): ONE new section
  // for parents abroad, placed after Learning for Yourself. Its copy
  // lives in i18n in all three locales, like the hero strings, and
  // the whole section is bound by the BANNED_PHRASES scan above.
  // — UPDATED 4 Dec 2026 (italki-pattern redesign): the section is
  // now a slim banner strip (eyebrow + headline line + CTA); the
  // pillar copy remains in i18n (pinned below) and the banner still
  // routes into the same Request a Tutor flow with the i18n CTA.
  // — UPDATED 4 Dec 2026 (global positioning pass, approved by
  // Emmanuel): the banner headline is the global anchor —
  // "Exceptional tutors, live online — for your child, anywhere in
  // the world." — and the eyebrow is the global register label
  // "ONLINE · WORLDWIDE". The old framing ("FOR FAMILIES ABROAD" /
  // "Nigerian teachers you can check — for your child, wherever you
  // live.") addressed the diaspora as an exception to a Nigerian
  // default; Nigeria is the talent source, not the boundary. The
  // pillar copy pinned below is unrendered reference copy in i18n
  // and is unchanged.
  assert.ok(appJsx.includes('Learning From Abroad'), 'international section missing from App.jsx');
  assert.ok(appJsx.includes("t('intlEyebrow')"), 'intl section must render its eyebrow from i18n');
  assert.ok(i18n.includes('Exceptional tutors, live online'), 'EN intl headline missing from i18n');
  assert.ok(i18n.includes('for your child, anywhere in the world.'), 'EN intl headline line 2 missing from i18n');
  assert.ok(i18n.includes('Des tuteurs exceptionnels, en ligne et en direct'), 'FR intl headline missing from i18n');
  assert.ok(i18n.includes('Walimu wa kipekee, moja kwa moja mtandaoni'), 'SW intl headline missing from i18n');
  assert.ok(i18n.includes('ONLINE · WORLDWIDE'), 'EN intl eyebrow must be the global register label');
  assert.ok(!i18n.includes('FOR FAMILIES ABROAD'), 'diaspora-exception eyebrow is back in i18n');
  assert.ok(!i18n.includes('Nigerian teachers you can check'), 'Nigeria-default intl headline is back in i18n');
  // The four pillars, in the EN copy: curriculum, heritage, timezone,
  // trust — each one shipped product truth.
  for (const pillar of ["Your child's curriculum", 'Heritage, kept alive', 'Lessons in your timezone', 'Check before you commit']) {
    assert.ok(i18n.includes(pillar), `intl pillar missing from i18n: ${pillar}`);
  }
  // Capability framing: curriculum capture shipped today and no
  // teacher has selected a curriculum tag yet, so the copy offers
  // the match — it never claims tutors for a curriculum exist today.
  assert.ok(i18n.includes('match you with a teacher who teaches it'), 'curriculum pillar must use capability framing');
  assert.ok(!i18n.includes('we have Cambridge tutors'), 'intl copy must not claim Cambridge tutors exist');
  assert.ok(!appJsx.includes('we have Cambridge tutors'), 'intl copy must not claim Cambridge tutors exist');
  // The section's CTA routes into the existing Request a Tutor flow
  // (which now asks curriculum + timezone) — no new funnel.
  const sectionStart = appJsx.indexOf('Learning From Abroad');
  const sectionEnd = appJsx.indexOf('Tutor Showcase', sectionStart);
  const section = appJsx.slice(sectionStart, sectionEnd);
  assert.ok(section.includes('openRequestTutor()'), 'intl section CTA must open the request flow');
  assert.ok(section.includes("t('intlCta')"), 'intl CTA label must come from i18n');
  // International-edition bans (expansion plan §4.3): no borrowed
  // foreign credentials and no blanket background-check claim
  // anywhere in the homepage sources.
  for (const [file, source] of Object.entries(homepageSources)) {
    assert.ok(!source.includes('DBS'), `${file} borrows a foreign credential (DBS)`);
    assert.ok(!source.includes('Ofsted'), `${file} borrows a foreign credential (Ofsted)`);
    assert.ok(!source.includes('background-checked'), `${file} claims blanket background checks`);
  }
});

test('promise audit fixes (3 Dec 2026): banned survivors + false FAQ removed from every public surface', () => {
  // Emmanuel's instruction, 3 Dec 2026: "Fix the EduVistar banned
  // survivors + false FAQ now" — executing the promise audit
  // (~/workspace/growth/PROMISE_AUDIT.md), findings EV-B1–B5 and
  // EV-N1–N4. What was removed/corrected:
  //   EV-B1  the fit-guarantee badge on every teacher profile AND its
  //          twin banner in the booking modal (staffed re-match +
  //          wallet-credit promises the platform does not operate;
  //          A5 Priority Rematch stays unpublished).
  //   EV-B2  the "100% Escrow Payment Protection" banners (directory +
  //          showcase) incl. the "refunded immediately" speed promise
  //          → mechanism wording ("Escrow on every lesson").
  //   EV-B3  the "100% Escrow Protected" pill on profiles → "Paid
  //          through escrow"; same swap on the booking modal chip.
  //   EV-B4  the Trust Shield modal's "100% Escrow Protection" line →
  //          the mechanism ("tutors are only paid after a lesson
  //          takes place").
  //   EV-B5  the "background clearance" criterion family renamed to
  //          what actually happens — home-lesson documents reviewed
  //          by the admin team — in the shared grade data (label,
  //          detail, Grade A descriptor), the rate-card point, the
  //          Trust Shield modal's rendering of that criterion, the
  //          Marketplace badge, and three homepage lines. The
  //          criterion KEY and met logic are untouched.
  //   EV-N1  the payment FAQ's false currency list (Paystack charges
  //          NGN and USD only) + the wallet card's currency checklist.
  //   EV-N2  "plus reviews from real parents" deleted from How It
  //          Works step 1 (zero real reviews exist yet).
  //   EV-N3  the request modal's blanket in-home claim ("all in-home
  //          tutors have verified government IDs and physical
  //          guarantor clearances") → points at the per-tutor
  //          checklist instead.
  //   EV-N4  the Academy "QR-verified badge" claim → the plain
  //          certificate + profile badge wording (no QR-verification
  //          feature exists).
  // The EV-U* softenings and the Academy placements line (EV-U3) are
  // deliberately NOT touched — they await Emmanuel's decisions.
  const surfaces = {
    'src/App.jsx': appJsx,
    'src/components/TeacherPublicProfile.jsx': readSrc('src/components/TeacherPublicProfile.jsx'),
    'src/components/BookingModal.jsx': readSrc('src/components/BookingModal.jsx'),
    'src/components/TutorDirectory.jsx': readSrc('src/components/TutorDirectory.jsx'),
    'src/components/TutorShowcase.jsx': readSrc('src/components/TutorShowcase.jsx'),
    'src/components/TrustShieldModal.jsx': readSrc('src/components/TrustShieldModal.jsx'),
    'src/components/Marketplace.jsx': readSrc('src/components/Marketplace.jsx'),
    'src/components/Academy.jsx': readSrc('src/components/Academy.jsx'),
    'src/components/RequestTutorModal.jsx': readSrc('src/components/RequestTutorModal.jsx'),
    'src/utils/teacherGrade.js': readSrc('src/utils/teacherGrade.js'),
    'src/utils/teacherRateCard.js': readSrc('src/utils/teacherRateCard.js'),
  };
  const banned = [
    'Tutor Fit',
    'Peace-of-Mind',
    'Free Replacement Guarantee',
    'Fit Guarantee',
    'Good Match Guarantee',
    're-match your child',
    'credit your wallet',
    '100% Escrow',
    '100% escrow',
    'refunded immediately',
    'background clearance',
    'Background clearance',
    'background check',
    'Background check',
    'Background-cleared',
    'BACKGROUND CHECKED',
    'Home Lesson Clearance',
    'physical guarantor clearances',
    'All in-home tutors have verified',
    'USD, GBP, EUR, GHS',
    'NGN, USD, GBP',
    'reviews from real parents',
    'QR-verified',
  ];
  for (const [file, source] of Object.entries(surfaces)) {
    for (const phrase of banned) {
      assert.ok(!source.includes(phrase), `${file} still contains promise-audit banned phrase: "${phrase}"`);
    }
  }
  // The honest replacements are in place:
  const directory = surfaces['src/components/TutorDirectory.jsx'];
  const showcase = surfaces['src/components/TutorShowcase.jsx'];
  for (const [name, src] of Object.entries({ directory, showcase })) {
    assert.ok(src.includes('Escrow on every lesson'), `${name} must carry the honest escrow headline`);
    assert.ok(src.includes('the fee is not released to the tutor'), `${name} must state the escrow mechanism, not a refund-speed promise`);
  }
  const profile = surfaces['src/components/TeacherPublicProfile.jsx'];
  assert.ok(profile.includes('✓ Paid through escrow'), 'profile pill must use the honest escrow wording');
  assert.ok(profile.includes('Booked through escrow'), 'profile booking panel must carry the escrow mechanism note');
  const shield = surfaces['src/components/TrustShieldModal.jsx'];
  assert.ok(shield.includes('Escrow: tutors are only paid after a lesson takes place'), 'Trust Shield modal must state the escrow mechanism');
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.ok(shield.includes('Application & Video Interview'), 'Trust Shield modal must use the new application criterion');
  assert.ok(shield.includes('EduVistar Academy Course'), 'Trust Shield modal must use the new academy criterion');
  // MERGED 4 Dec 2026 (homepage prune + global positioning pass):
  // the prune removed the trust strip (its "Charged in naira or
  // USD — your bank converts" line restated the How It Works
  // steps), and the positioning pass then corrected the surviving
  // statement of the charge currency: since wallet-only booking,
  // lessons are charged NGN-only from the wallet — USD is a
  // top-up/display currency only. The old "charged in naira (or
  // USD)" claim (FAQ + strip) misstated the charge currency; the
  // FAQ now states the true one, and both old wordings stay gone.
  assert.ok(appJsx.includes('lessons themselves are always charged in naira from your wallet'), 'payment FAQ must state the true charge currency (NGN from the wallet)');
  assert.ok(!appJsx.includes('charged in naira (or USD)'), 'the USD charge claim must stay corrected');
  assert.ok(!appJsx.includes('Charged in naira or USD — your bank converts'), 'removed trust-strip currency line is back');
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.ok(
    surfaces['src/utils/teacherGrade.js'].includes("label: 'Completed the full EduVistar application and video interview'"),
    'grade checklist must carry the new application criterion label'
  );
  assert.ok(
    surfaces['src/utils/teacherGrade.js'].includes("label: 'Completed the EduVistar Academy course'"),
    'grade checklist must carry the new academy criterion label'
  );
  assert.ok(
    surfaces['src/utils/teacherRateCard.js'].includes('WHAT MAKES'),
    'rate-card panel must focus on what makes the tutor unique (27 Dec 2026)'
  );
  assert.ok(
    !surfaces['src/utils/teacherRateCard.js'].includes('Home-lesson documents reviewed by our admin team'),
    'rate-card must not claim a document review — none exists under the new model'
  );
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.ok(!surfaces['src/components/Marketplace.jsx'].includes('DOCUMENTS REVIEWED'), 'marketplace must not render the retired documents-reviewed badge — the new model performs no document review');
  assert.ok(
    surfaces['src/components/Academy.jsx'].includes('A digital certificate and a certification badge on your marketplace profile'),
    'Academy copy must not claim a QR-verification feature'
  );
  assert.ok(
    surfaces['src/components/RequestTutorModal.jsx'].includes('profiles show exactly which checks are complete'),
    'request modal must point at the per-tutor checklist instead of a blanket claim'
  );
});

test('homepage: indicative FX equivalents derive only from real rates (3 Dec 2026)', () => {
  // Display aid only (expansion plan §3.4 Option A): EduVistar
  // charges in ₦; the equivalent is a rough guide beside the real
  // ₦ rate on showcase cards. The constants are pinned exactly —
  // changing them is a deliberate, reviewable act (Emmanuel corrects
  // them as rates move).
  assert.equal(INDICATIVE_FX_RATES.GBP, 0.0005, 'GBP indicative rate changed — deliberate? update the pin and the report');
  assert.equal(INDICATIVE_FX_RATES.USD, 0.00065, 'USD indicative rate changed — deliberate? update the pin and the report');
  assert.equal(formatIndicativeEquivalent(400000), '≈ £2.00 · $2.60 · charged in ₦');
  assert.equal(formatIndicativeEquivalent(500000), '≈ £2.50 · $3.25 · charged in ₦');
  // No real rate → no equivalent. An equivalent is never derived
  // from an invented figure (e.g. the showcase's display default).
  for (const bad of [0, -100, null, undefined, NaN, 'abc']) {
    assert.equal(formatIndicativeEquivalent(bad), null, `equivalent must be null for ${String(bad)}`);
  }
  // Wiring: the showcase computes the equivalent from the RAW server
  // rate (before its display default is applied) and passes it only
  // in the ₦ view; the card renders it only when one is passed in.
  const showcase = readSrc('src/components/TutorShowcase.jsx');
  assert.ok(
    showcase.includes('Number(t.rate) > 0 ? formatIndicativeEquivalent(Number(t.rate)) : null'),
    'showcase must derive the equivalent from the raw rate only'
  );
  assert.ok(
    // Live FX (4 Dec 2026): the render re-derives the equivalent from
    // the RAW rate at the server's resolved rates when they have
    // landed (tutor.rawRate — never the display default), falling back
    // to the fetch-time equivalent; still only beside the ₦ rate.
    showcase.includes("selectedCurrency === 'NGN' ? (fx && tutor.rawRate ? formatIndicativeEquivalent(tutor.rawRate, fx.perNgn) : tutor.fxEquivalent) : null"),
    'equivalent must render only beside the ₦ rate'
  );
  const directory = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(directory.includes('{fxEquivalent && ('), 'TeacherCard must render the equivalent conditionally');
});

test('homepage redesign (7 Dec 2026): reference-concept sections carry only real terms', () => {
  // Emmanuel commissioned a homepage modelled on the reference
  // concept at eduvistar.ai.studio ("lets redo our home page with
  // this design") — with the standing rule that only provable
  // claims survive the transfer. The reference's fabrications must
  // never reach the rendered page: sample/demo educators, invented
  // parent testimonials, an earnings share larger than the real
  // 85/15, non-Paystack payment rails, and unstaffed camp packages.
  assert.ok(!appJsx.includes('December holiday bookings are open'), 'holiday banner removed 13 Dec 2026');
  assert.ok(!appJsx.includes('WHY FAMILIES TRUST EDUVISTAR'), 'trust section removed 13 Dec 2026 (repeated below)');
  assert.ok(appJsx.includes('Four steps. No surprises.'), 'four-step journey missing');
  // — RE-PINNED 7 Dec 2026: 'Parent Voices' no longer appears in
  // this list. Emmanuel reversed his earlier position and directed
  // the concept's testimonials section onto the homepage exactly
  // as the concept presents it, eyebrow included ("add them
  // as-is", 12:45 WAT; go-ahead confirmed 12:48). The section's
  // presence is pinned positively in the next test; every other
  // fabrication in this list stays banned.
  // — RE-PINNED 7 Dec 2026 (CTA panels, Emmanuel: "add these as it
  // is"): the teacher pitch's three-card block was replaced by the
  // concept's two-panel close; the teacher panel now states the
  // share as "85% of every lesson fee" (same real 85/15 terms, the
  // panel's own wording). The 'Extraordinary Tutors' ban is narrowed
  // to the fabricated demo section headline: Emmanuel directed the
  // concept's panels as-is, and its parent-panel button reads
  // "Explore Extraordinary Tutors" — a button label he supplied, not
  // a claim; the demo educators section itself stays banned.
  assert.ok(appJsx.includes('85% of every lesson fee'), 'teacher panel must state the real 85% share');
  assert.ok(appJsx.includes('commission is 15%'), 'teacher panel must state the real 15% commission');
  for (const fabrication of [
    'Sample Demo Educator',
    'Cowbellpedia',
    '90% earnings',
    'Featured Extraordinary Tutors',
    'Digital Communication Book',
  ]) {
    assert.ok(!appJsx.includes(fabrication), `reference fabrication carried over: "${fabrication}"`);
  }
});

test('homepage: parent-voices testimonials section present as directed (7 Dec 2026)', () => {
  // Added 7 Dec 2026 at Emmanuel's explicit direction ("add them
  // as-is", 12:45 WAT; go-ahead confirmed 12:48 WAT): the
  // reference concept's testimonials section carried over exactly
  // — its eyebrow, headline and the three named quotes. The pin
  // keeps the section from silently vanishing or being trimmed
  // piecemeal. HomeReviews remains the separate data-driven
  // real-reviews section; this fixed-copy section neither reads
  // nor feeds that path.
  assert.ok(appJsx.includes('Verified Parent Voices'), 'parent-voices eyebrow missing');
  assert.ok(appJsx.includes('One Great Teacher Can Change a Child'), 'parent-voices headline missing');
  for (const name of ['Mrs. Folake Adeyemi', 'Mr. Kojo Boateng', 'Dr. Ngozi Nwosu']) {
    assert.ok(appJsx.includes(name), `parent-voices attribution missing: ${name}`);
  }
});
