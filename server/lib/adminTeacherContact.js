// ── Admin → one teacher direct email ────────────────────────────────────────
// POST /api/admin/teachers/:id/email sends ONE email to ONE teacher's
// signup address, written by the admin in the dossier's contact composer.
// This is the direct counterpart to the announcements broadcast
// (lib/announcements.js): it deliberately does NOT apply the announcement
// recipient hygiene (fixture / test-pattern exclusions) and has NO
// duplicate guard — the admin is writing to a specific teacher they can
// see in the vetting queue, and re-sending is their decision.
//
// Signup email resolution mirrors the announcement resolver exactly: the
// linked users record (joined by the teacher's uid) is authoritative and
// the teacher record's own email field is the fallback
// (str(user?.email) || str(teacher.email)).
//
// Sending goes through the shared transactional mailer, so every send is
// recorded in the 'sentEmails' audit log under the 'admin_direct_email'
// template — the same shape as every other entry, marked as a direct
// admin email. With no mail provider configured the mailer records the
// attempt as not_sent_no_provider and the caller reports that honestly
// instead of claiming delivery. Email only — no in-app notification.

import { sendTransactionalEmail } from '../services/email.js';

export const ADMIN_TEACHER_EMAIL_TEMPLATE = 'admin_direct_email';
export const SUBJECT_MAX_LENGTH = 200;
export const MESSAGE_MAX_LENGTH = 5000;

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Coded errors carry their HTTP status and a client-safe public message
// on dedicated fields: server.js maps them without ever returning
// err.message (the hardening rule pinned by tests/hardening2.test.js).
function codedError(code, message, httpStatus) {
  const err = new Error(message);
  err.code = code;
  err.httpStatus = httpStatus;
  err.publicMessage = message;
  return err;
}

// The teacher's signup email, or '' when neither the linked user record
// nor the teacher record carries one. Used by the admin teachers payload
// (admin-only) and by the direct send below — never by public payloads.
export function resolveTeacherSignupEmail({ db, teacher } = {}) {
  if (!teacher) return '';
  const user = teacher.uid ? db.findOne('users', (u) => u.uid === teacher.uid) : null;
  return str(user?.email) || str(teacher.email);
}

function defaultSendDirectEmail({ to, subject, displayName, message }) {
  return sendTransactionalEmail(to, subject, ADMIN_TEACHER_EMAIL_TEMPLATE, {
    displayName,
    body: message,
  });
}

// ── Direct send ─────────────────────────────────────────────────────────────
// Throws coded errors: VALIDATION (bad subject/message), TEACHER_NOT_FOUND,
// NO_EMAIL_ON_FILE. On success returns { teacherId, to, record } where
// record is the mailer's sentEmails record.
export async function sendAdminTeacherEmail({
  db,
  teacherId,
  subject,
  message,
  sendEmail,
} = {}) {
  const cleanSubject = str(subject);
  const cleanMessage = typeof message === 'string' ? message.trim() : '';
  if (!cleanSubject || !cleanMessage) {
    throw codedError('VALIDATION', 'Email subject and message are required.', 400);
  }
  if (cleanSubject.length > SUBJECT_MAX_LENGTH) {
    throw codedError('VALIDATION', `Subject must be ${SUBJECT_MAX_LENGTH} characters or fewer.`, 400);
  }
  if (cleanMessage.length > MESSAGE_MAX_LENGTH) {
    throw codedError('VALIDATION', `Message must be ${MESSAGE_MAX_LENGTH} characters or fewer.`, 400);
  }

  const teacher = db.findOne('teachers', (t) => t.uid === teacherId || t.id === teacherId);
  if (!teacher) {
    throw codedError('TEACHER_NOT_FOUND', 'Teacher profile not found.', 404);
  }

  const to = resolveTeacherSignupEmail({ db, teacher });
  if (!to) {
    throw codedError('NO_EMAIL_ON_FILE', 'This teacher has no email address on file.', 422);
  }

  const doSend = sendEmail || defaultSendDirectEmail;
  const record = await doSend({
    to,
    subject: cleanSubject,
    displayName: str(teacher.name) || 'Teacher',
    message: cleanMessage,
    teacher,
  });

  return { teacherId: teacher.uid || teacher.id, to, record };
}
