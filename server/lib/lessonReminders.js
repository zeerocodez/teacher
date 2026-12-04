// ── Lesson Reminders (WhatsApp, day-before) ────────────────────────────────
// Pain-point programme Phase 1 (Emmanuel, 2 Dec 2026): a parent who
// forgets a lesson creates a no-show, an unhappy teacher and an escrow
// argument. Email reminders land in an inbox Nigerian parents rarely
// open; this sweep sends the reminder where they actually live —
// WhatsApp — the day before the lesson.
//
// HOW IT RUNS: the platform has exactly ONE cron (Vercel Hobby: daily
// 06:00 UTC → /api/cron/escrow-release), so this sweep piggybacks on it
// as an isolated section, like the digest / doc-reminder / activation /
// commission sweeps before it. "Day before" is therefore the grain:
// sessions whose slot falls on the NEXT Africa/Lagos calendar day
// (the platform frame — slot days resolve in Lagos since the 4 Dec
// 2026 time-anchor fix; 06:00 UTC is 07:00 in Lagos, so "tomorrow" is
// already well-defined when the sweep runs). The notify
// layer's dedupe keys (one per session per party) make re-runs and
// multi-instance overlaps harmless, and structuring the selection as a
// pure function of (sessions, dayStart) means a finer trigger (an
// hours-before pass) can be added later without redesign — it would
// call the same per-session notify with the same dedupe keys and send
// nothing twice.
//
// DARK BY DEFAULT: with WhatsApp notifications disabled the sweep is a
// clean no-op ({ ran: false, reason: 'whatsapp_disabled' }) — it reads
// nothing and writes nothing.

import { db as defaultDb } from '../db.js';
import { slotDayStartMs, platformDayStartMs } from './security.js';
import { isWhatsAppNotifyEnabled } from './whatsapp/provider.js';
import { notifyWhatsApp } from './whatsapp/notify.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Sessions due a reminder on the run for `now`: status 'Scheduled'
// (confirmed by the teacher — a still-pending booking has its own
// accept/decline flow and is not yet a lesson to remind about) whose
// slot day is exactly the next Africa/Lagos calendar day. Both sides
// of the comparison are Lagos midnights (slotDayStartMs /
// platformDayStartMs in server/lib/security.js), so the equality is
// frame-consistent.
export function selectSessionsForReminder(sessions, now = new Date()) {
  const tomorrowStart = platformDayStartMs(now.getTime()) + DAY_MS;
  return (Array.isArray(sessions) ? sessions : []).filter((s) => {
    if (!s || s.status !== 'Scheduled') return false;
    const dayStart = slotDayStartMs(s.slot);
    return dayStart !== null && dayStart === tomorrowStart;
  });
}

export async function runLessonReminders({ db = defaultDb, now = new Date(), notify = notifyWhatsApp } = {}) {
  const sessions = selectSessionsForReminder(db.find('sessions', () => true), now);
  let sent = 0;
  let attempted = 0;
  for (const session of sessions) {
    const parentUser = session.parentId
      ? db.findOne('users', (u) => u.uid === session.parentId || u.id === session.parentId)
      : null;
    const parentName = (parentUser && parentUser.displayName) || '';
    const teacherName = session.teacherName || '';
    const jobs = [
      {
        event: 'lesson_reminder',
        dedupeKey: `lesson_reminder:parent:${session.id}`,
        userId: session.parentId || null,
        context: {
          recipientName: parentName || 'there',
          counterpartName: teacherName || 'your tutor',
          session,
        },
      },
      {
        event: 'lesson_reminder',
        dedupeKey: `lesson_reminder:teacher:${session.id}`,
        teacherId: session.teacherId || null,
        userId: session.teacherId || null,
        context: {
          recipientName: teacherName || 'Educator',
          counterpartName: session.studentName || 'your student',
          session,
        },
      },
    ];
    for (const job of jobs) {
      attempted += 1;
      try {
        const result = await notify(job);
        if (result && result.outcome === 'sent') sent += 1;
      } catch (err) {
        // notifyWhatsApp never throws by contract; this guard keeps a
        // future regression in one reminder from stopping the sweep.
        console.error(`[LESSON REMINDERS] Notify failed for session ${session.id} (sweep continues):`, err);
      }
    }
  }
  return { ran: true, considered: sessions.length, attempted, sent };
}

export async function maybeRunLessonReminders(deps = {}) {
  if (!isWhatsAppNotifyEnabled()) return { ran: false, reason: 'whatsapp_disabled' };
  return runLessonReminders(deps);
}
