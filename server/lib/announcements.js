// ── Admin Announcements ─────────────────────────────────────────────────────
// One admin send fans out to (a) an email per recipient via the existing
// transactional mailer and (b) an in-app notification in each recipient's
// dashboard bell feed. Triggered manually from the admin Emails &
// Notifications panel (POST /api/admin/announcements).
//
// Honesty / hygiene contract (mirrors the doc-reminder sweep, PR #24):
//   - Recipient hygiene is REUSED from docReminders.js: seed fixture
//     teacher uids, inactive teacher statuses (rejected / deleted /
//     suspended / disabled / banned) and internal fixture mailboxes
//     (@eduvista.com) are always excluded; test-pattern addresses
//     (@test.com, @eduvistar.com) are excluded here as well.
//   - "Approved" teacher = the admin stats definition already used by
//     GET /api/admin/stats: verified === true, or status 'verified' or
//     'active'.
//   - With no mail provider configured, the mailer is never invoked
//     (exactly like the doc-reminder sweep); the summary says so via
//     skippedNoProvider — but in-app notifications are still created,
//     so the announcement still reaches dashboards.
//   - "emailsSent" means the mailer accepted the email for dispatch
//     while a provider is configured (the same semantics the doc
//     reminders use); the mailer's own sentEmails log records the
//     per-email delivery outcome.
//   - Per-recipient failures are isolated: one bad address or one
//     failed notification insert never stops the rest of the fan-out.
//   - A lightweight duplicate guard refuses to re-run an identical
//     (audience + subject + body) send within 10 minutes, returning the
//     prior result instead — an accidental double-click in the admin
//     panel must not double-email every teacher.

import crypto from 'crypto';
import { teacherProfileUrl } from '../../src/utils/teacherUsername.js';
import { sendTransactionalEmail, isMailConfigured } from '../services/email.js';
import { isFixtureTeacher, isInactiveTeacher, isFixtureEmailAddress } from './docReminders.js';

export const ANNOUNCEMENT_AUDIENCES = ['approved_teachers', 'all_teachers', 'parents'];
export const ANNOUNCEMENT_NOTIFICATION_TYPE = 'announcement';
export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

// Test-pattern mailboxes that are never real platform users. The
// @eduvista.com fixture domain itself is handled by isFixtureEmailAddress
// (imported from docReminders.js, the single source for that rule).
const EXCLUDED_EMAIL_SUFFIXES = ['@test.com', '@eduvistar.com'];
const INACTIVE_USER_STATUSES = new Set(['rejected', 'deleted', 'suspended', 'disabled', 'banned']);

const str = (v) => (typeof v === 'string' ? v.trim() : '');

function isRealEmail(v) {
  const s = str(v);
  return s.length > 3 && s.includes('@') && !s.startsWith('@') && !s.endsWith('@');
}

function isExcludedEmail(email) {
  const e = str(email).toLowerCase();
  if (!e) return false;
  if (isFixtureEmailAddress(e)) return true;
  return EXCLUDED_EMAIL_SUFFIXES.some((suffix) => e.endsWith(suffix));
}

// The admin-stats definition of an approved teacher (GET /api/admin/stats).
export function isApprovedTeacher(teacher) {
  const t = teacher || {};
  return t.verified === true || t.status === 'verified' || t.status === 'active';
}

function firstNameOf(displayName, fallback) {
  const name = str(displayName) || str(fallback);
  return name ? name.split(/\s+/)[0] : 'there';
}

// ── Recipient resolution (pure — exported for tests) ────────────────────────
// Returns [{ userId, email, displayName, firstName, pageUrl }].
// email is '' when no reachable address exists — such recipients still
// receive the in-app notification and are counted in skippedNoEmail.
export function resolveAnnouncementRecipients({ db, audience } = {}) {
  if (!ANNOUNCEMENT_AUDIENCES.includes(audience)) {
    throw new Error(`Unknown announcement audience: ${audience}`);
  }
  const recipients = [];
  const seen = new Set();
  const push = (r) => {
    if (!r.userId || seen.has(r.userId)) return;
    seen.add(r.userId);
    recipients.push(r);
  };

  if (audience === 'parents') {
    // Mirror GET /api/admin/parents: the audience is the union of user
    // accounts with the Parent role and rows in the parents collection.
    const users = db.find('users', () => true);
    const parentUsers = users.filter((u) => u.role === 'Parent');
    const parentRows = db.find('parents', () => true);
    const uids = new Set([
      ...parentUsers.map((u) => u.uid).filter(Boolean),
      ...parentRows.map((p) => p.uid).filter(Boolean),
    ]);
    for (const uid of uids) {
      const user = parentUsers.find((u) => u.uid === uid) || users.find((u) => u.uid === uid) || {};
      const row = parentRows.find((p) => p.uid === uid) || {};
      if (INACTIVE_USER_STATUSES.has(str(user.status).toLowerCase())) continue;
      const email = str(user.email) || str(row.email);
      if (isExcludedEmail(email)) continue;
      const displayName = str(user.displayName) || str(user.name) || str(row.name) || 'Parent';
      push({
        userId: uid,
        email: isRealEmail(email) ? email : '',
        displayName,
        firstName: firstNameOf(displayName, 'Parent'),
        pageUrl: '',
      });
    }
    return recipients;
  }

  const teachers = db.find('teachers', () => true);
  for (const teacher of teachers) {
    if (!teacher || isFixtureTeacher(teacher) || isInactiveTeacher(teacher)) continue;
    if (audience === 'approved_teachers' && !isApprovedTeacher(teacher)) continue;

    const user = teacher.uid ? db.findOne('users', (u) => u.uid === teacher.uid) : null;
    if (user && INACTIVE_USER_STATUSES.has(str(user.status).toLowerCase())) continue;
    const email = str(user?.email) || str(teacher.email);
    if (isExcludedEmail(email)) continue;

    const userId = teacher.uid || user?.uid || '';
    const displayName = str(user?.displayName) || str(teacher.name) || 'Teacher';
    push({
      userId,
      email: isRealEmail(email) ? email : '',
      displayName,
      firstName: firstNameOf(str(teacher.name), displayName),
      pageUrl: teacherProfileUrl(teacher.username || ''),
    });
  }
  return recipients;
}

// Replace the composer's per-recipient tokens in the admin-written body.
export function personaliseBody(body, recipient) {
  return String(body || '')
    .replaceAll('{firstName}', recipient.firstName || 'there')
    .replaceAll('{pageUrl}', recipient.pageUrl || '');
}

// ── Senders (injectable for tests) ──────────────────────────────────────────
// "Accepted" semantics mirror the doc reminders: the mailer returned a
// record that is not the no-provider record.
function defaultSendAnnouncementEmail({ to, subject, displayName, firstName, body, pageUrl }) {
  const record = sendTransactionalEmail(to, subject, 'announcement', {
    displayName,
    firstName,
    body,
    pageUrl,
  });
  return Boolean(record) && record.status !== 'not_sent_no_provider';
}

// Default notification insert: the exact record shape the shared
// createNotification helper in server.js writes ({ userId, type, title,
// body, read: false } — db.insert adds id/createdAt/updatedAt). server.js
// passes its own helper in; this default keeps the lib usable standalone.
async function defaultCreateNotification({ db, userId, type, title, body }) {
  try {
    return await db.insert('notifications', { userId, type, title, body, read: false });
  } catch (err) {
    console.error('Failed to create announcement notification:', err);
    return null;
  }
}

// ── Duplicate guard ─────────────────────────────────────────────────────────
const recentSends = new Map();

export function announcementKey({ audience, subject, body }) {
  return crypto.createHash('sha256').update(`${audience}\n${subject}\n${body}`).digest('hex');
}

export function clearAnnouncementDuplicateGuard() {
  recentSends.clear();
}

// ── Fan-out ─────────────────────────────────────────────────────────────────
export async function sendAnnouncement({
  db,
  audience = 'approved_teachers',
  subject,
  body,
  notificationText,
  sendEmail,
  createNotification,
  mailConfigured,
  now = new Date(),
  duplicateGuard = true,
} = {}) {
  const cleanSubject = str(subject);
  const cleanBody = typeof body === 'string' ? body : '';
  if (!cleanSubject || !cleanBody.trim()) {
    throw new Error('Announcement subject and body are required.');
  }
  const notifBody = str(notificationText) || cleanSubject;

  const key = announcementKey({ audience, subject: cleanSubject, body: cleanBody });
  if (duplicateGuard) {
    const prior = recentSends.get(key);
    if (prior && now.getTime() - prior.at < DUPLICATE_WINDOW_MS) {
      return { ...prior.result, duplicate: true };
    }
  }

  const configured = mailConfigured !== undefined ? Boolean(mailConfigured) : isMailConfigured();
  const doSend = sendEmail || defaultSendAnnouncementEmail;
  const recipients = resolveAnnouncementRecipients({ db, audience });

  const result = {
    audience,
    recipients: recipients.length,
    emailsSent: 0,
    emailsFailed: 0,
    notificationsCreated: 0,
    skippedNoProvider: 0,
    skippedNoEmail: 0,
    duplicate: false,
  };

  for (const recipient of recipients) {
    // 1. In-app notification — created even when no mail provider is
    // configured, so the announcement still reaches dashboards.
    try {
      const record = createNotification
        ? await createNotification(recipient.userId, ANNOUNCEMENT_NOTIFICATION_TYPE, cleanSubject, notifBody)
        : await defaultCreateNotification({ db, userId: recipient.userId, type: ANNOUNCEMENT_NOTIFICATION_TYPE, title: cleanSubject, body: notifBody });
      if (record) result.notificationsCreated += 1;
    } catch (err) {
      console.error(`Announcement notification failed for ${recipient.userId}:`, err.message || err);
    }

    // 2. Email — never even attempted without a provider (doc-reminder
    // semantics), and per-recipient failures are isolated.
    if (!recipient.email) {
      result.skippedNoEmail += 1;
      continue;
    }
    if (!configured) {
      result.skippedNoProvider += 1;
      continue;
    }
    try {
      const accepted = await doSend({
        to: recipient.email,
        subject: cleanSubject,
        displayName: recipient.displayName,
        firstName: recipient.firstName,
        body: personaliseBody(cleanBody, recipient),
        pageUrl: recipient.pageUrl,
        recipient,
      });
      if (accepted) result.emailsSent += 1;
      else result.emailsFailed += 1;
    } catch (err) {
      result.emailsFailed += 1;
      console.error(`Announcement email failed for ${recipient.email}:`, err.message || err);
    }
  }

  if (duplicateGuard) {
    recentSends.set(key, { at: now.getTime(), result });
  }
  return result;
}
