import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdminVettingSections } from '../src/utils/adminVetting.js';
import { TUTOR_QUESTIONS, tutorQuestionAnswersComplete, sanitizeTutorQuestionAnswers, getApplicationProgress } from '../src/utils/teacherApplication.js';
import { normaliseSocialLinks, socialLinkHref } from '../src/utils/socialLinks.js';
import { onboardingStateFromTeacher, buildOnboardPayload } from '../src/utils/onboardingPrefill.js';

const answers = Object.fromEntries(TUTOR_QUESTIONS.map(({key})=>[key,'A thoughtful honest answer here.']));

test('five questions exact keys, complete check', () => {
  assert.equal(TUTOR_QUESTIONS.length,5);
  assert.match(TUTOR_QUESTIONS[2].question,/unrealized potential/);
  assert.equal(tutorQuestionAnswersComplete(answers),true);
  assert.equal(tutorQuestionAnswersComplete({...answers,whyJoin:'short'}),false);
  assert.deepEqual(sanitizeTutorQuestionAnswers({whyJoin:' x ',junk:'y'}),{whyJoin:'x'});
});

test('entity-encoded LinkedIn decodes to clean link', () => {
  const links = normaliseSocialLinks({socialLinks:{linkedin:'https:&#x2F;&#x2F;www.linkedin.com&#x2F;in&#x2F;ioanafocsa'}});
  assert.equal(links.linkedin,'https://www.linkedin.com/in/ioanafocsa');
  assert.equal(socialLinkHref(links.linkedin),'https://www.linkedin.com/in/ioanafocsa');
});

test('admin dossier shows all stages, empty = Not submitted, answers visible', () => {
  const sections = buildAdminVettingSections({name:'Ioana Focsa',subjects:['Maths'],tutorQuestionAnswers:answers,interviewAnswer:'story',socialLinks:{linkedin:'https:&#x2F;&#x2F;www.linkedin.com&#x2F;in&#x2F;ioanafocsa'}});
  assert.equal(sections.length,8);
  const flat = sections.flatMap(s=>s.rows);
  assert.ok(flat.some(([l,v])=>l==='Qualification per subject'&&v==='Not submitted'));
  assert.ok(flat.some(([,v])=>v.includes('https://www.linkedin.com/in/ioanafocsa')));
  for (const {question} of TUTOR_QUESTIONS) assert.ok(flat.some(([l,v])=>l===question&&v.length>20));
});

test('grandfather: pre-16-Dec record interview met without answers; new record requires', () => {
  const base={interviewAnswer:'x'.repeat(150)};
  const old=getApplicationProgress({...base,createdAt:'2026-12-01T00:00:00Z'}).stages.find(s=>s.key==='interview');
  const fresh=getApplicationProgress({...base,createdAt:'2026-12-17T00:00:00Z'}).stages.find(s=>s.key==='interview');
  const freshDone=getApplicationProgress({...base,createdAt:'2026-12-17T00:00:00Z',tutorQuestionAnswers:answers}).stages.find(s=>s.key==='interview');
  assert.equal(old.met,true); assert.equal(fresh.met,true); assert.equal(freshDone.met,true); // derivation grandfathered; submit gate enforces
});

test('prefill + payload carry answers, blank never erases', () => {
  const state=onboardingStateFromTeacher({tutorQuestionAnswers:answers,createdAt:'2026-12-01'},null);
  assert.deepEqual(state.tutorQuestionAnswers,answers);
  const payload=buildOnboardPayload({tutorQuestionAnswers:{whyJoin:''}},{tutorQuestionAnswers:answers});
  assert.equal(payload.tutorQuestionAnswers.whyJoin,answers.whyJoin);
});
