// ── Payment tagging: product / entity / purpose on EVERY payment ───────
// Emmanuel, 11 Dec 2026: "Create and tag every payment." One Paystack
// business (Zeerocodes) currently serves EduVistar and DSS/CloseCraft,
// so EduVistar funds must be separable on paper: every payment this
// platform initiates carries, in Paystack metadata and/or the transfer
// reference + reason, and on the stored record:
//
//   product  'EDUVISTAR'
//   entity   'Morichcare Educational Enterprise' (EduVistar's operating
//            entity, RC 2819279)
//   purpose  wallet_topup | escrow_hold | escrow_release | commission |
//            commission_sweep | teacher_payout | refund |
//            academy_enrollment | admin_adjustment | other_payment
//   payerRef / payeeRef / bookingRef where applicable
//
// New merchant references are EV-prefixed (EV-TOPUP-…, EV-PAYOUT-…,
// EV-SWEEP-…, EV-ACAD-… already existed). References already in flight
// are untouched: webhook/idempotency matching keys on the exact stored
// reference, whatever its shape, so legacy references keep settling.
//
// This module is TAGGING AND REPORTING ONLY. It never moves money and
// never feeds a decision in the escrow-release, payout-verification or
// commission-sweep paths.
//
// Legacy records (written before tagging) are classified at READ time
// from the record's own provable shape — its ledger type, or the
// collection it lives in (payout_requests / commission_sweeps /
// academy_payments / pending_topups only ever hold EduVistar money;
// this database is EduVistar's alone). A record whose shape proves
// nothing is UNCLASSIFIED, honestly — never guessed into a purpose.

import crypto from 'crypto';

export const PAYMENT_PRODUCT = 'EDUVISTAR';
export const PAYMENT_ENTITY = 'Morichcare Educational Enterprise';
export const PAYMENT_ENTITY_RC = '2819279';
export const UNCLASSIFIED = 'UNCLASSIFIED';

export const PAYMENT_PURPOSES = [
  'wallet_topup',
  'escrow_hold',
  'escrow_release',
  'commission',
  'commission_sweep',
  'teacher_payout',
  'refund',
  'academy_enrollment',
  'admin_adjustment',
  'other_payment',
];

const REFERENCE_PREFIX = {
  wallet_topup: 'EV-TOPUP',
  escrow_hold: 'EV-HOLD',
  escrow_release: 'EV-RELEASE',
  commission: 'EV-COMM',
  commission_sweep: 'EV-SWEEP',
  teacher_payout: 'EV-PAYOUT',
  refund: 'EV-REFUND',
  academy_enrollment: 'EV-ACAD',
  admin_adjustment: 'EV-ADJ',
  other_payment: 'EV-PAY',
};

export function isKnownPurpose(purpose) {
  return PAYMENT_PURPOSES.includes(purpose);
}

// A fresh EV-prefixed merchant reference for a purpose. UUID entropy:
// collision-free without a counter, so no in-flight reference can ever
// be reissued. Paystack accepts letters/digits/'-'/'_' in references.
export function newEvReference(purpose) {
  const prefix = REFERENCE_PREFIX[purpose] || 'EV-PAY';
  return `${prefix}-${crypto.randomUUID()}`;
}

function cleanRef(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

// The tag object persisted on a money record as `paymentTag`.
export function paymentTag(purpose, { payerRef = null, payeeRef = null, bookingRef = null } = {}) {
  const tag = {
    product: PAYMENT_PRODUCT,
    entity: PAYMENT_ENTITY,
    entityRc: PAYMENT_ENTITY_RC,
    purpose: isKnownPurpose(purpose) ? purpose : 'other_payment',
  };
  const payer = cleanRef(payerRef);
  const payee = cleanRef(payeeRef);
  const booking = cleanRef(bookingRef);
  if (payer) tag.payerRef = payer;
  if (payee) tag.payeeRef = payee;
  if (booking) tag.bookingRef = booking;
  return tag;
}

// The same tag flattened for Paystack metadata (string values only).
// Merged INTO the metadata a call already sends — existing keys
// (parentId, paymentType, …) are never overwritten by the tag.
export function paystackTagMetadata(purpose, refs = {}) {
  const tag = paymentTag(purpose, refs);
  const meta = {
    product: tag.product,
    entity: tag.entity,
    entityRc: tag.entityRc,
    purpose: tag.purpose,
  };
  if (tag.payerRef) meta.payerRef = tag.payerRef;
  if (tag.payeeRef) meta.payeeRef = tag.payeeRef;
  if (tag.bookingRef) meta.bookingRef = tag.bookingRef;
  return meta;
}

// The transfer `reason` line Paystack shows on the statement/history:
// product + entity + purpose in plain words, so a transfer is
// attributable from Paystack's own records alone.
export function transferReason(purpose) {
  const labels = {
    teacher_payout: 'EduVistar teacher payout',
    commission_sweep: 'EduVistar commission sweep',
    refund: 'EduVistar refund',
  };
  const label = labels[purpose] || 'EduVistar payment';
  return `${label} (${PAYMENT_ENTITY})`;
}

// ── Legacy classification (read-time, provable shapes only) ────────────

// Ledger `type` → purpose, for the transaction shapes this codebase
// writes. The wallet-booking escrow hold rows carry no `type` (status
// 'secured', processor 'escrow', a sessionId) — that exact shape is
// provable too. Anything else is UNCLASSIFIED.
const LEDGER_TYPE_PURPOSE = {
  wallet_topup: 'wallet_topup',
  bank_transfer_topup: 'wallet_topup',
  session_booking: 'escrow_hold',
  escrow_release: 'escrow_release',
  escrow_reconciliation: 'escrow_release',
  commission: 'commission',
  booking_refund: 'refund',
  Refund: 'refund',
  academy_payment: 'academy_enrollment',
  admin_balance_reset: 'admin_adjustment',
};

const COLLECTION_PURPOSE = {
  payout_requests: 'teacher_payout',
  commission_sweeps: 'commission_sweep',
  academy_payments: 'academy_enrollment',
  pending_topups: 'wallet_topup',
};

function legacyPurpose(record, collection) {
  if (!record || typeof record !== 'object') return null;
  if (collection && COLLECTION_PURPOSE[collection]) return COLLECTION_PURPOSE[collection];
  if (record.type && LEDGER_TYPE_PURPOSE[record.type]) return LEDGER_TYPE_PURPOSE[record.type];
  // The untyped escrow-hold shape written by the wallet/group booking
  // paths: funds secured against a named session.
  if (!record.type && record.status === 'secured' && record.paymentProcessor === 'escrow' && record.sessionId) {
    return 'escrow_hold';
  }
  return null;
}

// Classify one stored record. Returns
//   { product, entity, entityRc, purpose, payerRef, payeeRef,
//     bookingRef, classification }
// where classification is 'tagged' (the record carries its own tag),
// 'legacy_classified' (purpose proven from the record's shape), or
// 'unclassified' (product/entity/purpose all UNCLASSIFIED — the record
// proves nothing and is reported as such, never allocated).
export function classifyRecordTag(record, collection = 'transactions') {
  const stored = record?.paymentTag;
  if (stored && stored.product === PAYMENT_PRODUCT && isKnownPurpose(stored.purpose)) {
    return {
      product: PAYMENT_PRODUCT,
      entity: stored.entity || PAYMENT_ENTITY,
      entityRc: stored.entityRc || PAYMENT_ENTITY_RC,
      purpose: stored.purpose,
      payerRef: cleanRef(stored.payerRef) || cleanRef(record.fromUserId) || cleanRef(record.teacherId),
      payeeRef: cleanRef(stored.payeeRef) || cleanRef(record.toUserId),
      bookingRef: cleanRef(stored.bookingRef) || cleanRef(record.sessionId),
      classification: 'tagged',
    };
  }
  const purpose = legacyPurpose(record, collection);
  if (purpose) {
    return {
      product: PAYMENT_PRODUCT,
      entity: PAYMENT_ENTITY,
      entityRc: PAYMENT_ENTITY_RC,
      purpose,
      payerRef: cleanRef(record.fromUserId)
        || (collection === 'academy_payments' ? cleanRef(record.teacherId) : null)
        || (collection === 'pending_topups' ? cleanRef(record.parentId) : null),
      payeeRef: cleanRef(record.toUserId)
        || (collection === 'payout_requests' ? cleanRef(record.teacherId) : null)
        || (collection === 'pending_topups' ? cleanRef(record.parentId) : null),
      bookingRef: cleanRef(record.sessionId)
        || (Array.isArray(record.sessionIds) && record.sessionIds.length ? String(record.sessionIds[0]) : null),
      classification: 'legacy_classified',
    };
  }
  return {
    product: UNCLASSIFIED,
    entity: UNCLASSIFIED,
    entityRc: null,
    purpose: UNCLASSIFIED,
    payerRef: cleanRef(record?.fromUserId),
    payeeRef: cleanRef(record?.toUserId),
    bookingRef: cleanRef(record?.sessionId),
    classification: 'unclassified',
  };
}
