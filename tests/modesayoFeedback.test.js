import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const mentors = read('src/components/MentorsConnect.jsx');
const app = read('src/App.jsx');
const auth = read('src/components/AuthModal.jsx');
const pages = read('src/components/ExamSkillsPages.jsx');

test('mentors hero image is full-bleed on phones, not hidden', () => {
  assert.match(mentors, /absolute inset-0 h-full w-full object-cover/);
  assert.doesNotMatch(mentors, /hidden h-\[520px\]/);
});
test('mentors pricing is USD only, naira statement removed', () => {
  assert.doesNotMatch(mentors, /Nigeria pricing in naira/);
  assert.doesNotMatch(mentors, /₦/);
  assert.match(mentors, /\$\{p\.priceUsd\}/);
  assert.match(mentors, /\(\$30 \/ \$60 \/ \$90\)/);
});
test('no Demo profile badges; sample mentors carry demo names and are not bookable', () => {
  assert.doesNotMatch(mentors, /Demo profile/);
  assert.match(mentors, /Amara Okafor \(demo\)/);
  assert.match(mentors, /Register to be matched/);
});
test('dedicated exam-prep and skills pages routed and in nav', () => {
  assert.match(app, /path\.startsWith\('\/exam-prep'\)/);
  assert.match(app, /path\.startsWith\('\/skills'\)/);
  assert.match(app, /ExamPrepPage/);
  assert.match(app, /SkillsPage/);
  assert.match(pages, /African & International Examination Directory/);
  assert.match(pages, /What do you want your child to learn\?/);
});
test('homepage hero uses guitar teacher image', () => {
  assert.match(app, /base="guitar-teacher"/);
});
test('login reads autofilled DOM credentials and normalises email', () => {
  assert.match(auth, /querySelector\?\.\('input\[name="email"\]'\)/);
  assert.match(auth, /\.trim\(\)\.toLowerCase\(\)/);
  assert.match(auth, /autoComplete="current-password"/);
});
test('Firebase credential error never blocks backend login; Google redirect fallback', () => {
  assert.doesNotMatch(auth, /auth\/wrong-password' \|\| firebaseErr\.code === 'auth\/user-not-found'\) \{\s*throw/);
  assert.match(auth, /signInWithRedirect/);
  assert.match(auth, /getRedirectResult/);
});
test('exam directory: regional tabs, country subtabs, 54 countries + international', () => {
  for (const r of ['West Africa','East Africa','North Africa','Central Africa','Southern Africa','International']) assert.match(pages, new RegExp(r));
  assert.match(pages, /African & International Examination Directory/);
  assert.match(pages, /all 54 African countries plus Cambridge IGCSE, Cambridge A Level, Pearson Edexcel, and IB/);
  assert.match(pages, /role="tablist"/);
});
test('homepage examinations section is Modesayo exact wording, photo preserved', () => {
  for (const s of [
    'Prepare for examinations across all 54 African countries',
    'Search verified specialists by exact national board or international syllabus.',
    'Explore Examination Systems Across All 54 African Countries',
    'West Africa',
    'WAEC WASSCE · NECO SSCE · BECE · NABTEB · Senegal BFEM & Bac',
    'East Africa & Horn',
    'Kenya KCSE & KJSEA · Uganda UCE/UACE · NECTA · Rwanda NESA',
    'Southern Africa',
    'South Africa NSC Matric & IEB · ZIMSEC · BGCSE · ECZ',
    'North & Central Africa',
    'Egypt Thanaweya Amma · Morocco Bac · Cameroon GCE · EXETAT',
    'International Boards',
    'Cambridge IGCSE · Cambridge A Level · Pearson Edexcel · IB',
    'Find verified exam tutors →',
  ]) assert.ok(app.includes(s), `missing exact examinations copy: ${s}`);
  assert.doesNotMatch(app, /54 African countries\. Every region, every board\./);
  assert.match(app, /base="exam-prep-study"/);
  // Screenshot layout: left heading, right EduVistar-blue Explore pill
  // to /exam-prep, five region cards in a row. Board-by-board section
  // removed completely (30 Dec 2026); no purple in examinations.
  assert.doesNotMatch(app, /Prepare for examinations, board by board/);
  assert.doesNotMatch(app, /EXAM_REGIONS/);
  assert.doesNotMatch(app, /#7C3AED|#6D28D9/i);
  assert.match(app, /lg:flex-row lg:items-start lg:justify-between/);
  assert.match(app, /bg-\[#33A8DC\][\s\S]{0,400}Explore Examination Systems Across All 54 African Countries/);
  assert.match(app, /onClick=\{handleOpenExamPrep\}[\s\S]{0,400}Explore Examination Systems/);
  assert.match(app, /lg:grid-cols-5/);
  // /exam-prep directory: tabs, search, cards, named boards.
  assert.match(pages, /African & International Examination Directory/);
  assert.match(pages, /Search country or examination board/);
  for (const b of ['NESA', 'NECTA', 'EXETAT', 'ZIMSEC', 'BGCSE', 'ECZ']) assert.ok(pages.includes(b), `exam directory missing ${b}`);
});
test('skills grouped tabs/subtabs incl wig, hair, barbing, cake, event', () => {
  for (const s of ['Wig Making','Hair Making','Hair Barbing','Cake Making','Event Decoration','Beauty & Hair','Culinary & Events']) assert.match(pages, new RegExp(s));
});
