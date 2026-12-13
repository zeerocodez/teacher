import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
const app = fs.readFileSync('src/App.jsx','utf8');
test('become tutor DNG flow worldwide, EduVistar colours', () => {
  assert.match(app, /Make a living by teaching learners across the world/);
  assert.match(app, /Create a tutor profile now/);
  assert.match(app, /Sign in to your portal/);
  assert.match(app, /Start earning/);
  assert.doesNotMatch(app, /54 African countries/);
});
