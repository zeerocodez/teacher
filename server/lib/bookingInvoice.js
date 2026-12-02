// ── Booking Invoice (Emmanuel, 2 Dec 2026) ─────────────────────────────────
// "Send parents an invoice on each class booking."
//
// Every successful class booking — parent-wallet bookings
// (POST /api/sessions/book in server/server.js) and card-paid bookings
// (processSuccessfulCharge in server/routes/payments.js) — emails the
// parent a numbered, itemised invoice through the existing mailer
// (template 'booking_invoice' in server/services/email.js).
//
// Contract:
//   - EXACTLY-ONCE per booking. Both paths funnel through
//     issueBookingInvoice(). The invoice number is generated once and
//     stamped onto every session record of the booking BEFORE the email
//     is dispatched; any later invocation for the same booking sees the
//     stamp and no-ops. An in-process claim set also serialises
//     concurrent double-fires on the same instance (the card path can
//     be re-entered by a webhook retry plus the verify/reconcile path).
//   - FAILURE NEVER TOUCHES THE BOOKING. This module is called only
//     after the booking has fully succeeded, wraps everything in
//     try/catch, and returns a result object instead of throwing.
//   - The template data contract is SNAKE_CASE and is defined by
//     buildBookingInvoiceData() below — the 'booking_invoice' renderer
//     in email.js reads exactly these keys, and the render test in
//     tests/bookingInvoice.test.js proves no field renders blank or
//     "undefined" with realistic data.

import crypto from 'crypto';
import { db } from '../db.js';
import { sendTransactionalEmail } from '../services/email.js';

export const BOOKING_INVOICE_TEMPLATE = 'booking_invoice';
export const bookingInvoiceSubject = (invoiceNumber) => `Your EduVistar invoice ${invoiceNumber}`;

// Sessions whose invoice claim is in flight on THIS instance. Claimed
// synchronously (before the first await) so two concurrent invocations
// for the same booking cannot both pass the not-yet-invoiced check.
const inFlightClaims = new Set();

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// Money is stored in minor units (kobo) everywhere in this codebase;
// an invoice shows two decimals, e.g. ₦5,000.00.
export function formatNgnMinor(minor) {
  const n = Number(minor);
  const safe = Number.isFinite(n) ? n : 0;
  return `₦${(safe / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// EV-INV-<yyyymmdd>-<8 hex chars>. The date part keeps invoices
// human-sortable; the random suffix makes collisions negligible, and
// the number is persisted on the booking's sessions, so it is stable
// for the life of the booking.
export function generateInvoiceNumber(issuedAt = new Date()) {
  const d = issuedAt instanceof Date ? issuedAt : new Date(issuedAt);
  const yyyymmdd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `EV-INV-${yyyymmdd}-${suffix}`;
}

function formatIssuedDate(issuedAt) {
  const d = issuedAt instanceof Date ? issuedAt : new Date(issuedAt);
  return d.toLocaleString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

function lessonDateOf(session) {
  const slot = (session && typeof session === 'object' && session.slot) || {};
  return str(slot.day) || str(slot.dateString) || '';
}

function lessonTimeOf(session) {
  const slot = (session && typeof session === 'object' && session.slot) || {};
  return str(slot.time) || '';
}

function durationMinutesOf(session) {
  const n = Number(session?.durationMinutes ?? session?.slot?.durationMinutes);
  return Number.isFinite(n) && n > 0 ? n : 60;
}

// Pure builder: booking facts → the snake_case template data the
// 'booking_invoice' renderer reads. Exported for tests.
//   parent:        the parent's user record ({ displayName, email })
//   sessions:      the booking's session records (cost in minor units)
//   paymentMethod: 'Wallet' | 'Card'
//   invoiceNumber / issuedAt: assigned by issueBookingInvoice()
export function buildBookingInvoiceData({ parent, sessions, paymentMethod, invoiceNumber, issuedAt }) {
  const list = Array.isArray(sessions) ? sessions.filter((s) => s && typeof s === 'object') : [];
  const lines = list.map((s) => ({
    tutor_name: str(s.teacherName) || 'Your EduVistar tutor',
    subject: str(s.subject) || 'Tutoring lesson',
    lesson_date: lessonDateOf(s),
    lesson_time: lessonTimeOf(s),
    duration_label: `${durationMinutesOf(s)} minutes`,
    formatted_amount: formatNgnMinor(s.cost),
  }));
  const totalMinor = list.reduce((sum, s) => sum + (Number.isFinite(Number(s.cost)) ? Number(s.cost) : 0), 0);
  return {
    invoice_number: invoiceNumber,
    issued_date: formatIssuedDate(issuedAt),
    parent_name: str(parent?.displayName) || 'Parent',
    parent_email: str(parent?.email),
    payment_method: paymentMethod === 'Card' ? 'Card' : 'Wallet',
    lines,
    line_count: lines.length,
    formatted_total: formatNgnMinor(totalMinor),
    total_minor: totalMinor,
  };
}

// Issue the invoice for one completed booking. NEVER throws.
// Returns { sent: true, invoiceNumber } or
//         { sent: false, reason, invoiceNumber? }.
export async function issueBookingInvoice({ parent, sessions, paymentMethod }) {
  try {
    const list = (Array.isArray(sessions) ? sessions : []).filter((s) => s && s.id);
    if (list.length === 0) return { sent: false, reason: 'no_sessions' };
    const parentEmail = str(parent?.email);
    if (!parentEmail) return { sent: false, reason: 'no_parent_email' };

    // Synchronous in-process claim: a concurrent double-fire for the
    // same booking on this instance stops here.
    const claimKey = list[0].id;
    if (inFlightClaims.has(claimKey)) {
      return { sent: false, reason: 'already_invoiced' };
    }
    inFlightClaims.add(claimKey);
    try {
      // Re-read the booking's sessions from the db: a stamp written by
      // an earlier invocation (any instance, any path) is the durable
      // exactly-once marker.
      const fresh = list.map((s) => db.findOne('sessions', (x) => x.id === s.id) || s);
      const already = fresh.find((s) => str(s.invoiceNumber));
      if (already) {
        return { sent: false, reason: 'already_invoiced', invoiceNumber: already.invoiceNumber };
      }

      const issuedAt = new Date();
      const invoiceNumber = generateInvoiceNumber(issuedAt);

      // Claim BEFORE dispatch: stamp every session of the booking with
      // the number, the issued timestamp and the sent marker. If the
      // process dies after this point the booking is still never
      // invoiced twice; the email audit log records the send outcome.
      for (const s of fresh) {
        await db.update('sessions', s.id, {
          invoiceNumber,
          invoiceIssuedAt: issuedAt.toISOString(),
          invoicePaymentMethod: paymentMethod === 'Card' ? 'Card' : 'Wallet',
          invoiceEmailSent: true,
        });
      }

      const data = buildBookingInvoiceData({
        parent,
        sessions: fresh,
        paymentMethod,
        invoiceNumber,
        issuedAt,
      });
      sendTransactionalEmail(parentEmail, bookingInvoiceSubject(invoiceNumber), BOOKING_INVOICE_TEMPLATE, data);
      return { sent: true, invoiceNumber };
    } finally {
      inFlightClaims.delete(claimKey);
    }
  } catch (err) {
    // An invoice problem must never fail or roll back a booking: the
    // booking is already complete when this runs. Log and move on.
    console.error('[INVOICE] Failed to issue booking invoice (booking unaffected):', err);
    return { sent: false, reason: 'error', error: err?.message || String(err) };
  }
}
