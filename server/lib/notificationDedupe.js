// Exactly-once in-app notifications, keyed by a caller-supplied
// dedupe key — the pattern notifyWhatsApp already proves on the
// WhatsApp channel (one dispatch per dedupeKey), applied to the
// in-app notification store.
//
// Why this exists (Emmanuel, 5 Dec 2026, live): a parent's ₦203.05
// top-up credited EXACTLY once — the ledger dedupes on
// paymentReference — but the "Wallet Top-up Successful" notification
// arrived TWICE. More than one credit path can record the same
// payment (Paystack webhook, browser return, the pending-topups
// sweeper, admin reconcile, DVA deposit), and each path created its
// own notification with no shared key, so the parent saw the same
// success message once per path that touched the payment.
//
// The guard wraps notification creation ONLY. No money logic lives
// here and none changes at the call sites: a credit path that loses
// the race simply finds the winner's notification already stored.

export function dedupeKeyFor(kind, reference) {
  const ref = typeof reference === 'string' ? reference.trim() : '';
  return ref ? `${kind}:${ref}` : null;
}

// Insert a notification unless one already exists for the same
// user + dedupeKey. A null dedupeKey means the caller has no stable
// key to dedupe on, so the notification is always created (the
// pre-existing behaviour for unkeyed notifications).
// Returns { created, notification }.
export async function insertNotificationOnce(db, { userId, type, title, body, dedupeKey = null, extra = {} }) {
  if (dedupeKey) {
    const existing = db.findOne('notifications', n => n && n.userId === userId && n.dedupeKey === dedupeKey);
    if (existing) return { created: false, notification: existing };
  }
  const notification = await db.insert('notifications', {
    userId,
    type,
    title,
    body,
    read: false,
    timestamp: new Date().toISOString(),
    ...(dedupeKey ? { dedupeKey } : {}),
    ...extra,
  });
  return { created: true, notification };
}
