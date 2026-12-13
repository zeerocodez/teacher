import test from 'node:test';
import assert from 'node:assert';
import { isOwnerTestTeacher, isPubliclyListable } from '../server/lib/relistCohort.js';
test('manny2 never publicly listable', () => {
  assert.equal(isOwnerTestTeacher({username:'manny2'}), true);
  assert.equal(isOwnerTestTeacher({username:'Manny2'}), true);
  assert.equal(isOwnerTestTeacher({username:'oye2smile'}), false);
  assert.equal(isPubliclyListable({username:'manny2'}), false);
});
