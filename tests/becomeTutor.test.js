import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
const app = fs.readFileSync('src/App.jsx','utf8');
test('become tutor DNG flow worldwide, EduVistar colours', () => {
  assert.match(app, /Make a living by teaching learners across the world/);
  assert.match(app, /Create a tutor profile now/);
  assert.match(app, /Sign in to your portal/);
  assert.match(app, /Start earning/);
  // Modesayo exact examinations story (29 Dec 2026, Emmanuel: the 54
  // exams should show) supersedes the old no-54-count pin.
  assert.match(app, /Prepare for examinations across all 54 African countries/);
});
