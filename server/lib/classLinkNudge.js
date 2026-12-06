// ── Class-Link Nudge (Option 1, Emmanuel, 6 Dec 2026) ────────────────────
// A confirmed lesson whose booking still has no usable class link
// leaves the parent staring at "Waiting for {teacher}'s class link" —
// the 5 Dec 2026 booking proved it: the teacher had no link saved, the
// booking inherited the platform placeholder, and the lesson nearly
// started with nowhere for the parent to go. The confirm-time prompt
// is the first line of defence; this sweep is the backstop: about an
// hour before a confirmed lesson starts, a teacher whose BOOKING still
// has no usable link gets ONE in-app notification teaching them where
// the link goes — the "Add Your Class Link" box on the lesson card.
//
// The nudge keys off the BOOKING's link state, never the profile's:
// most teachers generate a fresh Zoom / Google Meet / Jitsi link per
// lesson, so a standing "Preferred Classroom Link" is only a prefill
// default — a booking is ready only when its own classLink is usable.
//
// HOW IT RUNS: the platform's sweeps run from exactly two triggers —
// the standalone runner's boot + interval block in server.js (the
// top-up reconcile pattern, default every 5 minutes) and the daily
// Vercel cron as a backstop section. This sweep hangs off both. The
// 5-minute grain is what makes "~1 hour before" real; the daily pass
// can only catch a lesson whose start happens to fall inside the
// window when it runs — the same honest backstop status the top-up
// sweep documents for Vercel.
//
// Exactly-once contract:
//   - A session is due only when it is 'Scheduled' (confirmed), its
//     own classLink is not usable, it carries no classLinkNudgeSentAt
//     stamp, and its slot start is in the future but within
//     CLASS_LINK_NUDGE_LEAD_MS.
//   - The link state is read fresh from the record on every run, so
//     the nudge stops the moment the teacher adds the link — including
//     a link added after a previous run selected the session.
//   - Delivery goes through insertNotificationOnce with the dedupe key
//     `class_link_nudge:<sessionId>` (the exactly-once notification
//     store the top-up fix proved), and a delivered (or already-
//     existing) notification stamps classLinkNudgeSentAt on the
//     session, so no lesson is ever nudged twice across re-runs,
//     restarts and multi-instance overlaps.
//   - A failed insert stamps nothing — the next tick can still
//     deliver. Per-session failures are isolated: one bad record
//     cannot stop the sweep.

import { db as defaultDb } from '../db.js';
import { slotIntervalMs } from './security.js';
import { insertNotificationOnce } from './notificationDedupe.js';

// The platform placeholder the booking flow used to seed when a
// teacher had no link. It is not a meeting room. Mirrors
// PLACEHOLDER_CLASS_LINK in src/utils/lessonHome.js — keep in step.
export const PLACEHOLDER_CLASS_LINK = 'https://eduvistar.com/classroom';

// "About an hour before": with the 5-minute sweep grain, a session
// enters the window 70 minutes out, so the first tick inside it lands
// the nudge between 70 and 65 minutes before the lesson.
export const CLASS_LINK_NUDGE_LEAD_MS = 70 * 60 * 1000;

export const CLASS_LINK_NUDGE_TYPE = 'class_link_missing';

// Server mirror of hasUsableClassLink in src/utils/lessonHome.js: a
// booking's link is usable only when a real http(s) URL was provided —
// not empty and not the platform placeholder.
export function hasUsableBookingClassLink(session) {
  const link = typeof session?.classLink === 'string' ? session.classLink.trim() : '';
  if (!link) return false;
  if (link === PLACEHOLDER_CLASS_LINK) return false;
  return /^https?:\/\//i.test(link);
}

// Pure due-check for one session, exported for tests.
export function isClassLinkNudgeDue(session, now = new Date()) {
  if (!session || typeof session !== 'object') return false;
  if (session.status !== 'Scheduled') return false;
  if (!session.id || !session.teacherId) return false;
  if (session.classLinkNudgeSentAt) return false;
  if (hasUsableBookingClassLink(session)) return false;
  const interval = slotIntervalMs(session.slot);
  if (!interval) return false;
  const leadMs = interval.start - now.getTime();
  return leadMs > 0 && leadMs <= CLASS_LINK_NUDGE_LEAD_MS;
}

// The notification copy. It teaches, using the platform's real places
// and labels (the teacher guide, 6 Dec 2026): the link for THIS lesson
// goes in the "Add Your Class Link" box on the lesson card, and it can
// be replaced any time before the lesson. Platform-agnostic — Zoom,
// Google Meet or Jitsi — because most teachers generate a fresh link
// per lesson.
export function buildClassLinkNudge(session) {
  const student = (typeof session?.studentName === 'string' && session.studentName.trim()) || 'your student';
  const slot = (session && typeof session.slot === 'object' && session.slot) || {};
  const when = [slot.day, slot.time].filter(Boolean).join(' at ');
  return {
    type: CLASS_LINK_NUDGE_TYPE,
    title: 'Your lesson has no class link yet',
    body: `Your lesson with ${student}${when ? ` (${when})` : ''} has no class link — the parent can't join until you add one. Add the link for this lesson (Zoom, Google Meet or Jitsi) in the "Add Your Class Link" box on the lesson card in your dashboard. You can replace it any time before the lesson starts.`,
  };
}

async function defaultNotify(db, session) {
  const { title, body, type } = buildClassLinkNudge(session);
  return insertNotificationOnce(db, {
    userId: session.teacherId,
    type,
    title,
    body,
    dedupeKey: `class_link_nudge:${session.id}`,
    extra: { sessionId: session.id },
  });
}

// ── Sweep ───────────────────────────────────────────────────────────────────
// One pass over the sessions collection. `notify` is injectable for
// tests; production uses the deduped in-app notification store.
export async function runClassLinkNudgeSweep({ db = defaultDb, now = new Date(), notify } = {}) {
  const summary = { considered: 0, eligible: 0, sent: 0, alreadyNotified: 0, errors: 0 };
  const deliver = notify || defaultNotify;

  const sessions = db.find('sessions', () => true);
  summary.considered = sessions.length;

  for (const session of sessions) {
    try {
      if (!isClassLinkNudgeDue(session, now)) continue;
      summary.eligible += 1;
      const result = await deliver(db, session);
      // created:false means the dedupe store already holds this
      // lesson's nudge (an earlier run delivered but its stamp was
      // lost) — the teacher has the notification either way, so the
      // stamp below is what closes the loop exactly once.
      if (result && result.created === false) summary.alreadyNotified += 1;
      else summary.sent += 1;
      await db.update('sessions', session.id, { classLinkNudgeSentAt: now.toISOString() });
    } catch (err) {
      summary.errors += 1;
      console.error(`Class-link nudge: failed for session ${session?.id || '?'}:`, err.message || err);
    }
  }
  return summary;
}

// Trigger gate used by the cron handler and the standalone interval:
// the sweep self-limits via the per-session stamp and the fresh
// link-state read, so every call is correct and cheap.
export async function maybeRunClassLinkNudgeSweep(options = {}) {
  const summary = await runClassLinkNudgeSweep(options);
  return { ran: true, ...summary };
}
