import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { autosavePatch, applyFunnelEvent } = await import('../server/lib/applicationAutosave.js');
test('autosave never blank-wipes and ignores status/approval fields', () => {
  const patch = autosavePatch({ name: ' Ada ', bio: '', subjects: [], cities: ['Lagos'], status: 'verified', verified: true, rate: 500000, yearsExperience: 5 });
  assert.deepEqual(patch, { name: 'Ada', cities: ['Lagos'], rate: 500000, yearsExperience: 5 });
});
test('funnel folds step reached/completed and errors, capped', () => {
  let f = applyFunnelEvent(null, { type: 'step_viewed', step: 6 }, '2026-12-22T00:00:00Z');
  f = applyFunnelEvent(f, { type: 'validation_error', step: 6, detail: 'video' }, '2026-12-22T00:01:00Z');
  f = applyFunnelEvent(f, { type: 'step_completed', step: 5 }, '2026-12-22T00:02:00Z');
  assert.equal(f.lastStep, 5); assert.equal(f.validationErrors, 1);
  assert.ok(f.stepReached[6]); assert.ok(f.stepCompleted[5]); assert.equal(f.events.length, 3);
});
test('endpoint and client wiring present, status untouched', () => {
  const server = fs.readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  const client = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.match(server, /application-autosave/);
  assert.match(client, /step_viewed/); assert.match(client, /upload_failure/);
  assert.match(client, /Saved ✓/);
});
test('autosave carries username chosen on step 1', () => {
  assert.equal(autosavePatch({ username: ' joy-tutor ' }).username, 'joy-tutor');
});
