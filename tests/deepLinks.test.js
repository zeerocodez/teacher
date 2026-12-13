import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
test('next-action buttons deep-link to their section (Emmanuel 13 Dec 2026)', () => {
  const teacher = read('src/components/TeacherDashboard.jsx');
  const parent = read('src/components/ParentDashboard.jsx');
  for (const anchor of ['teacher-payout-bank','teacher-profile-builder','teacher-availability','grading-section'])
    assert.ok(teacher.includes(`id="${anchor}"`) && teacher.includes(`anchor: '${anchor}'`), anchor);
  for (const anchor of ['parent-wallet-topup','parent-find-tutors','parent-communication-book'])
    assert.ok(parent.includes(`id="${anchor}"`) && parent.includes(`anchor: '${anchor}'`), anchor);
  assert.ok(!teacher.includes("onClick={() => setActiveTab('earnings')}"));
  const util = read('src/utils/deepLink.js');
  assert.match(util, /scrollIntoView/); assert.match(util, /deep-link-highlight/); assert.match(util, /\.focus\(/);
});
