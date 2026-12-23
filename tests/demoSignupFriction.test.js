// Demo signup walk 23 Dec 2026 friction fixes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

test('session-expired notice shows only on login tab, not signup', () => {
  const src = read('../src/components/AuthModal.jsx');
  assert.ok(src.includes("notice && authView === 'auth' && activeTab === 'login'"));
});

test('password 8+ hint and upfront validation on register', () => {
  const src = read('../src/components/AuthModal.jsx');
  assert.ok(src.includes('Use at least 8 characters'));
  assert.ok(src.includes("activeTab === 'register' && password.length < 8"));
  assert.ok(src.includes('minLength={8}'));
});

test('draft overlay falls back to persisted record (WhatsApp carries from signup)', () => {
  const src = read('../src/components/TeacherOnboarding.jsx');
  assert.ok(src.includes('setWhatsapp(draftStr(d.whatsapp, r.whatsapp))'));
  assert.ok(src.includes('applyDraft(draftRef.current, teacher, s)'));
  assert.ok(!src.includes('setWhatsapp(draftStr(d.whatsapp, whatsapp))'));
});

test('uploaded video never reads as no video uploaded', () => {
  const src = read('../src/components/TeacherOnboarding.jsx');
  assert.ok(src.includes('{introVideoUploadUrl.trim() ? ('));
  assert.ok(src.includes('No video file uploaded yet'));
});

test('dashboard reconciles submitted application vs optional payout setup', () => {
  const src = read('../src/components/TeacherDashboard.jsx');
  assert.ok(src.includes('Application 100% complete — submitted'));
  assert.ok(src.includes('Optional payout setup: add your bank account'));
  assert.ok(src.includes('do not change your application progress'));
});
