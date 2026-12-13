// Onboarding gate (Emmanuel, 13 Dec 2026): incomplete application =
// no teacher dashboard. The teacher is redirected into application
// completion (all 7 stages, resumable via persisted record + draft)
// until the derived registration is complete. Admin exempt; parent
// view untouched; complete teachers unaffected (cached verdict).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const app = readSrc('src/App.jsx');
const server = readSrc('server/server.js');

test('gate applies to teacher view only, admin exempt', () => {
  assert.ok(app.includes("currentUser.role !== 'Admin'"), 'admin must be exempt');
  assert.ok(app.includes("effectiveRole === 'Teacher'"), 'gate keys on teacher view');
  assert.ok(app.includes("currentView === 'dashboard'"), 'gate keys on dashboard entry');
});

test('verdict derives from server record completeness', () => {
  assert.ok(app.includes('isRegistrationComplete(data.teacher)'), 'derived 7-stage completeness decides');
  assert.ok(server.includes('registrationComplete: isRegistrationComplete(teacher)'), 'dashboard payload carries server verdict');
  assert.ok(server.includes('applicationStages: applicationStageBooleans(teacher)'), 'dashboard payload carries stage booleans');
});

test('incomplete renders application completion, not dashboard', () => {
  const gateIdx = app.indexOf("teacherGate.status === 'incomplete'");
  const dashIdx = app.indexOf('<TeacherDashboard', gateIdx);
  assert.ok(gateIdx > -1 && dashIdx > gateIdx, 'incomplete branch precedes dashboard');
  assert.ok(app.slice(gateIdx, dashIdx).includes('<TeacherOnboarding'), 'incomplete -> TeacherOnboarding');
});

test('no dead end: checking, error retry, completion unlocks', () => {
  assert.ok(app.includes("teacherGate.status === 'checking'"), 'checking state');
  assert.ok(app.includes('Try again'), 'error retry');
  assert.ok(app.includes("setTeacherGate({ uid: refreshed.uid, status: 'complete' })"), 'completion unlocks dashboard');
  assert.ok(app.includes('your saved progress is safe'), 'honest error copy');
});

test('404 (no teacher record) counts incomplete, not error', () => {
  assert.ok(app.includes("res.status === 404"), '404 handled');
  assert.ok(app.includes("status: 'incomplete'"), 'incomplete verdict present');
});
