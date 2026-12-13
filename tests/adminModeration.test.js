import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planModerationRemoval, MODERATABLE_FIELDS } from '../server/lib/adminModeration.js';
import { getApplicationStages, isRegistrationComplete } from '../src/utils/teacherApplication.js';
const complete = {
  name: 'Test Teacher', whatsapp: '+2348000000000', languages: ['English'], location: 'Lagos',
  avatar: 'https://cdn.example.com/face.jpg', lessonModes: ['online'], cities: ['Lagos'],
  yearsExperience: 5, qualification: 'B.Ed', qualificationInstitution: 'UNILAG', examBodies: ['WAEC'],
  subjects: ['Mathematics'], subjectQualifications: { Mathematics: 'Degree' },
  bio: 'I teach mathematics with patience and clear worked examples for every learner daily.',
  rate: 4000, availability: { Monday: ['9:00'] }, curricula: ['Nigerian'],
  interviewAnswer: 'x'.repeat(150), introVideoYoutubeUrl: 'https://youtu.be/abcdefghijk',
};
test('complete fixture is complete', () => assert.equal(isRegistrationComplete(complete), true));
test('requires known field and reason', () => {
  assert.equal(planModerationRemoval('nope', 'valid reason').ok, false);
  assert.equal(planModerationRemoval('bio', 'no').ok, false);
});
for (const field of Object.keys(MODERATABLE_FIELDS)) {
  test(`removing ${field} reopens its stage`, () => {
    const plan = planModerationRemoval(field, 'Does not meet our standard');
    assert.equal(plan.ok, true);
    const after = { ...complete, ...plan.updates };
    assert.equal(isRegistrationComplete(after), false);
    assert.equal(getApplicationStages(after).find(s => s.key === plan.stage).met, false);
  });
}
test('endpoint is admin-gated, audited, notifies teacher', () => {
  const src = fs.readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  assert.ok(src.includes("app.post('/api/admin/teachers/:id/moderate', authenticateToken, requireRole(['Admin'])"));
  assert.ok(src.includes("action: 'teacher_detail_removed'"));
  assert.ok(src.includes('createNotification(teacher.uid'));
});
