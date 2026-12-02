// ── WhatsApp notification event catalogue ──────────────────────────────────
// Every transactional WhatsApp notification EduVistar sends is one of
// the events below. Each event maps to ONE Meta message template (the
// only business-initiated message type the Cloud API allows) with
// positional body parameters.
//
// DISCIPLINE (Emmanuel's standing rules):
//  - Transactional only. No promotional content, no offers, no marketing
//    language — these messages tell a parent or teacher something that
//    happened or something they need to do.
//  - No claims. Template wording (created in Meta Business Manager at
//    activation; the parameter lists here define what each template may
//    say) is plain and factual: who, what subject, when, what to do
//    next, and the in-app link. Nothing here promises matching times,
//    guarantees outcomes, or calls anyone "verified" beyond what the
//    platform's own records say.
//  - No PINs or credentials in parameters: the arrival PIN lives in the
//    parent's app; a WhatsApp message prompts them to open it.
//
// Template NAMES default to the event key and can be overridden per
// event at activation time via env (WHATSAPP_TEMPLATE_<EVENT_KEY_UPPER>)
// so the names created in the Morichcare WABA never require a code
// change to adopt.

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Meta body parameters render inline in the template text; keep each one
// short and single-line so a message never arrives mangled.
export function templateParam(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function params(...values) {
  return values.map(templateParam);
}

// Slot display helpers shared by the booking-family events. Sessions
// store slot: { day, time } where day may be an ISO date or a display
// string — pass through whatever the record carries, exactly like the
// email templates do.
export function slotDay(session) {
  return str(session?.slot?.dateString) || str(session?.slot?.day) || '';
}
export function slotTime(session) {
  return str(session?.slot?.time) || '';
}

export const WHATSAPP_EVENTS = {
  // A tutor request was submitted (to the requester's own number, which
  // the request form collects — the requester may not have an account).
  tutor_request_received: {
    audience: 'parent',
    describe: ({ request }) => params(
      request?.parentName || 'there',
      (Array.isArray(request?.subjects) && request.subjects.length > 0
        ? request.subjects.join(', ')
        : 'tutoring'),
    ),
  },
  // Smart matching found at least one eligible tutor at submission.
  tutor_request_matched: {
    audience: 'parent',
    describe: ({ request, matches }) => params(
      request?.parentName || 'there',
      Array.isArray(matches) ? matches.length : 0,
      (Array.isArray(matches) && matches[0]?.name) || 'an EduVistar tutor',
    ),
  },
  // A booking was created and paid (wallet or card). Parent copy.
  booking_confirmed_parent: {
    audience: 'parent',
    describe: ({ session, parentName }) => params(
      parentName || 'there',
      session?.teacherName || 'your tutor',
      session?.subject || 'tutoring',
      slotDay(session),
      slotTime(session),
    ),
  },
  // A booking was created and paid (wallet or card). Teacher copy.
  booking_confirmed_teacher: {
    audience: 'teacher',
    describe: ({ session, teacherName, parentName }) => params(
      teacherName || 'Educator',
      parentName || 'A parent',
      session?.subject || 'tutoring',
      slotDay(session),
      slotTime(session),
    ),
  },
  // The teacher accepted a pending booking (POST /api/sessions/respond).
  booking_accepted: {
    audience: 'parent',
    describe: ({ session }) => params(
      session?.teacherName || 'Your tutor',
      session?.subject || 'tutoring',
      slotDay(session),
      slotTime(session),
    ),
  },
  // The teacher declined a pending booking (funds already refunded by
  // the decline path itself — the message reports that fact only).
  booking_declined: {
    audience: 'parent',
    describe: ({ session }) => params(
      session?.teacherName || 'The tutor',
      session?.subject || 'tutoring',
      slotDay(session),
      slotTime(session),
    ),
  },
  // The teacher clocked in with the arrival handshake — the lesson has
  // started. Prompts the parent to open the app (where the PIN and the
  // lesson live); the PIN itself is never a parameter.
  lesson_arrival: {
    audience: 'parent',
    describe: ({ session }) => params(
      session?.teacherName || 'Your tutor',
      session?.studentName || 'your child',
    ),
  },
  // Day-before reminder, sent by the daily cron sweep to BOTH parties.
  // One template serves both: counterpart name is the other party.
  lesson_reminder: {
    audience: 'both',
    describe: ({ recipientName, counterpartName, session }) => params(
      recipientName || 'there',
      counterpartName || 'your tutor',
      session?.subject || 'tutoring',
      slotDay(session),
      slotTime(session),
    ),
  },
  // The teacher submitted the lesson (communication book) report.
  lesson_report_ready: {
    audience: 'parent',
    describe: ({ session }) => params(
      session?.teacherName || 'Your tutor',
      session?.studentName || 'your child',
      session?.subject || 'tutoring',
    ),
  },
  // The teacher ended the lesson; the parent's confirmation (sign-off)
  // is what releases the escrow payment.
  signoff_needed: {
    audience: 'parent',
    describe: ({ session }) => params(
      session?.teacherName || 'Your tutor',
      session?.studentName || 'your child',
    ),
  },
  // An admin approved a payout and the bank transfer was initiated.
  payout_sent: {
    audience: 'teacher',
    describe: ({ formattedAmount }) => params(formattedAmount || ''),
  },
  // The ₦50,000 Academy certification payment verified and enrolment was
  // granted (card, wallet and split paths all funnel through the one
  // grant function this event hangs off).
  academy_enrolment_confirmed: {
    audience: 'teacher',
    describe: ({ teacherName }) => params(teacherName || 'Teacher'),
  },
};

export function isKnownWhatsAppEvent(event) {
  return Object.prototype.hasOwnProperty.call(WHATSAPP_EVENTS, event);
}

// Template name for an event: per-event env override first, else the
// event key itself (the names activation creates in the WABA).
export function templateNameForEvent(event) {
  const envKey = `WHATSAPP_TEMPLATE_${String(event || '').toUpperCase()}`;
  const override = String(process.env[envKey] || '').trim();
  return override || String(event || '');
}

// Build the positional body parameters for an event from its context.
// Returns null for an unknown event (the notify layer treats that as a
// programming error worth logging, never a send).
export function buildTemplateParams(event, context = {}) {
  const def = WHATSAPP_EVENTS[event];
  if (!def) return null;
  return def.describe(context);
}
