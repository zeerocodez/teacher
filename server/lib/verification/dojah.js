// ── Dojah provider adapter — ALL Dojah-specific detail lives in this file ──
// Automated identity verification (Phase 1): NIN lookup, NIN + selfie face
// match, liveness, and result polling against Dojah (docs.dojah.io).
//
// DESIGN (env-gated, safe to deploy before the account exists — mirrors
// server/lib/blobStorage.js):
//  - Active only when DOJAH_APP_ID and DOJAH_SECRET_KEY are set. Without
//    them the feature is off and production behaviour is unchanged.
//  - Base URL from DOJAH_BASE_URL (default the live https://api.dojah.io;
//    Preview/Development set https://sandbox.dojah.io explicitly).
//  - Auth per Dojah's docs: the secret key is sent AS-IS in the
//    `Authorization` header (NOT "Bearer"), plus an `AppId` header.
//
// DATA DISCIPLINE (hard rule, NDPA): a raw NIN or a selfie image transits
// memory → provider only. Nothing in this module logs a payload, and the
// normalised results it returns contain only: outcome, provider reference
// id, the verified legal name as returned, a confidence figure and a
// mapped reason code — never the NIN, never the image.
//
// Every function returns a normalised result:
//   { outcome: 'verified' | 'review' | 'failed' | 'pending' | 'error',
//     referenceId: string | null,
//     verifiedName: string | null,
//     confidence: number | null,   // 0–100 (face-match % or liveness %)
//     reasonCode: string | null }
// 'error' means the CHECK ITSELF could not run (provider/config/network) —
// it is never a judgement on the teacher. In particular a 402 (provider
// wallet empty) maps to reasonCode 'PROVIDER_BALANCE' so the caller can
// show "temporarily unavailable" copy instead of blaming the applicant.

const DEFAULT_BASE_URL = 'https://api.dojah.io';
const DEFAULT_TIMEOUT_MS = 20_000;

// Face-match policy: Dojah's /kyc/nin/verify applies its own match
// threshold (default 90) and reports `match`. A non-match whose reported
// confidence still lands in this band is inconclusive rather than a hard
// fail — Nigerian name/photo variation and low-end cameras make borderline
// scores common — so it routes to a human ('review') instead of 'failed'.
export const FACE_MATCH_REVIEW_FLOOR = 70;
// Liveness policy: probability at or above this (with no positive
// liveness_check flag) is likewise inconclusive → 'review'.
export const LIVENESS_REVIEW_FLOOR = 50;

export function isDojahEnabled() {
  return Boolean(process.env.DOJAH_APP_ID && process.env.DOJAH_SECRET_KEY);
}

function dojahConfig() {
  return {
    appId: process.env.DOJAH_APP_ID || '',
    secretKey: process.env.DOJAH_SECRET_KEY || '',
    baseUrl: (process.env.DOJAH_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    timeoutMs: (() => {
      const n = Number(process.env.DOJAH_TIMEOUT_MS);
      return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
    })(),
  };
}

// Test seam: unit tests inject a fake HTTP transport so no network is used.
// Production code never calls this. The transport receives
// (url, { method, headers, body }) and resolves { status, body } where body
// is the parsed JSON (or null); it rejects to simulate network failures and
// rejects with an AbortError-named error to simulate a timeout.
let httpOverride = null;
export function __setHttpForTests(fn) {
  httpOverride = fn;
}

async function defaultHttp(url, { method, headers, body }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), dojahConfig().timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    let parsed = null;
    try { parsed = await res.json(); } catch { parsed = null; }
    return { status: res.status, body: parsed };
  } finally {
    clearTimeout(timer);
  }
}

function http(url, options) {
  return (httpOverride || defaultHttp)(url, options);
}

function errorResult(reasonCode) {
  return { outcome: 'error', referenceId: null, verifiedName: null, confidence: null, reasonCode };
}

// Map a non-2xx provider response to a normalised result. A 400 on a
// verification call is the provider rejecting the submitted record itself
// (e.g. a NIN that does not resolve) — that IS a result about the
// applicant, so it maps to 'failed'. Every other failure is about us or
// the provider, never the teacher → 'error'.
function mapHttpError(status, { isVerificationCall }) {
  if (status === 400 && isVerificationCall) {
    return { outcome: 'failed', referenceId: null, verifiedName: null, confidence: null, reasonCode: 'PROVIDER_REJECTED' };
  }
  if (status === 400) return errorResult('PROVIDER_BAD_REQUEST');
  if (status === 401 || status === 403) return errorResult('PROVIDER_UNAUTHORIZED');
  if (status === 402) return errorResult('PROVIDER_BALANCE');
  if (status === 429) return errorResult('PROVIDER_RATE_LIMITED');
  if (status >= 500) return errorResult('PROVIDER_UNAVAILABLE');
  return errorResult(`PROVIDER_HTTP_${status}`);
}

async function callDojah(path, { method = 'GET', body, isVerificationCall = false } = {}) {
  const cfg = dojahConfig();
  if (!cfg.appId || !cfg.secretKey) return errorResult('PROVIDER_NOT_CONFIGURED');
  let res;
  try {
    res = await http(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: cfg.secretKey,
        AppId: cfg.appId,
        'Content-Type': 'application/json',
      },
      body,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) return errorResult('PROVIDER_TIMEOUT');
    return errorResult('PROVIDER_NETWORK');
  }
  if (!res || typeof res.status !== 'number') return errorResult('PROVIDER_MALFORMED');
  if (res.status < 200 || res.status >= 300) return mapHttpError(res.status, { isVerificationCall });
  if (!res.body || typeof res.body !== 'object') return errorResult('PROVIDER_MALFORMED');
  return res.body;
}

// Dojah envelopes vary by endpoint: the payload may sit at the top level,
// under `entity`, or under `data`. Reference ids likewise. These helpers
// look in the documented places without inventing new ones.
function payloadOf(body) {
  if (!body || typeof body !== 'object') return {};
  if (body.entity && typeof body.entity === 'object') return body.entity;
  if (body.data && typeof body.data === 'object') return body.data;
  return body;
}
function referenceIdOf(body) {
  const candidates = [
    body?.reference_id,
    body?.entity?.reference_id,
    body?.data?.reference_id,
    body?.entity?.reference,
    body?.data?.reference,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return null;
}
function nameOf(entity) {
  if (!entity || typeof entity !== 'object') return null;
  const parts = [entity.first_name, entity.middle_name, entity.last_name]
    .filter(v => typeof v === 'string' && v.trim())
    .map(v => v.trim());
  if (parts.length) return parts.join(' ');
  for (const key of ['name', 'full_name', 'fullname']) {
    if (typeof entity[key] === 'string' && entity[key].trim()) return entity[key].trim();
  }
  return null;
}
function findSelfieVerification(body) {
  const candidates = [
    body?.entity?.selfie_verification,
    body?.data?.selfie_verification,
    body?.selfie_verification,
    body?.entity?.selfie?.selfie_verification,
    body?.data?.selfie?.selfie_verification,
  ];
  for (const c of candidates) {
    if (c && typeof c === 'object') return c;
  }
  return null;
}

// ── Layer 1: NIN lookup ────────────────────────────────────────────────────
// GET /api/v1/kyc/nin?nin=<11-digit> → entity with the registered name.
// A returned entity with a name means the identity exists in the NIMC
// record — 'verified'. A 200 with no usable entity is a not-found.
export async function verifyNin(nin) {
  const body = await callDojah(`/api/v1/kyc/nin?nin=${encodeURIComponent(nin)}`, { isVerificationCall: true });
  if (body.outcome === 'error' || body.outcome === 'failed') return body;
  const entity = payloadOf(body);
  const verifiedName = nameOf(entity);
  const referenceId = referenceIdOf(body);
  if (verifiedName) {
    return { outcome: 'verified', referenceId, verifiedName, confidence: null, reasonCode: null };
  }
  return { outcome: 'failed', referenceId, verifiedName: null, confidence: null, reasonCode: 'NIN_NOT_FOUND' };
}

// ── Layers 1 + 3: NIN + selfie face match ──────────────────────────────────
// POST /api/v1/kyc/nin/verify { nin, selfie_image, first_name?, last_name?,
// threshold? } → identity record + selfie_verification { match,
// confidence_value }. `selfieImage` is base64 with any data: prefix already
// stripped by the caller.
export async function verifyNinWithSelfie({ nin, selfieImage, firstName, lastName } = {}) {
  const payload = { nin, selfie_image: selfieImage };
  if (firstName) payload.first_name = firstName;
  if (lastName) payload.last_name = lastName;
  const body = await callDojah('/api/v1/kyc/nin/verify', { method: 'POST', body: payload, isVerificationCall: true });
  if (body.outcome === 'error' || body.outcome === 'failed') return body;
  const entity = payloadOf(body);
  const verifiedName = nameOf(entity);
  const referenceId = referenceIdOf(body);
  const selfie = findSelfieVerification(body);
  if (!selfie) {
    // The provider answered but gave no match verdict we can read. Never
    // guess a pass: if we at least have a reference, the result may still
    // settle via polling ('pending'); otherwise a human must look.
    if (referenceId) return { outcome: 'pending', referenceId, verifiedName, confidence: null, reasonCode: 'MATCH_RESULT_PENDING' };
    return { outcome: 'review', referenceId, verifiedName, confidence: null, reasonCode: 'MATCH_RESULT_MISSING' };
  }
  const confidence = Number.isFinite(Number(selfie.confidence_value)) ? Number(selfie.confidence_value) : null;
  if (selfie.match === true) {
    return { outcome: 'verified', referenceId, verifiedName, confidence, reasonCode: null };
  }
  if (selfie.match === false) {
    if (confidence !== null && confidence >= FACE_MATCH_REVIEW_FLOOR) {
      return { outcome: 'review', referenceId, verifiedName, confidence, reasonCode: 'FACE_MATCH_BORDERLINE' };
    }
    return { outcome: 'failed', referenceId, verifiedName, confidence, reasonCode: 'FACE_MATCH_FAILED' };
  }
  return { outcome: 'review', referenceId, verifiedName, confidence, reasonCode: 'MATCH_RESULT_MISSING' };
}

// ── Layer 3: liveness ──────────────────────────────────────────────────────
// POST /api/v1/ml/liveness { image } → entity.liveness { liveness_check,
// liveness_probability (0–1) }.
export async function checkLiveness({ image } = {}) {
  const body = await callDojah('/api/v1/ml/liveness', { method: 'POST', body: { image }, isVerificationCall: true });
  if (body.outcome === 'error' || body.outcome === 'failed') return body;
  const entity = payloadOf(body);
  const referenceId = referenceIdOf(body);
  const liveness = (entity && typeof entity.liveness === 'object' && entity.liveness) || null;
  if (!liveness) {
    return { outcome: 'review', referenceId, verifiedName: null, confidence: null, reasonCode: 'LIVENESS_RESULT_MISSING' };
  }
  const probability = Number.isFinite(Number(liveness.liveness_probability)) ? Number(liveness.liveness_probability) : null;
  const confidence = probability !== null ? Math.round(probability * 100) : null;
  if (liveness.liveness_check === true) {
    return { outcome: 'verified', referenceId, verifiedName: null, confidence, reasonCode: null };
  }
  if (liveness.liveness_check === false) {
    if (probability !== null && probability * 100 >= LIVENESS_REVIEW_FLOOR) {
      return { outcome: 'review', referenceId, verifiedName: null, confidence, reasonCode: 'LIVENESS_BORDERLINE' };
    }
    return { outcome: 'failed', referenceId, verifiedName: null, confidence, reasonCode: 'LIVENESS_FAILED' };
  }
  return { outcome: 'review', referenceId, verifiedName: null, confidence, reasonCode: 'LIVENESS_RESULT_MISSING' };
}

// ── Polling: fetch a previously started verification ───────────────────────
// GET /api/v1/kyc/verification?reference_id=DJ-… → verification_status ∈
// Ongoing / Pending / Completed / Failed / Abandoned.
export async function getVerification(referenceId) {
  const body = await callDojah(`/api/v1/kyc/verification?reference_id=${encodeURIComponent(referenceId)}`);
  if (body.outcome === 'error' || body.outcome === 'failed') return body;
  const entity = payloadOf(body);
  const rawStatus = body.verification_status ?? entity.verification_status ?? body.status;
  const status = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : '';
  const ref = referenceIdOf(body) || referenceId;
  const verifiedName = nameOf(entity);
  if (status === 'completed') return { outcome: 'verified', referenceId: ref, verifiedName, confidence: null, reasonCode: null };
  if (status === 'failed') return { outcome: 'failed', referenceId: ref, verifiedName, confidence: null, reasonCode: 'PROVIDER_VERIFICATION_FAILED' };
  if (status === 'abandoned') return { outcome: 'failed', referenceId: ref, verifiedName, confidence: null, reasonCode: 'PROVIDER_VERIFICATION_ABANDONED' };
  if (status === 'ongoing' || status === 'pending') return { outcome: 'pending', referenceId: ref, verifiedName, confidence: null, reasonCode: null };
  return errorResult('PROVIDER_MALFORMED');
}

export default { isDojahEnabled, verifyNin, verifyNinWithSelfie, checkLiveness, getVerification };
