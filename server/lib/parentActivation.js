// ── Parent Activation Drip (Funnel E2) ─────────────────────────────────────
// Registered parents who have NEVER booked a lesson receive up to three
// activation emails, anchored to their registration date: touch 1 at
// ~day 2 (welcome + how EduVistar works), touch 2 at ~day 5 (how to find
// the right teacher), touch 3 at ~day 10 (final nudge — booking, escrow
// and the arrival PIN). Runs from the existing daily escrow cron (see
// maybeRunParentActivation in server.js) alongside the digest and
// doc-reminder sweeps.
//
// Honesty / safety contract:
//   - Audience is computed from records only: primary role 'Parent', an
//     active account, a real email address, and ZERO records in the
//     sessions collection for that parent. ANY session counts as a
//     booking — even one later cancelled or refunded — because this
//     sequence exists only for parents who have never booked at all.
//   - The sequence stops permanently the moment a booking exists: the
//     zero-booking check is re-run fresh on every sweep, never cached.
//   - Copy makes no invented claims: no teacher counts, no results, no
//     discounts. It describes only mechanics that exist (verified
//     teachers, escrow-held payment, arrival PIN, Communication Book).
//   - Self-learner accounts (learnerType 'self' on the parents record —
//     the "For Myself" fork) receive the same touches with copy that
//     addresses the learner themselves; every other account receives
//     the original child copy, unchanged.
//   - Idempotency: each sent touch is stamped on the user record
//     (parentActivation.sent.touch<N>At) — the same stamp-on-record
//     pattern doc reminders use (lastDocReminderAt) — so no parent ever
//     receives the same touch twice, across cron re-runs and instance
//     restarts alike.
//   - At most ONE touch per parent per run: the earliest due unsent
//     touch. A parent first swept late catches up one touch per day
//     instead of receiving the whole sequence at once.
//   - Seed/demo fixture accounts (the platform's own @eduvista.com
//     mailboxes) never receive the drip — the same hygiene doc reminders
//     and announcements apply.
//   - With no mail provider configured, nothing is sent, nothing is
//     stamped, and the summary says so (skippedNoProvider) — a later
//     configured run can still deliver the sequence.

import { sendTransactionalEmail, isMailConfigured } from '../services/email.js';
import { isFixtureEmailAddress } from './docReminders.js';

export const PARENT_ACTIVATION_TOUCH_DAYS = [2, 5, 10];
export const PARENT_ACTIVATION_TEMPLATE = 'parent_activation';
export const PARENT_ACTIVATION_SUBJECTS = [
  'Welcome to EduVistar — here is how it works',
  'Finding the right teacher for your child',
  'Your first EduVistar lesson is a few minutes away',
];
// Self-learner variant ("For Myself" fork — learnerType 'self' on the
// parents record): the lessons are for the account holder, so touch 2
// addresses them directly. Touches 1 and 3 are audience-neutral and are
// shared with the child list verbatim.
export const PARENT_ACTIVATION_SUBJECTS_SELF = [
  'Welcome to EduVistar — here is how it works',
  'Finding the right teacher for you',
  'Your first EduVistar lesson is a few minutes away',
];

// The subject line for a touch, branched on the account's learner
// type. Anything other than 'self' renders the original subjects.
export function parentActivationSubject(touch, learnerType) {
  const list = learnerType === 'self' ? PARENT_ACTIVATION_SUBJECTS_SELF : PARENT_ACTIVATION_SUBJECTS;
  return list[touch - 1];
}

// Accounts in these states are out of the funnel entirely (mirrors the
// doc-reminder sweep's inactive set).
const INACTIVE_STATUSES = new Set(['deleted', 'suspended', 'disabled', 'banned']);

const str = (v) => (typeof v === 'string' ? v.trim() : '');

function isRealEmail(v) {
  const s = str(v);
  return s.length > 3 && s.includes('@') && !s.startsWith('@') && !s.endsWith('@');
}

// Whole days between the registration stamp and `now`. db.insert stamps
// createdAt at registration, so this is the account age. Returns null
// when there is no usable timestamp — such a record cannot be anchored
// to the day 2 / 5 / 10 schedule and is never emailed.
export function parentAccountAgeDays(user, now = new Date()) {
  const t = new Date(user?.createdAt || 0).getTime();
  if (!Number.isFinite(t) || t === 0) return null;
  const ageMs = now.getTime() - t;
  if (ageMs < 0) return null;
  return Math.floor(ageMs / (24 * 3600 * 1000));
}

// The touch this parent should receive on this run: the earliest unsent
// touch whose day threshold has been reached, or 0 when none is due
// (too new, or the sequence is complete). Pure — exported for tests.
export function dueActivationTouch(user, now = new Date()) {
  const age = parentAccountAgeDays(user, now);
  if (age === null) return 0;
  const sent = (user && typeof user.parentActivation === 'object' && user.parentActivation !== null)
    ? (user.parentActivation.sent || {})
    : {};
  for (let i = 0; i < PARENT_ACTIVATION_TOUCH_DAYS.length; i += 1) {
    if (!sent[`touch${i + 1}At`] && age >= PARENT_ACTIVATION_TOUCH_DAYS[i]) return i + 1;
  }
  return 0;
}

// Static eligibility, before the booking check: a parent account the
// drip may ever consider. Pure — exported for tests.
export function isActivationCandidate(user) {
  if (!user || typeof user !== 'object') return false;
  if (user.role !== 'Parent') return false;
  if (INACTIVE_STATUSES.has(str(user.status).toLowerCase())) return false;
  if (isFixtureEmailAddress(user.email)) return false;
  return true;
}

// Default sender: the real transactional mailer. "Sent" means the mailer
// accepted the email while a provider is configured (the caller checks
// configuration first); the mailer's own log records the outcome.
function defaultSendActivation({ to, displayName, touch, learnerType }) {
  const record = sendTransactionalEmail(to, parentActivationSubject(touch, learnerType), PARENT_ACTIVATION_TEMPLATE, {
    displayName,
    touch,
    learnerType: learnerType === 'self' ? 'self' : 'child',
  });
  return Boolean(record) && record.status !== 'not_sent_no_provider';
}

// ── Sweep ───────────────────────────────────────────────────────────────────
// One pass over every user record. Per-parent failures are isolated so
// one bad record cannot stop the sweep. `sendEmail` and `mailConfigured`
// are injectable for tests; production uses the real mailer and its
// configuration check.
export async function runParentActivation({ db, now = new Date(), sendEmail, mailConfigured } = {}) {
  const summary = {
    considered: 0,
    eligible: 0,
    sent: 0,
    skippedNoProvider: 0,
    skippedNoEmail: 0,
    errors: 0,
  };
  const configured = mailConfigured !== undefined ? Boolean(mailConfigured) : isMailConfigured();
  const doSend = sendEmail || defaultSendActivation;

  // Parents who have ever booked: any session record counts, whatever
  // its status — this set is rebuilt fresh on every run, which is what
  // makes the sequence stop the moment a first booking exists.
  const bookedParentIds = new Set(
    db.find('sessions', () => true).map((s) => s && s.parentId).filter(Boolean)
  );

  // The "For Myself" fork value lives on the parents record (the users
  // record does not carry it). Only the exact value 'self' selects the
  // self-learner copy; a missing parents record or any other value
  // keeps the original child copy.
  const learnerTypeByUid = new Map(
    db.find('parents', () => true).map((p) => [
      p && p.uid,
      p && p.learnerType === 'self' ? 'self' : 'child',
    ])
  );

  const users = db.find('users', () => true);
  summary.considered = users.length;

  for (const user of users) {
    try {
      if (!isActivationCandidate(user)) continue;
      if (!user.uid || bookedParentIds.has(user.uid)) continue;

      const touch = dueActivationTouch(user, now);
      if (touch === 0) continue;

      summary.eligible += 1;

      const email = str(user.email);
      if (!isRealEmail(email)) {
        summary.skippedNoEmail += 1;
        continue;
      }
      if (!configured) {
        summary.skippedNoProvider += 1;
        continue;
      }

      const displayName = str(user.displayName) || 'Parent';
      const learnerType = learnerTypeByUid.get(user.uid) || 'child';
      const sent = await doSend({ to: email, displayName, touch, user, learnerType });
      if (sent) {
        summary.sent += 1;
        const prior = (user.parentActivation && typeof user.parentActivation === 'object')
          ? user.parentActivation
          : {};
        const priorSent = (prior.sent && typeof prior.sent === 'object') ? prior.sent : {};
        await db.update('users', user.id || user.uid, {
          parentActivation: {
            ...prior,
            sent: { ...priorSent, [`touch${touch}At`]: now.toISOString() },
          },
        });
      }
    } catch (err) {
      summary.errors += 1;
      console.error(`Parent activation: failed for user ${user?.uid || user?.id || '?'}:`, err.message || err);
    }
  }
  return summary;
}

// Cron gate used by the daily escrow cron: the sweep self-limits via the
// per-parent touch stamps, so a daily call is correct and cheap.
export async function maybeRunParentActivation(options = {}) {
  const summary = await runParentActivation(options);
  return { ran: true, ...summary };
}
