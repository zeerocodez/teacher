// Admin money-loop pulse tests (gap audit A3 + stuck half of A2,
// Emmanuel, 4 Dec 2026).
//
// Contract under test:
//   - computeAdminPulse (server/lib/adminPulse.js) counts, over
//     Africa/Lagos calendar windows: bookings made today (active-status
//     sessions created today), lessons scheduled today (the slot's
//     calendar date IS Lagos today), reviews arrived today — and the
//     sign-offs pending set: lessons ended, not yet Completed, oldest
//     first, with money still held summed only over sessions whose
//     escrow has not already been released.
//   - GET /api/admin/stats carries the block as `pulse`, computed from
//     the live collections (null only when a source collection is
//     unreadable — covered by the stats endpoint's fig discipline).
//   - The AdminDashboard Overview renders the pulse strip and the
//     stuck sign-off chase list.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['admin','pulse','test','secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'admin-pulse-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const { computeAdminPulse } = await import('../server/lib/adminPulse.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `ap${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Fri 4 Dec 2026, 12:00 UTC = 13:00 Africa/Lagos. Lagos today runs
// [2026-12-03T23:00Z, 2026-12-04T23:00Z).
const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);
const iso = (ms) => new Date(ms).toISOString();

/* ---------------- computeAdminPulse: today windows ---------------- */

test('pulse: bookings today counts active-status sessions created inside the Lagos day only', () => {
  const sessions = [
    { id: 'b1', status: 'Scheduled', createdAt: iso(Date.UTC(2026, 11, 4, 10, 0)) },          // 11:00 Lagos today
    { id: 'b2', status: 'Pending Confirmation', createdAt: iso(Date.UTC(2026, 11, 3, 23, 30)) }, // 00:30 Lagos today — boundary
    { id: 'b3', status: 'Scheduled', createdAt: iso(Date.UTC(2026, 11, 3, 22, 30)) },          // 23:30 Lagos yesterday
    { id: 'b4', status: 'Refunded', createdAt: iso(Date.UTC(2026, 11, 4, 9, 0)) },             // today but no longer a booking
    { id: 'b5', status: 'Scheduled', createdAt: iso(Date.UTC(2026, 11, 5, 0, 30)) },           // tomorrow
  ];
  const pulse = computeAdminPulse({ sessions, reviews: [], nowMs: NOW });
  assert.equal(pulse.bookingsToday, 2);
});

test('pulse: lessons today matches the slot calendar date against Lagos today', () => {
  const sessions = [
    { id: 'l1', status: 'Scheduled', slot: { day: 'Fri, Dec 4, 2026', time: '11:00 AM' } },
    { id: 'l2', status: 'Scheduled', slot: { day: 'Friday', dateString: '2026-12-04', time: '2:00 PM' } },
    { id: 'l3', status: 'Scheduled', slot: { day: 'Sat, Dec 5, 2026', time: '11:00 AM' } },
    { id: 'l4', status: 'Cancelled', slot: { day: 'Fri, Dec 4, 2026', time: '9:00 AM' } },
    { id: 'l5', status: 'Scheduled', slot: { day: 'Friday', time: '9:00 AM' } }, // no date anywhere — cannot be placed, never counted
  ];
  const pulse = computeAdminPulse({ sessions, reviews: [], nowMs: NOW });
  assert.equal(pulse.lessonsToday, 2);
});

test('pulse: reviews today uses the review date stamp, createdAt as fallback', () => {
  const reviews = [
    { id: 'r1', date: iso(Date.UTC(2026, 11, 4, 9, 0)) },
    { id: 'r2', createdAt: iso(Date.UTC(2026, 11, 4, 1, 0)) },
    { id: 'r3', date: iso(Date.UTC(2026, 11, 2, 12, 0)), createdAt: iso(Date.UTC(2026, 11, 4, 1, 0)) }, // date wins — yesterday
    { id: 'r4', date: iso(Date.UTC(2026, 11, 3, 22, 0)) }, // 23:00 Lagos yesterday
  ];
  const pulse = computeAdminPulse({ sessions: [], reviews, nowMs: NOW });
  assert.equal(pulse.reviewsToday, 2);
});

/* ---------------- computeAdminPulse: stuck sign-offs ---------------- */

test('pulse: sign-offs pending are ended-not-completed sessions, aged, oldest first, held money summed honestly', () => {
  const sessions = [
    {
      id: 's-new', studentName: 'Ada', teacherName: 'Tutor A', subject: 'Maths', cost: 500000,
      status: 'Scheduled', lessonEnded: true, lessonEndedAt: iso(Date.UTC(2026, 11, 4, 10, 0)), escrowReleased: false,
    },
    {
      id: 's-old', studentName: 'Bola', teacherName: 'Tutor B', subject: 'English', cost: 300000,
      status: 'In Progress', lessonEnded: true, lessonEndedAt: iso(Date.UTC(2026, 11, 2, 12, 0)), escrowReleased: false,
    },
    {
      id: 's-released', studentName: 'Chidi', teacherName: 'Tutor A', subject: 'Maths', cost: 700000,
      status: 'Scheduled', lessonEnded: true, lessonEndedAt: iso(Date.UTC(2026, 11, 3, 12, 0)), escrowReleased: true,
    },
    {
      id: 's-done', studentName: 'Dara', teacherName: 'Tutor C', subject: 'Science', cost: 900000,
      status: 'Completed', lessonEnded: true, lessonEndedAt: iso(Date.UTC(2026, 11, 1, 12, 0)), escrowReleased: false,
    },
    {
      id: 's-live', studentName: 'Efe', teacherName: 'Tutor C', subject: 'Science', cost: 100000,
      status: 'Scheduled', lessonEnded: false,
    },
  ];
  const pulse = computeAdminPulse({ sessions, reviews: [], nowMs: NOW });
  const pending = pulse.signOffsPending;
  assert.equal(pending.count, 3);
  // Only unreleased escrow is money still held: 500000 + 300000.
  assert.equal(pending.heldMinor, 800000);
  assert.deepEqual(pending.items.map(i => i.id), ['s-old', 's-released', 's-new']);
  assert.equal(pending.items[0].ageMs, NOW - Date.UTC(2026, 11, 2, 12, 0));
  assert.equal(pending.oldestAgeMs, pending.items[0].ageMs);
  // The already-released session is listed (its record is outstanding)
  // but holds nothing.
  assert.equal(pending.items[1].heldMinor, 0);
});

test('pulse: empty inputs produce true zeros, not nulls', () => {
  const pulse = computeAdminPulse({ sessions: [], reviews: [], nowMs: NOW });
  assert.deepEqual(pulse, {
    bookingsToday: 0,
    lessonsToday: 0,
    reviewsToday: 0,
    signOffsPending: { count: 0, heldMinor: 0, oldestAgeMs: null, items: [] },
  });
});

/* ---------------- endpoint wiring ---------------- */

let server;
let base;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('endpoint: /api/admin/stats carries a pulse computed from the live collections', async () => {
  const marker = `${RUN}-stuck`;
  await db.insert('sessions', {
    id: marker,
    studentName: 'Pulse Child',
    teacherName: 'Pulse Tutor',
    subject: 'Pulse Subject',
    cost: 123400,
    status: 'Scheduled',
    lessonEnded: true,
    lessonEndedAt: new Date(Date.now() - 26 * 3600000).toISOString(),
    escrowReleased: false,
    slot: { day: 'Fri, Dec 4, 2026', time: '11:00 AM' },
  });
  const res = await fetch(`${base}/api/admin/stats`, { headers: { Authorization: `Bearer ${tokenFor(ADMIN, 'Admin')}` } });
  assert.equal(res.status, 200);
  const stats = await res.json();
  assert.ok(stats.pulse, 'pulse block present');
  const expected = computeAdminPulse({ sessions: db.find('sessions'), reviews: db.find('reviews'), nowMs: Date.now() });
  assert.equal(stats.pulse.bookingsToday, expected.bookingsToday);
  assert.equal(stats.pulse.lessonsToday, expected.lessonsToday);
  assert.equal(stats.pulse.reviewsToday, expected.reviewsToday);
  assert.equal(stats.pulse.signOffsPending.count, expected.signOffsPending.count);
  assert.equal(stats.pulse.signOffsPending.heldMinor, expected.signOffsPending.heldMinor);
  const mine = stats.pulse.signOffsPending.items.find(i => i.id === marker);
  assert.ok(mine, 'the seeded stuck session is on the chase list');
  assert.equal(mine.heldMinor, 123400);
  assert.ok(mine.ageMs > 25 * 3600000, 'age reflects the lessonEndedAt stamp');
});

/* ---------------- dashboard rendering ---------------- */

test('dashboard: the Overview renders the pulse strip and the stuck sign-off chase list', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.match(src, /TODAY'S MONEY LOOP/);
  assert.match(src, /Bookings today/);
  assert.match(src, /Lessons today/);
  assert.match(src, /Sign-offs pending/);
  assert.match(src, /Reviews today/);
  assert.match(src, /awaiting parent sign-off/);
  assert.match(src, /adminStats\.pulse\.signOffsPending\.items\.map/);
});
