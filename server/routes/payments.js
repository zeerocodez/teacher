import express from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { rateLimit } from 'express-rate-limit';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { db } from '../db.js';
import { sendTransactionalEmail } from '../services/email.js';
import { createAuthenticateToken } from '../lib/auth.js';
import { verifyStripeSignature, generateArrivalPin, computeBookingTotal, isApprovedTeacherRecord, SESSION_DURATION_MINUTES, slotDurationError, findSlotConflict } from '../lib/security.js';
import { provisionVirtualAccount } from '../lib/paystackDva.js';

dotenv.config();

const router = express.Router();
// Fail closed exactly like server/server.js (F-13): the previous
// hardcoded fallback secret was public, and would have verified tokens
// in any context that mounted this router without the main check.
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  if (process.env.NODE_ENV === 'production') {
    console.error("FATAL SECURITY ERROR: JWT_SECRET environment variable is missing in production. Startup halted.");
    process.exit(1);
  }
  JWT_SECRET = 'eduvista_dev_fallback_key_strictly_non_production';
}

const authenticateToken = createAuthenticateToken(JWT_SECRET);

const checkoutRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: "Too many payment operations from this IP, please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Simulate or Live Payment Processor Checkout (Paystack / Stripe)
 */
router.post('/checkout', authenticateToken, checkoutRateLimiter, async (req, res) => {
  const { parentId, currency, provider } = req.body;
  let { amount } = req.body;

  if (!parentId || !amount || !currency) {
    return res.status(400).json({ error: "Missing required payment fields." });
  }
  // For session bookings the amount is recomputed from the teacher's server
  // record — a client-supplied amount is never trusted for what was bought.
  if (req.body.paymentType === 'session_booking' && req.body.teacherId && Array.isArray(req.body.slots) && req.body.slots.length > 0) {
    const teacher = db.findOne('teachers', t => t.uid === req.body.teacherId || t.id === req.body.teacherId);
    // Self-booking guard: a dual-capability account (tutor + parent) may
    // pay for lessons with OTHER teachers — never with itself. Mirrors
    // /api/sessions/book; checked before any money moves.
    if (teacher && teacher.uid === req.user.uid) {
      return res.status(400).json({ error: "You cannot book a session with yourself. Please choose another tutor for your child." });
    }
    // Approval gate (F-15): never take money for a booking with a
    // teacher who is not admin-approved — mirrors /api/sessions/book.
    if (teacher && !isApprovedTeacherRecord(teacher)) {
      return res.status(403).json({ error: "This teacher is not currently approved for bookings." });
    }
    // Academy readiness is NOT a booking condition (Emmanuel, 2 Dec
    // 2026): every approved teacher is bookable whatever their Academy
    // progress — readiness only feeds certification and Grade A.
    // Slot integrity, before any money moves — mirrors /api/sessions/book:
    // every lesson is exactly one hour, and a filled slot cannot be sold
    // twice. (The webhook re-checks at fulfilment time; this check keeps
    // the parent from paying for a slot that is already gone.)
    for (const slot of req.body.slots) {
      const durationError = slotDurationError(slot);
      if (durationError) return res.status(400).json({ error: durationError });
    }
    if (teacher) {
      const existingSessions = db.find('sessions', s => s.teacherId === teacher.uid || s.teacherId === teacher.id);
      const conflict = findSlotConflict(existingSessions, teacher.uid, req.body.slots)
        || (teacher.id && teacher.id !== teacher.uid ? findSlotConflict(existingSessions, teacher.id, req.body.slots) : null);
      if (conflict) {
        return res.status(409).json({ error: `That time was just booked — please pick another slot. (${conflict.slot.day} at ${conflict.slot.time})` });
      }
    }
    const pricing = teacher ? computeBookingTotal(teacher, req.body.slots) : null;
    if (!pricing) return res.status(400).json({ error: "Teacher or slots are invalid for pricing." });
    amount = pricing.totalCost;
  }
  amount = Math.round(Number(amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
    return res.status(400).json({ error: "Invalid payment amount." });
  }
  if (!['NGN','USD','GBP','EUR','GHS','CAD'].includes(String(currency).toUpperCase())) {
    return res.status(400).json({ error: "Unsupported currency." });
  }

  // Verify that the requested parentId matches the authenticated user's uid
  if (req.user.role !== 'Admin' && req.user.uid !== parentId) {
    return res.status(403).json({ error: "Access forbidden. User identity mismatch." });
  }

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
  const isPaystackLive = provider === 'paystack' && paystackSecret && !paystackSecret.includes('mock_paystack_secret_key');

  if (isPaystackLive) {
    try {
      // Find parent user to get email
      const parentUser = db.findOne('users', u => u.uid === parentId || u.id === parentId);
      const email = parentUser ? parentUser.email : 'customer@eduvista.com';

      // We need to send amount in minor units to Paystack.
      // Paystack expects amount as integer.
      const paystackAmount = Math.round(amount);

      // Callback URL comes from server configuration — NEVER req.headers.origin.
      const appBase = (process.env.APP_URL || process.env.CLIENT_ORIGIN || 'https://eduvistar.com').replace(/\/$/, '');
      const callbackUrl = `${appBase}/#dashboard`;

      console.log(`[PAYMENTS] Initializing live Paystack checkout for ${email}, amount: ${paystackAmount} ${currency}`);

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
          callback_url: callbackUrl,
          metadata: {
            parentId,
            paymentType: req.body.paymentType || 'wallet_topup',
            // Server-computed charge amount only — a client-supplied
            // amountNgnMinor is never echoed into metadata (F-02b), and
            // the webhook ignores metadata amounts regardless.
            amountNgnMinor: currency === 'NGN' ? paystackAmount : null
          }
        })
      });

      const resData = await response.json();
      if (response.ok && resData.status && resData.data) {
        return res.json({
          success: true,
          checkoutUrl: resData.data.authorization_url,
          reference: resData.data.reference,
          amount,
          currency
        });
      } else {
        console.error("[PAYMENTS] Paystack initialization failed:", resData);
        return res.status(400).json({ error: resData.message || "Paystack initialization failed." });
      }
    } catch (err) {
      console.error("[PAYMENTS] Live Paystack checkout error:", err);
      return res.status(500).json({ error: "Internal payment gateway error." });
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return res.status(503).json({ error: "Payment processor is currently offline. Please use direct bank transfer or contact support." });
  }

  // Development sandbox fallback only
  const checkoutUrl = `https://mock-${provider || 'paystack'}.com/checkout/${crypto.randomUUID()}`;
  
  res.json({
    success: true,
    checkoutUrl,
    reference: crypto.randomUUID(),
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
    const user = db.findOne('users', u => u.uid === req.user.uid || u.id === req.user.uid);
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
      console.warn(`[PAYMENTS] Virtual account provisioning unavailable for ${user.uid}: ${result.reason} — ${result.message || ''}`);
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

/**
 * Simulate Webhook Confirmation (Top-up Wallet)
 */
router.post('/webhook', async (req, res) => {
  const stripeSig = req.headers['stripe-signature'];
  const paystackSig = req.headers['x-paystack-signature'];

  // Verify signatures if keys are configured in production/live mode
  const stripeSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const paystackSecret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY;

  const rawBody = req.rawBody || JSON.stringify(req.body);

  if (stripeSig && stripeSecret) {
    const isValid = verifyStripeWebhook(rawBody, stripeSig, stripeSecret);
    if (!isValid) {
      console.warn("[PAYMENTS] Webhook verification failed for Stripe signature.");
      return res.status(401).json({ error: "Invalid Stripe signature." });
    }
    console.log("[PAYMENTS] Webhook signature verified for Stripe.");
  } else if (paystackSig && paystackSecret) {
    const isValid = verifyPaystackWebhook(rawBody, paystackSig, paystackSecret);
    if (!isValid) {
      console.warn("[PAYMENTS] Webhook verification failed for Paystack signature.");
      return res.status(401).json({ error: "Invalid Paystack signature." });
    }
    console.log("[PAYMENTS] Webhook signature verified for Paystack.");
  } else {
    // If we're in production, require signature verification
    if (process.env.NODE_ENV === 'production') {
      console.error("[PAYMENTS] Production webhook request blocked due to missing signature or secrets.");
      return res.status(401).json({ error: "Signature verification required in production." });
    }
    console.log("[PAYMENTS] Running webhook in local sandbox mode without signature check.");
  }

  const payload = req.body;
  const isPaystackEvent = payload.event && payload.data;
  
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
      const rate = rates[rateKey] || 1;
      amountNgnMinor = Math.round(chargeAmount / rate);
    }
  } else {
    // Non-Paystack sandbox/direct payloads only (signature-verified
    // production traffic is always a Paystack/Stripe event shape).
    amountNgnMinor = payload.amount;
  }

  // Ensure amount is parsed as integer
  amountNgnMinor = Math.round(Number(amountNgnMinor || 0));

  console.log(`[PAYMENTS] Webhook received. Reference: ${reference}, Status: ${eventStatus}, ParentId: ${parentId}, Amount (NGN Minor): ${amountNgnMinor}`);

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
  if (isDvaDeposit) {
    if (reference) {
      const existingTx = db.findOne('transactions', t => t.paymentReference === reference || t.id === reference);
      if (existingTx) {
        console.log(`[PAYMENTS] DVA webhook reference ${reference} already processed.`);
        return res.json({ success: true, message: "Webhook already processed." });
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
      console.error(`[PAYMENTS] DVA deposit could not be matched to a parent. Reference: ${reference}, customer: ${customerCode || 'n/a'}, account: ${receiverAccountNumber || 'n/a'}.`);
      return res.json({ success: true, ignored: true, message: "Deposit received but not matched to a wallet." });
    }
    if (!amountNgnMinor || amountNgnMinor <= 0) {
      console.error(`[PAYMENTS] DVA deposit with non-positive amount ignored. Reference: ${reference}, amount: ${amountNgnMinor}.`);
      return res.json({ success: true, ignored: true, message: "Deposit received with no creditable amount." });
    }
    const dvaParentId = dvaParent.uid || dvaParent.id;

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
      date: new Date().toISOString()
    });

    await db.insert('notifications', {
      id: 'notif_' + Date.now(),
      userId: dvaParentId,
      title: 'Wallet Top-up Successful',
      body: `Your bank transfer of ₦${(amountNgnMinor / 100).toLocaleString()} has been credited to your wallet.`,
      read: false,
      type: 'wallet_topup',
      timestamp: new Date().toISOString()
    });

    sendTransactionalEmail(dvaParent.email, "EduVista: Wallet Deposit Confirmed", "wallet_topup", {
      displayName: dvaParent.displayName,
      formattedAmount: `₦${(amountNgnMinor / 100).toLocaleString()}`,
      reference: reference || 'N/A',
      paymentProcessor: 'Bank Transfer'
    });

    return res.json({ success: true, message: "Wallet credited from bank transfer." });
  }

  if (eventStatus === 'success') {
    if (!parentId) {
      console.error("[PAYMENTS] Webhook ignored due to missing parentId.");
      return res.status(400).json({ error: "Missing parentId." });
    }

    // Deduplicate webhook actions
    if (reference) {
      const existingTx = db.findOne('transactions', t => t.paymentReference === reference || t.id === reference);
      if (existingTx) {
        console.log(`[PAYMENTS] Webhook reference ${reference} already processed.`);
        return res.json({ success: true, message: "Webhook already processed." });
      }
    }

    if (paymentType === 'session_booking') {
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
      if (gateTeacher && gateTeacher.uid === parentId) {
        console.error(`[PAYMENTS] Webhook session_booking FLAGGED: self-booking attempt by ${parentId}. Reference ${reference} requires manual reconciliation.`);
        await db.insert('transactions', {
          fromUserId: parentId,
          toUserId: teacherId,
          amount: amountNgnMinor,
          type: 'session_booking',
          status: 'flagged_self_booking',
          paymentProcessor: 'paystack',
          paymentReference: reference,
          date: new Date().toISOString()
        });
        return res.json({ success: false, flagged: true, message: "Booking flagged: a user cannot book a session with themselves. Payment requires manual reconciliation." });
      }
      if (!gateTeacher || !isApprovedTeacherRecord(gateTeacher)) {
        console.error(`[PAYMENTS] Webhook session_booking FLAGGED: teacher ${teacherId} is not approved. Reference ${reference} requires manual reconciliation.`);
        await db.insert('transactions', {
          fromUserId: parentId,
          toUserId: teacherId,
          amount: amountNgnMinor,
          type: 'session_booking',
          status: 'flagged_unapproved_teacher',
          paymentProcessor: 'paystack',
          paymentReference: reference,
          date: new Date().toISOString()
        });
        return res.json({ success: false, flagged: true, message: "Booking flagged: teacher is not approved. Payment requires manual reconciliation." });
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
          fromUserId: parentId,
          toUserId: teacherId,
          amount: amountNgnMinor,
          type: 'session_booking',
          status: 'flagged_slot_conflict',
          paymentProcessor: 'paystack',
          paymentReference: reference,
          date: new Date().toISOString()
        });
        return res.json({ success: false, flagged: true, message: "Booking flagged: the requested time slot is no longer available. Payment requires manual reconciliation." });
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
      if (Array.isArray(slots) && slots.length > 0) {
        const teacherRec = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
        const pricing = teacherRec ? computeBookingTotal(teacherRec, slots) : null;
        const costPerSession = pricing ? pricing.costPerSession : Math.floor(amountNgnMinor / slots.length);
        for (const slot of slots) {
          const sessionId = 'sess_' + crypto.randomUUID();
          await db.insert('sessions', {
            id: sessionId,
            parentId,
            studentId,
            studentName,
            teacherId,
            teacherName,
            slot: { ...slot, durationMinutes: SESSION_DURATION_MINUTES },
            durationMinutes: SESSION_DURATION_MINUTES,
            fundingSource: 'card',
            subject,
            curriculum,
            // Card bookings enter the SAME teacher accept/decline flow as
            // wallet bookings — previously they landed as 'Scheduled',
            // skipping teacher confirmation entirely. Escrow split above
            // is unchanged; a decline reverses it in full (see
            // refundPendingBooking in server.js).
            status: 'Pending Confirmation',
            classLink: '',
            recordingUrl: '',
            cost: costPerSession,
            arrivalPin: generateArrivalPin(),
            handshakeVerified: false,
            clockedIn: false,
            clockLog: [],
            createdAt: new Date().toISOString()
          });
        }
      }

      // Log transactions
      await db.insert('transactions', {
        fromUserId: parentId,
        toUserId: teacherId,
        amount: amountNgnMinor,
        type: 'session_booking',
        paymentProcessor: 'paystack',
        paymentReference: reference,
        date: new Date().toISOString()
      });

      await db.insert('transactions', {
        fromUserId: teacherId,
        toUserId: adminUser.uid,
        amount: commission,
        type: 'commission',
        paymentProcessor: 'virtual',
        paymentReference: `comm_${reference}`,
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

      const parentUser = db.findOne('users', u => u.uid === parentId);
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

      return res.json({ success: true, message: "Session booked and fees split successfully." });

    } else {
      let wallet = db.findOne('wallets', w => w.uid === parentId);
      if (!wallet) {
        wallet = await db.insert('wallets', {
          uid: parentId,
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
        toUserId: parentId,
        amount: amountNgnMinor,
        type: 'wallet_topup',
        paymentProcessor: 'paystack',
        paymentReference: reference,
        date: new Date().toISOString()
      });

      // Create system notification
      await db.insert('notifications', {
        id: 'notif_' + Date.now(),
        userId: parentId,
        title: 'Wallet Top-up Successful',
        body: `Successfully added ₦${(amountNgnMinor / 100).toLocaleString()} to your wallet.`,
        read: false,
        type: 'wallet_topup',
        timestamp: new Date().toISOString()
      });

      // Send transactional confirmation email
      const parentUser = db.findOne('users', u => u.uid === parentId || u.id === parentId);
      if (parentUser) {
        sendTransactionalEmail(parentUser.email, "EduVista: Wallet Deposit Confirmed", "wallet_topup", {
          displayName: parentUser.displayName,
          formattedAmount: `₦${(amountNgnMinor / 100).toLocaleString()}`,
          reference: reference || 'N/A',
          paymentProcessor: 'paystack'
        });
      }

      return res.json({ success: true, message: "Wallet topped up successfully." });
    }
  }

  res.status(400).json({ error: "Payment failed." });
});

export default router;
