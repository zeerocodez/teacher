// Notification bell — one home, a real badge (persona review §7,
// Emmanuel 5 Dec 2026): the header bell is the SINGLE home for
// notifications. It used to carry a pulsing dot with no count while
// the parent dashboard duplicated the whole list in a mid-page
// card; the panel text was 10px/8px on the phones parents use.
// Now: a numeric unread badge (9+ cap) fed by one shared
// derivation, panel body at 12px and type labels at 9px, the
// parent's card retired, and no other dashboard keeps a list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const app = readSrc('src/App.jsx');
const parent = readSrc('src/components/ParentDashboard.jsx');

test('the bell badge is a numeric unread count, capped at 9+', () => {
  assert.match(app, /unreadCount > 9 \? '9\+' : unreadCount/);
  assert.match(app, /min-w-\[18px\] h-\[18px\][^"]*rounded-full/);
  assert.equal(app.includes('w-2.5 h-2.5 bg-brand-clay rounded-full border border-white animate-pulse'), false,
    'the dot-only pulsing badge is gone');
});

test('one shared unread derivation feeds the badge and the mark-all control', () => {
  assert.match(app, /const unreadCount = notifications\.filter\(n => !n\.read\)\.length;/);
  assert.equal((app.match(/notifications\.filter\(n => !n\.read\)/g) || []).length, 1,
    'no second inline unread filter may reappear');
  assert.match(app, /\{unreadCount > 0 && \(/);
});

test('the panel reads at phone sizes: body 12px, type labels 9px, multi-line bodies preserved', () => {
  assert.match(app, /<p className="font-sans text-xs text-brand-charcoal\/80 leading-relaxed whitespace-pre-line">/);
  assert.match(app, /font-mono text-\[9px\] text-brand-charcoal\/40 uppercase/);
});

test("the parent's mid-page notifications card is retired — state, fetch and handlers gone", () => {
  assert.equal(parent.includes('Notifications — in-dashboard surface'), false);
  assert.equal(parent.includes('setNotifications'), false);
  assert.equal(parent.includes('handleMarkNotificationRead'), false);
  assert.equal(parent.includes('handleMarkAllNotificationsRead'), false);
  assert.equal(parent.includes('/notifications/'), false, 'the dashboard no longer fetches the bell’s endpoint');
});

test('no other dashboard keeps a notifications list (one home only)', () => {
  for (const rel of ['src/components/TeacherDashboard.jsx', 'src/components/AdminDashboard.jsx', 'src/components/StudentPortal.jsx']) {
    const src = readSrc(rel);
    assert.equal(src.includes('/notifications/'), false, `${rel} must not fetch the notifications endpoint`);
  }
});
