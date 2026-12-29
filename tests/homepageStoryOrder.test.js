import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
const app=fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
test('homepage story order tutors exam skills mentors trust',()=>{
 const idx=s=>app.indexOf(s);
 assert.ok(idx('peaceTitleFirst')<idx('What subject does your child need help with?'));
 assert.ok(idx('Academic &amp; Exam Prep')<idx('Eduvistar future-ready skills marketplace'));
 assert.ok(idx('Eduvistar future-ready skills marketplace')<idx('id="mentors-connect"'));
 assert.ok(idx('id="mentors-connect"')<idx('id="how-it-works"')); assert.ok(idx('id="how-it-works"')<idx('id="marketplace"')); assert.ok(!app.includes('id="beyond-classroom"'));
 assert.ok(app.includes('EduVistar journey'));
});
