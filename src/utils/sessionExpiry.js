// Session-expiry handling shared by the dashboards.
//
// The 2 Dec 12:44 incident: a parent's session token expired
// mid-visit, but the dashboard kept rendering the data it had already
// loaded — it looked fully alive — and an Add Student submit failed
// with the server's raw "Invalid or expired token." shown inline.
// There was no path back to sign-in short of manually logging out.
//
// The server's authenticateToken (server/lib/auth.js) rejects an
// unusable session in exactly two shapes:
//   403 { error: "Invalid or expired token." }  — bad/expired JWT
//   401 { error: "Access token required." }     — no token sent at all
// Both mean "this session is over; sign in again". Every other
// 401/403 (wrong credentials, insufficient role, ownership mismatch)
// is NOT session expiry and must never clear a session, so detection
// keys off the exact error text, never the status alone.
//
// expireSession() clears the same localStorage keys a manual logout
// clears — including the session-continuity entry (utils/continuity.js),
// so a dead session's saved place can never resurrect it — and
// broadcasts SESSION_EXPIRED_EVENT; App.jsx listens for it
// and returns the user to the sign-in modal with
// SESSION_EXPIRED_MESSAGE. Call sites opt in via
// expireSessionIfRejected(status, parsedBody) — it returns true when
// the response was a session rejection (the caller should stop, the
// sign-in screen is on its way) and false otherwise, leaving all
// other error handling untouched.

import { clearContinuity, stashOnboardingRecovery } from './continuity.js';

export const SESSION_EXPIRED_MESSAGE = 'Your session expired. Please sign in again.';
export const SESSION_EXPIRED_EVENT = 'eduvista:session-expired';

export function isSessionRejectedResponse(status, data) {
  const error = data && typeof data.error === 'string' ? data.error : '';
  if (status === 403) return /invalid or expired token/i.test(error);
  if (status === 401) return /access token required/i.test(error);
  return false;
}

// Collapse a burst of simultaneous rejections (a dashboard and its
// sub-fetches failing in the same tick) into one event; App.jsx's
// handling is idempotent, but the latch keeps it to a single
// sign-in-modal opening. It resets after a second, so a genuinely new
// expiry later in the page's life notifies again.
let expiryLatched = false;

export function expireSession() {
  // Preserve a half-finished tutor application for the same account
  // to resume after sign-in (owner-stamped; see continuity.js).
  try { stashOnboardingRecovery(); } catch { /* recovery is best-effort */ }
  localStorage.removeItem('eduvista_user');
  localStorage.removeItem('eduvista_token');
  clearContinuity();
  if (expiryLatched) return;
  expiryLatched = true;
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  setTimeout(() => { expiryLatched = false; }, 1000);
}

export function expireSessionIfRejected(status, data) {
  if (!isSessionRejectedResponse(status, data)) return false;
  expireSession();
  return true;
}
