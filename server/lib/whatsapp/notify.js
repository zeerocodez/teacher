// ── WhatsApp notification engine — the ONE send path ───────────────────────
// Every transactional WhatsApp notification in EduVistar goes through
// notifyWhatsApp(). Call sites describe an EVENT (see templates.js), a
// recipient and a dedupe key; this module owns everything else:
//
//   - ENV GATE: with the feature disabled (the shipped state) the call
//     is a pure no-op — no provider attempt, no log write, no behaviour
//     change anywhere. Email + in-app notifications remain the channels.
//   - RECIPIENT RESOLUTION: an explicit phone wins; otherwise the user
//     record's phone/whatsapp fields; otherwise the teacher record's.
//     No usable number → the attempt is logged as skipped_no_phone and
//     nothing is sent. Silence, never an error.
//   - OPT-OUT: a user record carrying whatsappOptOut === true is never
//     sent to (logged as skipped_opt_out). Transactional messages are
//     few and important, but the flag is absolute when set.
//   - EXACTLY-ONCE per triggering event: the caller supplies a dedupe
//     key anchored on the business record (session id, request id,
//     payout id, payment reference). The claim is written to the
//     whatsapp_notifications log BEFORE the provider call (the same
//     stamp-before-dispatch discipline as booking invoices), an
//     in-process claim set serialises concurrent double-fires on one
//     instance, and a record already 'sent' (or in flight) makes any
//     later invocation a no-op. A 'failed' record may be retried by a
//     later firing — the row is reused, so the log keeps exactly one
//     row per dedupe key.
//   - FAILURE NEVER PROPAGATES: a failed send is logged and returned as
//     a result object. notifyWhatsApp NEVER throws, so a WhatsApp
//     problem cannot fail a booking, a payout, an enrolment, or any
//     other action that triggered it (the booking-invoice rule).
//   - AUDIT LOG: one row per dedupe key in the whatsapp_notifications
//     collection (recipient, event, template, rendered parameters,
//     status, provider message id) — the WhatsApp twin of the
//     sentEmails audit log.

import { db } from '../../db.js';
import { isWhatsAppNotifyEnabled, sendTemplateMessage } from './provider.js';
import { buildTemplateParams, templateNameForEvent, isKnownWhatsAppEvent } from './templates.js';

export const WHATSAPP_LOG_COLLECTION = 'whatsapp_notifications';

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Format a Nigerian phone number to the digits-only international form
 * the Cloud API expects (08012345678 → 2348012345678). Already-prefixed
 * numbers pass through; anything that cannot be a real number → ''.
 * (Same normalisation the retired legacy service used.)
 */
export function formatWhatsAppPhone(phone) {
  if (!phone) return '';
  let cleaned = String(phone).replace(/\D/g, '');
  if (cleaned.startsWith('0') && cleaned.length === 11) {
    cleaned = '234' + cleaned.slice(1);
  }
  if (cleaned.length < 10 || cleaned.length > 15) return '';
  return cleaned;
}

// Dedupe keys claimed on THIS instance right now (claimed synchronously
// before the first await, so two concurrent invocations for the same
// event cannot both reach the provider).
const inFlightClaims = new Set();

function findUser(uid) {
  if (!uid) return null;
  try {
    return db.findOne('users', (u) => u.uid === uid || u.id === uid) || null;
  } catch { return null; }
}

function findTeacher(id) {
  if (!id) return null;
  try {
    return db.findOne('teachers', (t) => t.uid === id || t.id === id) || null;
  } catch { return null; }
}

// Resolve { phone, user, teacher } for a send. An explicit phone number
// (tutor-request leads, who may have no account) wins over record data.
function resolveRecipient({ phone, userId, teacherId }) {
  let user = findUser(userId);
  let teacher = findTeacher(teacherId);
  if (!user && teacher) user = findUser(teacher.uid);
  const candidates = [
    phone,
    user && (user.phone || user.whatsapp),
    teacher && (teacher.phone || teacher.whatsapp),
  ];
  let resolvedPhone = '';
  for (const candidate of candidates) {
    resolvedPhone = formatWhatsAppPhone(candidate);
    if (resolvedPhone) break;
  }
  return { phone: resolvedPhone, user, teacher };
}

async function logInsert(record) {
  try {
    await db.insert(WHATSAPP_LOG_COLLECTION, record);
  } catch (err) {
    console.error('[WHATSAPP] Failed to write notification log:', err);
  }
}

async function logUpdate(id, updates) {
  try {
    await db.update(WHATSAPP_LOG_COLLECTION, id, updates);
  } catch (err) {
    console.error('[WHATSAPP] Failed to update notification log:', err);
  }
}

function findLogByDedupeKey(dedupeKey) {
  try {
    return db.findOne(WHATSAPP_LOG_COLLECTION, (r) => r.dedupeKey === dedupeKey) || null;
  } catch { return null; }
}

/**
 * Send (or deliberately not send) one transactional WhatsApp
 * notification. Never throws. Returns a result object:
 *   { outcome: 'disabled' | 'sent' | 'failed' | 'duplicate' |
 *              'skipped_no_phone' | 'skipped_opt_out' | 'error',
 *     providerMessageId?, reasonCode? }
 */
export async function notifyWhatsApp({ event, dedupeKey, phone = null, userId = null, teacherId = null, context = {} } = {}) {
  try {
    // ENV GATE FIRST: disabled means a pure no-op — no reads that
    // matter, no log writes, no provider attempts.
    if (!isWhatsAppNotifyEnabled()) return { outcome: 'disabled' };
    if (!isKnownWhatsAppEvent(event) || !str(dedupeKey)) {
      console.error(`[WHATSAPP] Refusing malformed notification (event=${event}, dedupeKey=${dedupeKey})`);
      return { outcome: 'error', reasonCode: 'INVALID_EVENT' };
    }
    const key = str(dedupeKey);
    if (inFlightClaims.has(key)) return { outcome: 'duplicate' };
    inFlightClaims.add(key);
    try {
      return await dispatch({ event, dedupeKey: key, phone, userId, teacherId, context });
    } finally {
      inFlightClaims.delete(key);
    }
  } catch (err) {
    console.error('[WHATSAPP] notifyWhatsApp failed (business action unaffected):', err);
    return { outcome: 'error', reasonCode: 'INTERNAL' };
  }
}

async function dispatch({ event, dedupeKey, phone, userId, teacherId, context }) {
  const now = new Date().toISOString();
  const template = templateNameForEvent(event);
  const bodyParams = buildTemplateParams(event, context) || [];

  const existing = findLogByDedupeKey(dedupeKey);
  if (existing && (existing.status === 'sent' || existing.status === 'claimed')) {
    return { outcome: 'duplicate' };
  }

  const { phone: resolvedPhone, user } = resolveRecipient({ phone, userId, teacherId });

  // One log row per dedupe key: reuse a previous failed/skipped row on
  // retry so the audit trail stays singular.
  const logId = existing?.id || `wa_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const baseRecord = {
    id: logId,
    dedupeKey,
    event,
    template,
    userId: userId || user?.uid || null,
    teacherId: teacherId || null,
    recipientPhone: resolvedPhone || null,
    params: bodyParams,
    updatedAt: now,
    ...(existing ? {} : { createdAt: now }),
  };

  if (!resolvedPhone) {
    if (existing) await logUpdate(logId, { ...baseRecord, status: 'skipped_no_phone', reasonCode: 'NO_PHONE' });
    else await logInsert({ ...baseRecord, status: 'skipped_no_phone', reasonCode: 'NO_PHONE' });
    return { outcome: 'skipped_no_phone' };
  }

  if (user && user.whatsappOptOut === true) {
    if (existing) await logUpdate(logId, { ...baseRecord, status: 'skipped_opt_out', reasonCode: 'OPT_OUT' });
    else await logInsert({ ...baseRecord, status: 'skipped_opt_out', reasonCode: 'OPT_OUT' });
    return { outcome: 'skipped_opt_out' };
  }

  // Claim BEFORE dispatch (exactly-once): any concurrent or later
  // invocation that sees this row as 'claimed'/'sent' no-ops above.
  if (existing) {
    await logUpdate(logId, { ...baseRecord, status: 'claimed', reasonCode: null, providerMessageId: null });
  } else {
    await logInsert({ ...baseRecord, status: 'claimed' });
  }

  const result = await sendTemplateMessage({
    to: resolvedPhone,
    templateName: template,
    bodyParams,
  });

  if (result.outcome === 'sent') {
    await logUpdate(logId, {
      status: 'sent',
      providerMessageId: result.providerMessageId || null,
      reasonCode: null,
      sentAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return { outcome: 'sent', providerMessageId: result.providerMessageId || null };
  }

  await logUpdate(logId, {
    status: 'failed',
    reasonCode: result.reasonCode || 'PROVIDER_ERROR',
    updatedAt: new Date().toISOString(),
  });
  return { outcome: 'failed', reasonCode: result.reasonCode || 'PROVIDER_ERROR' };
}
