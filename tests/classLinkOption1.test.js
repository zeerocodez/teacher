// Class-link Option 1 (Emmanuel, 6 Dec 2026): standing link as a
// prefill default only; every booking carries its own link; a
// confirm-time prompt asks for THIS lesson's link; a pre-lesson
// nudge (~1h before) fires once for a confirmed booking that still
// has no usable link.
//
// Pins:
//   - usable-link semantics on the booking record (empty /
//     placeholder / non-URL never count).
//   - the nudge due-window: Scheduled only, start in the future and
//     within the lead window, no stamp, no usable link.
//   - the sweep's exactly-once contract against a fake db: one
//     deduped notification + a session stamp; a second run sends
//     nothing; a link added between runs stops the nudge; one
//     session's failure never stops the sweep.
//   - the nudge copy teaches with the platform's real labels
//     ("Add Your Class Link" box on the lesson card; platform-
//     agnostic Zoom / Google Meet / Jitsi wording).
//   - source pins: the sweep is wired into the daily cron and the
//     standalone boot interval; /api/sessions/link saves a first
//     link as the standing default; the dashboard carries the
//     confirm-time prompt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const {
  PLACEHOLDER_CLASS_LINK,
  CLASS_LINK_NUDGE_LEAD_MS,
  hasUsableBookingClassLink,
  isClassLinkNudgeDue,
  buildClassLinkNudge,
  runClassLinkNudgeSweep,
} = await import('../server/lib/classLinkNudge.js');

// Sat 6 Dec 2026, 10:00 AM in Lagos (UTC+1).
const NOW = new Date('2026-12-06T09:00:00.000Z');
const slotAt = (time) => ({ day: 'Sun, Dec 6, 2026', dateString: '2026-12-06', time, durationMinutes: 60 });
const mkSession = (overrides = {}) => ({
  id: 's_1',
  teacherId: 't_1',
  teacherName: 'Uma Teacher',
  studentName: 'Tunde',
  parentId: 'p_1',
  status: 'Scheduled',
  classLink: '',
  slot: slotAt('11:00 AM'), // 10:00Z — exactly 60 minutes after NOW
  ...overrides,
});

// ---------- usable-link semantics ----------

test('usable link: empty, placeholder and non-URL values never count', () => {
  assert.equal(hasUsableBookingClassLink({ classLink: '' }), false);
  assert.equal(hasUsableBookingClassLink({ classLink: '   ' }), false);
  assert.equal(hasUsableBookingClassLink({ classLink: PLACEHOLDER_CLASS_LINK }), false);
  assert.equal(hasUsableBookingClassLink({ classLink: 'meet.jit.si/room' }), false, 'no scheme → not usable');
  assert.equal(hasUsableBookingClassLink({}), false);
  assert.equal(hasUsableBookingClassLink(null), false);
});

test('usable link: a real meeting URL counts, on any platform', () => {
  assert.equal(hasUsableBookingClassLink({ classLink: 'https://meet.jit.si/UmaMaths' }), true);
  assert.equal(hasUsableBookingClassLink({ classLink: 'https://zoom.us/j/123456789' }), true);
  assert.equal(hasUsableBookingClassLink({ classLink: ' https://meet.google.com/abc-defg-hij ' }), true);
});

// ---------- due window ----------

test('due: a confirmed lesson one hour out with no link is due', () => {
  assert.equal(isClassLinkNudgeDue(mkSession(), NOW), true);
  assert.equal(isClassLinkNudgeDue(mkSession({ classLink: PLACEHOLDER_CLASS_LINK }), NOW), true,
    'a placeholder on the booking is "no link" for the nudge');
});

test('due: the window edges are the lead time and the lesson start', () => {
  assert.equal(CLASS_LINK_NUDGE_LEAD_MS, 70 * 60 * 1000);
  assert.equal(isClassLinkNudgeDue(mkSession({ slot: slotAt('11:10 AM') }), NOW), true, 'exactly at the lead edge');
  assert.equal(isClassLinkNudgeDue(mkSession({ slot: slotAt('11:11 AM') }), NOW), false, 'one minute beyond the lead');
  assert.equal(isClassLinkNudgeDue(mkSession({ slot: slotAt('9:30 AM') }), NOW), false, 'already started → no nudge');
  assert.equal(isClassLinkNudgeDue(mkSession({ slot: slotAt('2:00 PM') }), NOW), false, 'hours away → not yet');
});

test('due: link present, stamp present, or unconfirmed status each block the nudge', () => {
  assert.equal(isClassLinkNudgeDue(mkSession({ classLink: 'https://meet.jit.si/UmaMaths' }), NOW), false);
  assert.equal(isClassLinkNudgeDue(mkSession({ classLinkNudgeSentAt: '2026-12-06T08:55:00.000Z' }), NOW), false);
  assert.equal(isClassLinkNudgeDue(mkSession({ status: 'Pending Confirmation' }), NOW), false);
  assert.equal(isClassLinkNudgeDue(mkSession({ status: 'Completed' }), NOW), false);
  assert.equal(isClassLinkNudgeDue(mkSession({ slot: { day: 'whenever' } }), NOW), false, 'unplaceable slot → never due');
  assert.equal(isClassLinkNudgeDue(null, NOW), false);
});

// ---------- copy ----------

test('copy: the nudge teaches the real place, with platform-agnostic wording', () => {
  const nudge = buildClassLinkNudge(mkSession());
  assert.equal(nudge.type, 'class_link_missing');
  assert.match(nudge.body, /"Add Your Class Link" box on the lesson card/);
  assert.match(nudge.body, /Zoom, Google Meet or Jitsi/);
  assert.match(nudge.body, /the parent can't join until you add one/);
  assert.match(nudge.body, /replace it any time before the lesson starts/);
  assert.match(nudge.body, /Tunde/);
  assert.ok(!nudge.body.includes('undefined'));
});

// ---------- sweep: exactly-once against a fake db ----------

const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
  insert: async (name, row) => {
    const stored = { id: `${name}_${(collections[name] || []).length + 1}`, ...row };
    (collections[name] = collections[name] || []).push(stored);
    return stored;
  },
  update: async (name, id, updates) => {
    const rows = collections[name] || [];
    const idx = rows.findIndex((r) => r.id === id || r.uid === id);
    if (idx === -1) return null;
    rows[idx] = { ...rows[idx], ...updates };
    return rows[idx];
  },
});

test('sweep: nudges once, stamps the session, and never repeats', async () => {
  const collections = {
    sessions: [
      mkSession(),
      mkSession({ id: 's_2', classLink: 'https://zoom.us/j/999' }), // linked → skipped
      mkSession({ id: 's_3', slot: slotAt('2:00 PM') }), // too far out → skipped
    ],
    notifications: [],
  };
  const first = await runClassLinkNudgeSweep({ db: fakeDb(collections), now: NOW });
  assert.equal(first.sent, 1);
  assert.equal(first.eligible, 1);
  assert.equal(collections.notifications.length, 1);
  const note = collections.notifications[0];
  assert.equal(note.userId, 't_1');
  assert.equal(note.type, 'class_link_missing');
  assert.equal(note.dedupeKey, 'class_link_nudge:s_1');
  assert.equal(note.sessionId, 's_1');
  assert.ok(collections.sessions[0].classLinkNudgeSentAt, 'the delivery is stamped on the session');

  const second = await runClassLinkNudgeSweep({ db: fakeDb(collections), now: NOW });
  assert.equal(second.sent, 0, 'a stamped lesson is never nudged twice');
  assert.equal(collections.notifications.length, 1);
});

test('sweep: a link added after selection stops the nudge', async () => {
  const collections = { sessions: [mkSession()], notifications: [] };
  collections.sessions[0].classLink = 'https://meet.google.com/abc-defg-hij';
  const summary = await runClassLinkNudgeSweep({ db: fakeDb(collections), now: NOW });
  assert.equal(summary.sent, 0);
  assert.equal(collections.notifications.length, 0);
});

test('sweep: one failing session never stops the others, and stays retryable', async () => {
  const collections = {
    sessions: [mkSession(), mkSession({ id: 's_2' })],
    notifications: [],
  };
  const notify = async (db, session) => {
    if (session.id === 's_1') throw new Error('store unavailable');
    return { created: true, notification: { id: 'n_x' } };
  };
  const summary = await runClassLinkNudgeSweep({ db: fakeDb(collections), now: NOW, notify });
  assert.equal(summary.errors, 1);
  assert.equal(summary.sent, 1, 'the healthy session is still nudged');
  assert.equal(collections.sessions[0].classLinkNudgeSentAt, undefined, 'no stamp on failure — the next tick can retry');
  assert.ok(collections.sessions[1].classLinkNudgeSentAt);
});

// ---------- source pins ----------

const SERVER = readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
const DASHBOARD = readFileSync(new URL('../src/components/TeacherDashboard.jsx', import.meta.url), 'utf8');

test('source pins: the sweep is wired into both platform triggers', () => {
  assert.ok(SERVER.includes('maybeRunClassLinkNudgeSweep({ db })'), 'daily cron piggyback section');
  assert.ok(SERVER.includes('CLASS_LINK_NUDGE_INTERVAL_MS'), 'standalone boot interval with env override');
  assert.ok(SERVER.includes('classLinkNudge'), 'the cron response reports the section');
});

test('source pins: both booking paths prefill from the standing link', () => {
  const PAYMENTS = readFileSync(new URL('../server/routes/payments.js', import.meta.url), 'utf8');
  assert.ok(PAYMENTS.includes('classLink: cardClassLink'),
    'the card path seeds the booking link from the standing default, like the wallet path');
  assert.ok(SERVER.includes('classLink: teacherClassLink'),
    'the wallet path still seeds from the standing default');
});

test('source pins: saving a lesson link can become the standing default', () => {
  assert.ok(SERVER.includes('standingDefaultSaved'), 'the link endpoint reports the default save');
  assert.ok(SERVER.includes("db.update('teachers', teacherProfile.id, { classroomLink: cleanLink })"),
    'a first usable link is written to the teacher profile');
  assert.ok(SERVER.includes('That is the platform placeholder, not a meeting link'),
    'the placeholder itself can never be saved as a lesson link');
});

test('source pins: the dashboard carries the confirm-time prompt with the guide\u2019s labels', () => {
  assert.ok(DASHBOARD.includes('openConfirmLinkPrompt(request)'), 'Confirm Booking opens the link prompt');
  assert.ok(DASHBOARD.includes('Save Link & Confirm Booking'));
  assert.ok(DASHBOARD.includes('Confirm Without a Link'), 'dismissing the prompt never blocks confirmation');
  assert.ok(DASHBOARD.includes('handleBookingRespond(request.id, \'Confirm\')'),
    'both prompt exits still confirm through the existing respond handler');
  assert.ok(DASHBOARD.includes('Prefilled from your Preferred Classroom Link'),
    'the standing default is named by its real profile label');
  assert.ok(DASHBOARD.includes('Paste Class Link (e.g. Zoom/Meet)'), 'the lesson-card placeholder language is reused');
});
