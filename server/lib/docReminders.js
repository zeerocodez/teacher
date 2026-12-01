// ── Teacher Documentation Reminder Emails ──────────────────────────────────
// Emails teachers whose vetting documentation is still incomplete, listing
// exactly what THEY still have to provide, and points them at their
// dashboard to finish. Runs from the existing daily escrow cron (see
// maybeRunDocReminders in server.js) and from an admin manual trigger.
//
// Honesty contract:
//   - Missing items are computed from DIRECT field presence on the teacher
//     record: an uploaded document counts as DONE even before an admin
//     verifies it. This email is only ever about what the teacher can still
//     do themselves — never about admin-side states ("verified by admin"
//     is not something a teacher can act on, so it is never listed). This
//     deliberately does NOT reuse the grade module's docChecked fallback,
//     where an absent document field on an approved teacher counts as
//     checked (documents held in admin records) — right for grading,
//     wrong for a "please upload this" email.
//   - Seed/demo fixture accounts never receive reminders.
//   - At most one reminder per teacher per 7 days (lastDocReminderAt stamp
//     on the teacher record); an admin-triggered run may force past the
//     cooldown, never past the mail-configuration check.
//   - With no mail provider configured, nothing is sent and the summary
//     says so (skippedNoProvider) instead of pretending.

import { MIN_BIO_CHARS } from '../../src/utils/bioRule.js';
import { isPhotoStandardMet } from '../../src/utils/teacherGrade.js';
import { sendTransactionalEmail, isMailConfigured } from '../services/email.js';

export const DOC_REMINDER_COOLDOWN_DAYS = 7;
export const DOC_REMINDER_SUBJECT = 'Complete your EduVistar teacher documentation';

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

// A document counts as present only when it is a real hosted URL — the
// same rule as src/utils/vettingPrechecks.js (blob:/data: URLs are dead
// outside the uploader's browser and never count).
function hasRealDocUrl(v) {
  return typeof v === 'string' && v.trim().length > 0 && !v.startsWith('blob:') && !v.startsWith('data:');
}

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

// Plain-English list of what this teacher still has to provide, in the
// order the vetting dossier presents them. Empty array = nothing the
// teacher can act on is missing.
export function computeMissingDocItems(teacher) {
  const t = teacher || {};
  const missing = [];

  // A teacher whose identity is already verified automatically (Dojah
  // NIN + selfie, server-written `verification` record) has satisfied the
  // Government ID requirement — never nag them to upload the document.
  const idAutoVerified = Boolean(t.verification && typeof t.verification === 'object' && t.verification.status === 'verified');
  if (!hasRealDocUrl(t.govIdUrl ?? t.govId) && !idAutoVerified) missing.push('Government ID');
  if (!hasRealDocUrl(t.degreeUrl ?? t.degree)) missing.push('Degree / qualification');
  if (!hasRealDocUrl(t.cvUrl)) missing.push('CV');
  if (!hasSocialLink(t)) missing.push('A social or professional profile link (e.g. LinkedIn)');
  if (!isPhotoStandardMet(t)) missing.push('A profile photo that meets the standard (a clear headshot in good light)');
  if (!hasRealDocUrl(t.videoUrl)) missing.push('Your intro video');
  if (str(t.name).length < 3) missing.push('Your full name on your profile');
  if (str(t.bio).length < MIN_BIO_CHARS) missing.push(`A short bio about yourself (at least ${MIN_BIO_CHARS} characters)`);
  if (!(Array.isArray(t.subjects) && t.subjects.length > 0)) missing.push('The subjects you teach');
  if (!(Number(t.rate) > 0)) missing.push('Your hourly rate');

  return missing;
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
function defaultSendDocReminder({ to, displayName, missingItems }) {
  const record = sendTransactionalEmail(to, DOC_REMINDER_SUBJECT, 'docs_incomplete', {
    displayName,
    missingItems,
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
