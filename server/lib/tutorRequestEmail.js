// ── Tutor-Request Lead Email (Funnel E2) ───────────────────────────────────
// POST /api/tutor-requests already computes a smart-matched shortlist at
// submission (server/lib/matching.js) and persists it on the request —
// but until now the requester only ever heard back in-app, and only when
// they happened to have a registered account. This module emails the
// acknowledgement to the address captured in the request itself, with
// the SAME match results computed at submission. Matching logic is not
// touched; this only renders and sends its output.
//
// Honesty contract:
//   - Every teacher line is rendered from the stored match results and
//     the teacher's own record (name, the subjects the match was made
//     on, city, rate, grade label, profile link). Nothing is invented:
//     no ratings the record does not carry, no availability claims.
//   - The no-match case says exactly that — we are still searching and
//     an advisor will follow up, which is the existing human flow. It
//     never dresses an empty shortlist up as matches.
//   - Sending is best-effort and provider-gated by the mailer itself:
//     with no provider configured the mailer records the email as
//     not_sent_no_provider instead of pretending it went out.

import { sendTransactionalEmail } from '../services/email.js';

export const TUTOR_REQUEST_EMAIL_TEMPLATE = 'tutor_request_matches';
export const TUTOR_REQUEST_SUBJECT_MATCHES = 'Your EduVistar tutor request — teachers who match';
export const TUTOR_REQUEST_SUBJECT_NO_MATCH = 'Your EduVistar tutor request — we are on it';

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// The teacher's display city: first non-"Online" city they serve, else
// the first segment of their free-text location, else '' (online-only
// teachers simply show no city).
export function teacherDisplayCity(teacher) {
  if (!teacher || typeof teacher !== 'object') return '';
  const cities = Array.isArray(teacher.cities) ? teacher.cities : [];
  const physical = cities.map(str).find((c) => c && c.toLowerCase() !== 'online');
  if (physical) return physical;
  const loc = str(teacher.location).split(',')[0].trim();
  return loc && loc.toLowerCase() !== 'online' ? loc : '';
}

// Pure builder: tutor_requests record + its stored matches + a
// teacherId → teacher-record lookup (for city and subject fallbacks)
// → the template data the 'tutor_request_matches' email renders.
// Exported for tests.
export function buildTutorRequestEmailData(request, matches, teachersById = {}) {
  const req = request || {};
  const list = Array.isArray(matches) ? matches : [];

  const renderedMatches = list.map((m) => {
    const teacher = teachersById[m.teacherId] || null;
    const matchedSubjects = Array.isArray(m.matchedSubjects) ? m.matchedSubjects.filter(Boolean) : [];
    const teacherSubjects = teacher && Array.isArray(teacher.subjects) ? teacher.subjects.filter(Boolean) : [];
    const subjectsLine = (matchedSubjects.length > 0 ? matchedSubjects : teacherSubjects.slice(0, 3)).join(', ');
    const rate = Number(m.rate);
    return {
      name: str(m.name) || (teacher ? str(teacher.name) : '') || 'EduVistar teacher',
      subjectsLine,
      city: teacherDisplayCity(teacher),
      formattedRate: Number.isFinite(rate) && rate > 0 ? `₦${Math.round(rate).toLocaleString()}/hr` : '',
      gradeLabel: str(m.gradeLabel),
      username: str(m.username) || (teacher ? str(teacher.username) : ''),
    };
  });

  const subjects = Array.isArray(req.subjects) ? req.subjects.filter(Boolean) : [];
  return {
    parentName: str(req.parentName) || 'Parent',
    // The request record stores the "For Myself" fork value; the
    // template branches its one child-assuming line on it. Anything
    // other than 'self' (including legacy requests with no value)
    // renders the original child copy.
    learnerType: req.learnerType === 'self' ? 'self' : 'child',
    subjectsLabel: subjects.join(', ') || 'tutoring',
    studentClass: str(req.studentClass),
    lessonMode: str(req.lessonMode),
    locationCity: str(req.locationCity),
    hasMatches: renderedMatches.length > 0,
    matchCount: renderedMatches.length,
    matches: renderedMatches,
  };
}

export const TUTOR_REQUEST_DECLINED_TEMPLATE = 'tutor_request_declined';
export const TUTOR_REQUEST_DECLINED_SUBJECT = 'Your EduVistar tutor request — an update';

// Pure builder for the decline email: the request's own public fields
// only. The admin's internal decline reason is NEVER part of this
// data — the parent receives the courteous platform message, not the
// ops note recorded on the record's requestDecisionLog. Exported for
// tests.
export function buildTutorRequestDeclinedData(request) {
  const req = request || {};
  const subjects = Array.isArray(req.subjects) ? req.subjects.filter(Boolean) : [];
  return {
    parentName: str(req.parentName) || 'Parent',
    // Same 'self' fork as the acknowledgement: a requester asking for
    // lessons for themselves is not addressed as a parent of a child.
    learnerType: req.learnerType === 'self' ? 'self' : 'child',
    subjectsLabel: subjects.join(', ') || 'tutoring',
    studentClass: str(req.studentClass),
    lessonMode: str(req.lessonMode),
    locationCity: str(req.locationCity),
  };
}

// Sends the decline email to the address captured in the request.
// Same contract as the acknowledgement sender: true when the mailer
// accepted it for dispatch; false for an unusable address or no
// provider configured. `sendEmail` is injectable for tests.
export function sendTutorRequestDeclined({ request, sendEmail } = {}) {
  const to = str(request?.email);
  if (!(to.length > 3 && to.includes('@') && !to.startsWith('@') && !to.endsWith('@'))) return false;

  const data = buildTutorRequestDeclinedData(request);
  if (sendEmail) {
    return Boolean(sendEmail({ to, subject: TUTOR_REQUEST_DECLINED_SUBJECT, templateName: TUTOR_REQUEST_DECLINED_TEMPLATE, data }));
  }
  const record = sendTransactionalEmail(to, TUTOR_REQUEST_DECLINED_SUBJECT, TUTOR_REQUEST_DECLINED_TEMPLATE, data);
  return Boolean(record) && record.status !== 'not_sent_no_provider';
}

// Sends the acknowledgement email to the address captured in the
// request. Returns true when the mailer accepted it for dispatch;
// false when there is no usable email address or no provider is
// configured. `sendEmail` is injectable for tests.
export function sendTutorRequestAcknowledgement({ request, matches, teachersById, sendEmail } = {}) {
  const to = str(request?.email);
  if (!(to.length > 3 && to.includes('@') && !to.startsWith('@') && !to.endsWith('@'))) return false;

  const data = buildTutorRequestEmailData(request, matches, teachersById);
  const subject = data.hasMatches ? TUTOR_REQUEST_SUBJECT_MATCHES : TUTOR_REQUEST_SUBJECT_NO_MATCH;

  if (sendEmail) {
    return Boolean(sendEmail({ to, subject, templateName: TUTOR_REQUEST_EMAIL_TEMPLATE, data }));
  }
  const record = sendTransactionalEmail(to, subject, TUTOR_REQUEST_EMAIL_TEMPLATE, data);
  return Boolean(record) && record.status !== 'not_sent_no_provider';
}
