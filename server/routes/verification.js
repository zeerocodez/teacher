// ── Automated identity verification routes (Phase 1, Dojah) ────────────────
// Mounted at /api/verification in server/server.js.
//
//   GET  /api/verification/status     — feature state + the teacher's
//                                       current verification record; when a
//                                       check is pending it polls the
//                                       provider and persists the outcome.
//   POST /api/verification/nin        — Layer 1: NIN lookup.
//   POST /api/verification/nin-selfie — Layers 1+3: NIN + selfie face match.
//   POST /api/verification/liveness   — Layer 3: liveness on a selfie.
//
// Every POST requires the teacher's explicit consent (`consent: true` in
// the body — NDPA lawful basis, captured per check) and a Teacher-capable
// account; the record acted on is always the caller's own (req.user.uid).
//
// The feature is env-gated (DOJAH_APP_ID + DOJAH_SECRET_KEY). When off,
// GET returns { enabled: false } so the client hides the UI entirely, and
// POSTs return a clean 503 feature-off response. Production behaviour is
// unchanged until the keys are set.
//
// DATA DISCIPLINE: the raw NIN and selfie images received here are passed
// to the provider adapter and nowhere else — never stored, never logged,
// never echoed in a response or an error message.
import express from 'express';
import dotenv from 'dotenv';
import { rateLimit } from 'express-rate-limit';
import { db } from '../db.js';
import { createAuthenticateToken, capabilitiesFor } from '../lib/auth.js';
import {
  isVerificationEnabled,
  emptyVerification,
  applyCheckResult,
  verifyNin,
  verifyNinWithSelfie,
  checkLiveness,
  getVerification,
} from '../lib/verification/service.js';

dotenv.config();

// The router is built by a factory that receives server.js's resolved
// JWT_SECRET, so token verification here can never drift from the secret
// the rest of the app signs with (routes/payments.js duplicates the
// secret + its dev fallback instead; passing it in is exact by
// construction). server.js fails closed in production before this runs,
// so a falsy secret here is a programming error — throw, never guess one.
export function createVerificationRoutes(jwtSecret) {
  if (!jwtSecret) {
    throw new Error('createVerificationRoutes requires the resolved JWT_SECRET from server.js.');
  }
  const authenticateToken = createAuthenticateToken(jwtSecret);
  const router = express.Router();

// Same capability semantics as server.js requireRole: Admin passes role
// gates; everyone else needs one of the named capabilities.
function requireRole(roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Unauthorized." });
    if (req.user.role === 'Admin') return next();
    const caps = capabilitiesFor(req.user);
    if (!roles.some(r => caps.includes(r))) {
      return res.status(403).json({ error: "Access forbidden. Insufficient permissions." });
    }
    next();
  };
}

// Verification calls cost money per attempt — keep retries deliberate.
const verificationRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20,
  message: { error: "Too many verification attempts, please try again later." },
  standardHeaders: true, legacyHeaders: false,
});

const NIN_PATTERN = /^\d{11}$/;
// A downscaled selfie JPEG is well under 1 MB; 8M base64 chars (~6 MB) is
// a generous ceiling that still rejects payload abuse.
const MAX_IMAGE_BASE64_CHARS = 8_000_000;

function featureOff(res) {
  return res.status(503).json({
    enabled: false,
    error: "Identity verification is not available yet. Please use the document upload option for now.",
  });
}

function findOwnTeacher(req) {
  const uid = req.user?.uid;
  if (!uid) return null;
  return db.findOne('teachers', t => t.uid === uid || t.id === uid);
}

// Provider-side failures (402 balance, timeouts, outages) are NOT the
// teacher's failure: respond 503 with honest copy; the recorded check sits
// in its 'error' state so an admin can see the provider reason code.
function providerErrorResponse(res, verification, result) {
  const copy = result.reasonCode === 'PROVIDER_BALANCE' || result.reasonCode === 'PROVIDER_UNAUTHORIZED'
    ? "Identity verification is temporarily unavailable on our side. This is not a problem with your details — please try again later."
    : "The verification service could not be reached. Please check your connection and try again.";
  return res.status(503).json({ enabled: true, error: copy, code: result.reasonCode, verification });
}

// Input readers: each returns the value, or null after already responding.
function readNin(req, res) {
  const nin = typeof req.body?.nin === 'string' ? req.body.nin.trim() : '';
  if (!NIN_PATTERN.test(nin)) {
    res.status(400).json({ error: "Please enter a valid 11-digit National Identification Number (NIN)." });
    return null;
  }
  return nin;
}

function readImage(req, res, field) {
  const raw = typeof req.body?.[field] === 'string' ? req.body[field] : '';
  const base64 = raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  if (!base64 || base64.length > MAX_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) {
    res.status(400).json({ error: "Please provide a clear selfie photo to continue." });
    return null;
  }
  return base64;
}

// Shared POST pipeline: feature gate → consent gate → input validation →
// teacher lookup → provider call → persist → respond. The provider result
// (and therefore the persisted record) contains no raw identifiers.
async function runCheck(req, res, checkType, readInputs, callProvider) {
  if (!isVerificationEnabled()) return featureOff(res);
  if (req.body?.consent !== true) {
    return res.status(400).json({ error: "Your consent is required to run an identity check. Please read the consent notice and tick the box to continue." });
  }
  const inputs = readInputs(req, res);
  if (inputs === null) return;
  const teacher = findOwnTeacher(req);
  if (!teacher) return res.status(404).json({ error: "Teacher profile not found." });

  const result = await callProvider(teacher, inputs);
  const nowIso = new Date().toISOString();
  const verification = { ...applyCheckResult(teacher.verification, checkType, result, nowIso), consentAt: nowIso };
  await db.update('teachers', teacher.id || teacher.uid, { verification });
  if (result.outcome === 'error') return providerErrorResponse(res, verification, result);
  return res.json({ enabled: true, verification });
}

router.get('/status', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  if (!isVerificationEnabled()) return res.json({ enabled: false });
  const teacher = findOwnTeacher(req);
  if (!teacher) return res.status(404).json({ error: "Teacher profile not found." });
  let verification = (teacher.verification && typeof teacher.verification === 'object')
    ? teacher.verification
    : emptyVerification();

  // Polling refresh: if a check is still pending with the provider and
  // carries a reference id, ask the provider where it stands and persist
  // a settled outcome. Provider errors here are silent — the stored
  // pending state is returned as-is and a later refresh can retry.
  const checks = verification.checks || {};
  const pendingKey = ['ninSelfie', 'nin', 'liveness'].find(k => checks[k]?.status === 'pending' && checks[k]?.referenceId);
  if (pendingKey) {
    try {
      const result = await getVerification(checks[pendingKey].referenceId);
      if (result && result.outcome !== 'error' && result.outcome !== 'pending') {
        verification = applyCheckResult(verification, pendingKey, result, new Date().toISOString());
        await db.update('teachers', teacher.id || teacher.uid, { verification });
      }
    } catch {
      // Keep the stored state; polling is best-effort.
    }
  }
  return res.json({ enabled: true, verification });
});

router.post('/nin', authenticateToken, requireRole(['Teacher']), verificationRateLimiter, (req, res) =>
  runCheck(req, res, 'nin',
    (rq, rs) => { const nin = readNin(rq, rs); return nin === null ? null : { nin }; },
    (teacher, { nin }) => verifyNin(nin)));

router.post('/nin-selfie', authenticateToken, requireRole(['Teacher']), verificationRateLimiter, (req, res) =>
  runCheck(req, res, 'ninSelfie',
    (rq, rs) => {
      const nin = readNin(rq, rs);
      if (nin === null) return null;
      const selfieImage = readImage(rq, rs, 'selfieImage');
      if (selfieImage === null) return null;
      return { nin, selfieImage };
    },
    (teacher, { nin, selfieImage }) => {
      const parts = String(teacher.name || '').trim().split(/\s+/).filter(Boolean);
      return verifyNinWithSelfie({
        nin,
        selfieImage,
        firstName: parts[0],
        lastName: parts.length > 1 ? parts[parts.length - 1] : undefined,
      });
    }));

router.post('/liveness', authenticateToken, requireRole(['Teacher']), verificationRateLimiter, (req, res) =>
  runCheck(req, res, 'liveness',
    (rq, rs) => { const image = readImage(rq, rs, 'image'); return image === null ? null : { image }; },
    (teacher, { image }) => checkLiveness({ image })));

  return router;
}

export default createVerificationRoutes;
