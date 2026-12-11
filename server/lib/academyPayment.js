// Academy enrolment payments (Emmanuel, 2 Dec 2026).
//
// The Academy is a PAID certification at ₦50,000, and the payment is
// REAL. This module replaces the legacy mock enrolment ("Process mock
// subscription charging" in the old POST /api/academy/enroll), which
// never charged anyone yet granted enrolment. From this build on, NO
// code path enrols a teacher without a verified payment record:
//
//   - Card: Paystack checkout initialized by POST
//     /api/academy/enroll/checkout; enrolment is granted ONLY inside
//     the shared charge path (processSuccessfulCharge in
//     server/routes/payments.js) once the charge is verified — via the
//     signature-verified webhook or the teacher's server-to-server
//     verify call — exactly once per payment reference.
//   - Wallet: the teacher's earnings wallet AVAILABLE balance (never
//     escrow) can pay in full, instantly, with no Paystack call.
//   - Split: the wallet pays what it can and the card charges only the
//     remainder. The wallet portion is debited into a RESERVED ledger
//     row at initialize, tied to the same single payment reference as
//     the card leg, settled when the card leg verifies, and released
//     back to the balance in full if the card leg fails, is abandoned,
//     or is superseded — the teacher never loses it and it is never
//     double-counted.
//
// Every attempt is one record in the `academy_payments` collection,
// created BEFORE any money moves, with its reference locked in — the
// same discipline as the commission sweep. Admin-visible records and
// ledger rows distinguish 'wallet', 'card' and 'split' enrolments.
//
// Grandfathering: a teacher who already has Academy access — the
// enrolled flag set, or any academy_progress records earned while the
// mock was live — keeps it untouched. The charge applies only to new
// enrolments, and a verified payment that arrives for an
// already-enrolled teacher is recorded and flagged for admin attention
// (flagged_duplicate_academy_payment), never silently swallowed.
import crypto from 'crypto';
import { sendTransactionalEmail } from '../services/email.js';
import { notifyWhatsApp } from './whatsapp/notify.js';
import { paymentTag } from './paymentTags.js';

// The one Academy price: ₦50,000 in minor units (kobo). Server-side
// only — the client displays the price the status endpoint serves.
export const ACADEMY_ENROLLMENT_PRICE_MINOR = 5_000_000;
export const ACADEMY_PAYMENT_TYPE = 'academy_enrollment';
export const ACADEMY_PAYMENT_COLLECTION = 'academy_payments';
export const ACADEMY_PAYMENT_LEDGER_TYPE = 'academy_payment';

// How long an unfinished checkout may be resumed (same reference, same
// Paystack page) before a new attempt first verifies and releases it.
export const ACADEMY_PAYMENT_RESUME_WINDOW_MS = 30 * 60 * 1000;

export function newAcademyPaymentReference() {
  return `EV-ACAD-${crypto.randomUUID()}`;
}

// Mirrors the production guard in executePaystackTransfer and the
// commission sweep: a test/mock key in production BLOCKS the payment —
// it is never simulated as success.
export function paystackKeyLooksTest(secretKey) {
  return !secretKey
    || secretKey.startsWith('pk_')
    || secretKey.includes('mock')
    || secretKey.startsWith('sk_test');
}

export function academyPaymentMethodLabel(method) {
  if (method === 'wallet') return 'Wallet';
  if (method === 'split') return 'Wallet + Card';
  return 'Card';
}

export function formatNgnMinor(minor) {
  return `₦${(Number(minor || 0) / 100).toLocaleString()}`;
}

// All identifier forms a teacher may be known by (record uid, record
// id, token uid) — readers in this codebase join on any of them.
export function teacherUidForms(teacher, extra = []) {
  const forms = new Set();
  for (const v of [teacher?.uid, teacher?.id, ...extra]) {
    if (v) forms.add(v);
  }
  return [...forms];
}

export function getAcademyProgress(db, teacher, extraForms = []) {
  const forms = teacherUidForms(teacher, extraForms);
  if (forms.length === 0) return [];
  return db.find('academy_progress', p => forms.includes(p.userId));
}

// Academy access = the enrolled flag OR any earned progress. Progress
// could only ever be written by the server's own gated module
// endpoints, so its presence is proof the teacher was let in — those
// teachers are grandfathered and are never charged.
export function teacherHasAcademyAccess(db, teacher, extraForms = []) {
  if (!teacher) return false;
  if (teacher.academyEnrolled) return true;
  return getAcademyProgress(db, teacher, extraForms).length > 0;
}

// The teacher's earnings wallet: `balance` is the available, spendable
// amount payout requests draw on. `escrow` is lesson money held for
// parents and is NEVER spendable here.
export function findTeacherWallet(db, uidForms) {
  for (const form of uidForms) {
    const wallet = db.findOne('wallets', w => w.uid === form);
    if (wallet) return wallet;
  }
  return null;
}

export function walletAvailableMinor(wallet) {
  if (!wallet) return 0;
  return Math.max(0, Math.round(Number(wallet.balance || 0)));
}

const ACTIVE_STATUSES = ['processing', 'card_pending', 'reserved'];

export function findActiveAcademyPayment(db, uidForms) {
  return db.findOne(ACADEMY_PAYMENT_COLLECTION, p =>
    uidForms.includes(p.teacherId) && ACTIVE_STATUSES.includes(p.status)) || null;
}

export function findAcademyPaymentByReference(db, reference) {
  if (!reference) return null;
  return db.findOne(ACADEMY_PAYMENT_COLLECTION, p => p.reference === reference || p.id === reference) || null;
}

// Creates the payment record BEFORE any money moves, reference locked.
export async function createAcademyPaymentRecord(db, {
  teacher, teacherUid, method, walletPortionMinor, cardPortionMinor,
  walletId = null, status, audit = null,
}) {
  const reference = newAcademyPaymentReference();
  const now = new Date().toISOString();
  const record = await db.insert(ACADEMY_PAYMENT_COLLECTION, {
    id: reference,
    reference,
    teacherId: teacherUid,
    teacherRecordId: teacher.id || null,
    teacherEmail: teacher.email || null,
    totalMinor: ACADEMY_ENROLLMENT_PRICE_MINOR,
    walletPortionMinor: Math.round(Number(walletPortionMinor || 0)),
    cardPortionMinor: Math.round(Number(cardPortionMinor || 0)),
    method,
    status,
    paymentTag: paymentTag('academy_enrollment', { payerRef: teacherUid, bookingRef: reference }),
    walletId,
    checkoutUrl: null,
    ...(audit ? { trigger: audit.trigger, actorUid: audit.actorUid } : {}),
    createdAt: now,
    updatedAt: now,
    settledAt: null,
    releasedAt: null,
    releaseReason: null,
  });
  return record;
}

// Grants enrolment for a verified payment record and settles its
// ledger trail. Callers MUST hold the per-teacher lock
// (`academy-payment:<uid>`) and MUST have established that the payment
// is real (verified card charge, or the wallet debit performed in the
// same locked flow). Exactly-once is anchored on the record's status
// transition to 'settled' plus per-reference ledger dedupe, so webhook
// replays and verify/webhook races cannot grant or record twice.
export async function grantAcademyEnrollment(db, { record, teacher, audit = null }) {
  const now = new Date().toISOString();
  const teacherUid = record.teacherId;
  const methodLabel = academyPaymentMethodLabel(record.method);

  // Settle the wallet hold (split path): the reserved ledger row flips
  // to settled — the money stays out of the wallet, now as payment.
  if (record.walletPortionMinor > 0) {
    const hold = db.findOne('transactions', t =>
      t.type === ACADEMY_PAYMENT_LEDGER_TYPE
      && t.paymentReference === record.reference
      && t.status === 'reserved');
    if (hold) {
      await db.update('transactions', hold.id, { status: 'settled' });
    }
  }

  // Record the card leg (card and split paths). The wallet-full path
  // wrote its completed ledger row when the debit happened.
  if (record.cardPortionMinor > 0) {
    const existingCardRow = db.findOne('transactions', t =>
      t.type === ACADEMY_PAYMENT_LEDGER_TYPE
      && t.paymentReference === record.reference
      && t.paymentProcessor === 'paystack');
    if (!existingCardRow) {
      await db.insert('transactions', {
        fromUserId: teacherUid,
        toUserId: 'system',
        amount: record.cardPortionMinor,
        type: ACADEMY_PAYMENT_LEDGER_TYPE,
        status: 'completed',
        method: record.method,
        ...(audit ? { trigger: audit.trigger, actorUid: audit.actorUid } : {}),
        paymentProcessor: 'paystack',
        paymentReference: record.reference,
        paymentTag: paymentTag('academy_enrollment', { payerRef: teacherUid, bookingRef: record.reference }),
        date: now,
      });
    }
  }

  await db.update('teachers', teacher.id, {
    academyEnrolled: true,
    academyPlan: 'certification',
    academyEnrolledAt: teacher.academyEnrolledAt || now,
    academyPaymentReference: record.reference,
    academyPaymentMethod: record.method,
  });

  const settled = await db.update(ACADEMY_PAYMENT_COLLECTION, record.id, {
    status: 'settled',
    settledAt: now,
    updatedAt: now,
  });

  await db.insert('notifications', {
    userId: teacherUid,
    title: 'Academy Certification Payment Confirmed',
    message: `Welcome to the Elite Teachers Academy! Your ₦50,000 Academy Certification payment (${methodLabel}) was verified. Your certification programme is now open — all 12 modules, interactive quizzes, video courses, discussion forums, and the Gemini roleplay simulator.`,
    read: false,
    createdAt: now,
  });

  const teacherUser = db.findOne('users', u => u.uid === teacherUid || u.id === teacherUid);
  const email = teacher.email || teacherUser?.email || null;
  if (email) {
    sendTransactionalEmail(email, 'EduVista Academy: Certification Payment Confirmed', 'academy_enrollment', {
      teacher_name: teacher.name || teacherUser?.displayName || 'Teacher',
      formatted_amount: formatNgnMinor(record.totalMinor),
      formatted_wallet_amount: formatNgnMinor(record.walletPortionMinor),
      formatted_card_amount: formatNgnMinor(record.cardPortionMinor),
      payment_method: methodLabel,
      reference: record.reference,
      enrolled_date: new Date(now).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
    });
  }

  // WhatsApp confirmation (Phase 1, env-gated dark): every enrolment —
  // card, wallet-full and split — funnels through this one grant, so
  // this is the single exactly-once site for the event; dedupe is
  // anchored on the payment reference. notifyWhatsApp never throws.
  await notifyWhatsApp({
    event: 'academy_enrolment_confirmed',
    dedupeKey: `academy_enrolment_confirmed:${record.reference}`,
    userId: teacherUid,
    teacherId: teacherUid,
    context: { teacherName: teacher.name || teacherUser?.displayName || 'Teacher' },
  });

  return settled;
}

// Releases a reserved wallet portion back to the teacher's available
// balance in full and closes the payment record. Idempotent: records
// already settled or released are left exactly as they are, so a late
// release call can never refund a settled payment or double-refund.
export async function releaseAcademyReservation(db, { record, reason }) {
  if (!record) return null;
  if (record.status === 'settled' || record.status === 'released') return record;
  const now = new Date().toISOString();

  if (record.walletPortionMinor > 0) {
    const hold = db.findOne('transactions', t =>
      t.type === ACADEMY_PAYMENT_LEDGER_TYPE
      && t.paymentReference === record.reference
      && t.status === 'reserved');
    if (hold) {
      const wallet = record.walletId
        ? db.findOne('wallets', w => w.id === record.walletId)
        : findTeacherWallet(db, [record.teacherId]);
      if (wallet) {
        await db.update('wallets', wallet.id, {
          balance: Number(wallet.balance || 0) + record.walletPortionMinor,
        });
      }
      await db.update('transactions', hold.id, { status: 'released' });
    }
  }

  return db.update(ACADEMY_PAYMENT_COLLECTION, record.id, {
    status: 'released',
    releasedAt: now,
    releaseReason: reason || 'released',
    updatedAt: now,
  });
}
