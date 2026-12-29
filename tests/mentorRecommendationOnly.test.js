import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
const ui=fs.readFileSync(new URL('../src/components/MentorsConnect.jsx',import.meta.url),'utf8');
const route=fs.readFileSync(new URL('../server/routes/mentorship.js',import.meta.url),'utf8');
const admin=fs.readFileSync(new URL('../src/components/AdminMentorship.jsx',import.meta.url),'utf8');
test('mentors recommendation and invitation only',()=>{
 assert.ok(!ui.includes('Apply as Mentor'));
 assert.ok(ui.includes('Mentors join by recommendation only'));
 assert.ok(ui.includes('Register as Mentee (15–19)'));
 assert.ok(route.includes('Direct mentor registration is closed'));
 assert.ok(route.includes("recommendation.status !== 'invited'"));
 assert.ok(admin.includes('marked invited'));
});
