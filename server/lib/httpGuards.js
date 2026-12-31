// Shared security guards for EduVistar (31 Dec 2026 security phase 2).
// One home for: account-status checks, owner-admin allowlist, fail-closed
// sandbox policy, CORS origin policy, input validation, error responses,
// rate-limit factory, webhook signature verification, mentor invite
// tokens, short-lived private-file access tokens, public-record
// allowlists, and PII-safe log identifiers. Pure helpers where possible
// so regression tests can exercise them without booting the server.
import crypto from 'crypto';
import { rateLimit } from 'express-rate-limit';
import { timingSafeEqualStr, verifyStripeSignature } from './security.js';

// ── Account status ────────────────────────────────────────────────────
export const BLOCKED_ACCOUNT_STATUSES = new Set(['suspended', 'disabled', 'banned', 'deleted', 'blocked']);
export function isAccountBlocked(record) {
  return Boolean(record) && BLOCKED_ACCOUNT_STATUSES.has(String(record.status || '').toLowerCase());
}
export const ACCOUNT_NOT_ACTIVE_ERROR = 'This account is not active. Please contact EduVistar support.';

// ── Owner-admin allowlist ─────────────────────────────────────────────
// Admin is an explicit stored role. This list has exactly two uses:
// (1) public registration with one of these emails is refused, so an
// unverified registrant can never squat an owner address; (2) a first
// Google sign-in whose VERIFIED email is on the list may create the
// account with the Admin role. It never promotes an existing record.
// Set OWNER_ADMIN_EMAILS (comma separated) in the environment to
// replace the legacy defaults entirely.
const LEGACY_OWNER_ADMIN_EMAILS = ['zeerocodes@gmail.com', 'edeteffiong20002@gmail.com', 'admin@eduvista.com', 'morichcare@gmail.com'];
export function ownerAdminEmails(env = process.env) {
  const fromEnv = String(env.OWNER_ADMIN_EMAILS || '')
    .split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return fromEnv.length > 0 ? fromEnv : [...LEGACY_OWNER_ADMIN_EMAILS];
}
export function isOwnerAdminEmail(email, env = process.env) {
  return ownerAdminEmails(env).includes(String(email || '').trim().toLowerCase());
}

// ── Fail-closed sandbox policy ────────────────────────────────────────
// Insecure fallbacks (unsigned webhooks, body-trusted Google sign-in,
// mock checkout, dev JWT secret, simulated payouts) run ONLY in an
// explicit test run or with ALLOW_INSECURE_SANDBOX=true outside a
// production deployment. A missing NODE_ENV in production therefore
// fails closed instead of opening the sandbox.
export function insecureSandboxAllowed(env = process.env) {
  if (env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production') return false;
  return env.NODE_ENV === 'test' || env.ALLOW_INSECURE_SANDBOX === 'true';
}

// ── CORS origin policy ────────────────────────────────────────────────
// Exact hosts only. A credentialed wildcard over every subdomain made
// any subdomain takeover or XSS a credentialed API client.
export const CORS_ALLOWED_HOSTS = new Set(['eduvistar.com', 'www.eduvistar.com', 'eduvista.com', 'www.eduvista.com']);
export function isAllowedOrigin(origin, env = process.env) {
  if (!origin) return true; // curl / server-to-server / mobile: no Origin header
  const clientOrigin = env.CLIENT_ORIGIN || 'http://localhost:3000';
  const extraOrigins = String(env.CORS_EXTRA_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
  const clientOriginIsLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(clientOrigin);
  if (extraOrigins.includes(origin)) return true;
  if (origin === clientOrigin && !(clientOriginIsLocal && !insecureSandboxAllowed(env))) return true;
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    if (u.protocol === 'https:' && CORS_ALLOWED_HOSTS.has(host)) return true;
    if ((host === 'localhost' || host === '127.0.0.1') && insecureSandboxAllowed(env)) return true;
    return false;
  } catch { return false; }
}

// ── Validation + error responses ──────────────────────────────────────
export function cleanString(value, maxLen = 500) {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}
export function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}
export function sendError(res, status, error, code) {
  return res.status(status).json(code ? { error, code } : { error });
}

// ── Rate-limit factory ────────────────────────────────────────────────
export function makeRateLimiter({ windowMs = 15 * 60 * 1000, max, message, keyGenerator } = {}) {
  return rateLimit({
    windowMs, max,
    message: { error: message || 'Too many requests, please try again later.' },
    standardHeaders: true, legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
  });
}

// ── Role guard factory ────────────────────────────────────────────────
// capabilitiesFor is injected to avoid a circular import with auth.js.
export function makeRequireRole(capabilitiesFor) {
  return function requireRole(roles) {
    return (req, res, next) => {
      if (!req.user) return sendError(res, 401, 'Unauthorized.');
      if (isAccountBlocked(req.user)) return sendError(res, 403, ACCOUNT_NOT_ACTIVE_ERROR);
      if (req.user.role === 'Admin') return next();
      const caps = capabilitiesFor(req.user);
      if (!roles.some((r) => caps.includes(r))) {
        return sendError(res, 403, 'Access forbidden. Insufficient permissions.');
      }
      return next();
    };
  };
}

// ── Webhook verification (fail closed) ────────────────────────────────
export function verifyPaystackSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !secret || typeof rawBody !== 'string') return false;
  try {
    const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
    return timingSafeEqualStr(String(signatureHeader).toLowerCase(), expected);
  } catch { return false; }
}
// Returns { ok, provider } or { ok:false, status, error }. A request
// with no recognisable signature is accepted only in explicit sandbox.
export function verifyWebhookRequest({ rawBody, headers = {}, env = process.env }) {
  const stripeSig = headers['stripe-signature'];
  const paystackSig = headers['x-paystack-signature'];
  if (stripeSig) {
    const ok = verifyStripeSignature(rawBody, stripeSig, env.STRIPE_WEBHOOK_SECRET, 300);
    return ok ? { ok: true, provider: 'stripe' } : { ok: false, status: 401, error: 'Invalid Stripe signature.' };
  }
  if (paystackSig) {
    const secret = env.PAYSTACK_WEBHOOK_SECRET || env.PAYSTACK_SECRET_KEY;
    const ok = verifyPaystackSignature(rawBody, paystackSig, secret);
    return ok ? { ok: true, provider: 'paystack' } : { ok: false, status: 401, error: 'Invalid Paystack signature.' };
  }
  if (insecureSandboxAllowed(env)) return { ok: true, provider: 'sandbox' };
  return { ok: false, status: 401, error: 'Webhook signature required.' };
}

// ── Secure ids + invite tokens ────────────────────────────────────────
export function secureId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}
export const MENTOR_INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export function hashInviteToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}
// Mint a fresh mentor invite: the raw token is returned ONCE to the
// admin issuing it; only its hash, expiry and use state are stored.
export function mintMentorInvite(now = Date.now()) {
  const token = crypto.randomBytes(32).toString('base64url');
  return {
    token,
    fields: {
      inviteTokenHash: hashInviteToken(token),
      inviteExpiresAt: new Date(now + MENTOR_INVITE_TTL_MS).toISOString(),
      inviteUsedAt: null,
    },
  };
}
// Verify a presented invite token against a recommendation record.
// The recommendation id alone never authorizes anything.
export function verifyMentorInvite(recommendation, presentedToken, now = Date.now()) {
  if (!recommendation || typeof presentedToken !== 'string' || !presentedToken.trim()) {
    return { ok: false, reason: 'missing' };
  }
  if (!recommendation.inviteTokenHash) return { ok: false, reason: 'legacy' };
  if (recommendation.inviteUsedAt) return { ok: false, reason: 'used' };
  const expires = Date.parse(recommendation.inviteExpiresAt || '');
  if (!Number.isFinite(expires) || now > expires) return { ok: false, reason: 'expired' };
  if (!timingSafeEqualStr(hashInviteToken(presentedToken.trim()), String(recommendation.inviteTokenHash))) {
    return { ok: false, reason: 'mismatch' };
  }
  return { ok: true };
}
export function stripInviteSecrets(record) {
  if (!record || typeof record !== 'object') return record;
  const { inviteTokenHash: _dropped, ...safe } = record;
  return safe;
}

// ── Short-lived private-file access tokens ────────────────────────────
// Replaces putting the 7-day session JWT in document URLs. A token is
// bound to one file name, one user and a 10-minute expiry, HMAC signed.
export const FILE_ACCESS_TTL_MS = 10 * 60 * 1000;
export function mintFileAccessToken(fileName, uid, secret, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ f: fileName, u: String(uid || ''), exp: now + FILE_ACCESS_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', String(secret || '')).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
export function verifyFileAccessToken(token, fileName, secret, now = Date.now()) {
  if (typeof token !== 'string' || !secret) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', String(secret)).update(payload).digest('base64url');
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.f !== fileName || !Number.isFinite(data.exp) || now > data.exp) return null;
    return data;
  } catch { return null; }
}

// Upload file-name classification. New uploads are private by default:
// doc-<uid>-... (vetting documents) and priv-<uid>-... (everything
// else, including homework and chat attachments). Only explicit public
// profile media keeps a public name (pub-...), and mentor intro media
// keeps its existing public-profile prefixes. Legacy names without a
// prefix stay readable only when a public profile field references
// them; the caller decides that from the records.
export function uploadOwnerUid(fileName) {
  const m = /^(?:doc|priv)-([^-]+)-/.exec(String(fileName || ''));
  return m ? m[1] : null;
}
export function isPrivateUploadName(fileName) {
  return /^(?:doc|priv)-/.test(String(fileName || ''));
}
export function isPublicUploadName(fileName) {
  return /^(?:pub-|mentorvideo-|mentorphoto-)/.test(String(fileName || ''));
}

// ── Public-record allowlists ──────────────────────────────────────────
// Denylists leak every new sensitive field by default. Public teacher
// payloads and user payloads are built from these lists only.
export const PUBLIC_TEACHER_FIELDS = [
  'id', 'uid', 'username', 'name', 'displayName',
  'subjects', 'curricula', 'gradeLevels', 'examBodies', 'languages',
  'cities', 'neighborhoods', 'location', 'country', 'timezone',
  'rate', 'rateUsd', 'rating', 'reviewsCount', 'completedSessionsCount', 'studentsTaught',
  'avatar', 'photoURL', 'photo', 'photoStandardMet',
  'videoUrl', 'videoStandardMet', 'videoMeetsStandard',
  'introVideoYoutubeUrl', 'introVideoUploadUrl', 'introVideoUploadDurationSeconds',
  'lessonModes', 'online', 'verified', 'status', 'tier', 'grade',
  'badges', 'certifications', 'trustShield', 'backgroundCheckVerified', 'backgroundVerified',
  'yearsExperience', 'experienceYears', 'experience', 'qualification', 'qualificationInstitution',
  'bio', 'availability', 'availabilityDeclared', 'recordingTool',
  'applicationStages', 'registrationComplete', 'applicationProgress', 'academyCompleted',
  'attendanceRate', 'leaderboardScore', 'onlinePresenceUrl', 'identityVerified',
  'stats', 'createdAt', 'coverImage', 'currency', 'curriculums', 'hourlyRate', 'headline', 'tagline', 'specialisms', 'teachingStyle',
];
export function pickAllowlisted(record, fields) {
  const out = {};
  if (!record || typeof record !== 'object') return out;
  for (const field of fields) {
    if (record[field] !== undefined) out[field] = record[field];
  }
  return out;
}
export const SAFE_USER_FIELDS = [
  'id', 'uid', 'email', 'displayName', 'name', 'role', 'roles', 'country', 'status',
  'avatar', 'photoURL', 'provider', 'username', 'phone', 'whatsapp',
  'learnerType', 'preferredCurrency', 'createdAt', 'updatedAt', 'referredBy',
];
export function sanitizeUserRecordAllowlist(user) {
  if (!user) return user;
  return pickAllowlisted(user, SAFE_USER_FIELDS);
}

// Demo mentors are never bookable, even if a demo record reaches the DB.
export function isDemoMentor(mentor) {
  if (!mentor) return false;
  if (mentor.demo === true || mentor.isDemo === true) return true;
  return /\(demo\)/i.test(`${mentor.firstName || ''} ${mentor.lastName || ''} ${mentor.name || ''}`);
}

// ── PII-safe log identifier ───────────────────────────────────────────
// Correlate log lines without writing emails, account numbers or
// names: a short stable hash prefix of the identifier.
export function logRef(value) {
  if (!value) return 'none';
  return `ref_${crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 10)}`;
}
