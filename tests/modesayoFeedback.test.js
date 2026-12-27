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
  assert.match(mentors, /\(\$30 \/ \$50 \/ \$90\)/);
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
  assert.match(pages, /Prepare for examinations, board by board/);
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
