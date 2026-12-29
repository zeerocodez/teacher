import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
const app=fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
test('homepage story order tutors exam skills mentors trust',()=>{
 const idx=s=>app.indexOf(s);
 assert.ok(idx('peaceTitleFirst')<idx('What subject does your child need help with?'));
 assert.ok(idx('Academic &amp; Exam Prep')<idx('Digital Natives future-ready skills marketplace'));
 assert.ok(idx('Digital Natives future-ready skills marketplace')<idx('id="mentors-connect"'));
 assert.ok(idx('id="mentors-connect"')<idx('id="how-it-works"')); assert.ok(idx('id="how-it-works"')<idx('id="marketplace"')); assert.ok(!app.includes('id="beyond-classroom"'));
 assert.ok(!app.includes('EduVistar journey'));
 assert.ok(!app.includes('All subjects'));
 assert.ok(!app.includes('All levels'));
 assert.ok(!app.includes('All classes'));
});
test('homepage child safeguarding before teach section',()=>{
 const idx=s=>app.indexOf(s);
 assert.ok(idx('Verified Parent Voices')<idx('Child Safeguarding First'));
 assert.ok(idx('Child Safeguarding First')<idx('Make a living by teaching learners across the world'));
 for(const s of ['Our students&rsquo; safety comes first.','Every learner account is managed under parent supervision, backed by human vetting and auditable platform communication.','Tutor Verification','Teachers are thoroughly verified','Auditable Chat','Parent-supervised messaging keeps every exchange transparent','Dedicated Escalation','Direct Safeguarding Officer reporting in every portal']) assert.ok(app.includes(s),s);
});
