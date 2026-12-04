// Parent wallet runway + low-balance nudge tests (gap audit P3,
// Emmanuel, 4 Dec 2026).
//
// Contract under test:
//   - walletRunway divides the wallet balance ONLY by the family's own
//     booked lesson prices (session `cost` on active bookings) — never
//     a platform average, never a listed rate. Mixed prices divide by
//     the HIGHEST booked price (the conservative reading, flagged via
//     `uniform: false`). No priced booking history → null, and every
//     surface omits the runway rather than inventing one.
//   - The parent bird's-eye wallet card appends the runway (or the
//     won't-cover warning) to its detail; the Billing tab renders the
//     runway card and, at zero lessons covered, the low-balance
//     warning — so the shortfall is known BEFORE a booking fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { walletRunway, parentBirdsEye } from '../src/utils/dashboardSummary.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const money = (v) => `NGN${v}`;
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

const booked = (cost, status = 'Scheduled') => ({
  id: `s-${cost}-${status}`, studentName: 'Tunde', teacherName: 'manny 2', status, cost,
  slot: { day: 'Sat, Dec 5, 2026', time: '11:00 AM' },
});

/* ---------------- walletRunway ---------------- */

test('runway: uniform booked price divides the balance exactly', () => {
  const r = walletRunway({ balanceMinor: 9153, sessions: [booked(1000), booked(1000), booked(1000, 'Completed')] });
  assert.deepEqual(r, { priceMinor: 1000, uniform: true, lessonsCovered: 9 });
});

test('runway: mixed booked prices divide by the highest (conservative) and say so', () => {
  const r = walletRunway({ balanceMinor: 10000, sessions: [booked(1000), booked(2500)] });
  assert.equal(r.priceMinor, 2500);
  assert.equal(r.uniform, false);
  assert.equal(r.lessonsCovered, 4);
});

test('runway: cancelled/refunded bookings never set the price', () => {
  const r = walletRunway({ balanceMinor: 10000, sessions: [booked(9000, 'Refunded'), booked(1000)] });
  assert.equal(r.priceMinor, 1000);
  assert.equal(r.lessonsCovered, 10);
});

test('runway: no priced booking history → null (omitted, never invented)', () => {
  assert.equal(walletRunway({ balanceMinor: 10000, sessions: [] }), null);
  assert.equal(walletRunway({ balanceMinor: 10000, sessions: [{ id: 'x', status: 'Scheduled' }] }), null);
  assert.equal(walletRunway({ balanceMinor: 10000, sessions: [booked(0)] }), null);
  assert.equal(walletRunway({ balanceMinor: 10000, sessions: null }), null);
  assert.equal(walletRunway({ balanceMinor: '10000', sessions: [booked(1000)] }), null);
});

test('runway: a balance below one lesson covers zero lessons', () => {
  const r = walletRunway({ balanceMinor: 500, sessions: [booked(1000)] });
  assert.equal(r.lessonsCovered, 0);
});

/* ---------------- band wiring ---------------- */

test('band: the wallet card appends the runway to its detail', () => {
  const cards = parentBirdsEye({
    sessions: [booked(1000), booked(1000)],
    students: [{ name: 'Tunde' }],
    walletBalance: 9153,
    escrowBalance: 1000,
    currentUserUid: 'parent-uid',
    nowMs: NOW,
    formatMoney: money,
  });
  const wallet = cards.find(c => c.id === 'wallet');
  assert.match(wallet.detail, /NGN1000 held in escrow/);
  assert.match(wallet.detail, /Covers ~9 more lessons at NGN1000 each/);
});

test('band: a balance that covers nothing carries the top-up warning instead', () => {
  const cards = parentBirdsEye({
    sessions: [booked(1000)],
    students: [{ name: 'Tunde' }],
    walletBalance: 500,
    escrowBalance: 0,
    currentUserUid: 'parent-uid',
    nowMs: NOW,
    formatMoney: money,
  });
  const wallet = cards.find(c => c.id === 'wallet');
  assert.match(wallet.detail, /Won't cover a full lesson at NGN1000 — top up before booking/);
});

test('band: no booking history leaves the wallet detail exactly as before', () => {
  const cards = parentBirdsEye({
    sessions: [{ id: 'x', studentName: 'Tunde', teacherName: 'manny 2', status: 'Scheduled', slot: { day: 'Sat, Dec 5, 2026', time: '11:00 AM' } }],
    students: [{ name: 'Tunde' }],
    walletBalance: 9153,
    escrowBalance: 1000,
    currentUserUid: 'parent-uid',
    nowMs: NOW,
    formatMoney: money,
  });
  const wallet = cards.find(c => c.id === 'wallet');
  assert.equal(wallet.detail, 'NGN1000 held in escrow');
});

/* ---------------- Billing tab rendering ---------------- */

test('billing: the runway card and the low-balance warning are rendered from walletRunway', () => {
  const src = readSrc('src/components/ParentDashboard.jsx');
  assert.match(src, /walletRunway\(\{ balanceMinor: parentWalletBalance, sessions: parentBookedSessions \}\)/);
  assert.match(src, /LESSON RUNWAY/);
  assert.match(src, /LOW BALANCE/);
  assert.match(src, /Your balance won't cover a full lesson/);
  assert.match(src, /highest booked lesson price/);
});
