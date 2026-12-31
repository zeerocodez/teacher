import express from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { rateLimit } from 'express-rate-limit';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { db, didBackendFallback, getCollectionLoadState } from '../db.js';
import { assertMoneyPathSafe, isMoneyGuardError } from '../lib/moneyGuard.js';
import { sendTransactionalEmail } from '../services/email.js';
import { createAuthenticateToken } from '../lib/auth.js';
import { resolveUserRecord, resolveUserByIdentifier, resolveUserByVerifiedEmail, canonicalUid } from '../lib/userResolution.js';
import { insecureSandboxAllowed, verifyWebhookRequest, logRef, makeRateLimiter } from '../lib/httpGuards.js';
import { verifyStripeSignature, generateArrivalPin, isApprovedTeacherRecord, SESSION_DURATION_MINUTES, slotDurationError, findSlotConflict, withLock } from '../lib/security.js';
import { computeBookingPricing, bookingPriceStamp, parentIsInternational } from '../lib/dualPricing.js';
import { getFxRates } from '../lib/fxRates.js';
import { provisionVirtualAccount } from '../lib/paystackDva.js';
import { paymentTag, paystackTagMetadata, newEvReference } from '../lib/paymentTags.js';
import { issueBookingInvoice } from '../lib/bookingInvoice.js';
import { resolveStudentLevelSnapshot } from '../lib/studentLevel.js';
import { notifyWhatsApp } from '../lib/whatsapp/notify.js';
import { insertNotificationOnce, dedupeKeyFor } from '../lib/notificationDedupe.js';
import { PLACEHOLDER_CLASS_LINK } from '../lib/classLinkNudge.js';
import {
  ACADEMY_PAYMENT_TYPE,
  ACADEMY_PAYMENT_COLLECTION,
  ACADEMY_PAYMENT_LEDGER_TYPE,
  findAcademyPaymentByReference,
  grantAcademyEnrollment,
  teacherHasAcademyAccess,
} from '../lib/academyPayment.js';

dotenv.config();

const router = express.Router();
// Fail closed exactly like server/server.js (F-13): the previous
// hardcoded fallback secret was public, and would have verified tokens
// in any context that mounted this router without the main check.
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  if (!insecureSandboxAllowed()) {
    console.error("FATAL SECURITY ERROR: JWT_SECRET environment variable is missing in production. Startup halted.");
    process.exit(1);
  }
  JWT_SECRET = 'eduvista_dev_fallback_key_strictly_non_production';
}

const authenticateToken = createAuthenticateToken(JWT_SECRET);

const checkoutRateLimiter = makeRateLimiter({ max: 15, message: 'Too many payment operations from this IP, please try again after 15 minutes.' });

// ── Pending wallet top-up records (auto top-up reconcile, 5 Dec 2026) ──
// A wallet_topup checkout used to persist NOTHING locally at
// initialisation: the only trace of an in-flight top-up was Paystack's
// own record, so a top-up whose charge.success webhook stalled (a real
// ₦203.05 top-up sat "Pending" in Paystack for 35+ minutes on 5 Dec
// 2026) was invisible to the platform until an admin reconciled it by
// hand. Every wallet_topup initialisation now writes a 'pending_topups'
// record (id 'pt_<reference>'), in the same spirit as the
// academy_payments record: the browser return path
// (POST /api/parents/wallet/topup) and the reconciliation sweeper
// (runTopupReconcileSweep in server/server.js) settle it, exactly-once
// against the webhook via the shared paymentReference dedupe in
// processSuccessfulCharge below. Best-effort by design: a record
// failure must never break checkout — the webhook and the return path
// still work without it; the record only feeds the sweeper backstop.
async function recordPendingTopup({ reference, parentId, amountMinor, currency, amountNgnMinor }) {
  if (!reference) return;
  try {
    await db.insert('pending_topups', {
      id: `pt_${reference}`,
      reference,
      parentId,
      provider: 'paystack',
      paymentType: 'wallet_topup',
      amountMinor,
      currency,
      amountNgnMinor,
      status: 'initialised',
      paymentTag: paymentTag('wallet_topup', { payerRef: parentId, payeeRef: parentId }),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[PAYMENTS] Failed to record pending top-up (checkout unaffected):', err);
  }
}

/**
 * Simulate or Live Payment Processor Checkout (Paystack / Stripe)
 */
router.post('/checkout', authenticateToken, checkoutRateLimiter, async (req, res) => {
  const { currency, provider } = req.body;
  let { amount } = req.body;

  if (!amount || !currency) {
    return res.status(400).json({ error: "Missing required payment fields." });
  }

  // Wallet-only booking (Emmanuel, 3 Dec 2026): a lesson booking —
  // single or term series — is paid from the parent's wallet balance
  // only, so this endpoint never initializes a session_booking charge.
  // Card remains a way to FUND the wallet (paymentType 'wallet_topup'
  // below) and to pay for Academy certification (its own routes); it
  // is not a booking payment rail. The refusal fires before any
  // Paystack call, so no charge can be created for a booking here.
  // The webhook's session_booking fulfilment branch further down this
  // file is deliberately KEPT: a charge initialized from a checkout
  // page opened before this gate deployed must still fulfil — a
  // parent's paid money is never stranded by a policy change.
  if (req.body.paymentType === 'session_booking') {
    return res.status(403).json({
      error: "Lessons are booked from your EduVista wallet. Top up your wallet by card or bank transfer, then confirm your booking.",
      code: 'WALLET_ONLY_BOOKING',
    });
  }

  // paymentType allowlist: this endpoint initializes wallet top-ups ONLY.
  // A client-chosen type rode into Paystack metadata verbatim, so a payer
  // could mint charges labelled as other products (academy_enrollment,
  // session_booking variants, anything) and present the reference to
  // other crediting paths. Academy has its own checkout; bookings are
  // wallet-only. Anything else is refused before any charge exists.
  if (req.body.paymentType !== undefined && req.body.paymentType !== 'wallet_topup') {
    return res.status(400).json({ error: "Unsupported payment type for this checkout." });
  }

  // Canonical payer identity comes from the authenticated token, NEVER
  // from a client-supplied id. The old flow trusted body.parentId and
  // 403'd when it differed from req.user.uid — but the client, the token
  // and the record can each present a different identifier form for the
  // same person (record uid vs record id vs Firebase uid), so legitimate
  // parents were refused ("User identity mismatch") while the check added
  // no real protection: the token already proves who is paying. A body
  // parentId is accepted for backward compatibility and ignored for
  // identity; the metadata written below always carries the canonical
  // uid so the webhook credits the wallet every reader joins on.
  const payerRecord = resolveUserRecord(db, { uid: req.user.uid, email: req.user.email });
  const parentId = payerRecord ? canonicalUid(payerRecord) : req.user.uid;
  if (req.body.parentId && req.body.parentId !== parentId) {
    console.log(`[PAYMENTS] Checkout ignoring client-supplied parentId ${logRef(req.body.parentId)}; payer is the token user ${logRef(parentId)}.`);
  }
  // The session_booking validation/pricing block that stood here is
  // gone with the wallet-only gate above: it existed solely to
  // initialize booking charges, which this endpoint no longer does.
  // The booking defences it mirrored (approval gate, self-booking
  // guard, slot integrity) live on the wallet booking path
  // (/api/sessions/book) and remain armed at webhook fulfilment for
  // charges initialized before the gate.
  amount = Math.round(Number(amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
    return res.status(400).json({ error: "Invalid payment amount." });
  }
  if (!['NGN','USD','GBP','EUR','GHS','CAD'].includes(String(currency).toUpperCase())) {
    return res.status(400).json({ error: "Unsupported currency." });
  }

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
  const isPaystackLive = provider === 'paystack' && paystackSecret && !paystackSecret.includes('mock_paystack_secret_key');

  if (isPaystackLive) {
    try {
      // The payer's email comes from the record resolved from the token
      // (any identifier form), falling back to the token's own email
      // claim. The placeholder is a last resort that a resolved record
      // or a token email always beats — a signed-in parent must never be
      // checked out as 'customer@eduvista.com'.
      const email = (payerRecord && payerRecord.email) || req.user.email || 'customer@eduvista.com';

      // We need to send amount in minor units to Paystack.
      // Paystack expects amount as integer.
      const paystackAmount = Math.round(amount);

      // Callback URL comes from server configuration — NEVER req.headers.origin.
      const appBase = (process.env.APP_URL || process.env.CLIENT_ORIGIN || 'https://eduvistar.com').replace(/\/$/, '');
      const callbackUrl = `${appBase}/#dashboard`;

      // Payment tagging (11 Dec 2026): every charge carries an
      // EV-prefixed merchant reference and product/entity/purpose
      // metadata, so EduVistar (Morichcare) money is separable inside
      // the shared Zeerocodes Paystack business. In-flight legacy
      // references are untouched — the webhook matches exact references.
      const checkoutPurpose = (req.body.paymentType || 'wallet_topup') === 'wallet_topup' ? 'wallet_topup' : 'other_payment';
      const checkoutReference = newEvReference(checkoutPurpose);
      console.log(`[PAYMENTS] Initializing live Paystack checkout for ${logRef(email)}, amount: ${paystackAmount} ${currency}`);

      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${paystackSecret}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email,
          amount: paystackAmount,
          currency: currency === 'NGN' ? 'NGN' : currency,
          reference: checkoutReference,
          callback_url: callbackUrl,
          metadata: {
            ...paystackTagMetadata(checkoutPurpose, { payerRef: parentId, payeeRef: parentId }),
            parentId,
            paymentType: req.body.paymentType || 'wallet_topup',
            // Server-computed charge amount only — a client-supplied
            // amountNgnMinor is never echoed into metadata (F-02b), and
            // the webhook ignores metadata amounts regardless.
            amountNgnMinor: currency === 'NGN' ? paystackAmount : null
            // No booking fields are written here: session_booking is
            // refused at the top of this handler (wallet-only booking),
            // so the charges initialized here are wallet top-ups and
            // other non-booking payments. Charges initialized before
            // the gate carry their booking fields already; the webhook
            // below still fulfils those.
          }
        })
      });

      const resData = await response.json();
      if (response.ok && resData.status && resData.data) {
        if ((req.body.paymentType || 'wallet_topup') === 'wallet_topup') {
          await recordPendingTopup({
            reference: resData.data.reference,
            parentId,
            amountMinor: paystackAmount,
            currency: currency === 'NGN' ? 'NGN' : currency,
            amountNgnMinor: currency === 'NGN' ? paystackAmount : null,
          });
        }
        return res.json({
          success: true,
          checkoutUrl: resData.data.authorization_url,
          reference: resData.data.reference,
          amount,
          currency
        });
      } else {
        console.error("[PAYMENTS] Paystack initialization failed:", resData?.message || resData?.status || "unknown");
        return res.status(400).json({ error: resData.message || "Paystack initialization failed." });
      }
    } catch (err) {
      console.error("[PAYMENTS] Live Paystack checkout error:", err);
      return res.status(500).json({ error: "Internal payment gateway error." });
    }
  }

  if (!insecureSandboxAllowed()) {
    return res.status(503).json({ error: "Payment processor is currently offline. Please use direct bank transfer or contact support." });
  }

  // Development sandbox fallback only
  const sandboxReference = newEvReference((req.body.paymentType || 'wallet_topup') === 'wallet_topup' ? 'wallet_topup' : 'other_payment');
  const checkoutUrl = `https://mock-${provider || 'paystack'}.com/checkout/${sandboxReference}`;
  if ((req.body.paymentType || 'wallet_topup') === 'wallet_topup') {
    await recordPendingTopup({
      reference: sandboxReference,
      parentId,
      amountMinor: amount,
      currency,
      amountNgnMinor: currency === 'NGN' ? amount : null,
    });
  }

  res.json({
    success: true,
    checkoutUrl,
    reference: sandboxReference,
    amount,
    currency
  });
});

/**
 * Dedicated virtual account (automatic bank-transfer top-up).
 * Returns the signed-in parent's own Paystack dedicated account number,
 * lazily provisioning it on first ask. Idempotent: once the account is
 * stored on the user record it is returned as-is and Paystack is never
 * called again. Every failure degrades to { provisioned: false, reason }
 * with HTTP 200 so the wallet UI can keep showing the manual-contact
 * fallback instead of a dead end.
 */
async function handleVirtualAccount(req, res) {
  try {
    const user = resolveUserRecord(db, { uid: req.user.uid, email: req.user.email });
    if (!user) {
      return res.status(404).json({ provisioned: false, reason: 'no_user', error: 'Account record not found.' });
    }
    const isParent = user.role === 'Parent' || (Array.isArray(user.roles) && user.roles.includes('Parent'));
    if (!isParent) {
      return res.status(403).json({ provisioned: false, reason: 'not_parent', error: 'Dedicated transfer accounts are for parent wallets.' });
    }
    const stored = user.virtualAccount;
    if (stored?.accountNumber) {
      return res.json({
        provisioned: true,
        bankName: stored.bankName || '',
        accountNumber: stored.accountNumber,
        accountName: stored.accountName || '',
      });
    }
    const result = await provisionVirtualAccount(user);
    if (!result.ok) {
      console.warn(`[PAYMENTS] Virtual account provisioning unavailable for ${logRef(user.uid)}: ${result.reason}`);
      return res.json({ provisioned: false, reason: result.reason });
    }
    await db.update('users', user.id || user.uid, { virtualAccount: result.virtualAccount });
    return res.json({
      provisioned: true,
      bankName: result.virtualAccount.bankName,
      accountNumber: result.virtualAccount.accountNumber,
      accountName: result.virtualAccount.accountName,
    });
  } catch (err) {
    console.error('[PAYMENTS] Virtual account endpoint error:', err);
    return res.json({ provisioned: false, reason: 'error' });
  }
}
router.get('/virtual-account', authenticateToken, checkoutRateLimiter, handleVirtualAccount);
router.post('/virtual-account', authenticateToken, checkoutRateLimiter, handleVirtualAccount);

const verifyStripeWebhook = (rawBody, sig, secret) => verifyStripeSignature(rawBody, sig, secret, 300);

function verifyPaystackWebhook(rawBody, signatureHeader, paystackSecret) {
  if (!signatureHeader || !paystackSecret) return false;
  try {
    const expectedSignature = crypto
      .createHmac('sha512', paystackSecret)
      .update(rawBody)
      .digest('hex');

    return crypto.timingSafeEqual(Buffer.from(signatureHeader, 'hex'), Buffer.from(expectedSignature, 'hex'));
  } catch (e) {
    return false;
  }
}

// ── Academy enrolment charges ─────────────────────────────────────────
// The card leg of an Academy enrolment (pure card, or the remainder of
// a wallet + card split). Everything is anchored on the academy_payments
// record created at initialize — reference locked before money moved —
// never on metadata alone: the record states exactly how much the card
// leg must be, and enrolment is granted only when the verified charge
// matches it, under the per-teacher lock, exactly once. Outcomes mirror
// the shared path's vocabulary ('enrolled' | 'already_processed' |
// 'flagged') so the webhook, the teacher's verify call and the admin
// reconcile tool all read the same result.
async function processAcademyEnrollmentCharge({ reference, amountNgnMinor, audit = null }) {
  const flagRow = async (status, teacherId) => {
    const existing = reference
      ? db.findOne('transactions', t => t.type === ACADEMY_PAYMENT_LEDGER_TYPE && t.paymentReference === reference && t.status === status)
      : null;
    if (!existing) {
      await db.insert('transactions', {
        fromUserId: teacherId || 'unknown',
        toUserId: 'system',
        amount: amountNgnMinor,
        type: ACADEMY_PAYMENT_LEDGER_TYPE,
        status,
        ...(audit ? { trigger: audit.trigger, actorUid: audit.actorUid } : {}),
        paymentProcessor: 'paystack',
        paymentReference: reference,
        paymentTag: paymentTag('academy_enrollment', { payerRef: teacherId || 'unknown', bookingRef: reference }),
        date: new Date().toISOString(),
      });
    }
  };
  const flagged = (flagStatus, reason, message, details = {}) => ({
    httpStatus: 200,
    body: { success: false, flagged: true, message },
    outcome: 'flagged',
    details: { flagStatus, reason, ...details },
  });

  const record = findAcademyPaymentByReference(db, reference);
  if (!record) {
    // A charge claiming to be an Academy payment with no initialize
    // record behind it: money arrived that we cannot attribute to a
    // priced enrolment. Never enrol on metadata alone — record it and
    // flag it for a human.
    await flagRow('flagged_unmatched_academy_payment', null);
    console.error(`[PAYMENTS] Academy charge FLAGGED: no payment record for reference ${reference}. Manual reconciliation required.`);
    return flagged('flagged_unmatched_academy_payment', 'payment_record_not_found',
      'Academy payment recorded and flagged for reconciliation.');
  }

  return withLock(`academy-payment:${record.teacherId}`, async () => {
    const fresh = findAcademyPaymentByReference(db, reference);
    if (fresh.status === 'settled') {
      console.log(`[PAYMENTS] Academy payment reference ${reference} already processed.`);
      return { httpStatus: 200, body: { success: true, message: 'Webhook already processed.' }, outcome: 'already_processed', details: { teacherId: fresh.teacherId } };
    }
    const teacher = db.findOne('teachers', t =>
      (fresh.teacherRecordId && t.id === fresh.teacherRecordId)
      || t.uid === fresh.teacherId
      || t.id === fresh.teacherId);
    if (!teacher) {
      await flagRow('flagged_teacher_not_found', fresh.teacherId);
      console.error(`[PAYMENTS] Academy charge FLAGGED: teacher ${fresh.teacherId} not found. Reference ${reference} requires manual reconciliation.`);
      return flagged('flagged_teacher_not_found', 'teacher_not_found',
        'Academy payment flagged: the paying teacher record was not found. Manual reconciliation required.');
    }
    if (amountNgnMinor !== fresh.cardPortionMinor) {
      await flagRow('flagged_amount_mismatch', fresh.teacherId);
      console.error(`[PAYMENTS] Academy charge FLAGGED: verified amount ${amountNgnMinor} does not match the card leg ${fresh.cardPortionMinor} on record ${reference}.`);
      return flagged('flagged_amount_mismatch', 'amount_mismatch',
        'Academy payment flagged: the amount paid does not match the enrolment price. Manual reconciliation required.',
        { expectedCardPortionMinor: fresh.cardPortionMinor, amountNgnMinor });
    }
    if (teacher.academyPaymentReference === reference) {
      // This very payment already granted the enrolment (a settle that
      // updated the teacher before the record flip, replayed here):
      // finish the record trail through the same idempotent grant.
      await grantAcademyEnrollment(db, { record: fresh, teacher, audit });
      return { httpStatus: 200, body: { success: true, message: 'Academy enrollment confirmed.' }, outcome: 'enrolled', details: { teacherId: fresh.teacherId, method: fresh.method } };
    }
    if (teacherHasAcademyAccess(db, teacher)) {
      // A second verified payment from a teacher who already has
      // Academy access (grandfathered, or enrolled through another
      // reference): record it and flag it for admin attention — the
      // enrolment state is NOT touched and the money is never silently
      // swallowed.
      await db.update(ACADEMY_PAYMENT_COLLECTION, fresh.id, {
        status: 'flagged_duplicate',
        updatedAt: new Date().toISOString(),
      });
      await flagRow('flagged_duplicate_academy_payment', fresh.teacherId);
      console.error(`[PAYMENTS] Academy charge FLAGGED: duplicate payment by already-enrolled teacher ${fresh.teacherId}. Reference ${reference} requires manual reconciliation.`);
      return flagged('flagged_duplicate_academy_payment', 'duplicate_payment',
        'Academy payment flagged: this teacher is already enrolled. Manual reconciliation required.');
    }
    if (fresh.status === 'released' && fresh.walletPortionMinor > 0) {
      // The reservation was already released (the teacher was told the
      // payment did not complete) and then the card leg landed: only
      // part of the price is covered now, so a human decides — enrol
      // on a wallet top-up or refund. Never enrol on partial money.
      await flagRow('flagged_released_split_payment', fresh.teacherId);
      console.error(`[PAYMENTS] Academy charge FLAGGED: card leg of released split payment ${reference} completed after the wallet reservation was released.`);
      return flagged('flagged_released_split_payment', 'released_split_payment_completed',
        'Academy payment flagged: the wallet reservation for this split payment was already released. Manual reconciliation required.');
    }
    // card_pending / reserved / released-with-no-wallet-leg: the full
    // verified card amount is in — grant the enrolment exactly once.
    await grantAcademyEnrollment(db, { record: fresh, teacher, audit });
    return { httpStatus: 200, body: { success: true, message: 'Academy enrollment confirmed.' }, outcome: 'enrolled', details: { teacherId: fresh.teacherId, method: fresh.method } };
  });
}

// ── Shared successful-charge processing ───────────────────────────────
// The ONE crediting path for a successful Paystack charge, shared by
// the webhook below (signature-verified events) and the admin payment
// reconciliation tool (POST /api/admin/payments/reconcile in
// server/server.js, which verifies the charge server-to-server with
// Paystack instead). Both callers establish the charge's authenticity
// BEFORE calling; everything here treats { reference, parentId,
// paymentType, amountNgnMinor, customerEmail, metadata } as verified
// facts and applies the identity-fix semantics: resolve the payer by
// any identifier form, credit the CANONICAL wallet, reconcile a
// credit stranded under a sibling identifier exactly once, flag what
// a human must decide, and never drop a paid charge silently.
//
// Returns { httpStatus, body, outcome, details }: the webhook answers
// with httpStatus/body verbatim (its historical responses, unchanged);
// the admin tool maps `outcome` ('credited' | 'already_credited' |
// 'already_processed' | 'booked' | 'flagged' | 'error') onto its own
// response. `audit` ({ trigger, adminUid }) is set only by the admin
// tool and is stamped onto the wallet-topup ledger rows it produces.
export async function processSuccessfulCharge(args) {
  // Exactly-once under CONCURRENT delivery: the dedupe checks inside are
  // check-then-credit across several awaits, so two simultaneous copies
  // of the same webhook (Paystack retry + sweeper + browser return) could
  // both pass the check and credit twice. Serialise per reference; the
  // wallet top-up return path takes the same lock key. (In-process lock:
  // cross-instance duplicates still rely on the ledger dedupe — see the
  // hardening report's residual risks.)
  if (!args?.reference) return processSuccessfulChargeInner(args);
  return withLock(`payment-reference:${args.reference}`, () => processSuccessfulChargeInner(args));
}

async function processSuccessfulChargeInner({ reference, parentId, paymentType, amountNgnMinor, customerEmail = '', metadata = {}, payload = {}, audit = null }) {
  // Money guard (5 Dec 2026): this function credits wallets and
  // creates funded bookings from verified charges. On an instance
  // that fell back to the local JSON store or whose money collections
  // did not load, it must refuse — the webhook answers 503 so
  // Paystack retries against a healthy instance, and the admin
  // reconcile tool surfaces the same refusal. Crediting into a
  // divergent dataset is how paid money strands invisibly.
  try {
    assertMoneyPathSafe({ fellBack: didBackendFallback(), loadState: getCollectionLoadState() }, 'webhook charge crediting');
  } catch (err) {
    if (isMoneyGuardError(err)) {
      return { httpStatus: 503, body: { error: err.safeMessage, code: err.code }, outcome: 'error', details: {} };
    }
    throw err;
  }
  const dataMetadata = metadata;
  // Paystack's own fee on the verified charge, when the caller carries
  // it (webhook payload). Stamped on the ledger row for the tagged
  // purpose split; absent on paths that never saw the charge payload —
  // reported as unknown there, never estimated.
  const paystackFeeMinor = Number.isFinite(Number(payload?.data?.fees)) && payload?.data?.fees !== null && payload?.data?.fees !== undefined
    ? Math.round(Number(payload.data.fees))
    : null;
  const feeStamp = paystackFeeMinor !== null ? { paystackFeeMinor } : {};
    // Resolve the paying parent's record ONCE, by any identifier form:
    // the metadata parentId as a record uid, then as a record id, then —
    // inside this signature-verified provider event — the customer email
    // Paystack itself attached to the charge. Everything below keys
    // wallets, sessions and ledger rows by the record's canonical uid,
    // never by the raw metadata value: the old code credited
    // `wallets.uid === metadata.parentId` verbatim, so a payment whose
    // metadata carried a sibling identifier (record id / Firebase uid)
    // was parked in an orphan wallet that neither the parent dashboard
    // nor the admin list (both join wallets by the record uid) could
    // ever show — while this handler answered 200 "topped up" and the
    // dedupe check then sealed the stranding forever.
    const parentRecord = resolveUserByIdentifier(db, parentId)
      || resolveUserByVerifiedEmail(db, customerEmail);
    const canonicalParentId = parentRecord ? canonicalUid(parentRecord) : null;
    // The identifier all money and session rows for this payment use:
    // the canonical uid when the record resolves, else the raw metadata
    // value (sandbox/direct payloads and not-yet-registered payers keep
    // their historical behaviour, tracked by the flagged trail below).
    const effectiveParentId = canonicalParentId || parentId;

    if (!Number.isFinite(amountNgnMinor) || amountNgnMinor <= 0) {
      console.error(`[PAYMENTS] Charge FLAGGED: non-positive amount ${amountNgnMinor} for reference ${reference}.`);
      return { httpStatus: 400, body: { error: "Invalid charge amount." }, outcome: 'error', details: {} };
    }

    if (paymentType === ACADEMY_PAYMENT_TYPE) {
      // Academy enrolment: the payer is a TEACHER buying certification,
      // not a parent topping up a wallet — the wallet-topup fallthrough
      // below must never see these charges. The academy_payments record
      // created at initialize is the attribution: it names the teacher
      // and the exact card-leg amount, so the grant never guesses from
      // metadata (the session_booking metadata lesson).
      return processAcademyEnrollmentCharge({ reference, amountNgnMinor, audit });
    }

    if (paymentType === 'session_booking') {
      if (!parentId) {
        console.error("[PAYMENTS] Webhook ignored due to missing parentId.");
        return { httpStatus: 400, body: { error: "Missing parentId." }, outcome: 'error', details: {} };
      }

      // Deduplicate webhook actions
      if (reference) {
        const existingTx = db.findOne('transactions', t => t.paymentReference === reference || t.id === reference);
        if (existingTx) {
          console.log(`[PAYMENTS] Webhook reference ${reference} already processed.`);
          return { httpStatus: 200, body: { success: true, message: "Webhook already processed." }, outcome: 'already_processed', details: {} };
        }
      }
      const teacherId = dataMetadata.teacherId || payload.teacherId;
      const teacherName = dataMetadata.teacherName || payload.teacherName;

      // Approval gate, defense in depth (F-15): checkout already refuses
      // unapproved teachers, but a teacher approved at checkout could be
      // rejected/suspended before the webhook lands (or the payload was
      // crafted outside the checkout flow). Never create sessions or
      // escrow funds to an unapproved teacher — record the charge as
      // flagged for manual reconciliation/refund instead.
      const gateTeacher = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
      // Self-booking gate, defense in depth: checkout refuses a payer who
      // is the teacher, but a payload crafted outside that flow must not
      // create a session where parent and teacher are the same account.
      if (gateTeacher && (gateTeacher.uid === effectiveParentId || gateTeacher.uid === parentId)) {
        console.error(`[PAYMENTS] Webhook session_booking FLAGGED: self-booking attempt by ${effectiveParentId}. Reference ${reference} requires manual reconciliation.`);
        await db.insert('transactions', {
          fromUserId: effectiveParentId,
          toUserId: teacherId,
          amount: amountNgnMinor,
          type: 'session_booking',
          status: 'flagged_self_booking',
          paymentProcessor: 'paystack',
          paymentReference: reference,
          ...feeStamp,
          paymentTag: paymentTag('escrow_hold', { payerRef: effectiveParentId, payeeRef: teacherId }),
          date: new Date().toISOString()
        });
        return { httpStatus: 200, body: { success: false, flagged: true, message: "Booking flagged: a user cannot book a session with themselves. Payment requires manual reconciliation." }, outcome: 'flagged', details: { flagStatus: 'flagged_self_booking', reason: 'self_booking' } };
      }
      if (!gateTeacher || !isApprovedTeacherRecord(gateTeacher)) {
        console.error(`[PAYMENTS] Webhook session_booking FLAGGED: teacher ${teacherId} is not approved. Reference ${reference} requires manual reconciliation.`);
        await db.insert('transactions', {
          fromUserId: effectiveParentId,
          toUserId: teacherId,
          amount: amountNgnMinor,
          type: 'session_booking',
          status: 'flagged_unapproved_teacher',
          paymentProcessor: 'paystack',
          paymentReference: reference,
          ...feeStamp,
          paymentTag: paymentTag('escrow_hold', { payerRef: effectiveParentId, payeeRef: teacherId }),
          date: new Date().toISOString()
        });
        return { httpStatus: 200, body: { success: false, flagged: true, message: "Booking flagged: teacher is not approved. Payment requires manual reconciliation." }, outcome: 'flagged', details: { flagStatus: 'flagged_unapproved_teacher', reason: 'teacher_not_approved' } };
      }
      // No Academy readiness check here (Emmanuel, 2 Dec 2026): an
      // approved teacher's bookings are never flagged or blocked for
      // Academy progress — readiness only feeds certification/Grade A.
      const subject = dataMetadata.subject || payload.subject || 'General';
      const curriculum = dataMetadata.curriculum || payload.curriculum || 'Standard';
      const studentId = dataMetadata.studentId || payload.studentId || 'student_1';
      const studentName = dataMetadata.studentName || payload.studentName || 'Tunde';
      
      const slots = typeof dataMetadata.slots === 'string' 
        ? JSON.parse(dataMetadata.slots) 
        : (dataMetadata.slots || payload.slots || []);

      // Slot integrity re-check at fulfilment time: checkout checked too,
      // but time passes between payment and this webhook — the slot may
      // have been taken since (by either path). Never create sessions for
      // a filled slot or a non-60-minute lesson; flag the charge for
      // manual reconciliation/refund, exactly like the gates above.
      const slotProblem = (Array.isArray(slots) && slots.length > 0)
        ? (slots.map(s => slotDurationError(s)).find(Boolean)
          || (findSlotConflict(db.find('sessions', s => s.teacherId === teacherId), teacherId, slots)
            ? 'slot_already_booked'
            : null))
        : null;
      if (slotProblem) {
        console.error(`[PAYMENTS] Webhook session_booking FLAGGED: ${slotProblem} for teacher ${teacherId}. Reference ${reference} requires manual reconciliation.`);
        await db.insert('transactions', {
          fromUserId: effectiveParentId,
          toUserId: teacherId,
          amount: amountNgnMinor,
          type: 'session_booking',
          status: 'flagged_slot_conflict',
          paymentProcessor: 'paystack',
          paymentReference: reference,
          ...feeStamp,
          paymentTag: paymentTag('escrow_hold', { payerRef: effectiveParentId, payeeRef: teacherId }),
          date: new Date().toISOString()
        });
        return { httpStatus: 200, body: { success: false, flagged: true, message: "Booking flagged: the requested time slot is no longer available. Payment requires manual reconciliation." }, outcome: 'flagged', details: { flagStatus: 'flagged_slot_conflict', reason: 'slot_conflict' } };
      }

      // Underpayment guard: the verified paid amount must cover the
      // SERVER price for the requested slots. Session cost is stamped
      // from the teacher's rate, and escrow release pays on that cost —
      // a charge for less than the price must never create full-price
      // sessions. (Legacy card charges only; checkout no longer
      // initializes session_booking, but fulfilment stays armed.)
      if (Array.isArray(slots) && slots.length > 0) {
        const pricingCheck = computeBookingPricing(gateTeacher, slots, {
          international: parentIsInternational(parentRecord),
          fx: parentIsInternational(parentRecord) ? await getFxRates(db) : null,
        });
        if (pricingCheck && amountNgnMinor < pricingCheck.totalCost) {
          console.error(`[PAYMENTS] Webhook session_booking FLAGGED: paid ${amountNgnMinor} < server price ${pricingCheck.totalCost} for teacher ${teacherId}. Reference ${reference} requires manual reconciliation.`);
          await db.insert('transactions', {
            fromUserId: effectiveParentId,
            toUserId: teacherId,
            amount: amountNgnMinor,
            type: 'session_booking',
            status: 'flagged_underpaid_booking',
            paymentProcessor: 'paystack',
            paymentReference: reference,
            ...feeStamp,
            paymentTag: paymentTag('escrow_hold', { payerRef: effectiveParentId, payeeRef: teacherId }),
            date: new Date().toISOString()
          });
          return { httpStatus: 200, body: { success: false, flagged: true, message: "Booking flagged: the amount paid does not cover the lesson price. Payment requires manual reconciliation." }, outcome: 'flagged', details: { flagStatus: 'flagged_underpaid_booking', reason: 'underpaid_booking' } };
        }
      }

      const commission = Math.round(amountNgnMinor * 0.15);
      const payout = amountNgnMinor - commission;

      // Update admin wallet (balance)
      const adminUser = db.findOne('users', u => u.role === 'Admin') || { uid: 'admin_1' };
      let adminWallet = db.findOne('wallets', w => w.uid === adminUser.uid);
      if (!adminWallet) {
        await db.insert('wallets', {
          uid: adminUser.uid,
          balance: commission,
          escrow: 0
        });
      } else {
        await db.update('wallets', adminWallet.id || adminWallet.uid, {
          balance: Number(adminWallet.balance) + commission
        });
      }

      // Update teacher wallet (escrow)
      let teacherWallet = db.findOne('wallets', w => w.uid === teacherId);
      if (!teacherWallet) {
        await db.insert('wallets', {
          uid: teacherId,
          balance: 0,
          escrow: payout
        });
      } else {
        await db.update('wallets', teacherWallet.id || teacherWallet.uid, {
          escrow: Number(teacherWallet.escrow) + payout
        });
      }

      // Create session booking records. Cost per session is recomputed from
      // the teacher record; the verified paid amount must cover it.
      const createdCardSessions = [];
      if (Array.isArray(slots) && slots.length > 0) {
        const teacherRec = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
        // Dual pricing: same audience rule as the wallet path — an
        // international parent (account country) is priced at the
        // teacher's USD rate converted at the platform FX; the escrow
        // split above still runs on the verified paid ₦ amount.
        // Live FX (4 Dec 2026): converted at the FX service's resolved
        // rate, exactly as the wallet path resolves it.
        const cardInternational = parentIsInternational(parentRecord);
        const cardFx = teacherRec && cardInternational ? await getFxRates(db) : null;
        const pricing = teacherRec ? computeBookingPricing(teacherRec, slots, {
          international: cardInternational,
          fx: cardFx,
        }) : null;
        const costPerSession = pricing ? pricing.costPerSession : Math.floor(amountNgnMinor / slots.length);
        // Same level snapshot as the wallet booking path (gap audit
        // T2): captured at booking time from existing data, or not
        // stored at all.
        const studentClassSnapshot = resolveStudentLevelSnapshot(db, { parentId: effectiveParentId, studentId });
        // Prefill the booking's own class link from the teacher's
        // standing Preferred Classroom Link, exactly as the wallet
        // path seeds it (Option 1, 6 Dec 2026): the standing link is
        // only a DEFAULT for the booking's link — never the assumed
        // link for the lesson — and the platform placeholder never
        // seeds. (This path previously seeded '' unconditionally, so
        // card bookings ignored the default the wallet path honours.)
        const cardStoredLink = (teacherRec && typeof teacherRec.classroomLink === 'string') ? teacherRec.classroomLink.trim() : '';
        const cardClassLink = cardStoredLink === PLACEHOLDER_CLASS_LINK ? '' : cardStoredLink;
        for (const slot of slots) {
          const sessionId = 'sess_' + crypto.randomUUID();
          const createdSession = await db.insert('sessions', {
            id: sessionId,
            parentId: effectiveParentId,
            studentId,
            studentName,
            ...(studentClassSnapshot ? { studentClass: studentClassSnapshot } : {}),
            teacherId,
            teacherName,
            slot: { ...slot, durationMinutes: SESSION_DURATION_MINUTES },
            durationMinutes: SESSION_DURATION_MINUTES,
            // Same capture as the wallet path: the teacher's stored
            // timezone is the zone the slot's wall-clock times use.
            timezone: (teacherRec && teacherRec.timezone) || 'Africa/Lagos',
            fundingSource: 'card',
            subject,
            curriculum,
            // Card bookings enter the SAME teacher accept/decline flow as
            // wallet bookings — previously they landed as 'Scheduled',
            // skipping teacher confirmation entirely. Escrow split above
            // is unchanged; a decline reverses it in full (see
            // refundPendingBooking in server.js).
            status: 'Pending Confirmation',
            classLink: cardClassLink,
            recordingUrl: '',
            cost: costPerSession,
            // Dual pricing stamp (USD-priced bookings only), as on the
            // wallet path: the USD rate charged + the FX behind `cost`.
            ...(pricing ? bookingPriceStamp(pricing) : {}),
            arrivalPin: generateArrivalPin(),
            handshakeVerified: false,
            clockedIn: false,
            clockLog: [],
            createdAt: new Date().toISOString()
          });
          createdCardSessions.push(createdSession);
        }
      }

      // Log transactions
      await db.insert('transactions', {
        fromUserId: effectiveParentId,
        toUserId: teacherId,
        amount: amountNgnMinor,
        type: 'session_booking',
        paymentProcessor: 'paystack',
        paymentReference: reference,
        ...feeStamp,
        paymentTag: paymentTag('escrow_hold', {
          payerRef: effectiveParentId, payeeRef: teacherId,
          bookingRef: createdCardSessions[0]?.id || null,
        }),
        date: new Date().toISOString()
      });

      await db.insert('transactions', {
        fromUserId: teacherId,
        toUserId: adminUser.uid,
        amount: commission,
        type: 'commission',
        paymentProcessor: 'virtual',
        paymentReference: `comm_${reference}`,
        paymentTag: paymentTag('commission', {
          payerRef: teacherId, payeeRef: adminUser.uid,
          bookingRef: createdCardSessions[0]?.id || null,
        }),
        date: new Date().toISOString()
      });

      // Send notifications and emails
      await db.insert('notifications', {
        id: 'notif_' + Date.now(),
        userId: teacherId,
        title: 'New Session Booking Request',
        body: `A new session has been booked. ₦${(payout / 100).toLocaleString()} is secured in escrow.`,
        read: false,
        type: 'booking_received',
        timestamp: new Date().toISOString()
      });

      const parentUser = parentRecord || db.findOne('users', u => u.uid === effectiveParentId);
      if (parentUser) {
        // The booking_secured template dereferences slot.day/slot.time and
        // teacherName/formattedCost unconditionally — the previous call
        // omitted them, so every webhook booking with a real parent record
        // threw here and returned 500 AFTER sessions and escrow were
        // already written. Pass the same fields the wallet path passes.
        sendTransactionalEmail(parentUser.email, "EduVista: Session Escrow Secured", "booking_secured", {
          displayName: parentUser.displayName,
          formattedAmount: `₦${(amountNgnMinor / 100).toLocaleString()}`,
          formattedCost: `₦${(amountNgnMinor / 100).toLocaleString()}`,
          reference: reference || 'N/A',
          tutorName: teacherName,
          teacherName,
          slot: Array.isArray(slots) && slots.length > 0 ? slots[0] : { day: 'Scheduled', time: '' }
        });
      }

      const teacherUser = db.findOne('users', u => u.uid === teacherId);
      if (teacherUser) {
        sendTransactionalEmail(teacherUser.email, "EduVista: New Booking Request", "booking_received", {
          displayName: teacherUser.displayName,
          parentName: parentUser?.displayName || 'A parent',
          slot: Array.isArray(slots) && slots.length > 0 ? slots[0] : { day: 'Scheduled', time: '' },
          formattedPayout: `₦${(payout / 100).toLocaleString()}`,
          curriculum,
          studentName: studentName,
          subject: subject
        });
      }

      // Booking invoice (Emmanuel, 2 Dec 2026): every successful booking
      // emails the parent a numbered, itemised invoice. Exactly-once is
      // enforced inside issueBookingInvoice (invoice-number stamp on the
      // sessions), so a re-delivered webhook or a reconcile re-run can
      // never produce a second invoice; it never throws, so an invoice
      // problem cannot fail a completed booking.
      try {
        await issueBookingInvoice({ parent: parentUser, sessions: createdCardSessions, paymentMethod: 'Card' });
      } catch (invoiceErr) {
        console.error('[PAYMENTS] Failed to issue booking invoice (booking unaffected):', invoiceErr);
      }

      // Transactional WhatsApp notifications (Phase 1, env-gated
      // dark): the same booking_confirmed events as the wallet path,
      // deduped on the first created session — a re-delivered webhook
      // or reconcile re-run can never message either party twice.
      // notifyWhatsApp never throws.
      const firstCardSession = createdCardSessions[0];
      if (firstCardSession) {
        await notifyWhatsApp({
          event: 'booking_confirmed_parent',
          dedupeKey: `booking_confirmed_parent:${firstCardSession.id}`,
          userId: effectiveParentId,
          context: { session: firstCardSession, parentName: parentUser?.displayName || 'Parent' },
        });
        await notifyWhatsApp({
          event: 'booking_confirmed_teacher',
          dedupeKey: `booking_confirmed_teacher:${firstCardSession.id}`,
          userId: teacherId,
          teacherId,
          context: { session: firstCardSession, teacherName, parentName: parentUser?.displayName || 'Parent' },
        });
      }

      return { httpStatus: 200, body: { success: true, message: "Session booked and fees split successfully." }, outcome: 'booked', details: { canonicalParentId: effectiveParentId } };

    } else {
      // ── Wallet top-up ──────────────────────────────────────────────
      // Canonical-aware dedupe: a prior ledger row for this reference
      // counts as "processed" only when the money actually reached THIS
      // parent's canonical wallet in a non-flagged credit. The old
      // blanket dedupe treated a credit parked under a sibling
      // identifier as processed, sealing the stranding — a re-delivered
      // webhook (Paystack retry or a dashboard resend) must be able to
      // reconcile it instead of bouncing off the dedupe check.
      const priorTopups = reference
        ? db.find('transactions', t => t.paymentReference === reference && t.type === 'wallet_topup')
        : [];
      const alreadyCredited = canonicalParentId
        && priorTopups.some(t => t.toUserId === canonicalParentId && !String(t.status || '').startsWith('flagged'));
      if (alreadyCredited) {
        console.log(`[PAYMENTS] Webhook reference ${reference} already processed.`);
        return { httpStatus: 200, body: { success: true, message: "Webhook already processed." }, outcome: 'already_credited', details: { canonicalParentId, parentEmail: parentRecord ? parentRecord.email : null, amountNgnMinor } };
      }

      // Bind the credit to the pending top-up record created at
      // checkout when one exists: a signed charge whose amount or
      // payer disagrees with what checkout initialised is flagged,
      // never credited at the presented figure. Legacy charges with
      // no pending record keep the existing reconciliation path.
      const pendingTopup = reference
        ? db.findOne('pending_topups', t => t.reference === reference)
        : null;
      if (pendingTopup && canonicalParentId) {
        const pendingParent = resolveUserByIdentifier(db, pendingTopup.parentId);
        const pendingCanonical = pendingParent ? canonicalUid(pendingParent) : pendingTopup.parentId;
        // Fee-on-top charges legitimately exceed the pending amount;
        // a charge below what checkout initialised is the mismatch.
        const amountMismatch = pendingTopup.amountNgnMinor != null
          && Number(amountNgnMinor) < Number(pendingTopup.amountNgnMinor);
        if (pendingCanonical !== canonicalParentId || amountMismatch) {
          console.error(`[PAYMENTS] Webhook wallet_topup FLAGGED: charge disagrees with pending top-up record. Reference ${reference} recorded for manual reconciliation.`);
          return { httpStatus: 200, body: { success: true, flagged: true, message: "Payment recorded and flagged for reconciliation." }, outcome: 'flagged', details: { flagStatus: 'flagged_pending_mismatch', reason: 'pending_topup_mismatch', amountNgnMinor } };
        }
      }

      if (!canonicalParentId) {
        // The payer's record cannot be resolved by any identifier or by
        // the verified customer email. NEVER drop a paid top-up
        // silently: park the amount in a wallet keyed by the raw
        // metadata identifier (the historical behaviour, so no reader
        // regresses) AND record the ledger row as
        // flagged_unresolved_parent for manual reconciliation — the
        // money trail survives even though no account can claim it yet.
        // When the parent later becomes resolvable, a re-delivered
        // webhook reconciles the credit onto the canonical wallet via
        // the path below. Repeat deliveries are idempotent.
        const rawKey = parentId || 'unknown';
        if (parentId && !priorTopups.some(t => t.toUserId === rawKey)) {
          const parkedWallet = db.findOne('wallets', w => w.uid === parentId);
          if (!parkedWallet) {
            await db.insert('wallets', { uid: parentId, balance: amountNgnMinor, escrow: 0 });
          } else {
            await db.update('wallets', parkedWallet.id, { balance: Number(parkedWallet.balance) + amountNgnMinor });
          }
        }
        if (!priorTopups.some(t => t.toUserId === rawKey)) {
          await db.insert('transactions', {
            fromUserId: 'system',
            toUserId: rawKey,
            amount: amountNgnMinor,
            type: 'wallet_topup',
            status: 'flagged_unresolved_parent',
            ...(audit ? { trigger: audit.trigger, adminUid: audit.adminUid } : {}),
            paymentProcessor: 'paystack',
            paymentReference: reference,
            ...feeStamp,
            paymentTag: paymentTag('wallet_topup', { payerRef: rawKey, payeeRef: rawKey }),
            date: new Date().toISOString()
          });
        }
        console.error(`[PAYMENTS] Webhook wallet_topup FLAGGED: payer unresolved (${logRef(parentId)}, ${logRef(customerEmail)}). Reference ${reference} recorded for manual reconciliation.`);
        return { httpStatus: 200, body: { success: true, flagged: true, message: "Payment recorded and flagged for reconciliation." }, outcome: 'flagged', details: { flagStatus: 'flagged_unresolved_parent', reason: 'payer_record_not_found', amountNgnMinor } };
      }

      // Reconciliation: a prior delivery credited a NON-canonical
      // identifier (an orphan wallet keyed by the record id / Firebase
      // uid — the stranded-payment shape). Move the money onto the
      // canonical wallet exactly once: debit the orphan wallet when the
      // prior identifier is nobody's canonical uid or another form of
      // THIS parent; if it is a DIFFERENT user's canonical uid, never
      // auto-move money between users — flag for a human instead.
      let reconciledFrom = null;
      // Prefer a real (non-flagged) prior credit as the money trail: a
      // reference can also carry flagged annotation rows (an earlier
      // unresolved-parent flag from a blind instance, keyed by a raw or
      // 'unknown' identifier), and those must not shadow the row that
      // actually moved the money. Fall back to a flagged row when it is
      // the only trace — that is the parked-money recovery shape, where
      // the flag branch itself parked the amount under the raw key.
      const orphanCredit = priorTopups.find(t => t.toUserId && t.toUserId !== canonicalParentId && !String(t.status || '').startsWith('flagged'))
        || priorTopups.find(t => t.toUserId && t.toUserId !== canonicalParentId);
      if (orphanCredit) {
        const priorOwner = resolveUserByIdentifier(db, orphanCredit.toUserId);
        if (priorOwner && canonicalUid(priorOwner) !== canonicalParentId) {
          if (!priorTopups.some(t => t.status === 'flagged_cross_user_credit' && t.toUserId === canonicalParentId)) {
            await db.insert('transactions', {
              fromUserId: 'system',
              toUserId: canonicalParentId,
              amount: amountNgnMinor,
              type: 'wallet_topup',
              status: 'flagged_cross_user_credit',
              ...(audit ? { trigger: audit.trigger, adminUid: audit.adminUid } : {}),
              paymentProcessor: 'paystack',
              paymentReference: reference,
              ...feeStamp,
              paymentTag: paymentTag('wallet_topup', { payerRef: canonicalParentId, payeeRef: canonicalParentId }),
              date: new Date().toISOString()
            });
          }
          console.error(`[PAYMENTS] Webhook wallet_topup FLAGGED: reference ${reference} was previously credited to a different user (${logRef(orphanCredit.toUserId)}); manual reconciliation required before crediting ${logRef(canonicalParentId)}.`);
          return { httpStatus: 200, body: { success: false, flagged: true, message: "Payment flagged: previously credited to a different account. Manual reconciliation required." }, outcome: 'flagged', details: { flagStatus: 'flagged_cross_user_credit', reason: 'cross_user_credit', canonicalParentId, parentEmail: parentRecord ? parentRecord.email : null, amountNgnMinor } };
        }
        const orphanWallet = db.findOne('wallets', w => w.uid === orphanCredit.toUserId);
        if (orphanWallet && Number(orphanWallet.balance) >= amountNgnMinor) {
          await db.update('wallets', orphanWallet.id, { balance: Number(orphanWallet.balance) - amountNgnMinor });
        }
        reconciledFrom = orphanCredit.toUserId;
      }

      let wallet = db.findOne('wallets', w => w.uid === canonicalParentId);
      if (!wallet) {
        wallet = await db.insert('wallets', {
          uid: canonicalParentId,
          balance: amountNgnMinor,
          escrow: 0
        });
      } else {
        await db.update('wallets', wallet.id, {
          balance: Number(wallet.balance) + amountNgnMinor
        });
      }

      // Insert transaction log
      await db.insert('transactions', {
        fromUserId: 'system',
        toUserId: canonicalParentId,
        amount: amountNgnMinor,
        type: 'wallet_topup',
        ...(reconciledFrom ? { status: 'reconciled', reconciledFrom } : {}),
        ...(audit ? { trigger: audit.trigger, adminUid: audit.adminUid } : {}),
        paymentProcessor: 'paystack',
        paymentReference: reference,
        ...feeStamp,
        paymentTag: paymentTag('wallet_topup', { payerRef: canonicalParentId, payeeRef: canonicalParentId }),
        date: new Date().toISOString()
      });

      // Create system notification — exactly once per payment
      // reference: the webhook, the sweeper and an admin reconcile
      // can all record this same charge, and the parent must see
      // one success message, not one per path (5 Dec 2026).
      await insertNotificationOnce(db, {
        userId: canonicalParentId,
        type: 'wallet_topup',
        title: 'Wallet Top-up Successful',
        body: `Successfully added ₦${(amountNgnMinor / 100).toLocaleString()} to your wallet.`,
        dedupeKey: dedupeKeyFor('wallet_topup', reference),
      });

      // Send transactional confirmation email
      if (parentRecord) {
        sendTransactionalEmail(parentRecord.email, "EduVista: Wallet Deposit Confirmed", "wallet_topup", {
          displayName: parentRecord.displayName,
          formattedAmount: `₦${(amountNgnMinor / 100).toLocaleString()}`,
          reference: reference || 'N/A',
          paymentProcessor: 'paystack'
        });
      }

      return { httpStatus: 200, body: { success: true, ...(reconciledFrom ? { reconciled: true } : {}), message: "Wallet topped up successfully." }, outcome: 'credited', details: { canonicalParentId, parentEmail: parentRecord ? parentRecord.email : null, amountNgnMinor, reconciledFrom } };
    }
}


// Dedicated virtual account deposit crediting (see the webhook handler
// for the full rationale). Returns { httpStatus, body }.
async function handleDvaDeposit({ reference, amountNgnMinor, payload, dvaAuthorization }) {
    // Money guard (5 Dec 2026): a DVA deposit credits a wallet. On an
    // instance that cannot prove it sees the real store, refuse with
    // a 503 — Paystack retries the webhook against a healthy
    // instance, and the deposit is never marked processed here.
    try {
      assertMoneyPathSafe({ fellBack: didBackendFallback(), loadState: getCollectionLoadState() }, 'DVA deposit crediting');
    } catch (err) {
      if (isMoneyGuardError(err)) {
        return { httpStatus: 503, body: { error: err.safeMessage, code: err.code } };
      }
      throw err;
    }
    if (reference) {
      const existingTx = db.findOne('transactions', t => t.paymentReference === reference || t.id === reference);
      if (existingTx) {
        console.log(`[PAYMENTS] DVA webhook reference ${reference} already processed.`);
        return { httpStatus: 200, body: { success: true, message: "Webhook already processed." } };
      }
    }
    const customerCode = payload.data.customer?.customer_code || '';
    const receiverAccountNumber = dvaAuthorization.receiver_bank_account_number || '';
    const dvaParent = (customerCode && db.findOne('users', u => u.virtualAccount?.paystackCustomerCode === customerCode))
      || (receiverAccountNumber && db.findOne('users', u => u.virtualAccount?.accountNumber === String(receiverAccountNumber)))
      || null;
    if (!dvaParent) {
      // Acknowledge so Paystack stops retrying; the deposit is reconcilable
      // later via Paystack's dedicated-account requery, which re-sends the
      // webhook once the account is provisioned/stored.
      console.error(`[PAYMENTS] DVA deposit could not be matched to a parent. Reference: ${reference}, customer: ${logRef(customerCode)}, account: ${logRef(receiverAccountNumber)}.`);
      return { httpStatus: 200, body: { success: true, ignored: true, message: "Deposit received but not matched to a wallet." } };
    }
    if (!amountNgnMinor || amountNgnMinor <= 0) {
      console.error(`[PAYMENTS] DVA deposit with non-positive amount ignored. Reference: ${reference}, amount: ${amountNgnMinor}.`);
      return { httpStatus: 200, body: { success: true, ignored: true, message: "Deposit received with no creditable amount." } };
    }
    const dvaParentId = canonicalUid(dvaParent);

    let dvaWallet = db.findOne('wallets', w => w.uid === dvaParentId);
    if (!dvaWallet) {
      dvaWallet = await db.insert('wallets', {
        uid: dvaParentId,
        balance: amountNgnMinor,
        escrow: 0
      });
    } else {
      await db.update('wallets', dvaWallet.id, {
        balance: Number(dvaWallet.balance) + amountNgnMinor
      });
    }

    await db.insert('transactions', {
      fromUserId: 'system',
      toUserId: dvaParentId,
      amount: amountNgnMinor,
      type: 'bank_transfer_topup',
      paymentProcessor: 'paystack',
      paymentReference: reference,
      senderName: dvaAuthorization.sender_name || '',
      senderBank: dvaAuthorization.sender_bank || '',
      receiverAccountNumber: receiverAccountNumber || dvaParent.virtualAccount?.accountNumber || '',
      ...(Number.isFinite(Number(payload.data?.fees)) && payload.data?.fees !== null && payload.data?.fees !== undefined
        ? { paystackFeeMinor: Math.round(Number(payload.data.fees)) }
        : {}),
      paymentTag: paymentTag('wallet_topup', { payerRef: dvaParentId, payeeRef: dvaParentId }),
      date: new Date().toISOString()
    });

    await insertNotificationOnce(db, {
      userId: dvaParentId,
      type: 'wallet_topup',
      title: 'Wallet Top-up Successful',
      body: `Your bank transfer of ₦${(amountNgnMinor / 100).toLocaleString()} has been credited to your wallet.`,
      dedupeKey: dedupeKeyFor('wallet_topup', reference),
    });

    sendTransactionalEmail(dvaParent.email, "EduVista: Wallet Deposit Confirmed", "wallet_topup", {
      displayName: dvaParent.displayName,
      formattedAmount: `₦${(amountNgnMinor / 100).toLocaleString()}`,
      reference: reference || 'N/A',
      paymentProcessor: 'Bank Transfer'
    });

    return { httpStatus: 200, body: { success: true, message: "Wallet credited from bank transfer." } };
}

/**
 * Simulate Webhook Confirmation (Top-up Wallet)
 */
router.post('/webhook', async (req, res) => {
  const rawBody = req.rawBody || JSON.stringify(req.body);
  // Fail closed: a missing signature or missing secret is a refusal
  // in every real deployment, whatever NODE_ENV says. Unsigned
  // payloads are accepted only in an explicit test/sandbox run.
  const verdict = verifyWebhookRequest({ rawBody, headers: req.headers });
  if (!verdict.ok) {
    console.warn('[PAYMENTS] Webhook blocked: signature verification failed or missing.');
    return res.status(verdict.status).json({ error: verdict.error });
  }

  const payload = req.body;
  const isPaystackEvent = payload.event && payload.data;
  // Only a successful CHARGE credits anything. Other signed events
  // (transfer.*, refund.*, subscription.*) share the data.status field
  // shape and must never fall into the crediting path below.
  if (isPaystackEvent && payload.event !== 'charge.success') {
    return res.json({ success: true, ignored: true, message: "Event acknowledged." });
  }
  
  // Extract values based on whether it is a Paystack event or fallback/sandbox direct webhook call
  const eventStatus = isPaystackEvent ? payload.data.status : (payload.status || 'success');
  const reference = isPaystackEvent ? payload.data.reference : payload.reference;
  const dataMetadata = isPaystackEvent ? (payload.data.metadata || {}) : {};
  
  const parentId = dataMetadata.parentId || payload.parentId;
  const paymentType = dataMetadata.paymentType || payload.paymentType || 'wallet_topup';
  
  // The credited amount is ALWAYS the amount actually charged, read from
  // the signature-verified event payload — never from metadata. The
  // metadata amountNgnMinor is populated from client input at checkout, so
  // trusting it let a payer be credited far more than they paid (F-02b).
  let amountNgnMinor;
  if (isPaystackEvent) {
    const chargeAmount = Math.round(Number(payload.data.amount || 0));
    const currency = payload.data.currency || 'NGN';
    if (currency === 'NGN') {
      amountNgnMinor = chargeAmount;
    } else {
      const config = db.findOne('platform_config', c => c.id === 'default') || {};
      const rates = config.exchangeRates || { NGN_USD: 0.00125 };
      const rateKey = `NGN_${currency}`;
      const rate = Number(rates[rateKey]);
      if (!Number.isFinite(rate) || rate <= 0) {
        // Unknown currency: never guess a rate of 1 and credit minor
        // units as naira. Acknowledge so the provider stops retrying,
        // credit nothing, and leave the reference for reconciliation.
        console.error(`[PAYMENTS] Webhook FLAGGED: no exchange rate for ${currency}. Reference ${payload.data.reference} requires manual reconciliation.`);
        return res.json({ success: true, flagged: true, message: 'Payment recorded and flagged for reconciliation.' });
      }
      amountNgnMinor = Math.round(chargeAmount / rate);
    }
  } else {
    // Non-Paystack sandbox/direct payloads only (signature-verified
    // production traffic is always a Paystack/Stripe event shape).
    amountNgnMinor = payload.amount;
  }

  // Ensure amount is parsed as integer
  amountNgnMinor = Math.round(Number(amountNgnMinor || 0));

  console.log(`[PAYMENTS] Webhook received. Reference: ${reference}, Status: ${eventStatus}, Parent: ${logRef(parentId)}, Amount (NGN Minor): ${amountNgnMinor}`);

  // Dedicated virtual account deposits (automatic bank-transfer top-ups):
  // a charge.success whose authorization channel is 'dedicated_nuban' is a
  // bank transfer into one parent's dedicated account number. It carries
  // NO checkout metadata (the parent never visited our checkout), so the
  // generic parentId flow below cannot see it — resolve the parent from
  // the stored Paystack customer code, falling back to the receiving
  // account number. Crediting happens ONLY here, inside the
  // signature-verified webhook, and is exactly-once on the Paystack
  // transaction reference, same discipline as card top-ups.
  const dvaAuthorization = isPaystackEvent ? (payload.data.authorization || {}) : {};
  const isDvaDeposit = isPaystackEvent
    && payload.event === 'charge.success'
    && eventStatus === 'success'
    && dvaAuthorization.channel === 'dedicated_nuban';
  // Serialised per reference (same lock key as processSuccessfulCharge):
  // concurrent duplicate deliveries must credit exactly once.
  if (isDvaDeposit) {
    const dvaOutcome = await withLock(`payment-reference:${reference}`,
      () => handleDvaDeposit({ reference, amountNgnMinor, payload, dvaAuthorization }));
    return res.status(dvaOutcome.httpStatus).json(dvaOutcome.body);
  }

  if (eventStatus === 'success') {
    const chargeOutcome = await processSuccessfulCharge({
      reference,
      parentId,
      paymentType,
      amountNgnMinor,
      customerEmail: isPaystackEvent ? (payload.data.customer?.email || '') : '',
      metadata: dataMetadata,
      payload,
    });
    return res.status(chargeOutcome.httpStatus).json(chargeOutcome.body);
  }

  res.status(400).json({ error: "Payment failed." });
});

export default router;
