// ── Automated identity verification (Dojah) — shared client seam ─────────
// One place that knows how to read GET /api/verification/status, shared by
// IdentityVerificationCard (the full check UI) and VerifyIdentityCta (the
// dashboard pointer to it), so the two can never drift on what the feature
// states mean. The feature is env-gated server-side: while off, the
// endpoint returns { enabled: false } and every consumer renders nothing,
// so production behaviour is unchanged until the keys are set.

export const VERIFICATION_CARD_ID = 'identity-verification-card';

const API_BASE = '/api';

export function verificationAuthHeaders() {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('eduvista_token') : null;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

// Resolves to { enabled, verification }: enabled:false (verification null)
// when the feature is off or the response carries no usable payload — the
// exact rule IdentityVerificationCard has always applied to the endpoint.
export async function fetchVerificationStatus() {
  const res = await fetch(`${API_BASE}/verification/status`, { headers: verificationAuthHeaders() });
  const data = await res.json().catch(() => null);
  if (!data || data.enabled === false) return { enabled: false, verification: null };
  return { enabled: true, verification: data.verification || null };
}

// Which call-to-action (if any) the dashboard shows for a status result:
//   'verify' — the primary "Verify your identity" button: not started, or
//              a failed / service-error check the teacher can retry.
//   'status' — a quieter "view status" button while a check is pending
//              (still processing, or a step still outstanding on the card).
//   'hidden' — feature off, status not loaded yet, already verified, or in
//              manual review (the card tells review teachers that no
//              action is needed, so a button would contradict it).
export function verifyCtaMode(result) {
  if (!result || result.enabled !== true) return 'hidden';
  const status = result.verification?.status || 'none';
  if (status === 'verified' || status === 'review') return 'hidden';
  if (status === 'pending') return 'status';
  return 'verify';
}

// Scroll the identity verification card into view. The card lives in the
// dashboard's always-visible zone (below the grade checklist), so no tab
// switch is involved. Returns false when the card is not on the page.
export function scrollToVerificationCard() {
  if (typeof document === 'undefined') return false;
  const el = document.getElementById(VERIFICATION_CARD_ID);
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}
