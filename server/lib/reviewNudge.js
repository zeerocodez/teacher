// ── Review Nudge (Phase 3 — reviews & trust signals) ──────────────────────
// A completed lesson whose parent never left a review gets ONE gentle
// email nudge asking for it. Reviews are the platform's trust currency
// and, before Phase 3, essentially none were ever collected: the review
// modal was never opened by any flow. The in-product fix (the review
// step now follows sign-off) is primary; this nudge is the backstop for
// parents who skipped it or whose lesson completed via the 24h window.
//
// HOW IT RUNS: piggybacks on the existing daily escrow cron as an
// isolated section, like the digest / doc-reminder / activation /
// lesson-reminder sweeps before it. Email only — WhatsApp stays dark
// for review nudges by design.
//
// Exactly-once contract:
//   - A session is due only when it is Completed, completed at least
//     REVIEW_NUDGE_MIN_AGE_MS ago, has NO review row tied to it, and
//     carries no reviewNudgeSentAt stamp.
//   - The reviewed set is rebuilt fresh from the reviews collection on
//     every run, so the nudge stops the moment a review exists —
//     including a review left after a previous run selected (but did
//     not send) the session.
//   - A successful send stamps reviewNudgeSentAt on the session record,
//     so no lesson is ever nudged twice, across re-runs and restarts.
//   - With no mail provider configured, nothing is sent and nothing is
//     stamped (skippedNoProvider) — a later configured run can still
//     deliver the nudge.
//   - Fixture mailboxes (@eduvista.com) never receive the nudge.
//   - Self-learner accounts (learnerType 'self' on the parents record)
//     are addressed as learners in the one audience phrase the template
//     carries; every other account receives the original copy.

import { sendTransactionalEmail, isMailConfigured } from '../services/email.js';
import { isFixtureEmailAddress } from './docReminders.js';

export const REVIEW_NUDGE_TEMPLATE = 'review_nudge';
export const REVIEW_NUDGE_MIN_AGE_MS = 12 * 3600 * 1000; // 12 hours

const str = (v) => (typeof v === 'string' ? v.trim() : '');

function isRealEmail(v) {
  const s = str(v);
  return s.length > 3 && s.includes('@') && !s.startsWith('@') && !s.endsWith('@');
}

export function reviewNudgeSubject(session) {
  const teacherName = str(session?.teacherName);
  return teacherName
    ? `How was your lesson with ${teacherName}?`
    : 'How was your EduVistar lesson?';
}

// When the lesson completed, from whichever stamp the completion path
// wrote. Returns epoch ms, or null when no usable stamp exists (such a
// session cannot be aged and is never nudged).
export function sessionCompletedMs(session) {
  const raw = session?.completedAt || session?.sessionEndedAt || session?.actualEnd || null;
  const t = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(t) && t > 0 ? t : null;
}

// Pure due-check for one session, exported for tests. `reviewedSessionIds`
// is the fresh set of session ids that already carry a review.
export function isReviewNudgeDue(session, reviewedSessionIds, now = new Date()) {
  if (!session || typeof session !== 'object') return false;
  if (session.status !== 'Completed') return false;
  if (!session.id || !session.parentId) return false;
  if (session.reviewNudgeSentAt) return false;
  if (reviewedSessionIds && reviewedSessionIds.has(session.id)) return false;
  const completedMs = sessionCompletedMs(session);
  if (completedMs === null) return false;
  return now.getTime() - completedMs >= REVIEW_NUDGE_MIN_AGE_MS;
}

// Pure builder: booking facts → the snake_case template data the
// 'review_nudge' renderer reads (the booking-invoice contract: the
// renderer reads ONLY these keys, so a missing fact renders as an empty
// string in tests, never as "undefined" in a parent's inbox).
// learner_type carries the account's "For Myself" fork value: the exact
// value 'self' selects the learner-addressed audience word in the
// template; anything else renders the original copy.
export function buildReviewNudgeData({ parent, session, learnerType } = {}) {
  const slot = (session && typeof session.slot === 'object' && session.slot) || {};
  const slotLabel = [str(slot.day), str(slot.time)].filter(Boolean).join(' at ');
  return {
    parent_name: str(parent?.displayName) || 'Parent',
    teacher_name: str(session?.teacherName) || 'your tutor',
    subject: str(session?.subject) || 'your lesson',
    slot_label: slotLabel,
    learner_type: learnerType === 'self' ? 'self' : 'child',
  };
}

function defaultSendNudge({ to, session, parent, learnerType }) {
  const record = sendTransactionalEmail(
    to,
    reviewNudgeSubject(session),
    REVIEW_NUDGE_TEMPLATE,
    buildReviewNudgeData({ parent, session, learnerType })
  );
  return Boolean(record) && record.status !== 'not_sent_no_provider';
}

// ── Sweep ───────────────────────────────────────────────────────────────────
// One pass over the sessions collection. Per-session failures are
// isolated so one bad record cannot stop the sweep. `sendEmail` and
// `mailConfigured` are injectable for tests; production uses the real
// mailer and its configuration check.
export async function runReviewNudge({ db, now = new Date(), sendEmail, mailConfigured } = {}) {
  const summary = {
    considered: 0,
    eligible: 0,
    sent: 0,
    skippedNoProvider: 0,
    skippedNoEmail: 0,
    errors: 0,
  };
  const configured = mailConfigured !== undefined ? Boolean(mailConfigured) : isMailConfigured();
  const doSend = sendEmail || defaultSendNudge;

  // Fresh truth on every run: the set of sessions that already carry a
  // review. This is what makes the nudge stop once a review exists.
  const reviewedSessionIds = new Set(
    db.find('reviews', () => true).map((r) => r && r.sessionId).filter(Boolean)
  );

  // The "For Myself" fork value lives on the parents record (the users
  // record does not carry it) — the same lookup the parent-activation
  // sweep uses. Only the exact value 'self' selects the learner copy; a
  // missing parents record or any other value keeps the original copy.
  const learnerTypeByUid = new Map(
    db.find('parents', () => true).map((p) => [
      p && p.uid,
      p && p.learnerType === 'self' ? 'self' : 'child',
    ])
  );

  const sessions = db.find('sessions', () => true);
  summary.considered = sessions.length;

  for (const session of sessions) {
    try {
      if (!isReviewNudgeDue(session, reviewedSessionIds, now)) continue;
      summary.eligible += 1;

      const parent = db.findOne('users', (u) => u.uid === session.parentId || u.id === session.parentId);
      const email = str(parent?.email);
      if (!parent || !isRealEmail(email) || isFixtureEmailAddress(email)) {
        summary.skippedNoEmail += 1;
        continue;
      }
      if (!configured) {
        summary.skippedNoProvider += 1;
        continue;
      }

      const learnerType = learnerTypeByUid.get(session.parentId) || 'child';
      const sent = await doSend({ to: email, session, parent, learnerType });
      if (sent) {
        summary.sent += 1;
        await db.update('sessions', session.id, { reviewNudgeSentAt: now.toISOString() });
      }
    } catch (err) {
      summary.errors += 1;
      console.error(`Review nudge: failed for session ${session?.id || '?'}:`, err.message || err);
    }
  }
  return summary;
}

// Cron gate used by the daily escrow cron: the sweep self-limits via the
// per-session stamp and the fresh reviewed-set, so a daily call is
// correct and cheap.
export async function maybeRunReviewNudge(options = {}) {
  const summary = await runReviewNudge(options);
  return { ran: true, ...summary };
}
