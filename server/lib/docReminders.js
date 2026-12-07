// ── Teacher Application Reminder Emails ────────────────────────────────────
// Emails teachers whose APPLICATION is still incomplete, listing exactly
// which stages THEY still have to finish, and points them at their
// dashboard to complete it. Runs from the existing daily escrow cron
// (see maybeRunDocReminders in server.js) and from an admin manual
// trigger.
//
// History: this sweep began as a DOCUMENTATION reminder (ID / degree /
// CV uploads). The 5 Dec 2026 verification redesign retired document
// vetting — documents can be faked — so the reminder now lists the
// outstanding stages of the staged application, computed by the shared
// application module. The exported names keep their historical shape
// (computeMissingDocItems etc.) because admin tooling and tests import
// them; what they compute is application stages.
//
// Honesty contract:
//   - Missing items are the application's own unmet stages — only ever
//     things the teacher can still do themselves, never admin-side
//     states ("approved by admin" is not listed).
//   - Seed/demo fixture accounts never receive reminders.
//   - At most one reminder per teacher per 7 days (lastDocReminderAt stamp
//     on the teacher record); an admin-triggered run may force past the
//     cooldown, never past the mail-configuration check.
//   - With no mail provider configured, nothing is sent and the summary
//     says so (skippedNoProvider) instead of pretending.

import { getApplicationProgress } from '../../src/utils/teacherApplication.js';
import { sendTransactionalEmail, isMailConfigured } from '../services/email.js';
import { isRelistedTeacher } from './relistCohort.js';

export const DOC_REMINDER_COOLDOWN_DAYS = 7;
export const DOC_REMINDER_SUBJECT = 'Complete your EduVistar teacher application';

// Accounts guaranteed by the seed/bootstrap code in server.js — fixtures
// for local flows and demos, never real teachers waiting on vetting.
const FIXTURE_UIDS = new Set([
  'teacher_1', 'teacher_2', 'teacher_3', 'teacher_4', 'teacher_5',
  'teacher_test_pay', 'teacher_fresh',
]);
// The fixture accounts above live on the platform's own domain; a real
// teacher never registers with an @eduvista.com address.
const FIXTURE_EMAIL_DOMAIN = '@eduvista.com';
// Teachers in these states are out of the vetting funnel entirely.
const INACTIVE_STATUSES = new Set(['rejected', 'deleted', 'suspended', 'disabled', 'banned']);

const str = (v) => (typeof v === 'string' ? v.trim() : '');

function isRealEmail(v) {
  const s = str(v);
  return s.length > 3 && s.includes('@') && !s.startsWith('@') && !s.endsWith('@');
}

// ── Missing items (pure — exported for tests) ───────────────────────────────
// The teacher record stores social profiles merged at registration /
// onboarding: a top-level `linkedin` string plus a `socialLinks` object
// whose values are per-network URLs (see the register handler in
// server.js). Any one non-empty value satisfies the requirement — the
// same rule registration enforces.
export function hasSocialLink(teacher) {
  const t = teacher || {};
  if (str(t.linkedin)) return true;
  const links = t.socialLinks;
  if (links && typeof links === 'object') {
    return Object.values(links).some((v) => typeof v === 'string' && v.trim().length > 0);
  }
  return false;
}

// Plain-English list of what this teacher still has to finish: the
// unmet stages of the staged application, in application order, each
// with its detail line. Empty array = the application is complete — nothing
// the teacher can act on is missing.
export function computeMissingDocItems(teacher) {
  const progress = getApplicationProgress(teacher || {});
  return progress.stages
    .filter((s) => !s.met)
    .map((s) => `${s.label} — ${s.detail}`);
}

export function isFixtureTeacher(teacher) {
  const t = teacher || {};
  return FIXTURE_UIDS.has(t.uid) || FIXTURE_UIDS.has(t.id);
}

export function isInactiveTeacher(teacher) {
  return INACTIVE_STATUSES.has(str(teacher?.status).toLowerCase());
}

// True when an email address belongs to an internal fixture mailbox
// (the seed/bootstrap accounts on the platform's own domain). Exported
// so other admin fan-outs (announcements) apply the identical hygiene.
export function isFixtureEmailAddress(email) {
  return str(email).toLowerCase().endsWith(FIXTURE_EMAIL_DOMAIN);
}

function withinCooldown(lastDocReminderAt, now) {
  const t = new Date(lastDocReminderAt || 0).getTime();
  if (!Number.isFinite(t) || t === 0) return false;
  return now.getTime() - t < DOC_REMINDER_COOLDOWN_DAYS * 24 * 3600 * 1000;
}

// Default sender: the real transactional mailer. "Sent" here means the
// mailer accepted the email for dispatch while a provider is configured
// (the caller checks configuration first); the mailer's own log records
// the per-email delivery outcome.
function defaultSendDocReminder({ to, displayName, missingItems, teacher }) {
  const record = sendTransactionalEmail(to, DOC_REMINDER_SUBJECT, 'docs_incomplete', {
    displayName,
    missingItems,
    // Gate override (7 Dec 2026): a relisted cohort teacher IS in the
    // directory while they complete — the template must not tell them
    // parents cannot find them. The flag rides the record, derived by
    // the same cohort predicate the public gate uses.
    relisted: isRelistedTeacher(teacher),
  });
  return Boolean(record) && record.status !== 'not_sent_no_provider';
}

// ── Sweep ───────────────────────────────────────────────────────────────────
// One pass over every teacher record. Per-teacher failures are isolated
// so one bad record cannot stop the sweep. `sendEmail` and
// `mailConfigured` are injectable for tests; production uses the real
// mailer and its configuration check.
export async function runDocReminders({ db, now = new Date(), force = false, sendEmail, mailConfigured } = {}) {
  const summary = {
    considered: 0,
    eligible: 0,
    sent: 0,
    skippedCooldown: 0,
    skippedNoProvider: 0,
    skippedNoEmail: 0,
    errors: 0,
  };
  const configured = mailConfigured !== undefined ? Boolean(mailConfigured) : isMailConfigured();
  const doSend = sendEmail || defaultSendDocReminder;

  const teachers = db.find('teachers', () => true);
  summary.considered = teachers.length;

  for (const teacher of teachers) {
    try {
      if (!teacher || isFixtureTeacher(teacher) || isInactiveTeacher(teacher)) continue;

      const missingItems = computeMissingDocItems(teacher);
      if (missingItems.length === 0) continue;

      const user = teacher.uid ? db.findOne('users', (u) => u.uid === teacher.uid) : null;
      const email = str(user?.email) || str(teacher.email);
      // Internal fixture mailboxes (seed accounts) are not real teachers.
      if (email.toLowerCase().endsWith(FIXTURE_EMAIL_DOMAIN)) continue;

      summary.eligible += 1;

      if (!isRealEmail(email)) {
        summary.skippedNoEmail += 1;
        continue;
      }
      if (!configured) {
        summary.skippedNoProvider += 1;
        continue;
      }
      if (!force && withinCooldown(teacher.lastDocReminderAt, now)) {
        summary.skippedCooldown += 1;
        continue;
      }

      const displayName = str(user?.displayName) || str(teacher.name) || 'Teacher';
      const sent = await doSend({ to: email, displayName, missingItems, teacher });
      if (sent) {
        summary.sent += 1;
        if (teacher.id) {
          await db.update('teachers', teacher.id, { lastDocReminderAt: now.toISOString() });
        }
      }
    } catch (err) {
      summary.errors += 1;
      console.error(`Doc reminders: failed for teacher ${teacher?.uid || teacher?.id || '?'}:`, err.message || err);
    }
  }
  return summary;
}

// Cron gate used by the daily escrow cron: the sweep self-limits via the
// per-teacher 7-day cooldown, so a daily call is correct and cheap.
export async function maybeRunDocReminders(options = {}) {
  const summary = await runDocReminders(options);
  return { ran: true, ...summary };
}
