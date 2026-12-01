// ── Verification service — provider-agnostic record shaping ────────────────
// Routes and the rest of the server talk to THIS module, never to a
// provider directly. Dojah is the Phase 1 provider (see ./dojah.js);
// swapping or adding a provider later touches the adapter only.
//
// The verification record lives on the teacher record as `teacher.verification`:
//   { provider, status, verifiedName, referenceId, consentAt, updatedAt,
//     checks: { nin | ninSelfie | liveness:
//       { status, referenceId, checkedAt, reasonCode, confidence? } } }
//
// DATA DISCIPLINE (hard rule): the record stores the provider name, the
// provider reference id, per-check outcomes, the verified legal name as
// returned by the provider, timestamps and mapped reason codes. It NEVER
// contains a raw NIN/BVN or a selfie image — those transit memory →
// provider only (enforced by tests/dojahVerification.test.js).
//
// Overall status ('none' | 'pending' | 'verified' | 'review' | 'failed'):
//   verified — the identity is bound to the person: the combined
//              NIN+selfie check passed, OR the standalone NIN check AND
//              the standalone liveness check both passed.
//   pending  — a check is in flight with the provider, or a partial pass
//              exists with steps still outstanding.
//   review   — a borderline result a human must decide (exception queue).
//   failed   — the checks that ran all failed, with nothing outstanding.
//   none     — no check has produced a result yet.
import * as dojah from './dojah.js';

const provider = dojah;
export const PROVIDER_NAME = 'dojah';

export function isVerificationEnabled() {
  return provider.isDojahEnabled();
}

export function emptyVerification() {
  return {
    provider: PROVIDER_NAME,
    status: 'none',
    verifiedName: null,
    referenceId: null,
    consentAt: null,
    updatedAt: null,
    checks: {},
  };
}

const CHECK_KEYS = ['nin', 'ninSelfie', 'liveness'];

export function deriveOverallStatus(verification) {
  const checks = (verification && typeof verification === 'object' && verification.checks) || {};
  const s = (k) => checks[k]?.status;
  // A failed liveness is a hard signal about the presenter: it blocks any
  // automatic pass. Alongside a pass elsewhere the signals contradict, so
  // a human decides ('review'); on its own it is simply 'failed'.
  if (s('liveness') === 'failed') {
    return CHECK_KEYS.some(k => s(k) === 'verified') ? 'review' : 'failed';
  }
  if (s('ninSelfie') === 'verified') return 'verified';
  if (s('nin') === 'verified' && s('liveness') === 'verified') return 'verified';
  if (CHECK_KEYS.some(k => s(k) === 'pending')) return 'pending';
  if (CHECK_KEYS.some(k => s(k) === 'review')) return 'review';
  if (CHECK_KEYS.some(k => s(k) === 'failed') && !CHECK_KEYS.some(k => s(k) === 'verified')) return 'failed';
  if (CHECK_KEYS.some(k => s(k) === 'verified')) return 'pending'; // partial pass — steps remain
  return 'none';
}

// Fold one normalised provider result into the record. `result` is the
// adapter's return value ({ outcome, referenceId, verifiedName,
// confidence, reasonCode }) — it carries no raw identifiers by design, so
// nothing sensitive can leak into storage through here.
export function applyCheckResult(current, checkType, result, nowIso) {
  const base = (current && typeof current === 'object')
    ? { ...emptyVerification(), ...current }
    : emptyVerification();
  const checks = { ...(base.checks || {}) };
  const prev = checks[checkType] || {};
  const entry = {
    status: result.outcome,
    referenceId: result.referenceId || prev.referenceId || null,
    checkedAt: nowIso,
    reasonCode: result.reasonCode || null,
  };
  if (typeof result.confidence === 'number' && Number.isFinite(result.confidence)) {
    entry.confidence = result.confidence;
  }
  checks[checkType] = entry;
  const next = {
    ...base,
    provider: PROVIDER_NAME,
    checks,
    verifiedName: result.verifiedName || base.verifiedName || null,
    referenceId: result.referenceId || base.referenceId || null,
    updatedAt: nowIso,
  };
  next.status = deriveOverallStatus(next);
  return next;
}

// True when a human must look: overall review/failed, or any single check
// in review/failed even if another check passed (e.g. NIN verified but the
// selfie match failed). The admin exception queue keys on this.
export function isVerificationException(verification) {
  if (!verification || typeof verification !== 'object') return false;
  if (verification.status === 'review' || verification.status === 'failed') return true;
  const checks = verification.checks || {};
  return CHECK_KEYS.some(k => checks[k]?.status === 'review' || checks[k]?.status === 'failed');
}

// The provider operations, re-exported so routes have one import surface.
export const verifyNin = (...args) => provider.verifyNin(...args);
export const verifyNinWithSelfie = (...args) => provider.verifyNinWithSelfie(...args);
export const checkLiveness = (...args) => provider.checkLiveness(...args);
export const getVerification = (...args) => provider.getVerification(...args);

export default {
  isVerificationEnabled,
  emptyVerification,
  deriveOverallStatus,
  applyCheckResult,
  isVerificationException,
  verifyNin,
  verifyNinWithSelfie,
  checkLiveness,
  getVerification,
};
