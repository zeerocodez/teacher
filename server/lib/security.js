// Shared, dependency-free security / money helpers for EduVistar.
// Pure functions only — safe to import from routes and from unit tests.
import crypto from 'crypto';

// The teacher approval gate, shared by every booking path (the wallet
// booking route in server.js — which keeps its own identical local
// isApprovedTeacher — and the paid checkout/webhook flow in
// routes/payments.js). A teacher is bookable only when admin-approved:
// status verified/active (or the verified flag) and not pending,
// onboarding, rejected or needs-revision (F-15).
export function isApprovedTeacherRecord(t) {
  if (!t) return false;
  return (t.status === 'verified' || t.status === 'active' || t.verified === true) &&
    t.status !== 'pending_approval' &&
    t.status !== 'onboarding' &&
    t.status !== 'rejected' &&
    t.status !== 'needs_revision';
}

export function generateArrivalPin() {
  // 4-digit PIN from a CSPRNG (1000–9999, never a constant fallback).
  return String(crypto.randomInt(1000, 10000));
}

export function getTeacherRateMinor(teacher) {
  const rate = Number(teacher?.rate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(rate);
}

// Server-side pricing: the client NEVER sets the price. Price comes from
// the teacher record (minor units, e.g. kobo) multiplied by slot count.
export function computeBookingTotal(teacher, slots) {
  const rate = getTeacherRateMinor(teacher);
  if (rate === null) return null;
  if (!Array.isArray(slots) || slots.length === 0) return null;
  return { costPerSession: rate, totalCost: rate * slots.length };
}

// HTML-escape a value for interpolation into server-rendered HTML.
// Stored values are kept raw (the React UI escapes at render), so any
// hand-built HTML response MUST escape every user/teacher-controlled
// string or it becomes a stored-XSS vector (F-08b).
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch { return false; }
}

export function hashApiKey(key) {
  return crypto.createHash('sha256').update(String(key || '')).digest('hex');
}

// A stored B2B key may be legacy plaintext or a sha256 hash (prefix `sha256:`).
export function apiKeyMatches(presented, stored) {
  if (!presented || !stored) return false;
  if (typeof stored === 'string' && stored.startsWith('sha256:')) {
    return timingSafeEqualStr(hashApiKey(presented), stored.slice('sha256:'.length));
  }
  // Legacy plaintext rows: compare hashes so the compare is timing-safe
  // and constant-length. Operators should rotate to sha256:-prefixed hashes.
  return timingSafeEqualStr(hashApiKey(presented), hashApiKey(stored));
}

export function verifyStripeSignature(rawBody, signatureHeader, webhookSecret, toleranceSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!signatureHeader || !webhookSecret) return false;
  try {
    const parts = String(signatureHeader).split(',');
    const tPart = parts.find(p => p.startsWith('t='));
    const v1Part = parts.find(p => p.startsWith('v1='));
    if (!tPart || !v1Part) return false;
    const timestamp = Number(tPart.substring(2));
    if (!Number.isFinite(timestamp)) return false;
    if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false; // replay protection
    const signature = v1Part.substring(3);
    const expected = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
    return timingSafeEqualStr(signature, expected);
  } catch { return false; }
}

// Document / media URLs must be real hosted URLs. blob: and data: URLs only
// exist in the uploader's browser and must never be persisted.
export function isPersistableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const u = url.trim();
  if (!u) return false;
  if (u.startsWith('blob:') || u.startsWith('data:')) return false;
  if (u.startsWith('/uploads/')) return true;
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch { return false; }
}

export function assertPersistableUrls(body, fields) {
  for (const f of fields) {
    const v = body?.[f];
    if (v && !isPersistableUrl(v)) return f;
  }
  return null;
}

export function parsePagination(query, defaultLimit = 50, maxLimit = 200) {
  const limitRaw = parseInt(query?.limit, 10);
  const offsetRaw = parseInt(query?.offset, 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, maxLimit) : defaultLimit;
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
  return { limit, offset };
}

export function paginate(items, { limit, offset }) {
  return { total: items.length, limit, offset, items: items.slice(offset, offset + limit) };
}

// Per-key async mutex (per-wallet serialisation inside one process).
const locks = new Map();
export async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const current = new Promise(r => { release = r; });
  locks.set(key, prev.then(() => current));
  await prev;
  try { return await fn(); } finally {
    release();
    if (locks.get(key)) { /* keep chain; map entry replaced on next call */ }
  }
}

// Idempotency registry (in-process; documented limit — see report).
const seenIdempotencyKeys = new Map();
export function claimIdempotencyKey(key, ttlMs = 10 * 60 * 1000) {
  if (!key) return true; // no key supplied — nothing to claim
  const now = Date.now();
  const seen = seenIdempotencyKeys.get(key);
  if (seen && now - seen < ttlMs) return false;
  seenIdempotencyKeys.set(key, now);
  return true;
}
