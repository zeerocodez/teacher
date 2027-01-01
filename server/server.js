import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { db, seedDatabase, connectDb, getCollectionLoadState, refreshCollectionNow, getActiveBackend, didBackendFallback } from './db.js';
import { assertMoneyPathSafe, isMoneyGuardError, findWalletForUid, findOrCreateWalletForUid, MONEY_GUARD_SAFE_MESSAGE } from './lib/moneyGuard.js';
import { reconcileSessionEscrow } from './lib/escrowReconciliation.js';
import { insertNotificationOnce, dedupeKeyFor } from './lib/notificationDedupe.js';
import { buildDemoPurgeManifest, applyDemoPurge } from './lib/demoPurge.js';
import paymentRoutes, { processSuccessfulCharge } from './routes/payments.js';
import b2bRoutes from './routes/b2b.js';
import { createMentorshipRoutes } from './routes/mentorship.js';
import { handleUpload as handleBlobClientUpload } from '@vercel/blob/client';
import { mentorMediaTokenOptions } from './lib/mentorMediaUpload.js';
import { createVerificationRoutes } from './routes/verification.js';
import { sendTransactionalEmail, readSentEmails, sendAdminNotificationEmail } from './services/email.js';
import { generateArrivalPin, getTeacherRateMinor, timingSafeEqualStr, isPersistableUrl, assertPersistableUrls, parsePagination, paginate, withLock, claimIdempotencyKey, hashApiKey, escapeHtml, findDangerousKey, uploadMagicOk, lockMiddleware, SESSION_DURATION_MINUTES, slotDurationError, findSlotConflict, slotIntervalMs, validateProposedSlot } from './lib/security.js';
import { computeBookingPricing, bookingPriceStamp, parentIsInternational, normalizeRateUsdMinorInput, normalizeRateUsdMajorInput } from './lib/dualPricing.js';
import { getFxRates } from './lib/fxRates.js';
import { createAuthenticateToken, capabilitiesFor, hasCapability } from './lib/auth.js';
import {
  isAllowedOrigin, insecureSandboxAllowed, ownerAdminEmails, isOwnerAdminEmail,
  isAccountBlocked, ACCOUNT_NOT_ACTIVE_ERROR, makeRequireRole, makeRateLimiter,
  cleanString, isValidEmail, sendError, logRef,
  PUBLIC_TEACHER_FIELDS, pickAllowlisted, sanitizeUserRecordAllowlist,
  mintFileAccessToken, verifyFileAccessToken, uploadOwnerUid,
  isPrivateUploadName, isPublicUploadName,
} from './lib/httpGuards.js';
import { resolveUserRecord, resolveUserByIdentifier, canonicalUid } from './lib/userResolution.js';
import { resolveOwnTeacherRecord, canonicaliseRequestedUid } from './lib/teacherRecordResolution.js';
import { countVerifiedCompletedModules, isAcademyCertified, ACADEMY_TOTAL_MODULES, ACADEMY_MODULES, getAcademyModulesForClient, isAcademyActive, ACADEMY_INACTIVE_CODE, gradeAcademyQuiz, getAcademyModule, computeModuleStates, isModuleUnlocked, validatePracticalSubmission, getAcademyReadiness, getCompletedModuleIds, QUIZ_PASS_MIN_CORRECT, QUIZ_QUESTIONS_PER_MODULE } from './lib/academy.js';
import { matchTutorsForRequest } from './lib/matching.js';
import { generateCommBookDraft, findStalePlaceholders } from './lib/commbookDraft.js';
import { templateLessonDraft, communicationBookSummary } from '../src/utils/dngGaps.js';
import { isLessonDelivered, isLessonReportLocked, validateLessonReportInput, buildLessonReport, LESSON_REPORT_REQUIRED_FIELDS } from './lib/lessonReport.js';
import { maybeRunWeeklyDigests } from './lib/parentDigest.js';
import { maybeRunDocReminders, runDocReminders } from './lib/docReminders.js';
import { maybeRunParentActivation } from './lib/parentActivation.js';
import { runCommissionSweep } from './lib/commissionSweep.js';
import { createBankAccountClient, verifyAndBuildBankDetails, bankAccountView, getStoredBankDetails, payoutBankDetailsSnapshot, bankErrorResponse } from './lib/teacherBankAccount.js';
import { notifyWhatsApp } from './lib/whatsapp/notify.js';
import { maybeRunLessonReminders } from './lib/lessonReminders.js';
import { maybeRunClassLinkNudgeSweep, PLACEHOLDER_CLASS_LINK } from './lib/classLinkNudge.js';
import { honestTeacherRating, recomputeTeacherRating } from './lib/reviews.js';
import { maybeRunReviewNudge } from './lib/reviewNudge.js';
import { resolveMoneyPeriod, computeAdminMoney, buildTaggedPaymentsCsv, MONEY_TIMEZONE, MONEY_COLLECTIONS } from './lib/adminMoney.js';
import { paymentTag, paystackTagMetadata, newEvReference, transferReason } from './lib/paymentTags.js';
import { computeAdminReconciliation, createReconcilePaystackClient, RECONCILE_COLLECTIONS } from './lib/adminReconcile.js';
import { computeAdminPulse } from './lib/adminPulse.js';
import { teacherNoShowEligibility, computeNoShowSummary, NO_SHOW_STATUS, NO_SHOW_STRIKE_LIMIT } from './lib/noShow.js';
import { resolveStudentLevelSnapshot } from './lib/studentLevel.js';
import { recordEscrowCronRun, readEscrowCronRun, recordTopupSweepRun } from './lib/cronRuns.js';
import { sendTutorRequestAcknowledgement, sendTutorRequestDeclined } from './lib/tutorRequestEmail.js';
import { issueBookingInvoice } from './lib/bookingInvoice.js';
import { validateRecurrence, expandWeeklySeries, findAllSlotConflicts } from './lib/recurringSeries.js';
import { getBundleTier, discountedSessionCost } from '../src/utils/bundlePackages.js';
import {
  validateGroupClassInput, buildSingleGroupSlot, publicGroupClassView, teacherGroupClassView,
  groupClassStartMs, groupClassCutoffMs, activeSeatsFor, isActiveSeat,
  GROUP_MIN_LEAD_MS,
} from './lib/groupLessons.js';
import { buildLearnerPassport, buildPassportSummary, passportSummaryLine, renderPassportHtml } from './lib/progressPassport.js';
import {
  ACADEMY_ENROLLMENT_PRICE_MINOR, ACADEMY_PAYMENT_TYPE, ACADEMY_PAYMENT_COLLECTION,
  ACADEMY_PAYMENT_LEDGER_TYPE, ACADEMY_PAYMENT_RESUME_WINDOW_MS, paystackKeyLooksTest,
  teacherHasAcademyAccess, findTeacherWallet, walletAvailableMinor, findActiveAcademyPayment,
  findAcademyPaymentByReference, createAcademyPaymentRecord, grantAcademyEnrollment,
  releaseAcademyReservation,
} from './lib/academyPayment.js';
import { sendAnnouncement, resolveAnnouncementRecipients, ANNOUNCEMENT_AUDIENCES } from './lib/announcements.js';
import { sendAdminTeacherEmail, resolveTeacherSignupEmail } from './lib/adminTeacherContact.js';
import { planModerationRemoval } from './lib/adminModeration.js';
import { autosavePatch, applyFunnelEvent } from './lib/applicationAutosave.js';
import { planYearsExperienceBackfill, executeYearsExperienceBackfill } from './lib/yearsExperienceBackfill.js';
import { planVideoUrlBackfill, executeVideoUrlBackfill } from './lib/videoUrlBackfill.js';
import { runFirestoreToMongoMigration, createMongoTarget, buildMigrationDeps } from './lib/firestoreToMongoMigration.js';
import { isBlobStorageEnabled, isBlobUrl, blobFileNameFromUrl, storeDocumentBlob, fetchDocumentBlob } from './lib/blobStorage.js';
import { buildTeacherMeta, injectTeacherMeta, buildDirectoryMeta, buildMentorsMeta, buildDiasporaMeta, buildExamCohortMeta, injectPageMeta } from './lib/teacherMeta.js';
import { findTeacherByUsername, isUsernameTaken, nextPreviousUsernames, teacherHasAlias } from './lib/teacherUsernames.js';
import { lagosDateString, selectShowcaseTeachers, filterDirectoryTeachers, sortDirectoryTeachers, parseDirectoryPagination, toSlimTeacherRecord } from './lib/teacherDirectory.js';
import { getTeacherGrade } from '../src/utils/teacherGrade.js';
import { resolveIntroVideoUrl } from '../src/utils/avatar.js';
import { isRegistrationComplete, getApplicationProgress, applicationStageBooleans, validateYouTubeIntroUrl, validateIntroVideoUpload, sanitizeIntroVideoUploadDuration, sanitizeExamBodies, sanitizeSubjectQualifications, sanitizeInterviewAnswer, sanitizeTutorQuestionAnswers, sanitizeQualificationText } from '../src/utils/teacherApplication.js';
import { planUnfeatureAll, executeUnfeatureAll } from './lib/unfeatureTeachers.js';
import { isPubliclyListable, isOwnerTestTeacher, planRelistCohort, executeRelistCohort } from './lib/relistCohort.js';
import { planPayoutRecovery, executePayoutRecovery, createPayoutPaystackClient } from './lib/payoutRecovery.js';
import { planPayoutReconcile, executePayoutReconcile } from './lib/payoutReconcile.js';
import { validateUsername, normalizeUsername, USERNAME_ERRORS } from '../src/utils/teacherUsername.js';

import { SEED_TEACHERS } from '../src/data/seedTeachers.js';
import { MIN_BIO_CHARS, isBioValid, isBioWithinMax, bioTooLongMessage, isPlatformBioBoilerplate, bioBoilerplateMessage } from '../src/utils/bioRule.js';
import { decodeBioEntities } from '../src/utils/bioText.js';
import { normalizeYearsExperience, applicationYearsExperience, hasCanonicalYearsExperience } from '../src/utils/yearsExperience.js';
import { hasDeclaredAvailability } from '../src/utils/availability.js';
import { normalizeRequestCurriculum, sanitizeTeacherCurricula, cleanYearGroupLabel, curriculumLabel } from '../src/utils/curricula.js';
import { sanitizeGradeLevels } from '../src/utils/homeLevels.js';
import { ringForCountry, cleanWaitlistCountry, normalizeCountry } from '../src/utils/teacherCountries.js';
import { ALL_SUBJECTS } from '../src/utils/subjectCatalogue.js';
import { onlinePresenceUrl } from '../src/utils/socialLinks.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
let uploadsDir = path.join(process.cwd(), 'uploads');
if (process.env.VERCEL) {
  uploadsDir = path.join('/tmp', 'uploads');
}
try {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
} catch (e) {
  uploadsDir = path.join('/tmp', 'uploads');
  try {
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
  } catch (err) {
    // ignore in serverless
  }
}

const app = express();
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // script-src no longer allows 'unsafe-inline' (F-13): the built
      // app loads all JavaScript from external bundles ('self'), and
      // the ONE inline script in index.html is the SEO JSON-LD block —
      // data, not executable code — which is allow-listed by its exact
      // SHA-256 hash. If that JSON-LD block is edited, this hash must be
      // recomputed or the block will be blocked. style-src keeps
      // 'unsafe-inline' because React renders inline style attributes
      // throughout the UI; styles cannot execute script in modern
      // browsers, so the residual risk is cosmetic defacement only.
      scriptSrc: ["'self'", "'sha256-8p6zWyGPd7PGT7aPZltecYpj4p1FccNfNKPf1NvPBUk='"],
      styleSrc: ["'self'", "'unsafe-inline'", "https:"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      mediaSrc: ["'self'", "blob:", "https:"],
      frameSrc: ["'self'", "https://www.youtube.com", "https://player.vimeo.com"],
      connectSrc: ["'self'", "https:"],
      fontSrc: ["'self'", "data:", "https:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'self'"]
    }
  },
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));
// NOTE: /uploads is NOT mounted here. Uploaded identity documents must not
// be publicly fetchable (F-08), so the static mount lives further down,
// behind a guard that requires Admin/owner auth for document files while
// keeping public media (avatars, photos, videos) open. Search for
// "uploadsGuard" below.
const PORT = process.env.PORT || 3000;

// URL normalization: rewrite /auth/* to /api/auth/* if called without /api prefix
app.use((req, res, next) => {
  if (req.url.startsWith('/auth/')) {
    req.url = '/api' + req.url;
  }
  next();
});

let dbInitialized = false;
let dbInitPromise = null;

async function ensureDb() {
  if (dbInitialized) return;
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      await connectDb();
      await guaranteeInitialProfiles();
      dbInitialized = true;
    })();
  }
  await dbInitPromise;
}

// Database initialization middleware
app.use(async (req, res, next) => {
  try {
    await ensureDb();
    next();
  } catch (err) {
    console.error("Database initialization failed during request:", err);
    res.status(500).json({ error: "Database initialization failed." });
  }
});

// CORS: exact-host allowlist only (server/lib/httpGuards.js). A
// credentialed wildcard over every subdomain made any subdomain
// takeover or XSS a credentialed API client.
app.use(cors({
  origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
  credentials: true
}));

// Path normalization middleware for Vercel serverless rewrites.
// /teacher/ is exempt: it is a PAGE route (per-teacher SEO meta injection),
// not an API route, and must reach its handler with the original path.
if (process.env.VERCEL) {
  app.use((req, res, next) => {
    if (!req.url.startsWith('/api') && !req.url.startsWith('/uploads') && !req.url.startsWith('/teacher/') && req.url !== '/tutors' && !req.url.startsWith('/mentors') && req.url !== '/diaspora' && req.url !== '/exam-cohort') {
      req.url = '/api' + req.url;
    }
    next();
  });
}

// Configure express.json to capture rawBody for webhook signature verification and support file attachments up to 50mb
app.use(express.json({
  limit: '25mb',
  verify: (req, res, buf) => {
    req.rawBody = buf.toString();
  }
}));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
// Body-parser failures (oversize / malformed JSON) must answer JSON the
// client can show — Express's default HTML error page made uploads and
// submits look like silent failures ("not submitting", 21 Dec 2026).
app.use((err, req, res, next) => {
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ error: 'That file/request is too large. Please use a smaller or compressed file and try again.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request data. Please try again.' });
  }
  return next(err);
});

// Prototype-pollution / NoSQL-operator guard: no request body may carry
// __proto__/constructor/prototype or $-prefixed keys at any depth —
// bodies are merged into stored records and persisted to MongoDB.
app.use((req, res, next) => {
  if (req.body && typeof req.body === 'object') {
    const bad = findDangerousKey(req.body);
    if (bad) return res.status(400).json({ error: "Invalid request body." });
  }
  next();
});

// Input handling: values are stored RAW. React escapes output at render,
// and fields are validated per-route. (The previous global HTML-entity
// encoder corrupted stored data — e.g. O'Brien — without stopping XSS.)
function sanitizeText(str) { return str; }
function sanitizeObject(obj) { return obj; }

// Intro-video URLs written while the old global entity encoder was live
// are stored entity-encoded ("https:&#x2F;&#x2F;res.cloudinary.com&#x2F;…")
// — not a URL a browser can open, so the video can never play even though
// the underlying file is fine. decodeVideoUrl applies the same recursive
// entity repair as bios (decodeBioEntities, src/utils/bioText.js): on
// READ in sanitizePublicTeacher (and the admin / own-dashboard payloads)
// so every existing stored URL is served playable with no data migration,
// and on every WRITE path so a URL submitted with entities in it — e.g. a
// form prefilled from a corrupted record — is stored as the real URL.
// Clean URLs contain no entity sequences and pass through unchanged.
function decodeVideoUrl(value) {
  return typeof value === 'string' ? decodeBioEntities(value) : value;
}

// Teacher avatar helper to ensure authentic images or clean brand monogram fallback
const REJECTED_AVATAR_PATTERNS = [
  'unsplash.com',
  'images.unsplash.com',
  'ui-avatars.com',
  'placeholder',
  'avatar-default',
  'v1792159',
  'ekb2uxzepcz2cyl79d99',
  'gr8kdtbut0mm0oyr87uh',
  'ywftcvfkiypy6nwlzuyl',
  'uhh3vabvc08i1ukgefdz',
  's8x3upcakgfaksbhnv38',
  'fmyjjovymarmn7almbg5',
  'aaqlqy5vbyaaectrkwe5',
  'v33k30ec1dykr8fvstwc',
  'evn2aha8ohnhzl1yllih',
  'leuhhovqy481gj7gnq9n',
  't7osrcncmeweybsguwqz',
  'lbjqorktmrzghfwlfdpp',
  'yfk97qh8g7ekbaaif9od'
];

function getTeacherInitials(name = 'Tutor') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ED';
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getTeacherMonogram(name = 'Tutor') {
  const initials = getTeacherInitials(name);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
    <rect width="120" height="120" rx="60" fill="#1C2B22"/>
    <circle cx="60" cy="60" r="56" fill="none" stroke="#C85A32" stroke-width="2.5" opacity="0.4"/>
    <text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" fill="#FBF8F3" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-weight="700" font-size="42" letter-spacing="1">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function isRealTeacherAvatar(avatar) {
  if (!avatar || typeof avatar !== 'string') return false;
  const clean = avatar.trim().toLowerCase();
  if (!clean) return false;
  for (const pattern of REJECTED_AVATAR_PATTERNS) {
    if (clean.includes(pattern.toLowerCase())) return false;
  }
  return true;
}

function getTeacherAvatar(avatar, name = 'Tutor') {
  if (isRealTeacherAvatar(avatar)) {
    return avatar.trim();
  }
  return getTeacherMonogram(name);
}

const isProduction = !insecureSandboxAllowed();
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  if (isProduction) {
    console.error("FATAL SECURITY ERROR: JWT_SECRET environment variable is missing in production. Startup halted.");
    process.exit(1);
  } else {
    JWT_SECRET = 'eduvista_dev_fallback_key_strictly_non_production';
  }
}

// Auth rate limiting is scoped per ACCOUNT, not per IP alone.
// Nigerian mobile ISPs use carrier-grade NAT (CGNAT): thousands of real
// subscribers share one public IP, so an IP-only auth limit lets
// strangers lock each other out of login — one person's repeated failed
// attempts would burn every other user's budget from that IP (seen in
// production 2 Dec 2026). The per-account limiter below keys on
// IP + account email wherever the request carries an email; a separate
// generous per-IP backstop still blunts credential-stuffing floods.
//
// Extract the account key for an auth request. Never throws: a missing
// or malformed body falls back to the IP-only key, so these routes can
// never 500 because of the limiter.
const authAccountKey = (req) => {
  const ipKey = ipKeyGenerator(req.ip);
  try {
    const email = req.body && typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';
    return email ? `${ipKey}|${email}` : ipKey;
  } catch {
    return ipKey;
  }
};

// Per-account auth budget: 10 attempts per 15 minutes for one account
// from one IP, shared across login, register, forgot-password,
// reset-password and Google sign-in. A different account from the same
// IP has its own independent budget.
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: authAccountKey,
  message: { error: "Too many attempts for this account, please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Per-IP auth backstop: 300 auth attempts per 15 minutes across ALL
// accounts from one IP. Its only job is blunting credential-stuffing
// floods — reaching it through genuine use would take 30 accounts each
// exhausting their full per-account budget from the same IP, which no
// plausible crowd of real users behind one NAT does.
const authIpBackstopLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { error: "Too many authentication attempts from this IP, please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Every auth route gets both limiters, backstop first.
const authLimiters = [authIpBackstopLimiter, authRateLimiter];

const supportRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: "Too many support requests from this IP, please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const paymentRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: "Too many payment operations from this IP, please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const publicActionRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: "Too many actions from this IP, please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Global per-IP ceiling: a blunt DoS backstop, NOT an application
// throttle. The client polls notifications every 5s (180 requests per
// 15 min per tab) and chat messages every 3s while a chat is open
// (300 per 15 min), so one ordinary user with a couple of tabs and a
// chat open legitimately makes ~1,000 requests per 15 minutes. The old
// ceiling of 150 sat far below one user's normal load and locked real
// users out mid-session (production, 2 Dec 2026). 3,000 gives ~3x
// headroom over that worst case — plus room for a few users behind one
// home/office NAT — while still capping one IP at ~3.3 requests/second.
const globalRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3000,
  message: { error: "Too many overall requests from this IP, please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Uploads: 20 MB bodies to disk/Blob — a tight per-IP budget stops
// storage/CPU flooding by one authenticated account.
const uploadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30,
  keyGenerator: (req) => req.user?.uid || ipKeyGenerator(req.ip),
  message: { error: "Too many uploads, please try again after 15 minutes." },
  standardHeaders: true, legacyHeaders: false,
});
// AI-backed endpoints cost money per call — cap them per IP.
const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30,
  keyGenerator: (req) => req.user?.uid || ipKeyGenerator(req.ip),
  message: { error: "Too many AI requests, please try again after 15 minutes." },
  standardHeaders: true, legacyHeaders: false,
});
// Booking debits wallets and reserves teacher time; legitimate parents
// book a handful of times per quarter-hour at most.
const bookingRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 60,
  keyGenerator: (req) => req.user?.uid || ipKeyGenerator(req.ip),
  message: { error: "Too many booking attempts, please try again after 15 minutes." },
  standardHeaders: true, legacyHeaders: false,
});

app.use(globalRateLimiter);

app.use('/api/payments', paymentRoutes);
app.use('/api/b2b/schools', b2bRoutes);
app.use('/api/verification', createVerificationRoutes(JWT_SECRET));

const pbkdf2Promise = (password, salt, iterations, keylen, digest) => {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, iterations, keylen, digest, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey.toString('hex'));
    });
  });
};

// Helper to hash password with PBKDF2 asynchronously (600,000 iterations for SHA-512)
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await pbkdf2Promise(password, salt, 600000, 64, 'sha512');
  return { salt, hash };
}

async function verifyPassword(password, salt, storedHash) {
  const hash = await pbkdf2Promise(password, salt, 600000, 64, 'sha512');
  return timingSafeEqualStr(hash, String(storedHash || ''));
}

// Generate default credentials for seeded accounts asynchronously
let defaultCreds = null;

async function initDefaultCreds() {
  if (!defaultCreds) {
    defaultCreds = await hashPassword("password123");
  }
}

// Admin is an explicit stored role, never an email match. Boot no
// longer promotes records whose email is on the owner list: public
// registration is unverified, so an attacker who registered an owner
// address first would have been promoted on the next cold start. The
// owner list (OWNER_ADMIN_EMAILS env, legacy defaults in
// lib/httpGuards.js) now has two uses only: registration with a listed
// email is refused, and a first Google sign-in with a VERIFIED listed
// email may create the Admin account. Existing Admin records keep
// their stored role untouched.
const OWNER_ADMIN_EMAILS = ownerAdminEmails();
async function enforceOwnerAdminRoles() {
  // Deliberately a no-op. Kept exported for callers/tests that pin the
  // boot path; promotion by email match was the vulnerability.
  return { promoted: 0 };
}

// Initialize Database & Seed Guarantees
async function guaranteeInitialProfiles() {

  // In production, never seed accounts with default/insecure passwords
  if (process.env.ALLOW_DEV_SEEDS !== 'true' || !insecureSandboxAllowed()) {
    if (process.env.ADMIN_BOOTSTRAP_EMAIL && process.env.ADMIN_BOOTSTRAP_PASSWORD) {
      const bEmail = process.env.ADMIN_BOOTSTRAP_EMAIL.toLowerCase().trim();
      const existing = db.findOne('users', u => (u.email || '').toLowerCase() === bEmail);
      if (!existing) {
        const { salt, hash } = await hashPassword(process.env.ADMIN_BOOTSTRAP_PASSWORD);
        await db.insert('users', {
          uid: process.env.ADMIN_BOOTSTRAP_UID || `admin_${Date.now()}`,
          email: bEmail,
          displayName: process.env.ADMIN_BOOTSTRAP_NAME || "System Admin",
          role: "Admin",
          country: "Nigeria",
          status: "active",
          salt,
          passwordHash: hash
        });
        console.log(`Securely bootstrapped production administrator: ${bEmail}`);
      }
    }
    return;
  }

  await initDefaultCreds();
  // Guarantee Admin User and Teacher Usernames for Testing
  const adminUser = db.findOne('users', u => u.role === 'Admin');
  if (!adminUser) {
    await db.insert('users', {
      uid: "admin_1",
      email: "admin@eduvista.com",
      displayName: "System Admin",
      role: "Admin",
      country: "Nigeria",
      status: "active",
      salt: defaultCreds.salt,
      passwordHash: defaultCreds.hash
    });
    console.log("Guaranteed admin@eduvista.com admin profile.");
  }

  const zeerocodesAdmin = db.findOne('users', u => u.email.toLowerCase() === 'zeerocodes@gmail.com');
  if (!zeerocodesAdmin) {
    await db.insert('users', {
      uid: "admin_zeerocodes",
      email: "zeerocodes@gmail.com",
      displayName: "Zeerocodes Super Admin",
      role: "Admin",
      country: "Nigeria",
      status: "active",
      salt: defaultCreds.salt,
      passwordHash: defaultCreds.hash
    });
    console.log("Guaranteed zeerocodes@gmail.com admin profile.");
  }

  const edetAdmin = db.findOne('users', u => (u.email || '').toLowerCase() === 'edeteffiong20002@gmail.com');
  if (!edetAdmin) {
    await db.insert('users', {
      uid: "OISrPhi4zDTxhhvkMUSNBzO5bl02",
      email: "edeteffiong20002@gmail.com",
      displayName: "Effiong Edet",
      role: "Admin",
      country: "Nigeria",
      status: "active",
      salt: defaultCreds.salt,
      passwordHash: defaultCreds.hash
    });
    console.log("Guaranteed edeteffiong20002@gmail.com admin profile.");
  }

  // DEMO/TEST SEED GUARANTEES REMOVED (5 Dec 2026, Emmanuel: "Delete
  // them" / "Remove all demo data"). The blocks that re-created
  // teacher_1 ("Mr. Adebayo Okafor"), parent_1 ("Ngozi Adeleke"),
  // student_1 ("Tunde Okafor"), teacher_test_pay and teacher_fresh on
  // every boot behind ALLOW_DEV_SEEDS are gone, so once those accounts
  // are deleted they can NEVER be resurrected by a boot. The demo
  // teacher's SEO-username guarantee and his seeded ₦85,000 wallet
  // guarantee are removed with them. the ADMIN_BOOTSTRAP path above is untouched, as are the admin
  // guarantees. The orphaned sessions/assignments footprint is
  // inventoried and removed by the audited purge tool
  // (server/lib/demoPurge.js).

  // Guarantee SEO usernames for seeded teachers
  const teacher_2 = db.findOne('teachers', t => t.uid === 'teacher_2');
  if (teacher_2 && (!teacher_2.username || teacher_2.username !== 'kofi' || teacher_2.status !== 'verified')) {
    await db.update('teachers', teacher_2.id, { username: "kofi", status: "verified" });
  }
  const teacher_3 = db.findOne('teachers', t => t.uid === 'teacher_3');
  if (teacher_3 && (!teacher_3.username || teacher_3.username !== 'chioma' || teacher_3.status !== 'verified')) {
    await db.update('teachers', teacher_3.id, { username: "chioma", status: "verified" });
  }
  const teacher_4 = db.findOne('teachers', t => t.uid === 'teacher_4');
  if (teacher_4 && (!teacher_4.username || teacher_4.username !== 'aminata' || teacher_4.status !== 'verified')) {
    await db.update('teachers', teacher_4.id, { username: "aminata", status: "verified" });
  }
  const teacher_5 = db.findOne('teachers', t => t.uid === 'teacher_5');
  if (teacher_5 && (!teacher_5.username || teacher_5.username !== 'fatima' || teacher_5.status !== 'verified')) {
    await db.update('teachers', teacher_5.id, { username: "fatima", status: "verified" });
  }

  // Guarantee Adenike profile portrait and availability
  const adenikeTeacher = db.findOne('teachers', t => t.username === 'adenike');
  if (adenikeTeacher) {
    const updates = {};
    if (!adenikeTeacher.avatar || adenikeTeacher.avatar.includes('ui-avatars')) {
      updates.avatar = "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?q=80&w=600&auto=format&fit=crop";
    }
    if (!adenikeTeacher.availability || Object.keys(adenikeTeacher.availability).length === 0) {
      updates.availability = {
        Tomorrow: ["3:00 PM", "4:00 PM", "5:00 PM"],
        Wednesday: ["2:00 PM", "3:00 PM", "4:00 PM"],
        Thursday: ["10:00 AM", "11:00 AM", "2:00 PM"],
        Friday: ["1:00 PM", "2:00 PM", "4:00 PM"]
      };
    }
    if (Object.keys(updates).length > 0) {
      await db.update('teachers', adenikeTeacher.id, updates);
      console.log("Guaranteed Adenike portrait avatar and availability slots.");
    }
  }

  // Guarantee wallet for admin_1 (the teacher_1 wallet guarantee was
  // removed with the demo seed guarantees above, 5 Dec 2026).
  let adminWallet = db.findOne('wallets', w => w.uid === 'admin_1');
  if (!adminWallet) {
    await db.insert('wallets', {
      uid: 'admin_1',
      balance: 15000000, // ₦150,000 in minor units
      escrow: 0
    });
    console.log("Guaranteed admin_1 wallet.");
  }
}


// Helper to create notifications
async function createNotification(userId, type, title, body) {
  try {
    return await db.insert('notifications', {
      userId,
      type,
      title,
      body,
      read: false
    });
  } catch (err) {
    console.error("Failed to create notification:", err);
    return null;
  }
}

// Admin is a server-assigned role stored on the user record — never an email.
const authenticateToken = createAuthenticateToken(JWT_SECRET);

// Reject temporary blob:/data: document URLs on any write — they die outside
// the uploader's browser and previously made admin vetting impossible.
app.use((req, res, next) => {
  if (['POST', 'PATCH', 'PUT'].includes(req.method) && req.body && typeof req.body === 'object') {
    const bad = assertPersistableUrls(req.body, ['govIdUrl', 'degreeUrl', 'cvUrl', 'videoUrl']);
    if (bad) return res.status(400).json({ error: `${bad} must be an uploaded file URL. Temporary browser (blob:) or inline (data:) files cannot be saved — please upload the file and wait for the upload to finish.` });
  }
  next();
});

// Shared role guard (server/lib/httpGuards.js): capability check, not
// primary-role check, plus blocked-account refusal on every route.
const requireRole = makeRequireRole(capabilitiesFor);

// Session tokens carry the record tokenVersion (tv) so password reset
// and suspension can revoke every earlier token (see lib/auth.js).
function signSessionToken(record, extra = {}) {
  return jwt.sign({
    uid: record.uid, role: record.role,
    roles: extra.roles || capabilitiesFor(record),
    email: record.email, tv: Number(record.tokenVersion || 0),
  }, JWT_SECRET, { expiresIn: '7d' });
}

app.use('/api/mentorship', createMentorshipRoutes({ authenticateToken, requireRole,
  // Direct-to-Blob client-token minting for public mentor media
  // (intro video / profile photo). See lib/mentorMediaUpload.js.
  handleMentorMediaUpload: isBlobStorageEnabled() ? async (req) => handleBlobClientUpload({
    body: req.body,
    request: req,
    onBeforeGenerateToken: async (pathname, clientPayload) => mentorMediaTokenOptions(pathname, clientPayload),
    onUploadCompleted: async () => {},
  }) : null,
  storeMentorCv: async ({ fileData, fileName, fileType }) => {
  const ALLOWED = { '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  const rawName = typeof fileName === 'string' && fileName ? fileName : 'cv.pdf';
  const ext = ('.' + (rawName.split('.').pop() || '')).toLowerCase();
  if (!ALLOWED[ext]) return { error: 'Upload your C.V. as PDF or DOC/DOCX.' };
  if (fileType && fileType !== ALLOWED[ext] && fileType !== 'application/octet-stream') return { error: 'File type does not match its extension.' };
  if (!fileData || typeof fileData !== 'string') return { error: 'No file data provided.' };
  const base64Clean = String(fileData).replace(/^data:[^;]+;base64,/, '');
  if (base64Clean.length > Math.ceil(5 * 1024 * 1024 * 4 / 3) + 1024) return { error: 'C.V. exceeds the 5MB limit.' };
  const buffer = Buffer.from(base64Clean, 'base64');
  if (!buffer.length) return { error: 'File is empty.' };
  if (buffer.length > 5 * 1024 * 1024) return { error: 'C.V. exceeds the 5MB limit.' };
  if (!uploadMagicOk(ext, buffer)) return { error: 'File contents do not match its type. Upload rejected.' };
  const cleanBaseName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const safeName = `doc-mentorcv-${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${cleanBaseName}`;
  if (isBlobStorageEnabled()) {
    try {
      const blobUrl = await storeDocumentBlob(safeName, buffer, ALLOWED[ext]);
      return { success: true, url: blobUrl, fileName: rawName, fileSize: buffer.length };
    } catch (e) { console.error('Mentor CV blob store failed; local fallback:', e); }
  }
  fs.writeFileSync(path.join(uploadsDir, safeName), buffer);
  return { success: true, url: `/uploads/${safeName}`, fileName: rawName, fileSize: buffer.length };
} }));

// Academy launch gate (Emmanuel, 1 Dec 2026): the Academy is not yet
// active. While ACADEMY_ACTIVE is not exactly "true", every Academy
// MUTATION refuses here — before any handler runs — so no enrollment is
// written, no academy_progress record is created or advanced, and no
// certification can be earned. The enroll handler's mock subscription
// charge therefore never runs while gated either. Admin requests bypass
// the gate so Emmanuel can test the full flow pre-launch. Read paths
// (status, module list, forum list) are deliberately NOT gated: they
// power the honest pre-launch preview.
function academyLaunchGate(req, res, next) {
  if (isAcademyActive() || req.user?.role === 'Admin') return next();
  return res.status(403).json({ error: "The Academy is not yet active.", code: ACADEMY_INACTIVE_CODE });
}

// --- Academy progress helpers (curriculum integration, Part 1) -----------
// One academy_progress record per (teacher, module) carries the module's
// evidence: lessonsViewed, quizPassed/quizAttempts, and the practical
// (practicalStatus + practicalSubmission + marking fields). A record's
// status flips to 'Completed' ONLY when quiz AND practical have both
// passed (completeAcademyModuleIfReady) — that invariant is what makes
// lib/academy.js's status-based certification count honest.
async function getOrCreateAcademyProgress(userId, moduleId) {
  const existing = db.findOne('academy_progress', p => p.userId === userId && Number(p.moduleId) === Number(moduleId));
  if (existing) return existing;
  await db.insert('academy_progress', {
    userId,
    moduleId: Number(moduleId),
    status: 'In Progress',
    lessonsViewed: [],
    quizPassed: false,
    quizAttempts: 0,
    quizBestScore: 0,
    quizPassedAt: null,
    practicalStatus: 'not-submitted',
    practicalSubmission: null,
    practicalFeedback: null,
    practicalAttempts: 0,
    practicalMarkedAt: null,
    practicalMarkedBy: null,
    score: 0,
    startedAt: new Date().toISOString(),
    completedAt: null
  });
  return db.findOne('academy_progress', p => p.userId === userId && Number(p.moduleId) === Number(moduleId));
}

// Flip a progress record to 'Completed' when both evidences hold.
// Returns true when this call completed the module.
async function completeAcademyModuleIfReady(record) {
  if (!record || record.status === 'Completed') return false;
  if (record.quizPassed === true && record.practicalStatus === 'passed') {
    await db.update('academy_progress', record.id, {
      status: 'Completed',
      score: 100,
      completedAt: new Date().toISOString()
    });
    return true;
  }
  return false;
}

// Recompute a teacher's Academy flags/badges from the server's own
// verified progress records (never from client claims) after any event
// that can change completion: a quiz pass, a practical submission, or an
// admin marking decision. Fires the certification notification exactly
// once — on the transition into certified.
async function syncTeacherAcademyState(teacher) {
  const allProgress = db.find('academy_progress', p => p.userId === (teacher.uid || teacher.id));
  const modulesCompletedCount = countVerifiedCompletedModules(allProgress);
  const isAllCompleted = isAcademyCertified(allProgress);

  let badges = [...(teacher.badges || [])];
  if (isAllCompleted) {
    if (!badges.includes('badge-ai-cert')) badges.push('badge-ai-cert');
    if (!badges.includes('badge-academy-grad')) badges.push('badge-academy-grad');
  }

  await db.update('teachers', teacher.id, {
    badges,
    academyCompleted: isAllCompleted,
    academyScore: isAllCompleted ? 100 : Math.round((modulesCompletedCount / ACADEMY_TOTAL_MODULES) * 100),
    academyCompletedAt: isAllCompleted ? (teacher.academyCompletedAt || new Date().toISOString()) : null
  });

  if (isAllCompleted && !teacher.academyCompleted) {
    await createNotification(
      teacher.uid || teacher.id,
      'academy_completed',
      '🎓 EduVistar Academy Certified!',
      `Congratulations! You have completed all ${ACADEMY_TOTAL_MODULES} modules of the EduVistar Academy — every quiz passed and every practical marked against its rubric.`
    );
  }
  return { modulesCompletedCount, isAllCompleted };
}

function requireOwnerOrAdmin(req, res, next) {
  const requestedUid = req.params.uid || req.body.uid || req.query.uid || req.body.parentId || req.body.userId;
  if (!requestedUid) {
    return res.status(400).json({ error: "User identity parameter is required." });
  }
  if (req.user.role === 'Admin') return next();
  // Identity variants: the client may present a Firebase uid while
  // the record/token carry a server-generated canonical uid (Joy
  // Akhaze submit lock, 29 Dec 2026). Deny only when the presented
  // uid provably belongs to another user; otherwise canonicalise
  // every uid-shaped field so downstream lookups hit the record.
  const verdict = canonicaliseRequestedUid(db, req.user, requestedUid, resolveUserRecord);
  if (!verdict.ok) {
    return res.status(403).json({ error: "Access forbidden. Resource ownership mismatch." });
  }
  if (verdict.uid !== requestedUid) {
    if (req.params.uid === requestedUid) req.params.uid = verdict.uid;
    if (req.body && req.body.uid === requestedUid) req.body.uid = verdict.uid;
    if (req.body && req.body.parentId === requestedUid) req.body.parentId = verdict.uid;
    if (req.body && req.body.userId === requestedUid) req.body.userId = verdict.uid;
    if (req.query.uid === requestedUid) req.query.uid = verdict.uid;
  }
  next();
}

function sanitizeUserRecord(u) {
  // Allowlist, not denylist: a new sensitive field on the user record
  // must never reach a client by default.
  return sanitizeUserRecordAllowlist(u);
}

// --- 1. AUTH & USER ENDPOINTS ---

// ── Auth lookup-integrity guard ───────────────────────────────────────
// The auth endpoints below conclude "this account does not exist" from
// a db.findOne miss against this instance's `users` cache. A users
// collection whose Firestore load FAILED serves an empty cache, in
// which EVERY account looks absent — the 2 Dec 12:47 incident: Google
// sign-in for an existing parent (solutionboxx1@gmail.com) was offered
// the new-user "Complete Registration" flow, and completing it would
// have inserted a DUPLICATE record for the same email. This is the
// same blind-cache seam the payment reconcile endpoint guards against
// (see POST /api/admin/payments/reconcile), using the same db.js
// load-state machinery (getCollectionLoadState / refreshCollectionNow):
// a miss is only trusted when the users cache is in the 'ok' load
// state. On a miss from an unhealthy cache, force ONE reload and
// re-run the lookup; if the cache is still unreadable and the lookup
// still misses, the caller refuses with a 503 retry message instead of
// concluding the account is absent (no exists:false, no "account not
// found", no duplicate-creating insert). When the cache is healthy the
// guard is a no-op and every response is exactly as before.
const ACCOUNT_VERIFY_RETRY_ERROR = "We couldn't verify your account just now. Please try again in a moment.";

async function guardedUsersLookup(lookupFn) {
  const record = lookupFn();
  if (record) return { record, trusted: true };
  if (getCollectionLoadState()['users']?.status === 'ok') return { record: null, trusted: true };
  await refreshCollectionNow('users');
  const afterReload = lookupFn();
  if (afterReload) return { record: afterReload, trusted: true };
  return { record: null, trusted: getCollectionLoadState()['users']?.status === 'ok' };
}

// ── Deterministic email resolution for the credential paths ──────────
// POST /api/auth/login and POST /api/auth/forgot-password resolve an
// account by EMAIL, and an email is not unique in the users collection:
// the 1–3 Dec support@eduvistar.com incident had TWO records carrying
// one email (the real teacher "manny" and a disposable test record).
// A bare db.findOne returns whichever of them this instance's cache
// happens to order first, so different instances resolved the same
// login to different accounts — and a cache that still held the test
// record after it was deleted in the store kept resurrecting it.
// guardedUserByEmail therefore resolves an email to THE canonical
// record, under the same trust rule as guardedUsersLookup (a miss is
// only trusted from an 'ok' load state; an unreadable collection
// yields trusted:false and the caller answers 503, never a conclusion
// the cache cannot support), plus one extra step for duplicates:
//
//   When more than one record matches, ONE forced reload re-reads the
//   persisted store first — a record deleted there stays deleted and
//   is never picked from a stale cache — and the pick from the
//   surviving set follows this fixed order (the same set always
//   produces the same pick, on every instance):
//     1. A record WITH a password credential (passwordHash + salt)
//        outranks one without — only it can ever complete a password
//        login or a password reset, so a Google-only duplicate must
//        not shadow it on these paths.
//     2. For teacher records, one whose linked teacher profile is
//        approved (isApprovedTeacher) outranks one that is not —
//        the live account outranks a pending/disposable duplicate.
//     3. The earliest createdAt outranks a later one — the original
//        registration outranks a duplicate created after it.
//     4. The lowest uid breaks any remaining tie (total order).
//   If the reload leaves the collection unreadable, the resolution is
//   untrusted rather than a guess among possibly-phantom records.
function pickCanonicalUserRecord(matches) {
  const credentialRank = (u) => (u.passwordHash && u.salt) ? 0 : 1;
  const approvedRank = (u) => {
    if (!u || u.role !== 'Teacher') return 1;
    const teacher = db.findOne('teachers', t => t.uid === u.uid || (u.id && t.id === u.id));
    return isApprovedTeacher(teacher) ? 0 : 1;
  };
  const createdKey = (u) => (typeof u.createdAt === 'string' && u.createdAt) ? u.createdAt : '9999';
  const uidKey = (u) => String(u.uid || u.id || '');
  return [...matches].sort((a, b) =>
    (credentialRank(a) - credentialRank(b)) ||
    (approvedRank(a) - approvedRank(b)) ||
    (createdKey(a) < createdKey(b) ? -1 : createdKey(a) > createdKey(b) ? 1 : 0) ||
    (uidKey(a) < uidKey(b) ? -1 : uidKey(a) > uidKey(b) ? 1 : 0)
  )[0];
}

async function guardedUserByEmail(email) {
  const needle = String(email || '').trim().toLowerCase();
  const collect = () => db.find('users', u => String(u.email || '').toLowerCase() === needle);
  const loadOk = () => getCollectionLoadState()['users']?.status === 'ok';

  let matches = collect();
  if (matches.length === 0) {
    if (loadOk()) return { record: null, trusted: true };
    await refreshCollectionNow('users');
    matches = collect();
    if (matches.length === 0) return { record: null, trusted: loadOk() };
  }
  if (matches.length === 1) return { record: matches[0], trusted: true };

  // Duplicate emails: reload once so the pick reflects persisted
  // state, then pick deterministically from the surviving set.
  await refreshCollectionNow('users');
  const fresh = collect();
  if (fresh.length === 0) return { record: null, trusted: loadOk() };
  if (!loadOk()) return { record: null, trusted: false };
  return { record: pickCanonicalUserRecord(fresh), trusted: true };
}

// Register a new user (Parent or Teacher)
app.post('/api/auth/register', ...authLimiters, async (req, res) => {
  try {
    const { email, displayName, role, country, password, username: requestedUsername, referredBy, uid: clientUid, eliteCertificate, avatar, photoURL, learnerType } = req.body;
    if (!email || !displayName || !role) {
      return res.status(400).json({ error: "Email, display name, and role are required." });
    }
    // Type/shape validation: object-typed fields ({"$ne":...} and friends)
    // must die here, not as a 500 or a stored record. Length caps keep
    // PBKDF2 and the store safe from megabyte "passwords"/names.
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      || typeof displayName !== 'string' || displayName.trim().length < 2 || displayName.length > 120
      || (password !== undefined && password !== '' && (typeof password !== 'string' || password.length > 256))) {
      return res.status(400).json({ error: "Please provide a valid email, your name, and a password of at most 256 characters." });
    }

    const sanitizedEmail = sanitizeText(email);
    const sanitizedDisplayName = sanitizeText(displayName);
    const sanitizedCountry = country ? sanitizeText(country) : "Nigeria";

    // Teacher registration is open to teachers in EVERY country
    // (Emmanuel, 5 Dec 2026 — non-Nigerian onboarding opened): the
    // 3 Dec teacher-rings waitlist gate that refused a non-Nigerian
    // Teacher here was removed once document verification was retired
    // and the application itself became country-neutral. The country
    // is stored on the record as supplied; payout availability by
    // country is disclosed in onboarding, never enforced here.

    // Owner-admin emails can never be registered publicly: registration
    // does not verify email ownership, and a squatted owner address
    // must never become an account. The answer matches the duplicate
    // answer so the response does not confirm the address is special.
    if (isOwnerAdminEmail(sanitizedEmail)) {
      return res.status(400).json({ error: "We could not create an account with that email. Please sign in, reset your password, or contact EduVistar support." });
    }

    // Duplicate check — guarded (see guardedUsersLookup): a miss from
    // a blind users cache must not green-light inserting a second
    // record for an email that already has an account.
    const { record: existingUser, trusted: usersCacheTrusted } = await guardedUsersLookup(
      () => db.findOne('users', u => u.email.toLowerCase() === sanitizedEmail.toLowerCase())
    );
    if (existingUser) {
      return res.status(400).json({ error: "We could not create an account with that email. Please sign in, reset your password, or contact EduVistar support." });
    }
    if (!usersCacheTrusted) {
      return res.status(503).json({ error: ACCOUNT_VERIFY_RETRY_ERROR });
    }

    // A client-supplied uid is honoured ONLY when it is proven by a
    // verified Firebase ID token for that same uid (F-11): both real
    // registration flows send the token. Otherwise the server generates
    // the uid — an unverified client-chosen uid would let an attacker
    // squat on someone else's Firebase uid.
    let uid = `user_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    let uidProvenByFirebase = false;
    if (clientUid) {
      const authHeader = req.headers['authorization'];
      const idToken = authHeader && authHeader.split(' ')[1];
      if (idToken && getApps().length > 0) {
        try {
          const decoded = await getAuth().verifyIdToken(idToken);
          // The proven uid must belong to the SAME verified email being
          // registered — otherwise a token for one account could squat
          // another address (or claim a passwordless account for it).
          if (decoded.uid === clientUid && decoded.email_verified === true
            && String(decoded.email || '').trim().toLowerCase() === sanitizedEmail.trim().toLowerCase()) {
            uid = clientUid;
            uidProvenByFirebase = true;
          }
        } catch { /* unverified uid — keep the server-generated one */ }
      }
    }
    // Password policy (F-11 remainder): a local account must set a real
    // password. Passwordless local accounts are exactly what the F-01
    // login bypass exploited, and their owners could never sign in
    // again. The single exception is a registration whose uid was just
    // proven by a verified Firebase ID token above — that account's
    // credential lives in Firebase (the Google sign-up completion flow).
    if (!uidProvenByFirebase && (typeof password !== 'string' || password.length < 8)) {
      return res.status(400).json({ error: "A password of at least 8 characters is required to create an account." });
    }
    if (uidProvenByFirebase && password !== undefined && password !== '' && (typeof password !== 'string' || password.length < 8)) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }
    let salt = "";
    let hash = "";

    if (password) {
      const pwDetails = await hashPassword(password);
      salt = pwDetails.salt;
      hash = pwDetails.hash;
    }

    // Role is exactly what was requested (Teacher/Parent). Admin can only be
    // assigned server-side by an existing admin / the env bootstrap.
    let finalRole = role === 'Teacher' || role === 'Parent' ? role : 'Parent';

    const userAvatar = avatar || photoURL || null;

    // Registration must not split (Emmanuel, 4 Dec 2026): EVERY check
    // that can refuse a Teacher registration runs HERE, before the first
    // record is written. The old order wrote the user account first and
    // validated the teacher fields afterwards, so a refusal (a blob:
    // document URL, no social profile, an invalid or taken username)
    // stranded a half-registration — and in the support@ incident the
    // surviving half was a teacher record whose owner could not sign in.
    // The mutation phase below is additionally wrapped so a failure
    // mid-write rolls back what it created: a registration either
    // completes fully, or leaves nothing behind.
    let teacherReg = null;
    if (finalRole === 'Teacher') {
      const badField = assertPersistableUrls(req.body, ['govIdUrl', 'cvUrl', 'videoUrl', 'degreeUrl', 'avatar']);
      if (badField) {
        return res.status(400).json({ error: `${badField} must be an uploaded file URL. Temporary browser (blob:) or inline (data:) files cannot be saved — please upload the file and wait for the upload to finish.` });
      }
      const mergedSocial = { ...(req.body.socialLinks || {}), ...(req.body.linkedin ? { linkedin: req.body.linkedin } : {}) };
      const hasSocial = Object.values(mergedSocial).some(v => typeof v === 'string' && v.trim());
      if (!hasSocial) {
        return res.status(400).json({ error: "At least one active social or professional profile is required (LinkedIn, Instagram, X, Facebook, TikTok or YouTube)." });
      }

      let finalUsername;
      if (requestedUsername) {
        // The shared share-kit rules (src/utils/teacherUsername.js) are
        // the gate for EVERY way a teacher record gets its username —
        // registration included, not just renames via /teachers/profile:
        // strict shape (3–30 chars, letter start, single hyphens, never
        // an email address, never a reserved platform word) and
        // uniqueness across current usernames AND reserved aliases, so
        // the name a teacher signs up with is their canonical public
        // link from day one and can never squat on a link already in
        // circulation.
        const verdict = validateUsername(requestedUsername);
        if (!verdict.ok) {
          return res.status(400).json({ error: verdict.error });
        }
        if (isUsernameTaken(db.find('teachers'), verdict.username)) {
          return res.status(400).json({ error: "This username is taken. Please choose a unique username." });
        }
        finalUsername = verdict.username;
      } else {
        return res.status(400).json({ error: "Public username is required for teachers." });
      }
      // Years of experience is compulsory for teachers (Emmanuel,
      // 4 Dec 2026): the sign-up wizard collects it, and a teacher
      // registration without a sane value is refused HERE — before
      // anything is written — instead of leaving another record for
      // the backfill tool to chase.
      const regYears = normalizeYearsExperience(req.body.yearsExperience);
      if (regYears === null) {
        return res.status(400).json({ error: "Years of experience is required for teachers — please enter how many years you have been teaching." });
      }
      teacherReg = { mergedSocial, finalUsername, yearsExperience: regYears };
    }

    // The "For Myself" fork value for a Parent account, computed in the
    // Parent block below and carried into the welcome email so a
    // self-learner is addressed as a learner, not as a child's parent.
    let parentLearnerType = 'child';

    // Mutation phase — every insert a registration makes, tracked so the
    // catch at the end of the phase can roll them all back on failure.
    // (Block bodies below keep their original indentation inside the try.)
    let newUser;
    const createdRecords = [];
    try {
      newUser = await db.insert('users', {
        uid,
        email: sanitizedEmail,
        displayName: sanitizedDisplayName,
        role: finalRole,
        roles: capabilitiesFor({ role: finalRole }),
        country: sanitizedCountry,
        status: "active",
        avatar: userAvatar,
        photoURL: userAvatar,
        salt,
        passwordHash: hash
      });
      createdRecords.push(['users', uid]);

    if (finalRole === "Teacher") {
      const {
        whatsapp, nin, linkedin, avatar, govIdUrl, cvUrl, videoUrl, degreeUrl,
        rate, rateUsd, currency, timezone, classroomLink, recordingTool
      } = req.body;
      // Dual pricing: the optional USD international rate arrives in
      // MAJOR units here, like `rate` (whole dollars → cents). An
      // unusable explicit value is ignored at registration — the
      // teacher sets the real figure in onboarding, where it is
      // validated strictly.
      const regRateUsd = normalizeRateUsdMajorInput(rateUsd);
      const mergedSocial = teacherReg.mergedSocial;
      const finalUsername = teacherReg.finalUsername;

      await db.insert('teachers', {
        uid,
        username: finalUsername,
        name: sanitizedDisplayName,
        location: sanitizedCountry,
        subjects: [],
        curricula: [],
        rate: rate ? Math.round(Number(rate) * 100) : 0,
        rateUsd: regRateUsd.provided && !regRateUsd.error ? regRateUsd.value : 0,
        // Compulsory at registration (validated above, before any
        // write): the canonical numeric years of experience.
        yearsExperience: teacherReg.yearsExperience,
        rating: null,
        reviewsCount: 0,
        // Certification badges are NEVER granted from client-supplied
        // claims (F-07): a client-provided `eliteCertificate` flag used to
        // mint badge-ai-cert at registration. The badge is earned only via
        // server-verified academy completion (see /api/academy/submit-quiz).
        badges: [],
        bio: "",
        avatar: avatar || "",
        coverImage: "https://images.unsplash.com/photo-1503676260728-1c00da094a0b?q=80&w=600&auto=format&fit=crop",
        online: true,
        availability: {
          Tomorrow: ["4:00 PM", "5:00 PM"],
          Wednesday: ["3:00 PM", "4:00 PM"]
        },
        languages: ["English"],
        verified: false,
        status: "pending_approval",
        stats: { sessionsTaught: 0, responseRate: 100 },
        leaderboardOptIn: true,
        whatsapp: whatsapp ? sanitizeText(whatsapp) : "",
        nin: nin ? sanitizeText(nin) : "",
        linkedin: mergedSocial.linkedin || "",
        socialLinks: mergedSocial,
        govIdUrl: govIdUrl ? sanitizeText(govIdUrl) : "",
        cvUrl: cvUrl ? sanitizeText(cvUrl) : "",
        videoUrl: videoUrl ? decodeVideoUrl(sanitizeText(videoUrl)) : "",
        degreeUrl: degreeUrl ? sanitizeText(degreeUrl) : "",
        currency: currency ? sanitizeText(currency) : "NGN",
        timezone: timezone ? sanitizeText(timezone) : "Africa/Lagos",
        classroomLink: classroomLink ? sanitizeText(classroomLink) : "",
        recordingTool: recordingTool ? sanitizeText(recordingTool) : "recordly.site"
      });
      createdRecords.push(['teachers', uid]);

      await db.insert('wallets', {
        uid,
        balance: 0,
        escrow: 0
      });
      createdRecords.push(['wallets', uid]);

      // Notify Admins of the new registration immediately: in-app for
      // every Admin account, one email to the notification inbox
      // (morichcare@gmail.com — Emmanuel, 22 Dec 2026).
      const admins = db.find('users', u => u.role === 'Admin');
      for (const admin of admins) {
        await createNotification(admin.uid, 'system', 'New Teacher Application', `${sanitizedDisplayName} (@${finalUsername}) has registered and is pending vetting.`);
      }
      sendAdminNotificationEmail("New Teacher Registration",
        `A new teacher, ${sanitizedDisplayName} (@${finalUsername}) from ${sanitizedCountry}, has registered directly and uploaded their credentials. WhatsApp: ${whatsapp || 'Not provided'}, LinkedIn: ${linkedin || 'Not provided'}. Please contact and vet them.`);
    } else if (finalRole === "Parent") {
      // "Who are the lessons for?" fork (Emmanuel, 2 Dec 2026): a
      // self-learner's account is a Parent account in every mechanical
      // respect — only the learner differs. 'self' is stored on the
      // record and the holder's own learner profile is created now, so
      // their first dashboard visit already has a learner to book for.
      parentLearnerType = normalizeLearnerType(learnerType);
      await db.insert('parents', {
        uid,
        children: [],
        paymentMethods: [],
        preferredCurrency: "NGN",
        country: sanitizedCountry,
        referredBy: referredBy ? sanitizeText(referredBy) : null,
        referralHits: 0,
        learnerType: parentLearnerType
      });
      createdRecords.push(['parents', uid]);

      if (parentLearnerType === 'self') {
        await ensureSelfLearner(uid, sanitizedDisplayName);
        createdRecords.push(['students', `student_self_${uid}`]);
      }

      await db.insert('wallets', {
        uid,
        balance: 0, // Real-world balance defaults to 0 kobo NGN (requires paystack top-up)
        escrow: 0
      });
      createdRecords.push(['wallets', uid]);
    }
    } catch (mutationErr) {
      // Roll back every record this registration created, newest first:
      // a failed registration leaves nothing behind — no orphan user, no
      // orphan teacher, no orphan wallet. Best-effort per record (a
      // rollback hiccup must not mask the original failure, which the
      // outer handler reports as a 500).
      for (const [collection, recordId] of [...createdRecords].reverse()) {
        try { await db.delete(collection, recordId); } catch { /* best effort */ }
      }
      throw mutationErr;
    }

    const token = signSessionToken({ uid, role: finalRole, email: sanitizedEmail, tokenVersion: 0 });

    // Trigger transactional Welcome email
    try {
      sendTransactionalEmail(sanitizedEmail, "Welcome to EduVista Africa!", "welcome", {
        displayName: sanitizedDisplayName,
        role: finalRole,
        learnerType: parentLearnerType
      });
    } catch (e) {
      console.warn("Welcome email trigger notice:", e.message);
    }

    res.json({ ...sanitizeUserRecord(newUser), token });
  } catch (err) {
    console.error("Auth register error:", err);
    res.status(500).json({ error: "Registration encountered an unexpected issue. Please try again." });
  }
});

// Login user
app.post('/api/auth/login', ...authLimiters, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > 254 || password.length > 256) {
      return res.status(400).json({ error: "Email and password are required." });
    }

    // Guarded email resolution (see guardedUserByEmail): "Account not
    // found" is only concluded from a users cache that actually
    // loaded — a blind cache gets one forced reload, then a 503 retry
    // response instead — and when duplicate records share the email,
    // the canonical record is picked deterministically after a reload
    // so a deleted duplicate is never resurrected from a stale cache.
    const { record: user, trusted: usersCacheTrusted } = await guardedUserByEmail(email);
    if (!user) {
      if (!usersCacheTrusted) {
        return res.status(503).json({ error: ACCOUNT_VERIFY_RETRY_ERROR });
      }
      // No waitlist special case here any more (removed 5 Dec 2026
      // with the rings gate): teacher registration is open in every
      // country, so an email that only ever joined the teacher
      // waitlist has no account — and the honest answer is the
      // generic one, which now points at a registration that will
      // actually accept them. Their waitlist entry itself is left
      // intact in the teacher_waitlist collection (admin demand map).
      return res.status(401).json({ error: "Invalid email or password. If you signed up with Google, please use Google sign-in." });
    }

    // Securely verify password. An account with NO stored password credential
    // (e.g. created via Google sign-in) must NEVER be let in through password
    // login — previously the check was skipped entirely for such accounts, so
    // anyone who knew the email could sign in with any password (F-01).
    if (!user.passwordHash || !user.salt) {
      return res.status(401).json({ error: "Invalid email or password. If you signed up with Google, please use Google sign-in." });
    }
    const isMatch = await verifyPassword(password, user.salt, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: "Invalid email or password. If you signed up with Google, please use Google sign-in." });
    }

    if (isAccountBlocked(user)) {
      return res.status(403).json({ error: ACCOUNT_NOT_ACTIVE_ERROR });
    }
    const token = signSessionToken(user);

    res.json({ ...sanitizeUserRecord(user), token });
  } catch (err) {
    console.error("Auth login error:", err);
    res.status(500).json({ error: "Login encountered an unexpected issue." });
  }
});

// --- Password reset (forgot password) ---
// The server-side PBKDF2 hash is the credential /api/auth/login actually
// verifies. Firebase Auth holds a copy of the same password (created by
// the client at registration), but login never consults it — so a
// Firebase-only reset (sendPasswordResetEmail) would change a password
// the login endpoint ignores while leaving the verified one untouched,
// and the user still could not sign in. The reset therefore runs here:
// a single-use token (SHA-256 hashed at rest, 1-hour expiry) is emailed
// via the transactional mailer, and on completion the new password is
// written to BOTH stores — the server hash, plus a best-effort Firebase
// Admin update — so the two copies cannot drift apart.
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

function passwordResetUrl(rawToken) {
  const base = (process.env.APP_URL || process.env.CLIENT_ORIGIN || 'https://eduvistar.com').replace(/\/+$/, '');
  return `${base}/?reset_token=${rawToken}`;
}

app.post('/api/auth/forgot-password', ...authLimiters, async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: "Email is required." });
    }
    // The response is identical whether or not the email matches an
    // account — this endpoint must not reveal which emails are
    // registered.
    const generic = { ok: true, message: "If an account exists for that email, a password reset link is on its way." };
    // Guarded email resolution (see guardedUserByEmail): this lookup
    // previously read the raw cache, so on an instance whose users
    // cache was blind or stale the findOne silently missed a real
    // account and the endpoint answered the generic 200 while sending
    // NOTHING — the 3 Dec incident, where a reset request for an
    // existing teacher produced no email at all. Now a miss is only
    // trusted from a loaded cache (one forced reload first); if the
    // collection still cannot be read, the endpoint refuses with the
    // same 503 retry contract as login — a state that depends only on
    // cache health, never on whether the email is registered, so it
    // leaks nothing — instead of claiming a link is on its way when
    // none was sent. Duplicate emails resolve to the canonical record,
    // so the token and the email go to the live account.
    const { record: user, trusted: usersCacheTrusted } = await guardedUserByEmail(email);
    if (!usersCacheTrusted) {
      return res.status(503).json({ error: ACCOUNT_VERIFY_RETRY_ERROR });
    }
    // Only accounts with a password credential can reset one. Google-only
    // accounts carry no passwordHash/salt (see the F-01 guard in
    // /api/auth/login) and keep signing in with Google.
    if (user && user.passwordHash && user.salt) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      // Storing the new hash overwrites any earlier token, so requesting
      // a fresh link invalidates the previous one.
      await db.update('users', user.id || user.uid, {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: Date.now() + PASSWORD_RESET_TTL_MS
      });
      try {
        sendTransactionalEmail(user.email, "Reset your EduVistar password", "password_reset", {
          displayName: user.displayName,
          resetUrl: passwordResetUrl(rawToken)
        });
      } catch (e) {
        console.warn("Password reset email trigger notice:", e.message);
      }
    }
    return res.json(generic);
  } catch (err) {
    console.error("Forgot password error:", err);
    res.status(500).json({ error: "Password reset encountered an unexpected issue. Please try again." });
  }
});

app.post('/api/auth/reset-password', ...authLimiters, async (req, res) => {
  try {
    const { token, password } = req.body || {};
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ error: "This reset link is invalid or has expired. Please request a new one." });
    }
    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    // Guarded lookup (see guardedUsersLookup): a token miss from a
    // blind users cache must not be reported as "invalid or expired" —
    // the token may be perfectly live in the store this instance
    // cannot currently see. One forced reload, then the honest 503
    // retry response if the collection is still unreadable; the 400
    // below is reserved for tokens that genuinely match no account.
    const { record: user, trusted: usersCacheTrusted } = await guardedUsersLookup(
      () => db.findOne('users', u => u.passwordResetTokenHash && timingSafeEqualStr(String(u.passwordResetTokenHash), tokenHash))
    );
    if (!user) {
      if (!usersCacheTrusted) {
        return res.status(503).json({ error: ACCOUNT_VERIFY_RETRY_ERROR });
      }
      return res.status(400).json({ error: "This reset link is invalid or has expired. Please request a new one." });
    }
    if (!user.passwordResetExpiresAt || Date.now() > Number(user.passwordResetExpiresAt)) {
      // Burn the expired token so it cannot be replayed later.
      await db.update('users', user.id || user.uid, { passwordResetTokenHash: null, passwordResetExpiresAt: null });
      return res.status(400).json({ error: "This reset link is invalid or has expired. Please request a new one." });
    }

    const pwDetails = await hashPassword(password);
    await db.update('users', user.id || user.uid, {
      salt: pwDetails.salt,
      passwordHash: pwDetails.hash,
      passwordResetTokenHash: null,
      passwordResetExpiresAt: null,
      // Revoke every session token minted before this reset.
      tokenVersion: Number(user.tokenVersion || 0) + 1
    });

    // Best-effort: keep the Firebase Auth copy of the password in sync —
    // the client signs in to Firebase first, then the backend. A failure
    // here must not fail the reset: the server hash above is the
    // credential /api/auth/login verifies, and the client's backend
    // fallback path covers a stale Firebase copy.
    if (getApps().length > 0) {
      try {
        await getAuth().updateUser(user.uid, { password });
      } catch (byUidErr) {
        try {
          const fbUser = await getAuth().getUserByEmail(user.email);
          await getAuth().updateUser(fbUser.uid, { password });
        } catch (byEmailErr) {
          console.warn("Password reset: Firebase password sync skipped:", byEmailErr.message);
        }
      }
    }

    res.json({ ok: true, message: "Your password has been updated. You can now log in." });
  } catch (err) {
    console.error("Reset password error:", err);
    res.status(500).json({ error: "Password reset encountered an unexpected issue. Please try again." });
  }
});

// Google Auth Endpoint (verifies Firebase ID Token cryptographically server-side)
app.post('/api/auth/google', ...authLimiters, async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const idToken = (authHeader && authHeader.split(' ')[1]) || req.body.idToken || req.body.token;

    let verifiedEmail = null;
    let verifiedUid = null;
    let verifiedName = null;
    let verifiedPicture = null;

    if (getApps().length > 0 && idToken && !idToken.startsWith('mock_')) {
      try {
        const decoded = await getAuth().verifyIdToken(idToken);
        // An unverified Firebase email proves nothing about ownership:
        // anyone can register a Firebase account bearing a victim's
        // address. Only a verified email may resolve/create an account
        // here (Google sign-in always carries a verified email).
        if (!decoded.email || decoded.email_verified !== true) {
          return res.status(401).json({ error: "Google sign-in requires a verified email address." });
        }
        verifiedEmail = decoded.email.trim().toLowerCase();
        verifiedUid = decoded.uid;
        verifiedName = decoded.name || decoded.displayName || (verifiedEmail ? verifiedEmail.split('@')[0] : 'User');
        verifiedPicture = decoded.picture || decoded.photoURL || null;
      } catch (tokenErr) {
        console.warn("Firebase ID token verification failed in /api/auth/google:", tokenErr.message);
        return res.status(401).json({ error: "Cryptographic Google ID token verification failed. Unauthorized." });
      }
    } else if (!insecureSandboxAllowed()) {
      return res.status(401).json({ error: "Google authentication requires a verified Firebase ID token." });
    } else {
      // Explicit test/sandbox only: body-trusted fallback when Firebase
      // Admin credentials are not loaded. Never in a real deployment.
      if (!req.body.email) {
        return res.status(400).json({ error: "Google email is required." });
      }
      verifiedEmail = sanitizeText(req.body.email).trim().toLowerCase();
      verifiedUid = req.body.uid || `google_${Date.now()}`;
      verifiedName = req.body.displayName ? sanitizeText(req.body.displayName).trim() : verifiedEmail.split('@')[0];
      verifiedPicture = req.body.photoURL || null;
    }

    if (!verifiedEmail) {
      return res.status(400).json({ error: "Valid verified email is required." });
    }

    const cleanAvatar = verifiedPicture || `https://ui-avatars.com/api/?name=${encodeURIComponent(verifiedName)}&background=2E4036&color=fff&size=200&bold=true`;
    const requestedRole = req.body.role;

    // 1. Check if user already exists by verified email or verified uid.
    // Guarded (see guardedUsersLookup): every branch below this lookup
    // concludes the account does not exist — exists:false, the owner
    // auto-create, the role auto-create — so a miss from a blind users
    // cache must first survive one forced reload, and if the cache is
    // still unreadable the sign-in refuses with a 503 retry response
    // rather than funnelling an existing user into registration or
    // inserting a duplicate record.
    const { record: existingGoogleUser, trusted: usersCacheTrusted } = await guardedUsersLookup(
      () => db.findOne('users', u => (u.email && u.email.toLowerCase() === verifiedEmail) || (verifiedUid && u.uid === verifiedUid))
    );
    let user = existingGoogleUser;
    if (!user && !usersCacheTrusted) {
      return res.status(503).json({ error: ACCOUNT_VERIFY_RETRY_ERROR });
    }

    if (user) {
      if (isAccountBlocked(user)) {
        return res.status(403).json({ error: ACCOUNT_NOT_ACTIVE_ERROR });
      }
      const token = signSessionToken(user);
      return res.json({ ...sanitizeUserRecord(user), token, isNewUser: false });
    }

    // 1b. Owner first sign-in: an owner-admin email (OWNER_ADMIN_EMAILS —
    // the same list the boot enforcement promotes) with NO record yet
    // must not be funnelled into the public Complete Registration role
    // picker: that flow can only create Teacher/Parent accounts, which
    // is exactly how zeerocodes@gmail.com was stranded outside the
    // admin dashboard. Create the account already holding the Admin
    // role and complete sign-in instead. This keys strictly off the
    // VERIFIED email — in production `verifiedEmail` comes only from
    // the cryptographically verified Firebase ID token, never from the
    // request body — and it runs before both creation branches below,
    // so an owner email can never be created as Teacher/Parent here
    // either. This is the one email-based admin creation path, and it
    // requires both the allowlist and a verified email.
    if (OWNER_ADMIN_EMAILS.includes(verifiedEmail)) {
      const adminUser = await db.insert('users', {
        uid: verifiedUid,
        email: verifiedEmail,
        displayName: verifiedName,
        role: 'Admin',
        roles: capabilitiesFor({ role: 'Admin' }),
        country: "Nigeria",
        status: "active",
        avatar: cleanAvatar,
        photoURL: cleanAvatar,
        provider: "google"
      });
      const token = signSessionToken(adminUser);
      return res.json({ ...sanitizeUserRecord(adminUser), token, isNewUser: true });
    }

    // 2. If user does not exist and role was not specified, return exists: false for client setup
    if (!requestedRole) {
      const tempToken = jwt.sign({ uid: verifiedUid, role: 'Parent', email: verifiedEmail, scope: 'register' }, JWT_SECRET, { expiresIn: '1h' });
      return res.json({
        exists: false,
        email: verifiedEmail,
        displayName: verifiedName,
        photoURL: cleanAvatar,
        uid: verifiedUid,
        token: tempToken
      });
    }

    // 3. Auto-create user with requested role
    let finalRole = requestedRole === 'Teacher' ? 'Teacher' : 'Parent';

    // The country the completion form supplied, canonicalised — the
    // record must carry the teacher's REAL country, never a hardcoded
    // "Nigeria" (the 3 Dec rings gate that refused non-Nigerian
    // Teachers here was removed 5 Dec 2026; an absent or unrecognised
    // country keeps the legacy default).
    const resolvedCountry = normalizeCountry(typeof req.body.country === 'string' ? req.body.country : '') || 'Nigeria';

    const userUid = verifiedUid;
    const newUser = await db.insert('users', {
      uid: userUid,
      email: verifiedEmail,
      displayName: verifiedName,
      role: finalRole,
      roles: capabilitiesFor({ role: finalRole }),
      country: resolvedCountry,
      status: "active",
      avatar: cleanAvatar,
      photoURL: cleanAvatar,
      provider: "google"
    });

    // Carried into the welcome email (see /api/auth/register).
    let parentLearnerType = 'child';

    if (finalRole === 'Teacher') {
      const sanitizedUsername = req.body.username ? sanitizeText(req.body.username).toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/(^-|-$)/g, '') : '';
      let baseUsername = sanitizedUsername || verifiedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'tutor';
      let finalUsername = baseUsername;
      let counter = 1;
      while (db.findOne('teachers', t => t.username === finalUsername || teacherHasAlias(t, finalUsername))) {
        finalUsername = `${baseUsername}-${counter}`;
        counter++;
      }

      await db.insert('teachers', {
        uid: userUid,
        username: finalUsername,
        name: verifiedName,
        location: resolvedCountry,
        subjects: [],
        curricula: [],
        rate: 500000,
        rating: null,
        reviewsCount: 0,
        badges: [],
        bio: "Verified educator on EduVista.",
        avatar: cleanAvatar,
        online: true,
        availability: {
          Tomorrow: ["4:00 PM", "5:00 PM"],
          Wednesday: ["3:00 PM", "4:00 PM"]
        },
        languages: ["English"],
        verified: false,
        status: "pending_approval",
        stats: { sessionsTaught: 0, responseRate: 100 },
        leaderboardOptIn: true
      });

      await db.insert('wallets', { uid: userUid, balance: 0, escrow: 0 });
    } else if (finalRole === 'Parent') {
      // Same "For Myself" fork as /api/auth/register: the Google
      // completion flow carries the same learnerType choice.
      parentLearnerType = normalizeLearnerType(req.body.learnerType);
      await db.insert('parents', {
        uid: userUid,
        children: [],
        paymentMethods: [],
        preferredCurrency: "NGN",
        country: "Nigeria",
        referralHits: 0,
        learnerType: parentLearnerType
      });

      if (parentLearnerType === 'self') {
        await ensureSelfLearner(userUid, verifiedName);
      }

      await db.insert('wallets', { uid: userUid, balance: 0, escrow: 0 });
    }

    // First-ever Google sign-in just created this account — send the
    // same welcome email the email/password registration path sends.
    // (Previously this path created Teacher/Parent accounts silently
    // and no welcome email ever fired.) Best-effort: a mail failure
    // must never break sign-in.
    try {
      sendTransactionalEmail(verifiedEmail, "Welcome to EduVista Africa!", "welcome", {
        displayName: verifiedName,
        role: finalRole,
        learnerType: parentLearnerType
      });
    } catch (e) {
      console.warn("Welcome email trigger notice (google):", e.message);
    }

    const token = signSessionToken({ uid: userUid, role: finalRole, email: verifiedEmail, tokenVersion: 0 });
    return res.json({ ...sanitizeUserRecord(newUser), token, isNewUser: true });

  } catch (err) {
    console.error("Auth google error:", err);
    res.status(500).json({ error: "Google sign-in encountered an unexpected issue." });
  }
});

// POST support agent chatbot message using Gemini AI
app.post('/api/support/message', supportRateLimiter, async (req, res) => {
  const { message, history } = req.body;
  if (!message || typeof message !== 'string' || message.length > 2000) {
    return res.status(400).json({ error: "Message is required." });
  }
  // Bounded history: an unbounded transcript is a token-cost amplifier.
  const boundedHistory = Array.isArray(history)
    ? history.slice(-10).filter(h => h && typeof h.text === 'string').map(h => ({ sender: h.sender, text: h.text.slice(0, 2000) }))
    : [];

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    // Elegant regex-based local fallback support answers
    let reply = "I'm the EduVista Support Assistant. I'm here to help you coordinate with vetted teachers, secure escrow payments, or audit lessons. Could you please specify your concern?";
    const msgLower = message.toLowerCase();
    if (msgLower.includes('tutor') || msgLower.includes('teacher') || msgLower.includes('instructor')) {
      reply = "Our teachers undergo government ID checks, credentials handbook verification, and a 4-week onboarding priority audit. You can explore tutors directly on our marketplace.";
    } else if (msgLower.includes('escrow') || msgLower.includes('pay') || msgLower.includes('fee') || msgLower.includes('cost')) {
      reply = "EduVista operates a timed escrow payment engine. When you book a lesson, funds are secured in escrow and only released to the teacher 24 hours after a class validation check. A 15% commission is kept by the platform.";
    } else if (msgLower.includes('dispute') || msgLower.includes('refund') || msgLower.includes('cancel')) {
      reply = "If a session has an issue, you can file a dispute claim directly from the session log. Escrow funds will remain locked while an admin resolves the claim within 24 hours.";
    } else if (msgLower.includes('language') || msgLower.includes('translate') || msgLower.includes('french') || msgLower.includes('swahili')) {
      reply = "EduVista provides a multilingual interface supporting English, French, and Swahili. You can switch your preferred language at the top navbar.";
    } else if (msgLower.includes('b2b') || msgLower.includes('school') || msgLower.includes('api')) {
      reply = "We offer robust school B2B APIs for partner academic institutions to request tutor batches and compliance audits programmatically. Generate a B2B API token inside the Admin Portal.";
    }
    return res.json({ reply });
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent`;
    
    // Map history to Gemini API format
    const contents = [];
    if (boundedHistory.length > 0) {
      boundedHistory.forEach(h => {
        contents.push({
          role: h.sender === 'user' ? 'user' : 'model',
          parts: [{ text: h.text }]
        });
      });
    }
    contents.push({
      role: 'user',
      parts: [{ text: message }]
    });

    const systemInstruction = {
      parts: [{
        text: "You are the official EduVista AI Customer Support Agent. You represent EduVista Africa, an elite tutoring marketplace connecting verified African educators (specializing in WAEC, Cambridge, SAT, and foundational tutoring) with global parent markets. You explain concepts clearly, resolve dispute inquiries gracefully, explain escrow locks (which release 24 hours after a lesson is verified), and explain commission rates (15% commission fee). Maintain a polite, professional, and supportive tone. Keep answers under 100 words."
      }]
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents,
        systemInstruction
      })
    });

    const data = await response.json();
    const reply = data.candidates?.[0]?.content?.parts?.[0]?.text || "Thank you for contacting support. I am checking on this for you.";
    res.json({ reply });
  } catch (err) {
    console.error("Gemini support message error:", err);
    res.status(500).json({ error: "Failed to connect to AI support specialist." });
  }
});

// Simulates user account status and fetch
app.get('/api/users/:uid', authenticateToken, requireOwnerOrAdmin, (req, res) => {
  const { uid } = req.params;
  const user = db.findOne('users', u => u.uid === uid || u.id === uid);
  if (!user) {
    return res.status(404).json({ error: "User profile not found." });
  }
  res.json(sanitizeUserRecord(user));
});


// --- 2. TEACHER ENDPOINTS ---

// ── Teacher-field sanitizers (mass-assignment / stored-XSS hygiene) ─────
// Profile/onboard writes are explicit-field already (status/featured/
// hiddenByAdmin can never be client-set), but the VALUES were unbounded:
// arbitrary nested objects in subjects/socialLinks/availability, negative
// or astronomical rates, javascript: links rendered as hrefs. These
// helpers bound every stored shape.
function cleanStringArray(value, maxItems = 30, maxLen = 80) {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter(v => typeof v === 'string').map(v => v.trim().slice(0, maxLen)).filter(Boolean))].slice(0, maxItems);
}
// Any platform/handle (Emmanuel, 15 Dec 2026): keys are free-form platform
// names, values may be https/http URLs, scheme-less domains
// (facebook.com/name — previously dropped silently, only https:// survived),
// or plain handles. Script-bearing schemes and markup never store.
function cleanSocialLinks(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [key, v] of Object.entries(value).slice(0, 12)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,30}$/.test(key)) continue;
    if (typeof v !== 'string' || !v.trim()) continue;
    const trimmed = v.trim().slice(0, 300);
    if (/[<>]/.test(trimmed)) continue;
    if (/^(javascript|data|blob|vbscript|file|ftp):/i.test(trimmed)) continue;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) && !/^https?:\/\//i.test(trimmed)) continue;
    out[key] = trimmed;
  }
  return out;
}
function cleanAvailability(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [day, times] of Object.entries(value).slice(0, 10)) {
    if (typeof day !== 'string' || day.length > 20 || !Array.isArray(times)) continue;
    out[day] = times.filter(t => typeof t === 'string' && /^\d{1,2}:\d{2}\s*(AM|PM)?$/i.test(t.trim())).slice(0, 24);
  }
  return out;
}
// A stored link that will be rendered as an href: http(s) or a bare
// domain/handle is fine; script-bearing schemes never are.
function isSafeLinkValue(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (!v) return true;
  if (/^(javascript|data|blob|vbscript|file):/i.test(v)) return false;
  return v.length <= 500;
}
// Teacher hourly rate in minor units: ₦0–₦1,000,000/hr. Returns the
// integer or null when the submitted value is unusable.
function cleanRateMinor(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return null;
  return Math.round(n);
}

function sanitizePublicTeacher(t, extra = {}) {
  if (!t) return null;
  // Allowlist, not denylist (31 Dec 2026): public payloads carry only
  // PUBLIC_TEACHER_FIELDS plus server-derived extras. Identity numbers,
  // vetting documents, contact details, bank data, application text,
  // social maps and admin bookkeeping can never leak by default when a
  // new field is added to the record. The one derived online-presence
  // link arrives through extra on profile endpoints only.
  const result = {
    ...pickAllowlisted(t, PUBLIC_TEACHER_FIELDS),
    identityVerified: Boolean(t.verification && t.verification.status === 'verified'),
    ...pickAllowlisted(extra, PUBLIC_TEACHER_FIELDS),
  };
  // Bios stored while the old global entity encoder was live are
  // entity-encoded (sometimes several layers deep); decode on the way
  // out so public surfaces show the real characters. Clean bios contain
  // no entity sequences and pass through unchanged (src/utils/bioText.js).
  if (typeof result.bio === 'string') result.bio = decodeBioEntities(result.bio);
  if (typeof result.videoUrl === 'string') result.videoUrl = decodeVideoUrl(result.videoUrl);
  // Submitted-but-invisible repair (Modesayo, 28 Dec 2026): derive the
  // served videoUrl across mirror + submitted application video.
  result.videoUrl = resolveIntroVideoUrl({
    videoUrl: result.videoUrl,
    introVideoUploadUrl: decodeVideoUrl(t.introVideoUploadUrl),
    introVideoYoutubeUrl: decodeVideoUrl(t.introVideoYoutubeUrl),
  });
  return result;
}

// The directory's approval gate, shared by the single-profile public routes
// so pending/rejected/onboarding teachers are not publicly readable by
// uid/username either (F-04 aggravator).
function isApprovedTeacher(t) {
  if (!t) return false;
  return (t.status === 'verified' || t.status === 'active' || t.verified === true) &&
    t.status !== 'pending_approval' &&
    t.status !== 'onboarding' &&
    t.status !== 'rejected' &&
    t.status !== 'needs_revision' &&
    t.status !== 'suspended';
}

// ── Read-path collection guard (collection integrity) ──────────────────
// Every read in this app is served from the serving instance's in-memory
// cache (server/db.js). A collection whose Firestore load FAILED sits in
// the 'failed' load state with an empty cache — indistinguishable from a
// genuinely empty collection through db.find/findOne alone. Before this
// guard existed, user-facing reads presented that blind cache as truth:
// the admin dashboard showed 0 teachers / 0 parents / ₦0 under a green
// "synchronized" badge, and the public directory quietly substituted the
// seed catalogue for the invisible real one (2 Dec 2026 incident).
//
// The guard — the same pattern the admin payment reconcile established —
// is: check the load state of exactly the collections a read depends on;
// for each one not 'ok', force ONE immediate reload of just that
// collection; if any is still not readable, the read refuses with an
// honest 503 instead of fabricating an empty result. Only sick
// collections are reloaded, so Firestore read volume stays bounded.
async function ensureCollectionsReadable(cols) {
  let state = getCollectionLoadState();
  for (const col of cols) {
    if (state[col]?.status !== 'ok') {
      await refreshCollectionNow(col);
    }
  }
  state = getCollectionLoadState();
  return cols.filter((col) => state[col]?.status !== 'ok');
}

function respondDataUnavailable(res, blind, what) {
  return res.status(503).json({
    error: `${what} is temporarily unavailable — the underlying data could not be read on this server right now. Please retry in a moment.`,
    status: 'data_unavailable',
    unavailableCollections: blind,
  });
}

// ── Dashboard freshness (5 Dec 2026) ────────────────────────────────────
// A dashboard is the caller's OWN record, and the platform's hourly
// periodic refresh (db.js REFRESH_INTERVAL_MS) is far too coarse for
// it: on 5 Dec a teacher whose application an admin approved at 17:04 —
// and whom a parent then booked at 17:10 — was still served the frozen
// "Under Review / no lessons / ₦0 escrow" snapshot from before the
// approval at 17:16, because the instance answering the dashboard
// request had loaded its cache before either write and had no reason
// to re-read the store. ensureCollectionsReadable above does not cover
// this: it only reloads collections whose load FAILED — a
// healthy-but-stale cache passes it untouched.
//
// The teacher and parent dashboard handlers therefore force ONE
// targeted reload of exactly the collections their payload is built
// from, on every load, before reading. The reload reuses
// fetchAndApplyCollection's merge safety verbatim: a collection this
// instance wrote to inside the write-quiet window is skipped (the
// local cache already holds that write — it is ahead of the store,
// never behind it), and a fetch raced by a local write is discarded
// rather than applied, so freshness here can never lose a write. The
// cost is bounded to the dashboard's own collections on dashboard
// loads only — no global flush, no other endpoint pays it, and the
// money guard's fail-closed write behaviour is untouched (this is a
// read path only).
//
// Returns the collections that are BLIND after the reload: never
// loaded successfully on this instance (load state not 'ok' and no
// successful-load timestamp). A blind dashboard refuses with the same
// honest 503 as the other guarded reads instead of fabricating an
// empty dashboard. A collection that loaded before but whose refresh
// just failed is NOT blind — it keeps serving its last real snapshot,
// because a transient store blip must not take a working dashboard
// down.
async function refreshDashboardCollections(cols) {
  await Promise.all(cols.map((col) => refreshCollectionNow(col)));
  const state = getCollectionLoadState();
  return cols.filter((col) => {
    const s = state[col];
    return s?.status !== 'ok' && !(s?.loadedAt > 0);
  });
}

// ── Money-view freshness (7 Dec 2026) ───────────────────────────────────
// GET /api/admin/money used ensureCollectionsReadable, which reloads
// only collections whose load FAILED — a healthy-but-stale cache passed
// it untouched, so the Money view computed from the answering instance's
// snapshot (the same staleness the 5 Dec dashboard fix cured elsewhere:
// a payout approved minutes earlier still read ₦0 disbursed). The money
// view therefore forces ONE targeted reload of every collection it
// reads — the same reload refreshDashboardCollections performs — but
// keeps the money view's STRICTER blind definition: a collection counts
// as blind when its load state is not 'ok' AFTER the forced reload, so
// a collection whose refresh just failed nulls the figures it feeds
// (unavailableCollections) instead of serving a stale snapshot as
// current money truth. Dashboards make the opposite trade (serve the
// last real snapshot) for availability; money figures may not. The
// reload inherits the write-quiet/merge safety verbatim, so freshness
// here can never lose a local write, and the money guard's fail-closed
// write behaviour is untouched (this is a read path only).
async function forceRefreshMoneyCollections(cols) {
  await Promise.all(cols.map((col) => refreshCollectionNow(col)));
  const state = getCollectionLoadState();
  return cols.filter((col) => state[col]?.status !== 'ok');
}

// ── Money guard (5 Dec 2026) ────────────────────────────────────────────
// Every money-moving operation in this file runs assertMoneyPathSafe
// FIRST (see server/lib/moneyGuard.js for the full rationale): an
// instance that fell back to the local JSON store, or whose money
// collections did not load, must refuse loudly (503, safe message,
// full internal log) instead of moving money inside a dataset nobody
// else can see — the failure behind the 5 Dec 2026 escrow release
// that executed in a divergent instance while the real store kept the
// parent's ₦10 in escrow and the teacher's wallet at ₦0.
function moneyGuardState() {
  return { fellBack: didBackendFallback(), loadState: getCollectionLoadState() };
}

function guardMoneyOr503(res, operation) {
  try {
    assertMoneyPathSafe(moneyGuardState(), operation);
    return true;
  } catch (err) {
    if (isMoneyGuardError(err)) {
      res.status(503).json({ error: MONEY_GUARD_SAFE_MESSAGE, code: err.code });
      return false;
    }
    throw err;
  }
}

// ── Ownership scoping for sessions/assignments (Phase 6, 5 Dec 2026) ────
// A parent's dashboard selected sessions with
// `s.parentId === uid || studentNames.includes(s.studentName)` — any
// session whose studentName matched one of the parent's children's
// first names was served as theirs, so the seeded demo family's
// "Tunde Okafor" lessons leaked into Emmanuel's dashboard (his real
// child is also named Tunde). The rule now, mirroring
// progressPassport.learnerSessions: parentId / studentId linkage is
// the authority; a name may only CONFIRM a match inside the family's
// own linkage (records that lack both stamps but sit with one of the
// family's own teachers), never widen visibility beyond it.
function familyTeacherIds(db, parentUid) {
  return new Set(
    db.find('sessions', (s) => s.parentId === parentUid).map((s) => s.teacherId).filter(Boolean),
  );
}

function assignmentBelongsToFamily(a, { parentUid, studentIds, studentNamesLc, teacherIds }) {
  if (a.parentId && a.parentId !== parentUid) return false;
  if (a.studentId) return studentIds.has(a.studentId);
  if (a.parentId) return studentNamesLc.has(String(a.studentName || '').toLowerCase());
  return teacherIds.has(a.teacherId) && studentNamesLc.has(String(a.studentName || '').toLowerCase());
}

// Resolve WHICH student an assignment belongs to without ever letting
// a bare name match cross a family boundary: the assignment's own
// studentId stamp first; otherwise a student with the assignment's
// name who is linked to the assignment's TEACHER through a session
// (the teacher's own roster). Returns null when no linked student
// exists — callers then notify nobody. The code this replaces fell
// back to a global name match and, failing that, to notifying
// "parent_1" (the demo parent) and emailing parent@eduvista.com.
function resolveAssignmentStudent(db, assignment) {
  if (assignment.studentId) {
    const byId = db.findOne('students', (s) => s.uid === assignment.studentId);
    if (byId) return byId;
  }
  const nameLc = String(assignment.studentName || '').toLowerCase();
  if (!nameLc || !assignment.teacherId) return null;
  const taughtIds = new Set(
    db.find('sessions', (s) => s.teacherId === assignment.teacherId).map((s) => s.studentId).filter(Boolean),
  );
  return db.findOne('students', (s) => taughtIds.has(s.uid) && String(s.name || '').toLowerCase() === nameLc) || null;
}

// A healthy ('ok') cache can still be STALE: instances converge on the
// hourly refresh, so a record created seconds ago on another instance
// may be missing here. A by-username miss therefore earns ONE forced
// reload of the teachers collection before it may call itself a 404 —
// rate-limited to one convergence reload per minute per instance so
// random-username traffic cannot turn misses into a read amplifier.
const DIRECTORY_CONVERGENCE_WINDOW_MS = 60_000;
let lastTeachersConvergenceAt = 0;

// The directory's public pool: only verified/approved teachers with
// complete profiles. Shared by every GET /api/teachers mode — the legacy
// list, the homepage showcase and the server-paginated directory — so all
// three list exactly the same teachers.
//
// NO seed substitution: this pool previously replaced an empty result
// with the SEED_TEACHERS catalogue. That masked the 2 Dec 2026 incident —
// while the real teachers collection was unreadable on the serving
// instances, the public directory served the 18 seed records as if they
// were the live directory, in seed-file order, and looked perfectly
// healthy. An empty pool is now an honest empty directory; a BLIND pool
// never reaches this function at all (GET /api/teachers guards the
// teachers load state first and answers 503 instead).
function getPublicTeacherPool() {
  const all = db.find('teachers');

  // Always enforce public directory gate: only verified/approved teachers with complete profiles
  return (Array.isArray(all) ? all : []).filter(t => {
    const isApproved = (t.status === 'verified' || t.status === 'active' || t.verified === true) &&
                       t.status !== 'pending_approval' &&
                       t.status !== 'onboarding' &&
                       t.status !== 'rejected' &&
                       t.status !== 'needs_revision' &&
                       t.status !== 'suspended';
    if (!isApproved) return false;
    const hasName = t.name && t.name.trim().length >= 3;
    const hasBio = t.bio && t.bio.trim().length >= 25 && t.bio.trim().toLowerCase() !== 'move';
    const hasSubjects = Array.isArray(t.subjects) && t.subjects.length > 0;
    const hasRate = Number(t.rate) > 0;
    if (!(hasName && hasBio && hasSubjects && hasRate)) return false;
    // Featuring gate (Emmanuel, 5 Dec 2026 — the verification
    // redesign): the directory features ONLY teachers whose staged
    // application is complete (src/utils/teacherApplication.js derives
    // it from the stored stage data), and never a teacher the
    // unfeature-all purge has flipped off. Completing the application
    // clears the flag in the save paths, so re-registration
    // re-features automatically.
    // Gate reversal (Emmanuel, 9 Dec 2026): the 7 Dec relist override
    // is RETIRED. Public display follows the derived grade alone —
    // only a teacher whose staged application is complete (Grade B,
    // or Grade A with the Academy) is listed; an incomplete
    // application is not displayed publicly at all, whatever flags
    // the record carries. No record or flag is changed by this: the
    // moment the application completes, the teacher reappears here
    // automatically, exactly as under the original 5 Dec gate.
    if (!isRegistrationComplete(t)) return false;
    if (t.featured === false) return false;
    // Admin manual hide (9 Dec 2026): a veto over this gate — a hidden
    // teacher is never pooled, whatever their grade. Stored in its own
    // flag so teacher profile saves (which re-feature automatically)
    // can never undo it.
    if (t.hiddenByAdmin === true) return false;
    if (isOwnerTestTeacher(t)) return false;
    return true;
  });
}

// Pre-aggregate sessions/reviews ONCE instead of full scans per teacher.
function computeTeacherAggregates() {
  const allSessions = db.find('sessions');
  const allReviews = db.find('reviews');
  const sessionsByTeacher = new Map();
  for (const sess of allSessions) { const k = sess.teacherId; if (!sessionsByTeacher.has(k)) sessionsByTeacher.set(k, []); sessionsByTeacher.get(k).push(sess); }
  const reviewsByTeacher = new Map();
  for (const r of allReviews) { const k = r.teacherId; if (!reviewsByTeacher.has(k)) reviewsByTeacher.set(k, []); reviewsByTeacher.get(k).push(r); }
  return { sessionsByTeacher, reviewsByTeacher };
}

// The full public record for one pooled teacher, with honest telemetry
// computed from real database records. The legacy list mode returns these
// as-is; the showcase/directory modes pick their slim card fields from
// them, so a slim record always carries the same values the full record
// would.
function buildPublicTeacherRecord(t, { sessionsByTeacher, reviewsByTeacher }) {
  // Dynamic honest telemetry computed from real database records
  const teacherSessions = [...(sessionsByTeacher.get(t.uid) || []), ...(t.id && t.id !== t.uid ? (sessionsByTeacher.get(t.id) || []) : [])];
  const completedSessions = teacherSessions.filter(s => s.status === 'Completed');
  const completedCount = completedSessions.length;
  // Students taught (SabiTeach adoption, 9 Dec 2026): the number of
  // DISTINCT learners across this teacher's completed sessions —
  // keyed by the session's studentId when the booking carried one,
  // else by parent + student name (the identity a name-booked seat
  // actually has). Derived from real sessions only; surfaces render
  // it only when > 0, never as an invented zero.
  const studentKeys = new Set();
  for (const s of completedSessions) {
    if (s.studentId) studentKeys.add(`id:${s.studentId}`);
    else if (s.parentId) studentKeys.add(`pn:${s.parentId}:${String(s.studentName || '').trim().toLowerCase()}`);
  }
  const studentsTaught = studentKeys.size;
  const totalSessions = teacherSessions.length;
  const attendanceRate = totalSessions > 0 ? Math.round((completedCount / totalSessions) * 100) : 100;

  const teacherReviews = [...(reviewsByTeacher.get(t.uid) || []), ...(t.id && t.id !== t.uid ? (reviewsByTeacher.get(t.id) || []) : [])];
  // Phase 3 honesty rule: the public rating is the true average of the
  // teacher's real reviews, or null when there are none — never the
  // stored creation-time default (formerly 5.0) dressed as parent
  // opinion. See server/lib/reviews.js.
  const { rating, reviewsCount } = honestTeacherRating(t, teacherReviews);

  const safeLessonModes = Array.isArray(t.lessonModes) && t.lessonModes.length > 0 ? t.lessonModes : ['online'];

  // Verification model (5 Dec 2026): the derived application truth,
  // computed from the FULL record here so public/slim payloads carry
  // the stage booleans (their private raw fields are stripped by
  // sanitizePublicTeacher) and every client surface derives the same
  // grade the server does.
  const applicationStages = applicationStageBooleans(t);
  const registrationComplete = Object.values(applicationStages).every(Boolean);
  const applicationProgress = getApplicationProgress(t);

  return sanitizePublicTeacher(t, {
    attendanceRate,
    completedSessionsCount: completedCount,
    studentsTaught,
    reviewsCount,
    rating,
    lessonModes: safeLessonModes,
    applicationStages,
    registrationComplete,
    applicationProgress: {
      completedCount: applicationProgress.completedCount,
      totalCount: applicationProgress.totalCount,
      percent: applicationProgress.percent,
    },
    grade: getTeacherGrade(t).grade,
    cities: Array.isArray(t.cities) && t.cities.length > 0 ? t.cities : (t.location ? [t.location.split(',')[0].trim()] : ['Online']),
    neighborhoods: Array.isArray(t.neighborhoods) && t.neighborhoods.length > 0 ? t.neighborhoods : [],
    // Trust Shield under the 5 Dec model: the completed application
    // IS the verification (questions + video — no document checks
    // exist to report). The flags state exactly that and nothing more.
    trustShield: {
      identityVerified: registrationComplete,
      credentialsVerified: registrationComplete,
      homeLessonCleared: registrationComplete && safeLessonModes.includes('home'),
      interviewPassed: registrationComplete
    },
    // Phase 6 honesty flag: the availability grid below is the stored
    // grid when the teacher declared one, and a display default when
    // they did not. Directory availability filters must never read the
    // default as a declaration, so the mapped record says which it is
    // (src/utils/availability.js refuses facets from undeclared
    // records). The server-side directory filter reads the RAW pool
    // records and never needs this flag.
    availabilityDeclared: hasDeclaredAvailability(t),
    availability: (t.availability && Object.keys(t.availability).length > 0) ? t.availability : {
      "Monday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Tuesday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Wednesday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Thursday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Friday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Saturday": ["10:00 AM", "12:00 PM", "2:00 PM", "4:00 PM"],
      "Sunday": ["12:00 PM", "2:00 PM", "4:00 PM"]
    },
    avatar: getTeacherAvatar(t.avatar, t.name)
  });
}

// Live FX rates (Emmanuel, 4 Dec 2026): the public read of the one FX
// service (server/lib/fxRates.js). Client displays fetch this — never
// the provider directly — so a card's "≈ $" line and a booking's
// conversion always come from the same resolved rate. The payload
// states its own provenance (source + fetchedAt + stale) rather than
// dressing a fallback up as live.
app.get('/api/fx', async (req, res) => {
  const fx = await getFxRates(db);
  return res.json({
    base: fx.base,
    rates: fx.rates,
    usdPerNgn: fx.usdPerNgn,
    perNgn: fx.perNgn,
    source: fx.source,
    fetchedAt: fx.fetchedAt,
    providerUpdatedAt: fx.providerUpdatedAt,
    stale: fx.stale,
  });
});

// GET vetted teachers list with filter supports
app.get('/api/teachers', async (req, res) => {
  // Collection-integrity guard: the directory is only as truthful as the
  // teachers load behind it. A blind cache must answer 503 — never an
  // empty (or formerly seed-substituted) list presented as the directory.
  const blind = await ensureCollectionsReadable(['teachers']);
  if (blind.length > 0) {
    return respondDataUnavailable(res, blind, 'The teacher directory');
  }

  // Homepage showcase mode: a deterministic daily rotation of up to 8
  // SLIM card records (server/lib/teacherDirectory.js). Seeded only by
  // the Africa/Lagos date, so every instance serves the same set all
  // day. X-Total-Count carries the full pool size so the client can say
  // "8 of N" honestly instead of implying these are all the teachers.
  if (req.query.showcase === '1' || req.query.showcase === 'true') {
    const aggregates = computeTeacherAggregates();
    const mapped = getPublicTeacherPool().map(t => buildPublicTeacherRecord(t, aggregates));
    const picked = selectShowcaseTeachers(mapped, {
      dateString: lagosDateString(),
      count: 8,
      gradeOf: (t) => getTeacherGrade(t).grade,
    });
    res.set('X-Total-Count', String(mapped.length));
    return res.json(picked.map(t => toSlimTeacherRecord(t, { includeBio: true })));
  }

  // Server-paginated directory mode: filters run BEFORE pagination and
  // the response is { teachers: [slim records], total, page, pageSize }.
  // Engaged by the directory's own params (page/pageSize, or a
  // server-only filter such as q/experience/grade/stage/rateMin/sort/
  // level/class); subject/city/mode on their own keep the legacy
  // behaviour below.
  const wantsDirectoryPage = ['page', 'pageSize', 'experience', 'q', 'grade', 'stage', 'rateMin', 'sort', 'availability', 'level', 'class', 'rateCurrency', 'examBody', 'photoOnly', 'country', 'curriculum', 'specialNeeds', 'language']
    .some(k => req.query[k] !== undefined);
  if (wantsDirectoryPage) {
    const { page, pageSize } = parseDirectoryPagination(req.query);
    const gradeOf = (t) => getTeacherGrade(t).grade;
    // Live FX: USD-mode filtering/sorting converts fallback ₦ rates at
    // the FX service's resolved rate — the same rate bookings stamp —
    // so the band a teacher appears in is the band they would be
    // charged in. ₦ mode never touches the service.
    const fx = String(req.query.rateCurrency || '').toUpperCase() === 'USD' ? await getFxRates(db) : null;
    const filtered = filterDirectoryTeachers(getPublicTeacherPool(), req.query, { gradeOf, usdPerNgn: fx?.usdPerNgn });
    const aggregates = computeTeacherAggregates();
    const mapped = filtered.map(t => buildPublicTeacherRecord(t, aggregates));
    const sorted = sortDirectoryTeachers(mapped, req.query.sort, { rateCurrency: req.query.rateCurrency, usdPerNgn: fx?.usdPerNgn });
    const total = sorted.length;
    const pageRecords = sorted.slice((page - 1) * pageSize, page * pageSize);
    return res.json({
      teachers: pageRecords.map(t => toSlimTeacherRecord(t, { includeBio: true })),
      total,
      page,
      pageSize,
    });
  }

  // Legacy mode (no params, or only the original filter params): full
  // public records as a plain array — behaviour unchanged.
  const { subject, curriculum, rateMax, location, mode, city } = req.query;

  let teachers = getPublicTeacherPool();

  if (subject) {
    teachers = teachers.filter(t => t.subjects.some(s => s.toLowerCase() === subject.toLowerCase()));
  }
  if (curriculum) {
    teachers = teachers.filter(t => t.curricula.some(c => c.toLowerCase() === curriculum.toLowerCase()));
  }
  if (rateMax) {
    const maxVal = parseInt(rateMax, 10);
    teachers = teachers.filter(t => t.rate <= maxVal);
  }
  if (location) {
    teachers = teachers.filter(t => t.location.toLowerCase().includes(location.toLowerCase()));
  }

  // Filter by Lesson Mode (home or online)
  if (mode === 'home') {
    teachers = teachers.filter(t => Array.isArray(t.lessonModes) && t.lessonModes.includes('home'));
  } else if (mode === 'online') {
    teachers = teachers.filter(t => Array.isArray(t.lessonModes) ? t.lessonModes.includes('online') : t.online !== false);
  }

  // Filter by City / Area
  if (city && city !== 'All') {
    const cityLower = city.toLowerCase();
    teachers = teachers.filter(t => {
      const citiesList = Array.isArray(t.cities) ? t.cities.map(c => c.toLowerCase()) : [];
      const nList = Array.isArray(t.neighborhoods) ? t.neighborhoods.map(n => n.toLowerCase()) : [];
      const locStr = String(t.location || '').toLowerCase();
      return citiesList.some(c => c.includes(cityLower)) || nList.some(n => n.includes(cityLower)) || locStr.includes(cityLower);
    });
  }
  
  const aggregates = computeTeacherAggregates();
  const page = parsePagination(req.query);
  const totalTeachers = teachers.length;
  teachers = teachers.slice(page.offset, page.offset + page.limit);
  teachers = teachers.map(t => buildPublicTeacherRecord(t, aggregates));

  res.set('X-Total-Count', String(totalTeachers));
  res.json(teachers);
});

// "For Myself" self-learners (Emmanuel, 2 Dec 2026): some account
// holders are not parents — they book lessons for THEMSELVES. There is
// deliberately NO separate role for them: the account stays a Parent
// account (it owns the wallet and the money machinery) and the learner
// is a students record that IS the account holder, flagged isSelf.
// learnerType is the account/request-level fork value: 'self' means
// "the lessons are for me", 'child' (the default, and the fallback for
// anything unrecognised) keeps today's parent-of-a-child behaviour.
function normalizeLearnerType(value) {
  return value === 'self' ? 'self' : 'child';
}

// Create-or-return the account holder's own learner record. The uid is
// deterministic (student_self_<parentUid>) and an existing record is
// always found first, so repeat calls — re-login, double taps, the
// dashboard prompt racing registration — never duplicate the profile.
// Booking, escrow, invoices and lesson reports key off the students
// record exactly as they do for a child, so nothing downstream changes.
async function ensureSelfLearner(parentUid, displayName) {
  const existing = db.findOne('students', s => s.parentUid === parentUid && s.isSelf === true);
  if (existing) return existing;
  return db.insert('students', {
    uid: `student_self_${parentUid}`,
    parentUid,
    name: sanitizeText(displayName || 'Learner'),
    dob: '',
    subjects: [],
    isSelf: true,
    xp: 0,
    badges: [],
    progressBySubject: {}
  });
}

// Find a registered account for a concierge requester. The intake modal is
// anonymous (name + phone + optional email), so identity is matched on the
// email they supplied, falling back to phone digits. Returns null when the
// requester has no account — in-app notifications are then skipped and the
// POST response itself is the acknowledgement.
function findRequesterAccount(request) {
  const email = (request.email || '').toLowerCase();
  if (email) {
    const byEmail = db.findOne('users', u => (u.email || '').toLowerCase() === email);
    if (byEmail) return byEmail;
  }
  const phoneDigits = String(request.phone || '').replace(/\D/g, '');
  if (phoneDigits.length >= 7) {
    return db.findOne('users', u => {
      const p = String(u.phone || u.whatsapp || '').replace(/\D/g, '');
      return p.length >= 7 && (p === phoneDigits || p.slice(-10) === phoneDigits.slice(-10));
    });
  }
  return null;
}

// ── Home-lessons match approval gate (Emmanuel, 4 Dec 2026) ─────────────
// A home lesson sends a teacher physically into a child's home, so a
// concierge match for one must never become final on assignment alone:
// assigning a tutor to a Home Lessons request only PROPOSES the match.
// It takes a second, explicit admin decision — Approve or Disapprove —
// to settle it. Online requests keep the long-standing flow (assignment
// IS the match) untouched.
//
// While a home match awaits its decision:
//   - the request status stays 'Pending Match' (it is NOT matched yet);
//   - matchApprovalStatus is 'Awaiting Approval' on the record, with the
//     proposed tutor held in assignedTeacherId/assignedAt;
//   - NEITHER the teacher nor the parent is notified (the assignment
//     notifications fire only on approval);
//   - the parent's own request view (/api/tutor-requests/mine) does not
//     expose the proposed tutor at all.
// Every proposal and decision is appended to matchApprovalLog on the
// record — { action, teacherId, teacherName, byUid, byEmail, reason?,
// at } — the audit trail for who proposed/decided what, and why a match
// was rejected. lessonMode values that involve a home visit ('Home
// Tutoring', 'Home Tutoring (In-Person)', 'Home or Online', 'Home
// Lessons') are gated; a purely online mode is not.
function isHomeLessonsRequest(request) {
  return /home/i.test((request && request.lessonMode) || '');
}

// Request text fields written while the old global entity encoder was
// live are stored entity-encoded ("2 Days &#x2F; Week", "SSS 1-3
// &#x2F; WAEC") and React renders the entities literally in the admin
// cards. decodeRequestTextFields applies the same recursive repair as
// bios/videos (decodeBioEntities): on READ for the admin list, the
// parent's own view and PATCH responses, and on WRITE at intake, so
// displayed strings are the real characters and new records store them
// clean. Stored records are never rewritten by the read path. Clean
// strings contain no entity sequences and pass through unchanged.
const REQUEST_TEXT_FIELDS = ['parentName', 'studentClass', 'lessonMode', 'locationCity', 'locationArea', 'frequency', 'budget', 'notes', 'yearGroupLabel'];
function decodeRequestTextFields(request) {
  if (!request || typeof request !== 'object') return request;
  const out = { ...request };
  for (const field of REQUEST_TEXT_FIELDS) {
    if (typeof out[field] === 'string') out[field] = decodeBioEntities(out[field]);
  }
  if (Array.isArray(out.subjects)) {
    out.subjects = out.subjects.map(s => (typeof s === 'string' ? decodeBioEntities(s) : s));
  }
  return out;
}

// The assignment notifications, shared verbatim by the two moments a
// match becomes final: assignment itself for online requests, and the
// approval decision for home-lessons requests. Best-effort by design:
// a notification failure never fails the match.
async function notifyTutorAssignment(request, teacherId) {
  try {
    const teacher = db.findOne('teachers', t => (t.uid || t.id) === teacherId);
    const subjectsLabel = (request.subjects || []).join(', ') || 'tutoring';
    // Passport context (Phase 5): when the parent shared their
    // learner's Progress Passport summary on this request, the assigned
    // teacher receives exactly that summary — where the learner is,
    // what they have covered, and the current focus — and nothing more
    // of the learner's history.
    const passportLine = request.passportContext
      ? ` Learner context from their Progress Passport: ${passportSummaryLine(request.passportContext)}.`
      : '';
    // Curriculum (3 Dec 2026): when the requester stated the school
    // system (and their own class/year-group label for it), the
    // assigned teacher hears it up front — one summary line, exactly
    // what the requester said, nothing inferred. Absent on both
    // fields → no line at all.
    const curriculumParts = [];
    if (request.curriculum) curriculumParts.push(curriculumLabel(request.curriculum));
    if (request.yearGroupLabel) curriculumParts.push(request.yearGroupLabel);
    const curriculumLine = curriculumParts.length > 0
      ? ` Curriculum: ${curriculumParts.join(' — ')}.`
      : '';
    await createNotification(teacherId, 'tutor_request', 'New Tutor Assignment',
      `You have been assigned to a concierge request: ${subjectsLabel} (${request.studentClass}, ${request.lessonMode}) in ${request.locationCity}.${curriculumLine}${passportLine} The EduVista team will introduce you to the parent.`);
    const parentAccount = findRequesterAccount(request);
    if (parentAccount) {
      await createNotification(parentAccount.uid, 'tutor_request', 'Tutor Assigned to Your Request',
        `Good news — ${teacher ? teacher.name : 'a tutor'} has been assigned to your request for ${subjectsLabel}. The EduVista team will contact you to arrange the first lesson.`);
    }
  } catch (notifErr) {
    console.error('[CONCIERGE] Assignment notifications failed:', notifErr);
  }
}

// ── Decline Request notifications (Emmanuel, 4 Dec 2026) ─────────────
// Declining a concierge REQUEST (as opposed to disapproving a proposed
// match) closes it, so the requester must hear it from the platform —
// never silence. Two existing channels, both best-effort (a failure
// never un-decides the request): an in-app notification when the
// requester has a registered account, and an email to the address
// captured on the request itself. The copy is the courteous platform
// message — the admin's internal decline reason stays on the record's
// requestDecisionLog for admin/audit only and is never sent. A
// proposed-but-unapproved tutor is NOT notified: under the match gate
// they were never told about the proposal in the first place.
async function notifyRequestDeclined(request) {
  const subjectsLabel = (request.subjects || []).join(', ') || 'tutoring';
  try {
    const parentAccount = findRequesterAccount(request);
    if (parentAccount) {
      await createNotification(parentAccount.uid, 'tutor_request', 'Update on Your Tutor Request',
        `Thank you for your request for ${subjectsLabel}. After review, we are unable to take on this request at this time. You are welcome to submit a new request with adjusted details — we will be glad to look again.`);
    }
  } catch (notifErr) {
    console.error('[CONCIERGE] Decline in-app notification failed:', notifErr);
  }
  try {
    sendTutorRequestDeclined({ request });
  } catch (emailErr) {
    console.error('[CONCIERGE] Decline email failed:', emailErr);
  }
}

// POST Submit a Concierge Tutor Request (for Parents)
// Public concierge intake — unauthenticated by design, so it sits behind
// the same dedicated public-action limiter as /api/waitlist (F-10):
// it stores parent names and phone
// numbers, and the 150/15-min global limiter alone was too weak a
// flooding/spam guard for a PII-collecting endpoint.
app.post('/api/tutor-requests', publicActionRateLimiter, async (req, res) => {
  const { parentName, phone, email, studentClass, subjects, lessonMode, locationCity, locationArea, frequency, budget, notes, learnerType, timezone, studentId, curriculum, yearGroupLabel, source, offer } = req.body;
  if (!parentName || !phone) {
    return res.status(400).json({ error: "Parent name and phone/WhatsApp number are required." });
  }

  // Parent email is REQUIRED (Emmanuel, 2 Dec 2026): the tutor-request
  // acknowledgement (funnel E2), booking confirmations and invoices are
  // transactional emails — a request without a usable address strands
  // the parent after submission. The modal enforces this client-side;
  // this is the hard gate for every other caller.
  const trimmedEmail = typeof email === 'string' ? email.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return res.status(400).json({ error: "A valid email address is required — we send your match updates, confirmations and invoices by email." });
  }

  // Timezone (Emmanuel, 3 Dec 2026): the requester may be in a
  // different zone from the teacher (diaspora parents) — the request
  // stores their zone so the schedule preferences are unambiguous.
  // Anything Intl cannot resolve falls back to Africa/Lagos; a request
  // is never rejected over a zone string.
  let requestTimezone = 'Africa/Lagos';
  if (typeof timezone === 'string' && timezone.trim() && timezone.length <= 64) {
    try {
      Intl.DateTimeFormat('en-US', { timeZone: timezone.trim() });
      requestTimezone = timezone.trim();
    } catch { /* unresolvable zone — keep the Lagos default */ }
  }

  const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const nowIso = new Date().toISOString();
  // Write-path entity repair (same precedent as bios/videos): a field
  // submitted with HTML entities in it — e.g. a form prefilled from a
  // corrupted record — is stored as the real characters, never as
  // another encoded layer. Clean input passes through unchanged.
  const cleanField = (value) => (typeof value === 'string' ? decodeBioEntities(sanitizeText(value)) : value);
  const cleanRequest = {
    id: requestId,
    parentName: cleanField(parentName),
    phone: sanitizeText(phone),
    email: sanitizeText(trimmedEmail),
    studentClass: studentClass ? cleanField(studentClass) : 'Primary / Secondary',
    subjects: Array.isArray(subjects) ? subjects.map(s => cleanField(s)) : (subjects ? [cleanField(subjects)] : []),
    lessonMode: lessonMode ? cleanField(lessonMode) : 'Home Tutoring',
    locationCity: locationCity ? cleanField(locationCity) : 'Lagos',
    locationArea: locationArea ? cleanField(locationArea) : '',
    frequency: frequency ? cleanField(frequency) : '3 Days / Week',
    timezone: requestTimezone,
    budget: budget ? cleanField(budget) : 'Standard',
    notes: notes ? cleanField(notes) : '',
    // The "Who are the lessons for?" fork, stored on the request so
    // advisors can see at a glance whether they are matching for the
    // requester's child or for the requester themselves.
    learnerType: normalizeLearnerType(learnerType),
    // Curriculum (Emmanuel, 3 Dec 2026): international parents state
    // the school system the lessons must follow, so the concierge can
    // match a teacher who knows it. Canonical values only
    // (src/utils/curricula.js): an unrecognised value stores as
    // 'Not sure' — a request is never rejected over this field — and
    // an absent one stays null (unset, never invented). The year-group
    // label is the requester's own words for the class ("Year 5"),
    // stored verbatim, trimmed and capped.
    curriculum: normalizeRequestCurriculum(curriculum),
    yearGroupLabel: cleanYearGroupLabel(yearGroupLabel),
    // Phase A landing pages (1 Jan 2027): which offer page sent this
    // request, so the team can tell a diaspora trial or an exam cohort
    // enrolment from a general tutor request at a glance. Whitelisted
    // values only; anything else stores as null, never free text.
    source: ['diaspora', 'exam-cohort'].includes(source) ? source : null,
    offer: ['diaspora-trial', 'diaspora-pack-4', 'diaspora-pack-8', 'exam-cohort-2027'].includes(offer) ? offer : null,
    status: 'Pending Match',
    createdAt: nowIso,
    submittedAt: nowIso
  };

  // L4-2 smart matching: rank the roster against this request NOW, at
  // submission, and persist the shortlist on the record. Matching is
  // best-effort — a matcher failure must never lose the parent's request.
  // Self-match guard: when the requester is a registered tutor-parent,
  // their own teacher profile is removed from the roster first — a user
  // is never matched to themselves.
  const requesterAccount = findRequesterAccount(cleanRequest);
  const ownTeacherProfile = requesterAccount
    ? db.findOne('teachers', t => t.uid === requesterAccount.uid)
    : null;

  // Progress Passport sharing (Phase 5): when a signed-in parent files
  // the request FOR one of their existing learners, the request carries a
  // compact passport summary (lessons so far, subjects, topics covered,
  // current focus) so the newly matched teacher can start from where the
  // learner actually is. Ownership is verified against the requester's
  // own account — a studentId that is not theirs is ignored silently, and
  // a summary failure never loses the request. Only the summary travels;
  // the raw history stays behind the passport's own access control.
  if (studentId && requesterAccount) {
    try {
      const learner = db.findOne('students', s =>
        (s.uid === studentId || s.id === studentId) && s.parentUid === requesterAccount.uid);
      if (learner) {
        cleanRequest.passportContext = buildPassportSummary(db, learner);
      }
    } catch (passportErr) {
      console.error('[CONCIERGE] Passport context failed (request still saved):', passportErr);
    }
  }
  const matchRoster = ownTeacherProfile
    ? db.find('teachers', t => t.uid !== ownTeacherProfile.uid)
    : db.find('teachers');
  let matches = [];
  try {
    matches = matchTutorsForRequest(cleanRequest, matchRoster, { limit: 5 });
  } catch (matchErr) {
    console.error('[CONCIERGE] Smart matching failed (request still saved):', matchErr);
  }
  cleanRequest.matches = matches;
  cleanRequest.matchedTeacherIds = matches.map(m => m.teacherId);
  cleanRequest.matchCount = matches.length;
  cleanRequest.matchedAt = matches.length > 0 ? new Date().toISOString() : null;

  try {
    await db.insert('tutor_requests', cleanRequest);
    console.log(`[CONCIERGE] New tutor request ${requestId} logged for ${cleanRequest.studentClass} - ${cleanRequest.lessonMode} — ${matches.length} smart match(es)`);

    // Notify every Admin in-app (previously this request only hit a
    // console.log — nobody was ever told it existed).
    const subjectsLabel = cleanRequest.subjects.join(', ') || 'tutoring';
    const topMatch = matches[0];
    const landingLabel = cleanRequest.source === 'diaspora'
      ? 'Diaspora trial request: '
      : cleanRequest.source === 'exam-cohort'
        ? 'Exam cohort enrolment: '
        : '';
    const adminBody = `${landingLabel}${cleanRequest.parentName} requested ${subjectsLabel} (${cleanRequest.studentClass}, ${cleanRequest.lessonMode}) in ${cleanRequest.locationCity}.`
      + (topMatch
        ? ` Smart matching found ${matches.length} tutor${matches.length === 1 ? '' : 's'} — top match: ${topMatch.name} (${topMatch.gradeLabel}).`
        : ' Smart matching found no eligible tutors yet — manual matching needed.');
    const admins = db.find('users', u => u.role === 'Admin');
    for (const admin of admins) {
      await createNotification(admin.uid, 'tutor_request', 'New Tutor Request', adminBody);
    }

    // Acknowledge the parent in-app when their request details match a
    // registered account. Wording is honest: an advisor still reviews the
    // shortlist before anyone is assigned.
    const parentAccount = requesterAccount;
    if (parentAccount) {
      await createNotification(parentAccount.uid, 'tutor_request', 'Tutor Request Received',
        `We received your request for ${subjectsLabel} (${cleanRequest.studentClass}). `
        + (matches.length > 0
          ? `Our matching already found ${matches.length} tutor${matches.length === 1 ? '' : 's'} who fit your criteria — an EduVista advisor will review them and contact you shortly.`
          : 'An EduVista advisor will review your request and contact you shortly.'));
    }

    // Funnel E2: email the requester the acknowledgement + their matched
    // teachers, at the address captured in the request itself (the in-app
    // notification above only reaches registered accounts). Rendered from
    // the SAME match results computed at submission and persisted on the
    // record. Best-effort: an email failure never changes the response.
    try {
      const teachersById = {};
      for (const t of matchRoster) {
        const key = t && (t.uid || t.id);
        if (key) teachersById[key] = t;
      }
      sendTutorRequestAcknowledgement({ request: cleanRequest, matches: cleanRequest.source ? [] : matches, teachersById });
    } catch (emailErr) {
      console.error('[CONCIERGE] Tutor-request acknowledgement email failed (request still saved):', emailErr);
    }

    // WhatsApp acknowledgement (Phase 1, env-gated dark): to the number
    // the requester gave on the form — they may have no account, so the
    // recipient is the request's own phone. 'received' always fires;
    // 'matched' only when smart matching found tutors, mirroring the
    // two email subjects above. notifyWhatsApp never throws and no-ops
    // when disabled; dedupe is anchored on the request id.
    await notifyWhatsApp({
      event: 'tutor_request_received',
      dedupeKey: `tutor_request_received:${requestId}`,
      phone: cleanRequest.phone,
      context: { request: cleanRequest },
    });
    if (matches.length > 0 && !cleanRequest.source) {
      await notifyWhatsApp({
        event: 'tutor_request_matched',
        dedupeKey: `tutor_request_matched:${requestId}`,
        phone: cleanRequest.phone,
        context: { request: cleanRequest, matches },
      });
    }

    res.json({ success: true, requestId, matchCount: matches.length, message: "Tutor match request registered successfully. An EduVista advisor will contact you shortly." });
  } catch (err) {
    console.error("Failed to save tutor request:", err);
    res.status(500).json({ error: "Failed to submit request. Please try again or reach out on WhatsApp." });
  }
});

// ── Teacher waitlist (country step in teacher registration) ──────────
// Emmanuel, 3 Dec 2026: "build the country step in teacher registration
// that routes non-Nigerians to the waitlist instead of the NIN/bank
// walls". Teacher registration is open for Nigeria only (Ring 1 of the
// teacher-rings policy in the international expansion plan): the
// onboarding machinery behind it — Dojah NIN verification, Nigerian
// bank payout setup — is Nigerian by construction. A non-Nigerian
// applicant therefore creates NO user account and NO teacher record;
// they leave a waitlist entry here instead (the tutor_requests
// precedent: a lead record, not an account). Entries are the Ring 2
// demand map for the admin dashboard.
const WAITLIST_NAME_MAX = 120;
const WAITLIST_PHONE_MAX = 32;
const WAITLIST_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeWaitlistSubjects(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const value of input) {
    if (typeof value === 'string' && ALL_SUBJECTS.includes(value) && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

function waitlistEntryView(entry) {
  return {
    id: entry.id,
    name: entry.name,
    email: entry.email,
    phone: entry.phone || '',
    country: entry.country,
    ring: entry.ring,
    subjects: entry.subjects || [],
    curricula: entry.curricula || [],
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt || entry.createdAt,
  };
}

// The dedupe read must be trustworthy before it green-lights an
// insert: a miss from a teacher_waitlist cache that never loaded would
// mint a duplicate entry for an email already on the list. Mirrors the
// guarded-users philosophy — a blind cache gets one forced reload,
// and if it is still unreadable the caller refuses honestly (503)
// rather than writing on a guess.
async function findWaitlistEntryByEmail(email) {
  const lookup = () => db.findOne('teacher_waitlist', e => (e.email || '').toLowerCase() === email.toLowerCase());
  let entry = lookup();
  if (entry) return { entry, trusted: true };
  if (getCollectionLoadState()['teacher_waitlist']?.status === 'ok') return { entry: null, trusted: true };
  await refreshCollectionNow('teacher_waitlist');
  entry = lookup();
  return { entry: entry || null, trusted: getCollectionLoadState()['teacher_waitlist']?.status === 'ok' };
}

app.post('/api/teacher-waitlist', publicActionRateLimiter, async (req, res) => {
  try {
    const { name, email, phone, country, subjects, curricula } = req.body || {};

    const cleanName = typeof name === 'string' ? sanitizeText(name).trim().slice(0, WAITLIST_NAME_MAX) : '';
    if (!cleanName) {
      return res.status(400).json({ error: "Your full name is required." });
    }
    const cleanEmail = typeof email === 'string' ? sanitizeText(email).trim() : '';
    if (!WAITLIST_EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: "A valid email address is required — it's how we'll tell you when registration opens for your country." });
    }
    const cleanCountry = cleanWaitlistCountry(country);
    if (!cleanCountry) {
      return res.status(400).json({ error: "Please choose your country of residence." });
    }
    // The ring is computed HERE, from the country — a ring sent by the
    // client is ignored, never trusted.
    const ring = ringForCountry(cleanCountry);
    if (ring === 1) {
      return res.status(400).json({
        error: "Teacher registration is already open for Nigeria — please complete the standard teacher sign-up instead of the waitlist.",
        code: 'REGISTRATION_OPEN',
      });
    }
    const cleanPhone = typeof phone === 'string' ? sanitizeText(phone).trim().slice(0, WAITLIST_PHONE_MAX) : '';
    const cleanSubjects = sanitizeWaitlistSubjects(subjects);
    const cleanCurricula = sanitizeTeacherCurricula(curricula) ?? [];

    const { entry: existing, trusted } = await findWaitlistEntryByEmail(cleanEmail);
    if (!trusted) {
      return res.status(503).json({ error: "We couldn't save your waitlist entry just now. Please try again in a moment." });
    }

    const nowIso = new Date().toISOString();
    if (existing) {
      // Dedupe by email: re-submitting UPDATES the entry — the list
      // never holds two rows for one teacher.
      const updated = await db.update('teacher_waitlist', existing.id, {
        name: cleanName,
        phone: cleanPhone,
        country: cleanCountry,
        ring,
        subjects: cleanSubjects,
        curricula: cleanCurricula,
        updatedAt: nowIso,
      });
      return res.status(200).json({ ok: true, status: 'updated', entry: waitlistEntryView(updated || { ...existing, name: cleanName, phone: cleanPhone, country: cleanCountry, ring, subjects: cleanSubjects, curricula: cleanCurricula, updatedAt: nowIso }) });
    }

    const entry = await db.insert('teacher_waitlist', {
      id: `twl_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      country: cleanCountry,
      ring,
      subjects: cleanSubjects,
      curricula: cleanCurricula,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    sendAdminNotificationEmail("EduVista: New Teacher Waitlist Entry",
      `${cleanName} (${cleanEmail}) from ${cleanCountry} joined the teacher waitlist${cleanSubjects.length ? ` for ${cleanSubjects.join(', ')}` : ''}.`);
    return res.status(201).json({ ok: true, status: 'created', entry: waitlistEntryView(entry) });
  } catch (err) {
    console.error("Teacher waitlist error:", err);
    return res.status(500).json({ error: "Failed to join the waitlist. Please try again." });
  }
});

// GET the teacher waitlist (Admin only) — the Ring 2 demand map:
// who is knocking, from which countries, teaching what.
app.get('/api/teacher-waitlist', authenticateToken, requireRole(['Admin']), (req, res) => {
  const entries = db.find('teacher_waitlist');
  res.json(entries
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(waitlistEntryView));
});

// GET a parent's own Concierge Tutor Requests (matched to their account by
// email / phone — the intake modal is anonymous, so there is no uid on the
// record). Returns a parent-safe shape: no admin notes, no phone numbers.
app.get('/api/tutor-requests/mine', authenticateToken, (req, res) => {
  const account = db.findOne('users', u => u.uid === req.user.uid) || req.user;
  const probe = { email: account.email || req.user.email || '', phone: account.phone || account.whatsapp || '' };
  const email = (probe.email || '').toLowerCase();
  const phoneDigits = String(probe.phone || '').replace(/\D/g, '');
  const mine = db.find('tutor_requests', r => {
    if (email && (r.email || '').toLowerCase() === email) return true;
    if (phoneDigits.length >= 7) {
      const rp = String(r.phone || '').replace(/\D/g, '');
      if (rp && rp.slice(-10) === phoneDigits.slice(-10)) return true;
    }
    return false;
  });
  const shaped = mine
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(r => {
      const decoded = decodeRequestTextFields(r);
      // Home-lessons gate: a proposed tutor is invisible to the parent
      // while the match awaits approval — no name, no assignment
      // timestamp, nothing to arrange a visit around. Matches settled
      // before the gate existed (no awaiting state) stay visible.
      const matchVisible = !isHomeLessonsRequest(r)
        || !r.assignedTeacherId
        || r.matchApprovalStatus !== 'Awaiting Approval';
      const assignedTeacher = (r.assignedTeacherId && matchVisible)
        ? db.findOne('teachers', t => (t.uid || t.id) === r.assignedTeacherId)
        : null;
      return {
        id: r.id,
        subjects: decoded.subjects || [],
        studentClass: decoded.studentClass || '',
        lessonMode: decoded.lessonMode || '',
        timezone: r.timezone || 'Africa/Lagos',
        locationCity: decoded.locationCity || '',
        status: r.status || 'Pending Match',
        createdAt: r.createdAt,
        matchCount: r.matchCount ?? (Array.isArray(r.matches) ? r.matches.length : 0),
        assignedTeacherId: matchVisible ? (r.assignedTeacherId || null) : null,
        assignedTeacherName: assignedTeacher ? assignedTeacher.name : null,
        assignedAt: matchVisible ? (r.assignedAt || null) : null
      };
    });
  res.json(shaped);
});

// GET View Concierge Tutor Requests (for Admin)
// Text fields are entity-repaired on read (decodeRequestTextFields) so
// cards render the real characters; the stored records are untouched.
app.get('/api/tutor-requests', authenticateToken, requireRole(['Admin']), (req, res) => {
  const requests = db.find('tutor_requests');
  res.json(requests
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(decodeRequestTextFields));
});

// PATCH Update Concierge Tutor Request Status / Match
//
// Home-lessons gate (see the note at isHomeLessonsRequest): assigning a
// tutor to a home request only PROPOSES the match — matchApprovalStatus
// 'Awaiting Approval', the status held back from 'Matched', and nobody
// notified. A separate admin decision settles it, sent as
// { matchDecision: 'approve' } or
// { matchDecision: 'disapprove', matchDecisionReason }:
//   - approve → the match is final: status 'Matched', the decision is
//     logged, and the assignment notifications fire NOW (teacher +
//     parent), exactly as an online assignment fires them;
//   - disapprove → a reason is REQUIRED; the tutor is unassigned, the
//     request returns to 'Pending Match' for a fresh search, and the
//     decision (admin, tutor, reason, timestamp) is appended to
//     matchApprovalLog, the audit trail on the record.
// Online requests are untouched: assignment is the match, as before.
//
// Decline Request (Emmanuel, 4 Dec 2026): the gate above decides a
// proposed MATCH; this decides the REQUEST itself, sent as
// { requestDecision: 'decline', requestDecisionReason }:
//   - a reason is REQUIRED (recorded with the decision, admin/audit
//     only — the requester receives the courteous platform message);
//   - only a request still awaiting its match ('Pending Match' or
//     'Contacted') can be declined — a 'Matched' request has a live
//     assignment and a 'Closed'/'Declined' one is already settled;
//   - the status becomes the terminal 'Declined', any unapproved
//     proposal is cleared (its tutor was never notified, and is not
//     notified now), the decision is appended to requestDecisionLog,
//     and the requester is notified in-app (when registered) and by
//     email (notifyRequestDeclined). The request stays visible to the
//     parent in /api/tutor-requests/mine, shown as Declined.
// 'Declined' can ONLY be reached through this decision: the generic
// status path below refuses it as a target and refuses to move a
// declined request anywhere else.
app.patch('/api/tutor-requests/:id', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { id } = req.params;
  const { status, adminNotes, matchedTeacherIds, assignedTeacherId, matchDecision, matchDecisionReason, requestDecision, requestDecisionReason } = req.body;
  const request = db.findOne('tutor_requests', r => r.id === id);
  if (!request) {
    return res.status(404).json({ error: "Tutor request not found." });
  }
  const homeLessons = isHomeLessonsRequest(request);
  const awaitingApproval = homeLessons
    && Boolean(request.assignedTeacherId)
    && request.matchApprovalStatus === 'Awaiting Approval';
  const nowIso = new Date().toISOString();
  const adminEmail = req.user.email || null;
  const existingLog = Array.isArray(request.matchApprovalLog) ? request.matchApprovalLog : [];

  // ── The request decision (Decline Request) ─────────────────────────
  if (requestDecision !== undefined) {
    if (requestDecision !== 'decline') {
      return res.status(400).json({ error: "requestDecision must be 'decline'." });
    }
    if (request.status === 'Declined') {
      return res.status(400).json({ error: "This request has already been declined." });
    }
    if (request.status !== 'Pending Match' && request.status !== 'Contacted') {
      return res.status(400).json({ error: `A request with status '${request.status}' cannot be declined — only a request still awaiting a match can.` });
    }
    const reason = typeof requestDecisionReason === 'string' ? requestDecisionReason.trim() : '';
    if (!reason) {
      return res.status(400).json({ error: "A reason is required to decline a request — it is recorded with the decision." });
    }
    // A proposal may be pending on this request (home-lessons gate):
    // it is cleared with the decline, and its tutor — never notified
    // of the proposal — is named on the audit entry only.
    const proposedTeacher = request.assignedTeacherId
      ? db.findOne('teachers', t => (t.uid || t.id) === request.assignedTeacherId)
      : null;
    const existingDecisionLog = Array.isArray(request.requestDecisionLog) ? request.requestDecisionLog : [];
    const updatedReq = await db.update('tutor_requests', request.id, {
      status: 'Declined',
      assignedTeacherId: null,
      assignedAt: null,
      matchApprovalStatus: null,
      requestDecisionLog: [...existingDecisionLog, {
        action: 'declined',
        teacherId: request.assignedTeacherId || null,
        teacherName: proposedTeacher ? proposedTeacher.name : null,
        byUid: req.user.uid,
        byEmail: adminEmail,
        reason,
        at: nowIso
      }],
      updatedAt: nowIso
    });
    if (!updatedReq) return res.status(500).json({ error: "Failed to update tutor request. Please try again." });
    await notifyRequestDeclined(updatedReq);
    return res.json({ success: true, message: "Request declined. The requester has been notified.", request: decodeRequestTextFields(updatedReq) });
  }

  // ── The approval decision ──────────────────────────────────────────
  if (matchDecision !== undefined) {
    if (matchDecision !== 'approve' && matchDecision !== 'disapprove') {
      return res.status(400).json({ error: "matchDecision must be 'approve' or 'disapprove'." });
    }
    if (!awaitingApproval) {
      return res.status(400).json({ error: "This request has no home-lessons match awaiting approval." });
    }
    const proposedTeacher = db.findOne('teachers', t => (t.uid || t.id) === request.assignedTeacherId);
    const decisionEntry = {
      teacherId: request.assignedTeacherId,
      teacherName: proposedTeacher ? proposedTeacher.name : null,
      byUid: req.user.uid,
      byEmail: adminEmail,
      at: nowIso
    };
    if (matchDecision === 'disapprove') {
      const reason = typeof matchDecisionReason === 'string' ? matchDecisionReason.trim() : '';
      if (!reason) {
        return res.status(400).json({ error: "A reason is required to disapprove a match — it is recorded with the decision." });
      }
      const updatedReq = await db.update('tutor_requests', request.id, {
        assignedTeacherId: null,
        assignedAt: null,
        matchApprovalStatus: null,
        status: 'Pending Match',
        matchApprovalLog: [...existingLog, { action: 'disapproved', ...decisionEntry, reason }],
        updatedAt: nowIso
      });
      if (!updatedReq) return res.status(500).json({ error: "Failed to update tutor request. Please try again." });
      // The proposed tutor was never told about the proposal, so a
      // disapproval notifies nobody — the record and its log are the
      // trail, and the request is ready for a fresh tutor search.
      return res.json({ success: true, message: "Match disapproved. The request is back to Pending Match for a fresh tutor search.", request: decodeRequestTextFields(updatedReq) });
    }
    const updatedReq = await db.update('tutor_requests', request.id, {
      matchApprovalStatus: 'Approved',
      matchApprovedBy: req.user.uid,
      matchApprovedAt: nowIso,
      status: 'Matched',
      matchApprovalLog: [...existingLog, { action: 'approved', ...decisionEntry }],
      updatedAt: nowIso
    });
    if (!updatedReq) return res.status(500).json({ error: "Failed to update tutor request. Please try again." });
    // The match becomes final NOW — the assignment notifications fire
    // here, on approval, not at proposal time.
    await notifyTutorAssignment(updatedReq, updatedReq.assignedTeacherId);
    return res.json({ success: true, message: "Match approved. The tutor and parent have been notified.", request: decodeRequestTextFields(updatedReq) });
  }

  // 'Declined' is terminal and is reached ONLY through the decline
  // decision above — the generic status path can neither set it (that
  // would skip the required reason and the requester notification)
  // nor move a declined request back into the working queue.
  if (status === 'Declined') {
    return res.status(400).json({ error: "Use the Decline Request action to decline a request — a reason is recorded and the requester is notified." });
  }
  if (request.status === 'Declined') {
    return res.status(400).json({ error: "This request has been declined and is closed." });
  }

  const updates = {};
  if (status) updates.status = sanitizeText(status);
  if (adminNotes !== undefined) updates.adminNotes = sanitizeText(adminNotes);
  if (Array.isArray(matchedTeacherIds)) updates.matchedTeacherIds = matchedTeacherIds;
  const isNewAssignment = assignedTeacherId && assignedTeacherId !== request.assignedTeacherId;

  // A bare status flip must not quietly finalise a gated match: while a
  // home proposal awaits its decision, 'Matched' can only arrive via
  // the approve decision above (a NEW assignment in the same call
  // re-enters the gate as a fresh proposal instead).
  if (status === 'Matched' && awaitingApproval && !isNewAssignment) {
    return res.status(400).json({ error: "This home-lessons match is awaiting approval. Approve the match to confirm it, or disapprove it to return the request to tutor search." });
  }

  if (assignedTeacherId) {
    updates.assignedTeacherId = sanitizeText(assignedTeacherId);
    updates.assignedAt = nowIso;
    // Assigning a tutor IS the match — move the request to the status the
    // existing admin UI understands when the caller didn't set one.
    if (!status) updates.status = 'Matched';
  }

  // Home-lessons gate: a new assignment is a proposal, not a match.
  // Hold the status back from 'Matched', stamp the awaiting state and
  // log the proposal; the notifications wait for the decision.
  if (isNewAssignment && homeLessons) {
    const proposedTeacher = db.findOne('teachers', t => (t.uid || t.id) === updates.assignedTeacherId);
    if (updates.status === 'Matched' || !status) {
      updates.status = request.status || 'Pending Match';
    }
    updates.matchApprovalStatus = 'Awaiting Approval';
    updates.matchApprovalLog = [...existingLog, {
      action: 'proposed',
      teacherId: updates.assignedTeacherId,
      teacherName: proposedTeacher ? proposedTeacher.name : null,
      byUid: req.user.uid,
      byEmail: adminEmail,
      at: nowIso
    }];
  }
  updates.updatedAt = nowIso;

  const updatedReq = await db.update('tutor_requests', request.id, updates);
  if (!updatedReq) return res.status(500).json({ error: "Failed to update tutor request. Please try again." });

  // Tell the assigned teacher and the parent (when they have an account).
  // Online matches fire this at assignment; home-lessons matches fire
  // it at approval (above). Best-effort: notification failures never
  // fail the assignment.
  if (isNewAssignment && !homeLessons) {
    await notifyTutorAssignment(updatedReq, updates.assignedTeacherId);
  }
  res.json({ success: true, message: "Request updated successfully.", request: decodeRequestTextFields(updatedReq) });
});

// POST Submit Post-Lesson Notes & Assessment (Pedagogical Accountability)
app.post('/api/sessions/notes', authenticateToken, async (req, res) => {
  const { sessionId, topic, graspScore, homework, homeworkDue, parentNotes } = req.body;
  if (!sessionId) {
    return res.status(400).json({ error: "Session ID is required." });
  }
  const noteData = {
    topic: sanitizeText(topic || 'Topic Review'),
    graspScore: Number(graspScore) || 5,
    homework: sanitizeText(homework || ''),
    homeworkDue: homeworkDue ? sanitizeText(homeworkDue) : '',
    parentNotes: sanitizeText(parentNotes || ''),
    loggedAt: new Date().toISOString()
  };
  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found — lesson notes were NOT saved." });
  }
  // IDOR guard (F-06): previously ANY authenticated account could
  // overwrite ANY session's lesson notes. Only the session's own teacher
  // or parent (its participants), or an Admin, may write them.
  if (req.user.role !== 'Admin' && session.teacherId !== req.user.uid && session.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not a participant of this session." });
  }
  const updatedSession = await db.update('sessions', session.id, { lessonNotes: noteData });
  if (!updatedSession) {
    return res.status(500).json({ error: "Failed to save lesson notes. Please try again." });
  }
  res.json({ success: true, lessonNotes: noteData });
});

// GET single teacher public profile
// Teacher payout bank account reads (Build 4) — registered BEFORE
// /api/teachers/:uid on purpose: the public :uid route below would
// otherwise capture 'banks' and 'bank-account' as a teacher uid.
// GET the Nigerian bank list (Paystack's own codes, static fallback).
app.get('/api/teachers/banks', authenticateToken, async (req, res) => {
  const client = createBankAccountClient(process.env);
  const banks = await client.listBanks();
  res.json({ banks });
});

// GET the signed-in teacher's own account — masked view only.
app.get('/api/teachers/bank-account', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const teacher = db.findOne('teachers', t => t.uid === req.user.uid || t.id === req.user.uid);
  const view = bankAccountView(teacher);
  res.json({ hasBankAccount: Boolean(view), bankAccount: view });
});

// Real teaching telemetry for a single teacher record — the same
// derivation buildPublicTeacherRecord applies on the list path
// (completed lessons; distinct students across them, keyed by
// studentId else parent+name). The single-record profile handlers
// use this so the profile's lessons/students lines render from the
// same real numbers the cards show.
function teacherTeachingStats(teacher) {
  const sessions = db.find('sessions', s => s.teacherId === teacher.uid || (teacher.id && teacher.id !== teacher.uid && s.teacherId === teacher.id));
  const completed = sessions.filter(s => s.status === 'Completed');
  const studentKeys = new Set();
  for (const s of completed) {
    if (s.studentId) studentKeys.add(`id:${s.studentId}`);
    else if (s.parentId) studentKeys.add(`pn:${s.parentId}:${String(s.studentName || '').trim().toLowerCase()}`);
  }
  return { completedSessionsCount: completed.length, studentsTaught: studentKeys.size };
}

// GET the signed-in tutor's own application record, resolved from
// the token identity alone (no client-presented uid): identity
// variants can never 403 a tutor out of their saved details.
app.get('/api/teachers/application-record', authenticateToken, async (req, res) => {
  const blind = await refreshDashboardCollections(['teachers', 'users']);
  if (blind.length) return respondDataUnavailable(res, blind, 'Your application record');
  const teacher = resolveOwnTeacherRecord(db, req.user);
  if (!teacher) return res.status(404).json({ error: "No teacher record yet." });
  const { bankDetails, bankAccount, passwordHash, salt, ...ownTeacher } = teacher;
  res.json({ teacher: { ...ownTeacher, bankAccount: bankAccountView(teacher) } });
});

app.get('/api/teachers/:uid', (req, res) => {
  const { uid } = req.params;
  let teacher = db.findOne('teachers', t => t.uid === uid || t.id === uid);
  if (!teacher) {
    teacher = SEED_TEACHERS.find(t => t.uid === uid || t.id === uid || String(t.id) === uid);
  }
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  // Same approval gate as the public directory (F-04): pending/rejected
  // profiles are not publicly readable by direct uid either.
  if (!isApprovedTeacher(teacher)) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  // Featuring gate (5 Dec 2026): same rule as by-username — a public
  // profile resolves only for a featured teacher. Gate reversal
  // (9 Dec 2026): the 7 Dec relist override is retired — an incomplete
  // application does not resolve publicly; the payload states the
  // DERIVED completeness, never a hardcoded true. An admin-hidden
  // teacher (hiddenByAdmin veto, 9 Dec 2026) answers the same 404.
  if (!isRegistrationComplete(teacher) || teacher.featured === false || teacher.hiddenByAdmin === true || isOwnerTestTeacher(teacher)) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  const uidProfileStages = applicationStageBooleans(teacher);
  res.json(sanitizePublicTeacher(teacher, {
    onlinePresenceUrl: onlinePresenceUrl(teacher),
    applicationStages: uidProfileStages,
    registrationComplete: isRegistrationComplete(teacher),
    grade: getTeacherGrade(teacher).grade,
    lessonModes: Array.isArray(teacher.lessonModes) && teacher.lessonModes.length > 0 ? teacher.lessonModes : ['online'],
    ...teacherTeachingStats(teacher),
    // The public profile's weekly availability strip reads this flag:
    // it renders ONLY a grid the teacher actually declared, never
    // the display default substituted below (9 Dec 2026).
    availabilityDeclared: hasDeclaredAvailability(teacher),
    availability: (teacher.availability && Object.keys(teacher.availability).length > 0) ? teacher.availability : {
      "Monday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Tuesday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Wednesday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Thursday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Friday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Saturday": ["10:00 AM", "12:00 PM", "2:00 PM", "4:00 PM"],
      "Sunday": ["12:00 PM", "2:00 PM", "4:00 PM"]
    },
    avatar: getTeacherAvatar(teacher.avatar, teacher.name)
  }));
});

// POST optimize bio using Gemini AI — graceful (DNG gap): no key,
// timeout, empty or failed AI returns the bio UNCHANGED with
// aiAvailable:false, never a 500 and never re-badged as AI.
app.post('/api/teachers/optimize-bio', authenticateToken, aiRateLimiter, requireRole(['Teacher']), async (req, res) => {
  const bio = typeof req.body?.bio === 'string' ? req.body.bio.slice(0, 4000) : '';
  if (!bio.trim()) return res.status(400).json({ error: "Bio content is required." });
  const unchanged = (message) => res.json({ optimized: bio, aiAvailable: false, message });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return unchanged("AI bio help is currently unavailable, so your bio is unchanged. Use the quality tips below it.");
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ contents: [{ parts: [{ text: `Revise this teacher bio for parents. Keep every fact, invent nothing, under 150 words.\n\n${bio}` }] }] })
    });
    if (!response.ok) return unchanged("AI bio help could not be reached, so your bio is unchanged.");
    const data = await response.json();
    const optimized = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!optimized) return unchanged("AI bio help returned nothing, so your bio is unchanged.");
    return res.json({ optimized, aiAvailable: true, message: "AI suggestion — review it before saving." });
  } catch (err) {
    console.error("Gemini bio optimization error:", err?.message || err);
    return unchanged("AI bio help could not be reached, so your bio is unchanged.");
  }
});

// POST lesson plan/note draft — AI when configured, honest template
// otherwise. Never saved server-side; teacher edits before saving.
app.post('/api/teachers/lesson-draft', authenticateToken, aiRateLimiter, requireRole(['Teacher']), async (req, res) => {
  const { subject, topic, level, kind } = req.body || {};
  const fallback = templateLessonDraft({ subject, topic, level, kind: kind === 'note' ? 'note' : 'plan' });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.json({ ...fallback, message: "AI lesson help is unavailable — here is a template draft to edit. Not AI-generated." });
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ contents: [{ parts: [{ text: `Write a concise ${kind === 'note' ? 'lesson note' : 'lesson plan'} as JSON with keys title, objectives, activities, assessment, notes. Subject: ${String(subject||'').slice(0,80)} Topic: ${String(topic||'').slice(0,120)} Level: ${String(level||'').slice(0,60)}. JSON only.` }] }] })
    });
    if (!response.ok) throw new Error(`ai ${response.status}`);
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(text.replace(/^```json\s*|```$/g, '').trim());
    if (!parsed.title || !parsed.objectives) throw new Error('ai shape');
    return res.json({ aiAvailable: true, source: 'ai', draft: { ...fallback.draft, ...parsed, subject: fallback.draft.subject, classLevel: fallback.draft.classLevel }, message: "AI draft — review and edit before saving." });
  } catch (err) {
    console.error("Lesson draft AI error:", err?.message || err);
    return res.json({ ...fallback, message: "AI lesson help could not be reached — here is a template draft to edit. Not AI-generated." });
  }
});

// POST Update teacher profile (builder)
app.post('/api/teachers/profile', authenticateToken, requireRole(['Teacher']), requireOwnerOrAdmin, async (req, res) => {
  // Token identity governs (Joy Akhaze, 29 Dec 2026): a client-presented
  // uid in any variant form (Firebase, duplicate record, storage id)
  // must never 403 a tutor out of their own application. Only an Admin
  // may act on a presented uid; everyone else writes to their own record.
  const uid = req.user.role === 'Admin' ? req.body?.uid : req.user.uid;
  const { name, username, location, rate, rateUsd, subjects, curricula, gradeLevels, languages, bio, avatar, videoUrl, classroomLink, recordingTool, availability, socialLinks, videoStandardMet, photoStandardMet, govIdUrl, degreeUrl, cvUrl, yearsExperience, qualification, qualificationInstitution, subjectQualifications, examBodies, interviewAnswer, tutorQuestionAnswers, introVideoYoutubeUrl } = req.body;
  // The application (5 Dec 2026): a submitted intro-video link must be
  // a playable YouTube URL — refused at capture, never stored.
  const profileYouTubeUrl = typeof introVideoYoutubeUrl === 'string' ? introVideoYoutubeUrl.trim() : '';
  if (profileYouTubeUrl) {
    const verdict = validateYouTubeIntroUrl(profileYouTubeUrl);
    if (!verdict.ok) {
      return res.status(400).json({ error: verdict.error });
    }
  }
  // Dual pricing: the optional USD international rate (minor units /
  // cents, like `rate`). Absent keeps the stored value; an explicit
  // unusable value is refused, never silently stored.
  const rateUsdInput = normalizeRateUsdMinorInput(rateUsd);
  if (rateUsdInput.error) {
    return res.status(400).json({ error: rateUsdInput.error });
  }
  if (rate !== undefined && cleanRateMinor(rate) === null) {
    return res.status(400).json({ error: "Please enter a valid hourly rate." });
  }
  for (const linkValue of [classroomLink, avatar, videoUrl]) {
    if (linkValue !== undefined && !isSafeLinkValue(linkValue)) {
      return res.status(400).json({ error: "One of the links provided is not a valid web link." });
    }
  }
  // Bio maximum (Emmanuel, 4 Dec 2026): a submitted bio over the cap is
  // refused with a clear error — never silently truncated. A teacher
  // whose STORED bio predates the cap is therefore held to it on their
  // next profile save (the editor counter shows the overage; the save
  // succeeds once the bio is within the limit). Saves that do not
  // submit a bio (e.g. availability-only) are untouched.
  if (typeof bio === 'string' && bio.trim() !== '') {
    const cleanedProfileBio = decodeBioEntities(sanitizeText(bio));
    if (!isBioWithinMax(cleanedProfileBio)) {
      return res.status(400).json({ error: bioTooLongMessage(cleanedProfileBio) });
    }
    // Platform boilerplate is never a bio (5 Dec 2026): the forms'
    // own guidance text reached a live teacher's bio verbatim; it is
    // refused here so no client can store it again.
    if (isPlatformBioBoilerplate(cleanedProfileBio)) {
      return res.status(400).json({ error: bioBoilerplateMessage() });
    }
  }
  // Canonical numeric years of experience when a sane value was submitted;
  // null means "not provided / not usable" and never overwrites the record.
  const submittedYears = normalizeYearsExperience(yearsExperience);
  let teacher = (req.user.role === 'Admin' ? null : resolveOwnTeacherRecord(db, req.user))
    || db.findOne('teachers', t => t.uid === uid || t.id === uid);
  if (!teacher) {
    // A first profile save that CLAIMS a public username must pass the
    // same share-kit rules as a rename (src/utils/teacherUsername.js):
    // strict shape, and uniqueness across current usernames AND reserved
    // previous usernames, so a new record can never squat on a link that
    // is already in circulation.
    if (username !== undefined && username !== null && String(username).trim() !== '') {
      const verdict = validateUsername(username);
      if (!verdict.ok) return res.status(400).json({ error: verdict.error });
      if (isUsernameTaken(db.find('teachers'), verdict.username)) {
        return res.status(400).json({ error: USERNAME_ERRORS.taken });
      }
    }
    const user = db.findOne('users', u => u.uid === uid || u.id === uid);
    teacher = await db.insert('teachers', {
      id: uid,
      uid,
      name: name ? sanitizeText(name) : (user?.displayName || 'Educator'),
      username: username ? normalizeUsername(username) : (user?.username || ''),
      location: location ? sanitizeText(location) : 'Nigeria',
      rate: rate !== undefined ? cleanRateMinor(rate) : 400000,
      rateUsd: rateUsdInput.provided ? rateUsdInput.value : 0,
      subjects: cleanStringArray(subjects) ?? [],
      // Canonical curricula only (src/utils/curricula.js): the profile
      // pickers offer the canonical list, and anything else submitted
      // is dropped here — never stored, never displayed as a claim.
      curricula: sanitizeTeacherCurricula(curricula) ?? [],
      // Per-class declaration (src/utils/homeLevels.js): only the
      // known class ids ('early', '1'–'12') are ever stored.
      gradeLevels: sanitizeGradeLevels(gradeLevels) ?? [],
      languages: cleanStringArray(languages, 20, 40) ?? ['English'],
      bio: bio ? decodeBioEntities(sanitizeText(bio)) : '',
      avatar: avatar !== undefined ? avatar : (user?.avatar || ''),
      // The application fields (5 Dec 2026), sanitized via the shared
      // module; the YouTube link mirrors into videoUrl for playback.
      qualification: sanitizeQualificationText(qualification) ?? '',
      qualificationInstitution: sanitizeQualificationText(qualificationInstitution) ?? '',
      subjectQualifications: sanitizeSubjectQualifications(subjectQualifications) ?? {},
      examBodies: sanitizeExamBodies(examBodies) ?? [],
      interviewAnswer: sanitizeInterviewAnswer(interviewAnswer) ?? '',
      tutorQuestionAnswers: sanitizeTutorQuestionAnswers(tutorQuestionAnswers) ?? {},
      introVideoYoutubeUrl: profileYouTubeUrl,
      videoUrl: profileYouTubeUrl ? decodeVideoUrl(profileYouTubeUrl) : (videoUrl !== undefined ? decodeVideoUrl(videoUrl) : ''),
      classroomLink: classroomLink !== undefined ? classroomLink : '',
      recordingTool: recordingTool !== undefined ? recordingTool : 'recordly.site',
      availability: cleanAvailability(availability) ?? {},
      ...(submittedYears !== null ? { yearsExperience: submittedYears } : {}),
      // A profile save must NEVER self-verify a teacher. New records created
      // here start as pending_approval until an admin vets them.
      status: 'pending_approval',
      verified: false
    });
    return res.json(teacher);
  }

  // Username changes go through the share-kit rules: strict validation,
  // uniqueness across current usernames AND reserved previous usernames,
  // and the outgoing name is kept as a permanent alias (previousUsernames)
  // so links the teacher has already shared keep working. A save that does
  // not change the username skips all of this — availability-only saves
  // from the scheduling panel are unaffected.
  let cleanUsername = teacher.username;
  let renamedPreviousUsernames;
  if (username !== undefined && username !== null && String(username).trim() !== '') {
    const requested = normalizeUsername(username);
    const current = teacher.username ? normalizeUsername(teacher.username) : '';
    if (requested !== current) {
      const verdict = validateUsername(username);
      if (!verdict.ok) return res.status(400).json({ error: verdict.error });
      if (isUsernameTaken(db.find('teachers'), verdict.username, teacher.id)) {
        return res.status(400).json({ error: USERNAME_ERRORS.taken });
      }
      cleanUsername = verdict.username;
      renamedPreviousUsernames = nextPreviousUsernames(teacher, verdict.username);
    }
  }
  // Years of experience is compulsory (Emmanuel, 4 Dec 2026): a profile
  // save must leave the record WITH a value — submitted now or already
  // stated on it. A save that omits the field while the record carries
  // it keeps it (below); a save with neither is refused. The gate only
  // engages when the request actually submits profile fields — a
  // partial save through this endpoint that touches none of them
  // (e.g. the dashboard's availability-only save) is not a profile
  // submission and is never blocked by it.
  const engagesProfile = ['name', 'username', 'bio', 'subjects', 'rate', 'yearsExperience', 'avatar', 'videoUrl', 'location']
    .some((k) => req.body[k] !== undefined);
  if (engagesProfile && submittedYears === null && applicationYearsExperience(teacher) === null) {
    return res.status(400).json({ error: "Years of experience is required — please enter how many years you have been teaching." });
  }
  const updated = await db.update('teachers', teacher.id, {
    name: name ? sanitizeText(name) : teacher.name,
    username: cleanUsername || teacher.username,
    ...(renamedPreviousUsernames !== undefined ? { previousUsernames: renamedPreviousUsernames } : {}),
    location: location ? sanitizeText(location) : teacher.location,
    rate: rate !== undefined ? cleanRateMinor(rate) : teacher.rate,
    rateUsd: rateUsdInput.provided ? rateUsdInput.value : (teacher.rateUsd || 0),
    subjects: cleanStringArray(subjects) ?? teacher.subjects,
    // Canonical curricula only (src/utils/curricula.js): a submitted
    // array is stored as its canonical subset; a non-array submission
    // keeps the value already on record.
    curricula: sanitizeTeacherCurricula(curricula) ?? teacher.curricula,
    // Per-class declaration (src/utils/homeLevels.js): same contract
    // as curricula — a submitted array stores as its known-id subset
    // (an empty array is a deliberate un-declaration); a non-array
    // submission keeps the declaration already on record.
    gradeLevels: sanitizeGradeLevels(gradeLevels) ?? teacher.gradeLevels,
    languages: cleanStringArray(languages, 20, 40) ?? teacher.languages,
    bio: bio !== undefined ? decodeBioEntities(sanitizeText(bio)) : teacher.bio,
    avatar: avatar !== undefined ? avatar : teacher.avatar,
    // The application fields (5 Dec 2026): an absent field keeps the
    // value on record; a submitted one is stored sanitized. A new
    // YouTube link also mirrors into videoUrl so the profile plays
    // the application video.
    qualification: sanitizeQualificationText(qualification) ?? teacher.qualification,
    qualificationInstitution: sanitizeQualificationText(qualificationInstitution) ?? teacher.qualificationInstitution,
    subjectQualifications: sanitizeSubjectQualifications(subjectQualifications) ?? teacher.subjectQualifications,
    examBodies: sanitizeExamBodies(examBodies) ?? teacher.examBodies,
    interviewAnswer: sanitizeInterviewAnswer(interviewAnswer) ?? teacher.interviewAnswer,
    tutorQuestionAnswers: sanitizeTutorQuestionAnswers(tutorQuestionAnswers) ?? (teacher.tutorQuestionAnswers || {}),
    introVideoYoutubeUrl: profileYouTubeUrl || teacher.introVideoYoutubeUrl || "",
    // A blank profile video field never wipes a submitted application
    // video: the dashboard always sends the field, and a teacher whose
    // mirror was empty would otherwise re-blank it on every save,
    // keeping their submitted upload invisible (Modesayo, 28 Dec 2026).
    videoUrl: profileYouTubeUrl ? decodeVideoUrl(profileYouTubeUrl) : (videoUrl ? decodeVideoUrl(videoUrl) : resolveIntroVideoUrl(teacher)),
    classroomLink: classroomLink !== undefined ? classroomLink : teacher.classroomLink,
    recordingTool: recordingTool !== undefined ? recordingTool : teacher.recordingTool,
    availability: availability !== undefined ? (cleanAvailability(availability) ?? teacher.availability) : teacher.availability,
    socialLinks: socialLinks !== undefined ? (cleanSocialLinks(socialLinks) ?? teacher.socialLinks) : teacher.socialLinks,
    videoStandardMet: videoStandardMet !== undefined ? videoStandardMet === true : teacher.videoStandardMet,
    photoStandardMet: photoStandardMet !== undefined ? photoStandardMet === true : teacher.photoStandardMet,
    // Onboarding documents persist (Emmanuel, 4 Dec 2026): for the
    // document fields a blank string means "the form had nothing to
    // say", never "delete the saved document" — a new uploaded URL
    // (truthy) replaces; blank/absent keeps what is on record.
    govIdUrl: govIdUrl ? govIdUrl : teacher.govIdUrl,
    degreeUrl: degreeUrl ? degreeUrl : teacher.degreeUrl,
    cvUrl: cvUrl ? cvUrl : teacher.cvUrl,
    // A sane submitted value wins; an absent/invalid one keeps the value
    // already on record (never clobbered with garbage).
    yearsExperience: submittedYears !== null ? submittedYears : teacher.yearsExperience
  });

  // Re-featuring (5 Dec 2026): same rule as the onboard path — the
  // purge flag clears in the save path when the saved record is
  // registration-complete.
  let finalProfileRecord = updated;
  if (updated && updated.featured === false && isRegistrationComplete(updated)) {
    finalProfileRecord = await db.update('teachers', teacher.id, { featured: true, unfeaturedAt: null }) || updated;
  }

  const user = db.findOne('users', u => u.uid === uid || u.id === uid);
  if (user) {
    const userUpdates = {};
    if (avatar !== undefined) { userUpdates.avatar = avatar; userUpdates.photoURL = avatar; }
    if (name) userUpdates.displayName = sanitizeText(name);
    if (cleanUsername) userUpdates.username = cleanUsername;
    if (Object.keys(userUpdates).length > 0) {
      await db.update('users', user.id, userUpdates);
    }
  }

  // Same masking rule as the dashboard/onboard payloads: a stored payout
  // bank account is represented to clients only by its masked view.
  const { bankDetails: _profileBankDetails, ...updatedForClient } = finalProfileRecord;
  res.json({ ...updatedForClient, bankAccount: bankAccountView(finalProfileRecord) });
});

// POST waitlist submission
app.post('/api/waitlist', publicActionRateLimiter, async (req, res) => {
  const email = cleanString(req.body?.email, 254).toLowerCase();
  const name = cleanString(req.body?.name, 120);
  const role = ['Parent', 'Teacher', 'Student'].includes(req.body?.role) ? req.body.role : 'Parent';
  if (!isValidEmail(email) || name.length < 2) {
    return sendError(res, 400, 'A valid email and your name are required.');
  }
  await db.insert('waitlist', { email, name, role, createdAt: new Date().toISOString() });
  sendAdminNotificationEmail("EduVista: New Waitlist Entry",
    `${name} (${email}) joined the waitlist as ${role}.`);
  res.json({ success: true, message: "Added to waitlist." });
});



// POST application autosave + funnel event (22 Dec 2026): saves each
// step's meaningful values to the teacher record as they go (never
// blank-wipes, never changes status/approval), so progress survives
// device/browser loss and admin can see where a teacher is stuck.
app.post('/api/teachers/application-autosave', authenticateToken, requireRole(['Teacher', 'Parent']), requireOwnerOrAdmin, async (req, res) => {
  const { event } = req.body || {};
  const uid = req.user.role === 'Admin' ? req.body?.uid : req.user.uid;
  // Identity variants (Glory Bassey, 29 Dec 2026): the record found by
  // application-record may carry a storage id / email variant, not the
  // token uid. Resolve the same way here or autosave creates a duplicate
  // / 404s while the form shows the saved record.
  let teacher = resolveOwnTeacherRecord(db, req.user) || db.findOne('teachers', t => t.uid === uid || t.id === uid);
  if (!teacher) {
    const accountUser = resolveUserRecord(db, { uid, email: req.user?.email });
    if (!accountUser) return res.status(404).json({ error: "Teacher profile not found." });
    teacher = await db.insert('teachers', { uid, name: accountUser.displayName || '', subjects: [], curricula: [], rate: 0, bio: '', avatar: '', availability: {}, languages: ['English'], verified: false, status: 'onboarding' });
  }
  const patch = autosavePatch(req.body);
  // Sanitize structured fields through the same cleaners as submit.
  if (patch.subjects) patch.subjects = cleanStringArray(patch.subjects) ?? teacher.subjects;
  if (patch.curricula) patch.curricula = sanitizeTeacherCurricula(patch.curricula) ?? teacher.curricula;
  if (patch.gradeLevels) patch.gradeLevels = sanitizeGradeLevels(patch.gradeLevels) ?? teacher.gradeLevels;
  if (patch.availability) patch.availability = cleanAvailability(patch.availability) ?? teacher.availability;
  if (patch.username) {
    // Autosaved username: store only a valid, unclaimed one. An invalid
    // or taken name is dropped from the patch (submit still validates
    // and explains) rather than failing the whole autosave.
    const verdict = validateUsername(patch.username);
    if (!verdict.ok || isUsernameTaken(db.find('teachers'), verdict.username, teacher.id)) delete patch.username;
    else patch.username = verdict.username;
  }
  // Merge, never replace: a partial object from one step must not wipe
  // links/answers saved from another (29 Dec 2026 audit).
  if (patch.socialLinks) patch.socialLinks = { ...(teacher.socialLinks || {}), ...(cleanSocialLinks(patch.socialLinks) ?? {}) };
  if (patch.subjectQualifications) patch.subjectQualifications = { ...(teacher.subjectQualifications || {}), ...(sanitizeSubjectQualifications(patch.subjectQualifications) ?? {}) };
  if (patch.tutorQuestionAnswers) patch.tutorQuestionAnswers = { ...(teacher.tutorQuestionAnswers || {}), ...(sanitizeTutorQuestionAnswers(patch.tutorQuestionAnswers) ?? {}) };
  if (patch.examBodies) patch.examBodies = sanitizeExamBodies(patch.examBodies) ?? teacher.examBodies;
  for (const f of ['name','location','whatsapp','bio','qualification','qualificationInstitution','interviewAnswer']) if (patch[f]) patch[f] = sanitizeText(patch[f]);
  const updated = await db.update('teachers', teacher.id, {
    ...patch,
    applicationFunnel: applyFunnelEvent(teacher.applicationFunnel, event || { type: 'autosave' }),
    applicationAutosavedAt: new Date().toISOString(),
  });
  const progress = getApplicationProgress(updated);
  res.json({ success: true, autosavedAt: updated.applicationAutosavedAt, percent: progress.percent, missing: progress.missing.map(m => m.key) });
});

// POST onboarding submissions (Teacher Onboarding)
app.post('/api/teachers/onboard', authenticateToken, requireRole(['Teacher', 'Parent']), requireOwnerOrAdmin, async (req, res) => {
  const uid = req.user.role === 'Admin' ? req.body?.uid : req.user.uid;
  const { name, username: requestedUsername, location, whatsapp, linkedin, socialLinks, videoStandardMet, photoStandardMet, currency, rate, rateUsd, timezone, classroomLink, recordingTool, bio, subjects, curricula, gradeLevels, languages, availability, videoUrl, avatar, govIdUrl, degreeUrl, cvUrl, lessonModes, cities, neighborhoods, yearsExperience, bankDetails, qualification, qualificationInstitution, subjectQualifications, examBodies, interviewAnswer, tutorQuestionAnswers, introVideoYoutubeUrl, introVideoUploadUrl, introVideoUploadDurationSeconds, agreedToTerms } = req.body;
  // The application (5 Dec 2026 verification model): the intro video
  // is submitted as a YouTube link. A provided link that is not a
  // playable YouTube URL is refused at capture — never stored — with
  // the same guidance the form shows. An absent/blank field keeps the
  // link already on record (handled in the update below).
  const submittedYouTubeUrl = typeof introVideoYoutubeUrl === 'string' ? introVideoYoutubeUrl.trim() : '';
  if (submittedYouTubeUrl) {
    const verdict = validateYouTubeIntroUrl(submittedYouTubeUrl);
    if (!verdict.ok) {
      return res.status(400).json({ error: verdict.error });
    }
  }
  // The direct-upload alternative (Emmanuel, 7 Dec 2026): a NEWLY
  // submitted upload — a hosted file URL that differs from the one on
  // record — is validated as a pair with its capture-measured
  // duration (playable video file, length verified within the
  // 2-minute cap) and refused at capture when either half fails. A
  // URL identical to the one on record is a re-save of the stored
  // upload: its stored duration stands and nothing is re-judged. The
  // stored pair is resolved after the record is loaded, below.
  const submittedUploadUrl = typeof introVideoUploadUrl === 'string' ? introVideoUploadUrl.trim() : '';
  // Dual pricing: the optional USD international rate (minor units /
  // cents — the payload builder converts from the form's dollars, like
  // `rate`). An explicit unusable value fails the submit honestly.
  const onboardRateUsd = normalizeRateUsdMinorInput(rateUsd);
  if (onboardRateUsd.error) {
    return res.status(400).json({ error: onboardRateUsd.error });
  }
  if (rate !== undefined && rate !== null && rate !== '' && cleanRateMinor(rate) === null) {
    return res.status(400).json({ error: "Please enter a valid hourly rate." });
  }
  for (const linkValue of [classroomLink, avatar, videoUrl, linkedin]) {
    if (linkValue !== undefined && linkValue !== null && !isSafeLinkValue(linkValue)) {
      return res.status(400).json({ error: "One of the links provided is not a valid web link." });
    }
  }
  if (!uid || !name) {
    return res.status(400).json({ error: "Teacher UID and Display Name are required." });
  }
  // Tutor Independent Contractor Agreement: the checkbox was
  // client-only, so acceptance was never recorded and a direct API
  // submit skipped it entirely (29 Dec 2026 audit). The form now
  // sends agreedToTerms; an explicit false is refused, and a true is
  // stamped on the record below. Absent = a legacy client that
  // predates the field; it is not stamped as acceptance.
  if (agreedToTerms === false) {
    return res.status(400).json({ error: "Please agree to the Tutor Independent Contractor Agreement before submitting." });
  }
  // Shared bio rule (src/utils/bioRule.js): the About/bio is mandatory and
  // must meet the same minimum the marketplace uses to list a teacher, so
  // nobody can complete onboarding yet be invisible.
  if (!isBioValid(bio)) {
    return res.status(400).json({ error: `A teacher bio of at least ${MIN_BIO_CHARS} characters is required — parents read it on your profile, and shorter bios are not listed in the marketplace.` });
  }
  // Bio maximum (Emmanuel, 4 Dec 2026): an over-limit bio is refused
  // with a clear error — never silently truncated. Measured on the
  // value that would actually be stored (sanitized + entity-decoded).
  const cleanedBio = decodeBioEntities(sanitizeText(bio));
  if (!isBioWithinMax(cleanedBio)) {
    return res.status(400).json({ error: bioTooLongMessage(cleanedBio) });
  }
  // Platform boilerplate is never a bio (5 Dec 2026): see bioRule.js.
  if (isPlatformBioBoilerplate(cleanedBio)) {
    return res.status(400).json({ error: bioBoilerplateMessage() });
  }

  // Payout bank account (Build 4): OPTIONAL at onboarding — a teacher may
  // skip it and add it later from the dashboard (payouts stay blocked
  // until one is on file). But when details ARE submitted, the account
  // name is verified live via Paystack resolution BEFORE anything is
  // written: a failed resolution fails the submit with an honest error,
  // and an unverified account is never saved. When the field is absent,
  // any account already on record is left untouched.
  let verifiedBankDetails = null;
  if (bankDetails && (bankDetails.accountNumber || bankDetails.bankCode)) {
    try {
      verifiedBankDetails = await verifyAndBuildBankDetails(createBankAccountClient(process.env), bankDetails);
    } catch (err) {
      const failure = bankErrorResponse(err);
      return res.status(failure.status).json({ error: `${failure.error} You can also remove the bank details and add your account later from your dashboard.` });
    }
  }

  let teacher = resolveOwnTeacherRecord(db, req.user) || db.findOne('teachers', t => t.uid === uid || t.id === uid);
  if (!teacher) {
    // Same account, both functions: a Parent account starting teacher
    // onboarding has no teachers record yet (records are created at
    // Teacher registration). Create it now with the same defaults the
    // registration path uses — the update below then applies the full
    // onboarding form, and the account is granted the Teacher capability
    // after a successful submit. A uid with no user account at all keeps
    // the historical 404.
    const accountUser = resolveUserRecord(db, { uid, email: req.user?.email });
    if (!accountUser) {
      return res.status(404).json({ error: "Teacher profile not found." });
    }
    let baseUsername = (name || accountUser.displayName || 'tutor').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'tutor';
    let provisionalUsername = baseUsername;
    let counter = 1;
    while (db.findOne('teachers', t => t.username === provisionalUsername || teacherHasAlias(t, provisionalUsername))) {
      provisionalUsername = `${baseUsername}-${counter}`;
      counter++;
    }
    teacher = await db.insert('teachers', {
      uid,
      username: provisionalUsername,
      name: sanitizeText(name),
      location: "Nigeria",
      subjects: [],
      curricula: [],
      rate: 0,
      rating: null,
      reviewsCount: 0,
      badges: [],
      bio: "",
      avatar: "",
      coverImage: "https://images.unsplash.com/photo-1503676260728-1c00da094a0b?q=80&w=600&auto=format&fit=crop",
      online: true,
      availability: {},
      languages: ["English"],
      verified: false,
      status: "onboarding",
      stats: { sessionsTaught: 0, responseRate: 100 },
      leaderboardOptIn: true
    });
  }

  // Resolve the stored upload pair (see the capture rule above): a
  // newly submitted upload is validated as a pair and stored; a
  // re-submitted identical URL keeps the duration already on record;
  // an absent field keeps the pair already on record.
  const storedUploadUrl = typeof teacher.introVideoUploadUrl === 'string' ? teacher.introVideoUploadUrl : '';
  const uploadIsNew = Boolean(submittedUploadUrl) && submittedUploadUrl !== storedUploadUrl;
  if (uploadIsNew) {
    const verdict = validateIntroVideoUpload(submittedUploadUrl, introVideoUploadDurationSeconds);
    if (!verdict.ok) {
      return res.status(400).json({ error: verdict.error });
    }
  }
  const resolvedUploadUrl = submittedUploadUrl || storedUploadUrl;
  const resolvedUploadDuration = uploadIsNew
    ? sanitizeIntroVideoUploadDuration(introVideoUploadDurationSeconds)
    : (typeof teacher.introVideoUploadDurationSeconds === 'number' ? teacher.introVideoUploadDurationSeconds : null);

  // Handle username selection
  let finalUsername = "";
  if (requestedUsername) {
    const cleanUsername = requestedUsername.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/(^-|-$)/g, '');
    if (cleanUsername.length < 3) {
      return res.status(400).json({ error: "Username must be at least 3 characters long." });
    }
    const existing = db.findOne('teachers', t => (t.username === cleanUsername || teacherHasAlias(t, cleanUsername)) && t.uid !== uid && t.id !== teacher.id);
    if (existing) {
      return res.status(400).json({ error: "This username is already taken. Please choose another." });
    }
    finalUsername = cleanUsername;
  } else {
    // Generate unique username based on lowercased name if not provided (fallback)
    let baseUsername = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    finalUsername = baseUsername;
    let counter = 1;
    while (db.findOne('teachers', t => (t.username === finalUsername || teacherHasAlias(t, finalUsername)) && t.uid !== uid && t.id !== teacher.id)) {
      finalUsername = `${baseUsername}-${counter}`;
      counter++;
    }
  }

  const safeLessonModes = Array.isArray(lessonModes) && lessonModes.includes('home')
    ? (lessonModes.includes('online') ? ['online', 'home'] : ['home'])
    : ['online'];

  // Years of teaching experience: store the submitted value in canonical
  // numeric form when it is sane (0-60). An absent/invalid submission never
  // wipes a value already on record — it keeps the existing one (normalized
  // the same way if it was stored in a legacy shape).
  const submittedYears = normalizeYearsExperience(yearsExperience);
  const resolvedYears = submittedYears !== null ? submittedYears : applicationYearsExperience(teacher);

  // Years of experience is compulsory (Emmanuel, 4 Dec 2026): an
  // onboarding submit must leave the record WITH a value — submitted
  // now or already stated on the record. Teachers who registered
  // before the rule meet it here (and are prompted by the dashboard
  // checklist); nothing else is locked to them.
  if (resolvedYears === null) {
    return res.status(400).json({ error: "Years of experience is required — please enter how many years you have been teaching." });
  }

  // If (re-)onboarding changes the username, the outgoing name becomes a
  // permanent alias (share kit) so links already shared keep resolving.
  const onboardPreviousUsernames = teacher.username && normalizeUsername(teacher.username) !== finalUsername
    ? nextPreviousUsernames(teacher, finalUsername)
    : undefined;
  const updated = await db.update('teachers', teacher.id, {
    name: sanitizeText(name),
    username: finalUsername,
    ...(onboardPreviousUsernames !== undefined ? { previousUsernames: onboardPreviousUsernames } : {}),
    location: location ? sanitizeText(location) : "Nigeria",
    whatsapp: whatsapp ? sanitizeText(whatsapp) : "",
    linkedin: linkedin ? sanitizeText(linkedin) : (socialLinks?.linkedin || ""),
    socialLinks: cleanSocialLinks(socialLinks) ?? {},
    videoStandardMet: videoStandardMet === true,
    photoStandardMet: photoStandardMet === true,
    currency: currency ? sanitizeText(currency) : "NGN",
    timezone: timezone ? sanitizeText(timezone) : "Africa/Lagos",
    classroomLink: classroomLink ? sanitizeText(classroomLink) : "",
    recordingTool: recordingTool ? sanitizeText(recordingTool) : "",
    rate: rate ? cleanRateMinor(rate) : 0,
    rateUsd: onboardRateUsd.provided ? onboardRateUsd.value : (teacher.rateUsd || 0),
    bio: bio ? decodeBioEntities(sanitizeText(bio)) : "",
    subjects: cleanStringArray(subjects) ?? [],
    // Canonical curricula only (src/utils/curricula.js): free-text
    // values submitted by older clients are dropped, never stored.
    curricula: sanitizeTeacherCurricula(curricula) ?? [],
    // Per-class declaration (src/utils/homeLevels.js): only known
    // class ids are stored. Unlike curricula, an ABSENT field keeps
    // the declaration already on record — the declaration is
    // optional, and a client that does not offer the picker yet must
    // not erase a teacher's classes on an unrelated re-onboard.
    gradeLevels: sanitizeGradeLevels(gradeLevels) ?? (teacher.gradeLevels || []),
    languages: (cleanStringArray(languages, 20, 40)?.length ? cleanStringArray(languages, 20, 40) : (teacher.languages || [])),
    availability: cleanAvailability(availability) ?? {},
    // The application fields (5 Dec 2026): sanitized through the
    // shared module, stored only in their clean forms. A field the
    // client did not submit (undefined → sanitizer null) keeps the
    // value already on record; a submitted value — including an
    // explicit clear — is stored as sanitized.
    qualification: sanitizeQualificationText(qualification) ?? (teacher.qualification || ""),
    qualificationInstitution: sanitizeQualificationText(qualificationInstitution) ?? (teacher.qualificationInstitution || ""),
    subjectQualifications: sanitizeSubjectQualifications(subjectQualifications) ?? (teacher.subjectQualifications || {}),
    examBodies: sanitizeExamBodies(examBodies) ?? (teacher.examBodies || []),
    interviewAnswer: sanitizeInterviewAnswer(interviewAnswer) ?? (teacher.interviewAnswer || ""),
    tutorQuestionAnswers: sanitizeTutorQuestionAnswers(tutorQuestionAnswers) ?? (teacher.tutorQuestionAnswers || {}),
    // The YouTube intro link: a submitted valid link replaces; blank
    // keeps the one on record. The playable profile video mirrors the
    // application video after this save, so the public profile plays
    // it: a NEWLY uploaded file (the teacher's freshest deliberate
    // act) wins the mirror; otherwise a submitted link does;
    // otherwise the client's own mirror value stands, as before.
    introVideoYoutubeUrl: submittedYouTubeUrl || (teacher.introVideoYoutubeUrl || ""),
    introVideoUploadUrl: resolvedUploadUrl,
    introVideoUploadDurationSeconds: resolvedUploadDuration,
    // Mirror fallback (Modesayo, 28 Dec 2026): a re-submit of the
    // already-stored upload (uploadIsNew false — e.g. autosave saved
    // it first) with no client mirror value used to store videoUrl ''
    // beside a counted, submitted video, hiding it from admin and
    // parents. The stored application video now mirrors itself.
    videoUrl: uploadIsNew ? decodeVideoUrl(resolvedUploadUrl) : (submittedYouTubeUrl ? decodeVideoUrl(submittedYouTubeUrl) : (videoUrl ? decodeVideoUrl(videoUrl) : resolveIntroVideoUrl({ introVideoUploadUrl: resolvedUploadUrl, introVideoYoutubeUrl: teacher.introVideoYoutubeUrl }))),
    avatar: avatar || teacher.avatar,
    // Onboarding documents persist (Emmanuel, 4 Dec 2026): a submitted
    // URL replaces the saved document; a blank/absent field KEEPS the
    // one already on record. The old blank-wipe here is how documents
    // that onboarding itself had just saved ended up "Missing — not
    // uploaded" in the dossier after a later submit.
    govIdUrl: govIdUrl ? sanitizeText(govIdUrl) : (teacher.govIdUrl || ""),
    degreeUrl: degreeUrl ? sanitizeText(degreeUrl) : (teacher.degreeUrl || ""),
    cvUrl: cvUrl ? sanitizeText(cvUrl) : (teacher.cvUrl || ""),
    lessonModes: safeLessonModes,
    cities: (cleanStringArray(cities, 10, 60)?.length ? cleanStringArray(cities, 10, 60) : (location ? [location.split(',')[0].trim()] : ['Online'])),
    neighborhoods: cleanStringArray(neighborhoods, 20, 60) ?? [],
    ...(resolvedYears !== null ? { yearsExperience: resolvedYears } : {}),
    // Only a Paystack-verified account is written (verified above, before
    // any write); an absent field keeps the account already on record.
    ...(verifiedBankDetails ? { bankDetails: verifiedBankDetails } : {}),
    status: "pending_approval", // Submitting onboarding triggers review status
    verified: false,
    ...(agreedToTerms === true ? { agreementAcceptedAt: new Date().toISOString(), agreementVersion: 'tutor-independent-contractor-v1' } : {})
  });

  const submittedRecord = await db.update('teachers', teacher.id, {
    applicationFunnel: applyFunnelEvent(updated.applicationFunnel, { type: 'submitted' }),
  }) || updated;

  // Re-featuring (5 Dec 2026): a teacher the purge unfeatured is
  // re-featured automatically the moment their saved record is
  // registration-complete — the flag clears here, in the save path,
  // never by a client claim. (The public pool ALSO requires the
  // admin-approved status this submit just reset to pending_approval,
  // so the teacher surfaces only once approval lands, as before.)
  let finalRecord = submittedRecord;
  if (submittedRecord && submittedRecord.featured === false && isRegistrationComplete(submittedRecord)) {
    finalRecord = await db.update('teachers', teacher.id, { featured: true, unfeaturedAt: null }) || submittedRecord;
  }

  // Notify Admins of the new registration: in-app for every Admin
  // account, one email to the notification inbox (morichcare@gmail.com).
  const adminUsers = db.find('users', u => u.role === 'Admin');
  for (const admin of adminUsers) {
    await createNotification(admin.uid, 'system', 'New Teacher Application', `${sanitizeText(name)} has submitted a new teacher application.`);
  }
  sendAdminNotificationEmail("New Teacher Registration",
    `A new teacher, ${sanitizeText(name)}, has completed onboarding and is pending approval. Please review their profile.`);

  // Grant the Teacher capability to an account that onboarded from a
  // non-Teacher primary role (e.g. a parent who is now also a tutor). The
  // primary `role` is NOT changed — capabilities are additive, and the
  // refreshed user is returned so the client can update its session in
  // place instead of forcing a re-login. A freshly signed authToken rides
  // along: the caller's existing JWT predates the grant, and on the JWT
  // auth path its payload is what capability checks see.
  // The response carries the masked bank view, never the stored details
  // (same rule as the dashboard payload: the full number stays server-side).
  const { bankDetails: _onboardBankDetails, ...updatedForClient } = finalRecord;
  const updatedWithBankView = { ...updatedForClient, bankAccount: bankAccountView(finalRecord) };

  const accountUser = resolveUserRecord(db, { uid, email: req.user?.email });
  if (accountUser && !hasCapability(accountUser, 'Teacher')) {
    const newRoles = [...capabilitiesFor(accountUser), 'Teacher'];
    const grantedUser = await db.update('users', accountUser.id, { roles: newRoles });
    const authToken = signSessionToken(accountUser, { roles: newRoles });
    return res.json({ ...updatedWithBankView, user: sanitizeUserRecord(grantedUser || { ...accountUser, roles: newRoles }), authToken });
  }

  res.json(updatedWithBankView);
});

// GET dynamic admin platform statistics
app.get('/api/admin/stats', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    // Collection-integrity guard: every figure below is counted from a
    // cached collection. If one of those collections could not be loaded
    // on this instance, its figures must come back null (the dashboard
    // renders "temporarily unavailable — retrying") with a degraded
    // signal — never as fabricated zeros under a "synchronized" badge
    // (the 2 Dec 2026 admin-zeros incident). Only sick collections are
    // reloaded, one forced attempt each.
    //
    // Forced freshness for the money/session figures (5 Dec 2026):
    // ensureCollectionsReadable only reloads collections whose load
    // FAILED — a healthy-but-stale cache passes it untouched, which is
    // how a real payout request stayed invisible to this console for
    // 12+ minutes (and the Overview kept reading ₦200 held in escrow
    // after its release) while another instance served the truth.
    // The collections behind the money figures therefore get the
    // dashboards' forced targeted reload on every stats load, BEFORE
    // the blind check below — whose discipline is unchanged: a
    // collection that still cannot be read nulls its figures.
    await refreshDashboardCollections(['payout_requests', 'sessions', 'wallets']);
    const blind = await ensureCollectionsReadable(['teachers', 'users', 'students', 'disputes', 'sessions', 'wallets', 'payout_requests', 'reviews', 'cron_runs']);
    const blindSet = new Set(blind);
    const fig = (col, value) => (blindSet.has(col) ? null : value);

    const teachers = db.find('teachers');
    const approvedTeachers = teachers.filter(t => t.verified === true || t.status === 'verified' || t.status === 'active').length;
    // Pending = awaiting a vetting decision — the same two-status definition
    // the admin vetting pipeline uses. needs_revision / info_requested are
    // applications an admin has already decided and returned to the teacher;
    // the pipeline counts them separately under "Needs Revision", so they do
    // not belong in this figure.
    const pendingTeachers = teachers.filter(t => t.status === 'pending_approval' || t.status === 'onboarding').length;
    const parents = db.find('parents');
    const users = db.find('users');
    const parentUsers = users.filter(u => u.role === 'Parent');
    const registeredParents = parentUsers.length;
    const students = db.find('students');
    const activeStudents = students.length;
    const disputes = db.find('disputes');
    const sessions = db.find('sessions');
    const adminWallet = db.findOne('wallets', w => w.uid === 'admin_1') || { balance: 0 };
    // Financials figures (minor units, like every wallet figure): total
    // actually disbursed to teachers = approved payout requests only
    // (pending/rejected requests never moved money); total held in live
    // escrow = the escrow balance summed over every wallet. These feed
    // the dashboard's Financials cards, which previously rendered
    // hardcoded ₦0 literals — each is nulled by fig() when its source
    // collection is blind, never presented as a real zero.
    const payoutRequests = db.find('payout_requests');
    const disbursedToDate = payoutRequests
      .filter(p => p.status === 'approved')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const heldInEscrow = db.find('wallets')
      .reduce((sum, w) => sum + (Number(w.escrow) || 0), 0);
    
    const slaWarnings = 0; // Artificial overdue warnings removed

    const totalProcessed = approvedTeachers + teachers.filter(t => t.status === 'rejected').length;
    // No processed applications yet → no approval rate exists. Report null
    // (the client renders an unknown state) rather than a placeholder figure.
    const approvalRate = totalProcessed > 0 ? Math.round((approvedTeachers / totalProcessed) * 100) : null;

    // Growth deltas (gap audit A5): sign-ups inside the current
    // Africa/Lagos Monday-start week, from the records' own createdAt
    // stamps — the same week window the money view resolves. A record
    // with no readable stamp belongs to no week and is never counted.
    const weekWindow = resolveMoneyPeriod({ period: 'week' }, new Date());
    const inThisWeek = (v) => {
      const t = v ? Date.parse(v) : NaN;
      return Number.isFinite(t) && t >= weekWindow.startMs && t < weekWindow.endMs;
    };
    const newTeachersThisWeek = teachers.filter(t => inThisWeek(t.createdAt)).length;
    const newParentsThisWeek = parentUsers.filter(u => inThisWeek(u.createdAt)).length;

    res.json({
      approvedTeachers: fig('teachers', approvedTeachers),
      pendingTeachers: fig('teachers', pendingTeachers),
      totalTeachers: fig('teachers', teachers.length),
      registeredParents: fig('users', registeredParents),
      newTeachersThisWeek: fig('teachers', newTeachersThisWeek),
      newParentsThisWeek: fig('users', newParentsThisWeek),
      activeStudents: fig('students', activeStudents),
      slaWarnings: 0,
      approvalRate: fig('teachers', approvalRate),
      // No honest average decision time can be computed: the decision
      // endpoint (POST /api/admin/applications/respond) records no decision
      // timestamp, and db.update's updatedAt is a generic last-edit stamp
      // moved by ANY record change (profile edits, backfills, onboarding
      // saves), not by decisions. Report null — never a constant.
      avgDecisionTime: null,
      walletBalance: fig('wallets', adminWallet.balance || 0),
      disbursedToDate: fig('payout_requests', disbursedToDate),
      heldInEscrow: fig('wallets', heldInEscrow),
      disputesCount: fig('disputes', disputes.filter(d => d.status === 'Pending' || d.status === 'Open').length),
      totalSessions: fig('sessions', sessions.length),
      // Money-loop pulse (gap audit A3 + stuck half of A2): today's
      // bookings / lessons / reviews plus the sign-offs still pending,
      // computed by server/lib/adminPulse.js from the sessions and
      // reviews collections. The block is null when either source
      // collection is blind — never a set of fabricated zeros.
      pulse: (blindSet.has('sessions') || blindSet.has('reviews'))
        ? null
        : computeAdminPulse({ sessions, reviews: db.find('reviews'), nowMs: Date.now() }),
      // Teacher no-shows (Emmanuel, 4 Dec 2026): reported no-shows
      // (refunded in full, strike recorded) and SUSPECTED ones —
      // confirmed lessons past start + grace with no clock-in and no
      // report, which a silent parent would otherwise hide from the
      // operator. Computed by server/lib/noShow.js from the sessions
      // collection; null when that collection is blind, like the pulse.
      noShows: blindSet.has('sessions')
        ? null
        : computeNoShowSummary({ sessions, users, nowMs: Date.now() }),
      // System health (gap audit A6): the active database backend's
      // own name (server/db.js getActiveBackend — after the MongoDB
      // cutover this is the line that proves which store is live) and
      // the escrow-release cron's last recorded run. escrowCron is
      // null when no run has ever been recorded (the dashboard says
      // exactly that) and is fig-nulled with its source named in
      // unavailableCollections when the record could not be read.
      systemHealth: {
        backend: getActiveBackend(),
        escrowCron: fig('cron_runs', readEscrowCronRun(db)),
      },
      // Degraded-state signal: true when at least one input collection
      // could not be read on this instance even after a forced reload.
      // The figures fed by those collections are null above, and
      // unavailableCollections names them so the dashboard can mark
      // exactly which cards are unavailable instead of showing zeros.
      degraded: blind.length > 0,
      unavailableCollections: blind
    });
  } catch (err) {
    console.error("Error fetching admin stats:", err);
    res.status(500).json({ error: "Failed to compile admin stats." });
  }
});

// GET admin money view (Emmanuel, 3 Dec 2026): total wallet balances
// plus money flows for a selectable period — today | week | month |
// custom (from/to Lagos calendar dates) — and the revenue block (MRR
// on its stated basis: commission on released lessons, trailing 30
// days). All definitions live in server/lib/adminMoney.js, audited
// against the stored ledger/wallet/session shapes. Same integrity
// discipline as /api/admin/stats: figures fed by an unreadable
// collection come back null with the source named in
// unavailableCollections — never as fabricated zeros. Freshness
// (7 Dec 2026): the figures are computed only after a forced targeted
// reload of every collection read (forceRefreshMoneyCollections) —
// never from the answering instance's possibly-stale snapshot.
app.get('/api/admin/money', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const resolved = resolveMoneyPeriod({ period: req.query.period, from: req.query.from, to: req.query.to });
    if (resolved.error) {
      return res.status(400).json({ error: resolved.error });
    }
    const blind = await forceRefreshMoneyCollections(MONEY_COLLECTIONS);
    const blindSet = new Set(blind);
    const money = computeAdminMoney(db, {
      startMs: resolved.startMs,
      endMs: resolved.endMs,
      nowMs: Date.now(),
      blindSet,
    });
    // The MRR card's stated basis carries the configured commission
    // rate — the same fallback releaseSessionEscrow applies (15 when
    // no config record exists). Label only: every figure above sums
    // stored commission, never this rate.
    const config = db.findOne('platform_config', c => c.id === 'default') || { commissionRate: 15 };
    res.json({
      period: {
        kind: resolved.kind,
        start: new Date(resolved.startMs).toISOString(),
        end: new Date(resolved.endMs).toISOString(),
        timezone: MONEY_TIMEZONE,
      },
      commissionRate: blindSet.has('platform_config') ? null : (config.commissionRate || 15),
      ...money,
      degraded: blind.length > 0,
      unavailableCollections: blind
    });
  } catch (err) {
    console.error("Error fetching admin money view:", err);
    res.status(500).json({ error: "Failed to compile the money view." });
  }
});

// GET Tagged payments CSV (Admin) — the accounting export for the
// payment-tagging split (Emmanuel, 11 Dec 2026): every EduVistar money
// record in the selected Lagos period with its product/entity/purpose
// tag (stored, legacy-classified, or UNCLASSIFIED), so Morichcare
// funds are separable from DSS/CloseCraft inside the shared Zeerocodes
// Paystack business. Read-only, same freshness discipline as the
// Money view; a blind source refuses (503) rather than exporting a
// partial ledger as if it were complete.
app.get('/api/admin/money/export.csv', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const resolved = resolveMoneyPeriod({ period: req.query.period, from: req.query.from, to: req.query.to });
    if (resolved.error) {
      return res.status(400).json({ error: resolved.error });
    }
    const blind = await forceRefreshMoneyCollections(MONEY_COLLECTIONS);
    if (blind.length > 0) {
      return res.status(503).json({
        error: 'The accounting export is temporarily unavailable: a money collection could not be read, and a partial export must never pass as complete.',
        unavailableCollections: blind,
      });
    }
    const csv = buildTaggedPaymentsCsv(db, { startMs: resolved.startMs, endMs: resolved.endMs });
    const stamp = new Date(resolved.startMs).toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="eduvistar-payments-${resolved.kind}-${stamp}.csv"`);
    return res.send(csv);
  } catch (err) {
    console.error('Error exporting tagged payments CSV:', err);
    return res.status(500).json({ error: 'Failed to export the payments CSV.' });
  }
});

// GET Single Reconciliation Point (Admin) — Emmanuel, 7 Dec 2026:
// "Let's have a single point to reconcile accounts." READ-ONLY: this
// endpoint never moves money and never writes a record. It lines the
// platform's money records up against live Paystack data (transfer
// balance, transfers list, settlements) and reports discrepancy-first
// — see server/lib/adminReconcile.js for the checks and the honesty
// contract (unreadable sources come back null / 'unverified', never
// fabricated zeros or passes). Same freshness discipline as the money
// view: every collection read is force-refreshed first.
app.get('/api/admin/reconcile', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const blind = await forceRefreshMoneyCollections(RECONCILE_COLLECTIONS);
    const blindSet = new Set(blind);
    const paystack = createReconcilePaystackClient(process.env);
    const report = await computeAdminReconciliation({ db, paystack, env: process.env, blindSet });
    res.json(report);
  } catch (err) {
    console.error("Error compiling admin reconciliation:", err);
    res.status(500).json({ error: "Failed to compile the reconciliation." });
  }
});

// POST Release retained commission to the owner's bank (Admin) —
// Emmanuel's directive, 5 Dec 2026: commission is retained on the
// platform and released MANUALLY from the Money view; the daily
// auto-sweep no longer moves it. This runs the existing
// commissionSweep machinery ON DEMAND with its full safety contract:
// destination only from COMMISSION_SWEEP_BANK_CODE +
// COMMISSION_SWEEP_ACCOUNT_NUMBER, sweep record created before the
// transfer with the transaction IDs locked, reconcile-by-reference
// before any new run, swept stamped only on Paystack-confirmed
// success, production test-key guard, and an honest not-configured
// state — a destination is never guessed.
app.post('/api/admin/commission/release', authenticateToken, requireRole(['Admin']), async (req, res) => {
  if (!guardMoneyOr503(res, 'commission release to bank')) return;
  try {
    const result = await runCommissionSweep({ db, env: process.env });
    if (!result.configured) {
      return res.json({
        success: false,
        configured: false,
        reason: result.reason || 'not_configured',
        error: 'Commission release is not configured: COMMISSION_SWEEP_BANK_CODE and COMMISSION_SWEEP_ACCOUNT_NUMBER must be set on the server before commission can be released to a bank account. No destination is ever guessed.',
      });
    }
    // Success means the sweep's OWN confirmed outcome (7 Dec 2026): the
    // sweep verifies its transfer against Paystack before stamping
    // anything swept, and reports status 'pending'/'initiated' while a
    // transfer is still in flight and 'failed' when Paystack refuses
    // it. The old mapping (success = the run merely ran) let the Money
    // view announce "Released" for a transfer Paystack had not
    // confirmed — the same unverified-success shape as the payout bug.
    // The spread result also carries the sweep's verification evidence
    // (paystackStatus / paystackEvidence / initiateError — see
    // commissionSweep.js), so the dashboard shows what Paystack
    // actually said instead of a bare "in flight".
    res.json({ success: result.status === 'success', ...result });
  } catch (err) {
    console.error("Commission release failed:", err);
    res.status(500).json({ error: "Commission release failed unexpectedly. Commission is only marked swept when Paystack confirms the transfer — check the sweep record before retrying." });
  }
});

// POST Reconcile one session's escrow release (Admin) — the audited
// repair tool for a release that never landed in the real store
// (server/lib/escrowReconciliation.js). Dry-run by default: the
// inspection + planned corrections come back and NOTHING is written
// unless the caller passes { "apply": true }. Idempotent; refuses
// ambiguous states without writing. Serialised on the same
// per-session lock the release path uses, so it can never race a
// live release.
app.post('/api/admin/sessions/:id/reconcile-escrow', authenticateToken, requireRole(['Admin']), async (req, res) => {
  if (!guardMoneyOr503(res, 'escrow reconciliation')) return;
  const apply = req.body?.apply === true;
  try {
    const result = await withLock(`escrow-release:${req.params.id}`, () =>
      reconcileSessionEscrow(db, { sessionId: req.params.id, adminUid: req.user.uid, dryRun: !apply }));
    if (!result.ok) {
      return res.status(result.error === 'session_not_found' ? 404 : 409).json(result);
    }
    res.json(result);
  } catch (err) {
    console.error("Escrow reconciliation failed:", err);
    res.status(500).json({ error: "Escrow reconciliation failed unexpectedly. Any legs already applied are recorded as escrow_reconciliation ledger records — re-run the inspection before retrying." });
  }
});

// POST Settle ONE cooling session's escrow early (Admin) — the admin
// "Release Early" action in the Timed Escrow panel. Until now the
// panel's button called the PARENT endpoint
// (POST /api/sessions/:id/approve-escrow), which refuses anyone who
// is not the session's own parent (403 "Access forbidden.") and
// refuses again once the release has happened — so the button could
// work for no account, and the ONLY settlement path for a cooling
// session was the 24h auto-release cron. This endpoint settles a
// single session NOW by running the very same releaseSessionEscrow
// the cron and the parent approval run (reason
// 'admin_early_release') — no parallel implementation — and writes
// an admin_audit record of the settlement. Idempotent: a session
// whose escrow is already settled is reported as such and nothing
// is written.
app.post('/api/admin/sessions/:id/release-early', authenticateToken, requireRole(['Admin']), async (req, res) => {
  if (!guardMoneyOr503(res, 'admin early escrow release')) return;
  const session = db.findOne('sessions', s => s.id === req.params.id);
  if (!session) return res.status(404).json({ error: "Session not found." });
  if (session.escrowReleased) {
    return res.json({
      success: true,
      alreadySettled: true,
      sessionId: session.id,
      escrowReleasedAt: session.escrowReleasedAt || null,
      message: "Escrow for this session was already settled; nothing was written."
    });
  }
  if (session.status === NO_SHOW_STATUS) {
    return res.status(400).json({ error: "This lesson was recorded as a no-show and refunded to the parent's wallet. There is no escrow to settle." });
  }
  if (session.status === 'Disputed' || session.disputeStatus === 'Open - Under Investigation') {
    return res.status(400).json({ error: "Cannot settle escrow while this session is under active dispute." });
  }
  if (session.status !== 'Completed') {
    return res.status(400).json({ error: "Session is not completed — its escrow has not been released into the settlement window, so there is nothing to settle early." });
  }
  try {
    const result = await releaseSessionEscrow(session, 'admin_early_release');
    if (!result.success) {
      // The claim was taken between our read and the call (a racing
      // cron run or parent approval): if the session now stands
      // settled, report it idempotently; otherwise surface the
      // refusal honestly.
      const fresh = db.findOne('sessions', s => s.id === session.id);
      if (fresh && fresh.escrowReleased) {
        return res.json({
          success: true,
          alreadySettled: true,
          sessionId: session.id,
          escrowReleasedAt: fresh.escrowReleasedAt || null,
          message: "Escrow for this session was already settled; nothing was written."
        });
      }
      return res.status(409).json({ error: result.message || "Escrow could not be settled." });
    }
    await db.insert('admin_audit', {
      action: 'escrow_release_early',
      sessionId: session.id,
      adminUid: req.user.uid,
      teacherId: session.teacherId,
      parentId: session.parentId,
      amount: session.cost,
      payout: result.payout,
      commission: result.commission,
      date: new Date().toISOString()
    });
    const settled = db.findOne('sessions', s => s.id === session.id);
    res.json({
      success: true,
      settled: true,
      sessionId: session.id,
      payout: result.payout,
      commission: result.commission,
      escrowReleasedAt: settled?.escrowReleasedAt || null,
      message: "Escrow settled early — the payout is now in the tutor's available balance."
    });
  } catch (err) {
    if (isMoneyGuardError(err)) {
      return res.status(503).json({ error: MONEY_GUARD_SAFE_MESSAGE, code: err.code });
    }
    console.error("Admin early escrow release failed:", err);
    res.status(500).json({ error: "Early escrow release failed unexpectedly. If the session now shows as released, the claim stands (it is never un-claimed) and the audited reconciliation tool is the repair path — do not retry blindly." });
  }
});

// GET Demo purge dry-run manifest (Admin) — the exact inventory of
// the demo/test footprint (server/lib/demoPurge.js): counts + ids,
// money-in-motion items separated as blocked, seed-catalogue ghosts
// as their own category. Pure read; deletes nothing.
app.get('/api/admin/demo-purge/manifest', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const blind = await ensureCollectionsReadable(['sessions', 'assignments', 'users', 'teachers', 'parents', 'students', 'wallets', 'notifications']);
    if (blind.length > 0) {
      return respondDataUnavailable(res, blind, 'The demo purge manifest');
    }
    res.json(buildDemoPurgeManifest(db));
  } catch (err) {
    console.error("Demo purge manifest failed:", err);
    res.status(500).json({ error: "Failed to build the demo purge manifest." });
  }
});

// POST Apply the demo purge (Admin) — deletes ONLY the manifest's
// orphaned sessions/assignments (user-side records go through the
// guarded DELETE /api/admin/users/:uid cascade). Requires
// { "apply": true }; refuses outright while any targeted session has
// money in motion; writes an admin_audit record of what was removed.
app.post('/api/admin/demo-purge', authenticateToken, requireRole(['Admin']), async (req, res) => {
  if (req.body?.apply !== true) {
    return res.status(400).json({ error: "Refusing to purge without explicit confirmation: POST { \"apply\": true } after reviewing GET /api/admin/demo-purge/manifest." });
  }
  try {
    const blind = await ensureCollectionsReadable(['sessions', 'assignments', 'users', 'teachers', 'parents', 'students', 'wallets', 'notifications', 'admin_audit']);
    if (blind.length > 0) {
      return respondDataUnavailable(res, blind, 'The demo purge');
    }
    const result = await applyDemoPurge(db, { adminUid: req.user.uid });
    if (!result.ok) {
      return res.status(409).json(result);
    }
    res.json(result);
  } catch (err) {
    console.error("Demo purge failed:", err);
    res.status(500).json({ error: "Demo purge failed unexpectedly." });
  }
});

// GET all registered parents for Admin Dashboard
app.get('/api/admin/parents', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    // Collection-integrity guard: this list is assembled from five
    // collections; a blind one would silently empty its slice of every
    // row (no students, ₦0 wallets, missing parents). Refuse honestly
    // instead — the dashboard keeps its previous data and flags the
    // telemetry degraded rather than presenting an emptied list as real.
    const blind = await ensureCollectionsReadable(['users', 'parents', 'students', 'sessions', 'wallets']);
    if (blind.length > 0) {
      return respondDataUnavailable(res, blind, 'The parents list');
    }
    const users = db.find('users') || [];
    const parentUsers = users.filter(u => u.role === 'Parent');
    const parentsData = db.find('parents') || [];
    const studentsData = db.find('students') || [];
    const sessionsData = db.find('sessions') || [];
    const walletsData = db.find('wallets') || [];

    const allParentUids = new Set([
      ...parentUsers.map(u => u.uid),
      ...parentsData.map(p => p.uid)
    ]);

    const parentsList = Array.from(allParentUids).map(uid => {
      const user = parentUsers.find(u => u.uid === uid) || {};
      const pMeta = parentsData.find(p => p.uid === uid) || {};
      const userStudents = studentsData.filter(s => s.parentUid === uid || (pMeta.children && pMeta.children.includes(s.name)));
      const userSessions = sessionsData.filter(s => s.parentId === uid || (user.email && s.parentEmail === user.email));
      const userWallet = walletsData.find(w => w.uid === uid) || { balance: 0 };

      return {
        uid,
        name: user.name || pMeta.name || 'Parent Account',
        email: user.email || pMeta.email || '',
        phone: user.phone || pMeta.phone || 'Not provided',
        students: userStudents.map(s => s.name),
        walletBalance: userWallet.balance || 0,
        totalBookings: userSessions.length,
        createdAt: user.createdAt || pMeta.createdAt || new Date().toISOString()
      };
    });

    res.json(parentsList);
  } catch (err) {
    console.error("Error fetching admin parents:", err);
    res.status(500).json({ error: "Failed to compile parents list." });
  }
});

// POST clear mock/test parent accounts
app.post('/api/admin/parents/clear', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    // Destructive-action guard (F-14): this endpoint's stated purpose is
    // clearing mock/test data, but it previously attempted to delete
    // EVERY parent record on a bare POST (and silently failed — it
    // called a db.remove() that does not exist, so it only ever 500'd).
    // It now requires an explicit confirmation phrase in the body and
    // removes ONLY test-pattern records, via the real db.delete().
    if (req.body?.confirm !== 'CLEAR_PARENT_TEST_DATA') {
      return res.status(400).json({ error: "Confirmation required: send { \"confirm\": \"CLEAR_PARENT_TEST_DATA\" } to clear parent test data." });
    }
    const isTestParentUser = (u) => u && u.role === 'Parent' && (u.uid?.startsWith('parent_') || u.email?.includes('test') || u.email?.includes('demo'));
    const testUserUids = new Set(db.find('users', isTestParentUser).map(u => u.uid));

    let removedParents = 0;
    for (const p of db.find('parents', p => p.uid?.startsWith('parent_') || testUserUids.has(p.uid))) {
      if (await db.delete('parents', p.id || p.uid)) removedParents++;
    }
    let removedStudents = 0;
    for (const s of db.find('students', s => s.parentUid?.startsWith('parent_') || s.uid?.startsWith('student_') || s.name === 'Tunde')) {
      if (await db.delete('students', s.id || s.uid)) removedStudents++;
    }
    let removedUsers = 0;
    for (const u of db.find('users', isTestParentUser)) {
      if (await db.delete('users', u.id || u.uid)) removedUsers++;
    }
    res.json({ success: true, message: "Parent test data cleared successfully.", removed: { parents: removedParents, students: removedStudents, users: removedUsers } });
  } catch (err) {
    console.error("Error clearing parents:", err);
    res.status(500).json({ error: "Failed to clear parent data." });
  }
});

// POST reset ALL resolvable wallet balances to zero (Admin only).
// Pre-scale data correction commissioned by the owner: every parent's
// spendable wallet balance is zeroed, with a full audit trail. Guarded by
// the same explicit-confirmation pattern as /api/admin/parents/clear —
// a wrong or missing confirm is a 400 and writes NOTHING.
//
// Hard rules:
//   - Only the `balance` field is zeroed. Escrow is NEVER touched: money
//     held against booked sessions belongs to in-flight lessons, and
//     db.update merges, so writing { balance: 0 } leaves `escrow` as-is.
//   - A wallet whose uid resolves to NO user record is an ORPHAN (e.g. a
//     credit parked under a foreign identifier by the pre-fix webhook).
//     Orphans are counted in the summary and left completely untouched —
//     the parked ₦101.53 top-up recovery depends on its orphan wallet
//     surviving until a webhook re-delivery reconciles it onto the
//     canonical wallet (see server/routes/payments.js).
//   - Every zeroed wallet gets its audit row FIRST (type
//     'admin_balance_reset', negative amount, previousBalance, acting
//     admin uid, shared batch id), so the ledger can never show a zeroed
//     wallet without the record of what was there.
//   - Idempotent: wallets already at 0 are no-ops (no ledger rows), so a
//     second run reports resetCount 0 and writes nothing.
app.post('/api/admin/wallets/reset-all', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    // Money guard: zeroing every wallet is as money-moving as it
    // gets — never on an instance that cannot prove it sees the real
    // store (5 Dec 2026).
    if (!guardMoneyOr503(res, 'admin wallet balance reset')) return;
    if (req.body?.confirm !== 'RESET_ALL_WALLET_BALANCES') {
      return res.status(400).json({ error: "Confirmation required: send { \"confirm\": \"RESET_ALL_WALLET_BALANCES\" } to reset all wallet balances." });
    }
    const batchId = `wreset_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const wallets = db.find('wallets');
    const accounts = [];
    let totalZeroedKobo = 0;
    let orphanCount = 0;
    let orphanTotalKobo = 0;

    for (const wallet of wallets) {
      const previousBalance = Number(wallet.balance) || 0;
      if (previousBalance <= 0) continue; // zero/negative: no-op, no ledger row
      const user = resolveUserByIdentifier(db, wallet.uid);
      if (!user) {
        // Orphan wallet — never touch it (see header). Report and move on.
        orphanCount++;
        orphanTotalKobo += previousBalance;
        continue;
      }
      const ownerUid = canonicalUid(user);
      // Audit row FIRST, mirroring the transactions ledger shape used by
      // wallet credits (fromUserId / toUserId / amount / type / date).
      await db.insert('transactions', {
        fromUserId: ownerUid,
        toUserId: 'system',
        amount: -previousBalance,
        type: 'admin_balance_reset',
        paymentTag: paymentTag('admin_adjustment', { payerRef: ownerUid, payeeRef: 'system' }),
        previousBalance,
        adminUid: req.user.uid,
        batchId,
        date: new Date().toISOString()
      });
      await db.update('wallets', wallet.id, { balance: 0 });
      accounts.push({ email: user.email || null, uid: ownerUid, previousBalanceKobo: previousBalance });
      totalZeroedKobo += previousBalance;
    }

    res.json({
      success: true,
      batchId,
      resetCount: accounts.length,
      totalZeroedKobo,
      accounts,
      skippedOrphans: { count: orphanCount, totalKobo: orphanTotalKobo }
    });
  } catch (err) {
    console.error("Error resetting wallet balances:", err);
    res.status(500).json({ error: "Failed to reset wallet balances." });
  }
});

// POST reconcile ONE Paystack payment by reference (Admin only).
// Built for the stranded ₦101.53 top-up (ref T829336365805594, settled
// 2 Dec 2026): the pre-identity-fix webhook credited an orphan wallet
// and answered Paystack 200, so no retry will ever arrive — and the
// Paystack dashboard layout in use exposes no resend-webhook control.
// This tool is the resend, from our side: it verifies the transaction
// server-to-server with Paystack (the same verify call the wallet
// top-up endpoint makes) and runs the verified charge through the SAME
// crediting/reconciliation path the webhook uses
// (processSuccessfulCharge in server/routes/payments.js) — never a
// second crediting implementation.
//
// Safety rails:
//   - Amount, status, metadata and customer email come ONLY from
//     Paystack's verified response — never from the request body, which
//     carries nothing but the reference.
//   - A transaction Paystack does not report as successful writes
//     NOTHING (status 'not_successful' / 'not_found').
//   - Dedicated-account (dedicated_nuban) deposits are refused: they
//     already auto-credit through the webhook's DVA branch, and running
//     one through the generic path could double-credit.
//   - Exactly-once is inherited from the shared path's canonical
//     per-reference dedupe: a reference already credited to the
//     canonical wallet returns 'already_credited' and writes nothing.
//   - Ledger rows written by this tool carry { trigger:
//     'admin_reconcile', adminUid } so the audit trail shows a human
//     admin triggered the credit, alongside the payment reference.
//   - The payer lookup is only as good as this instance's collection
//     caches: a collection whose Firestore load FAILED serves an empty
//     cache, in which every parent looks "not found". Before crediting,
//     the endpoint checks the load state of users/wallets/transactions,
//     forces one immediate reload of anything not 'ok', and if a
//     collection still cannot be read it refuses with
//     'payer_lookup_unavailable' and writes NOTHING — a blind instance
//     must never record a misleading flagged_unresolved_parent outcome
//     (the 2 Dec 11:39 run hit exactly this and reported a healthy
//     parent's payment as unresolvable).
//   - A payer_record_not_found outcome triggers ONE forced reload of
//     the lookup collections and a single retry through the shared
//     path: a healthy cache can still be stale (hourly cross-instance
//     refresh), and the delete → re-register → reconcile recovery flow
//     depends on seeing a record created seconds earlier elsewhere.
//   - Flagged outcomes carry a machine-readable `reason`
//     (payer_record_not_found | cross_user_credit | self_booking |
//     teacher_not_approved | slot_conflict) so the admin UI explains
//     itself instead of showing one generic "flagged" text.
app.post('/api/admin/payments/reconcile', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
    if (!reference) {
      return res.status(400).json({ error: "A Paystack transaction reference is required." });
    }
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    if (!paystackSecret || paystackSecret.includes('mock_paystack_secret_key')) {
      return res.status(503).json({ error: "Payment processor is not configured. Reconciliation is unavailable until Paystack is configured." });
    }

    // Server-side verification (mirrors the verify call in
    // POST /api/parents/wallet/topup). The secret key is never logged.
    let tx;
    try {
      const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: { 'Authorization': `Bearer ${paystackSecret}` }
      });
      const verifyData = await verifyRes.json().catch(() => null);
      if (!verifyRes.ok || !verifyData?.status || !verifyData?.data) {
        return res.json({
          success: false, status: 'not_found', reference,
          message: `Paystack has no transaction with reference ${reference}. Nothing was credited.`
        });
      }
      tx = verifyData.data;
    } catch (err) {
      console.error("Admin payment reconcile: Paystack verification failed:", err);
      return res.status(502).json({ error: "Payment verification is temporarily unavailable. Nothing was credited — please retry." });
    }

    if (tx.status !== 'success') {
      return res.json({
        success: false, status: 'not_successful', reference, paystackStatus: tx.status,
        message: `Paystack reports this payment as "${tx.status}", not successful. Nothing was credited.`
      });
    }

    if (tx.authorization?.channel === 'dedicated_nuban') {
      return res.json({
        success: false, status: 'dva_out_of_scope', reference,
        message: "This is a dedicated-account bank transfer. Those deposits credit automatically through the webhook, so this tool must not touch them. Nothing was written."
      });
    }

    // Creditable amount in NGN minor units, derived from the verified
    // charge exactly as the webhook derives it (non-NGN charges are
    // converted through the platform exchange-rate config).
    let amountNgnMinor;
    const chargeAmount = Math.round(Number(tx.amount || 0));
    const currency = tx.currency || 'NGN';
    if (currency === 'NGN') {
      amountNgnMinor = chargeAmount;
    } else {
      const config = db.findOne('platform_config', c => c.id === 'default') || {};
      const rates = config.exchangeRates || { NGN_USD: 0.00125 };
      const rate = rates[`NGN_${currency}`] || 1;
      amountNgnMinor = Math.round(chargeAmount / rate);
    }

    // Normalize the verified metadata. Paystack normally returns it as
    // an object, but it can arrive as a JSON string (older charges and
    // some verify responses); reading .parentId off a string silently
    // yields undefined and strands an otherwise resolvable payment, so
    // parse it explicitly. Anything unparseable degrades to {} and the
    // verified customer email below remains as the resolution path.
    let metadata = tx.metadata || {};
    if (typeof metadata === 'string') {
      try { metadata = JSON.parse(metadata); } catch { metadata = {}; }
    }
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) metadata = {};

    // Payment type: 'session_booking' is honoured verbatim (its gates
    // live in the shared path). Anything else is a wallet top-up: the
    // pre-fix checkout always stamped paymentType, but a charge whose
    // metadata lost the stamp (or carries an unrecognized value) is
    // inferred to be a top-up when it carries no booking identifiers —
    // the same conclusion the shared path's branch structure reaches,
    // made explicit here so the intent survives in the audit trail.
    let paymentType = metadata.paymentType;
    if (paymentType !== 'session_booking' && paymentType !== 'wallet_topup' && paymentType !== ACADEMY_PAYMENT_TYPE) {
      const hasBookingIds = Boolean(metadata.teacherId || metadata.slots || metadata.studentId);
      const priorTopupTrace = db.findOne('transactions', t => t.paymentReference === reference && t.type === 'wallet_topup');
      paymentType = (!hasBookingIds || priorTopupTrace) ? 'wallet_topup' : paymentType;
    }

    // Lookup-integrity guard: never resolve a payer against a blind
    // cache. If any collection the crediting path reads (users for the
    // payer, wallets + transactions for the dedupe/reconcile trail)
    // is not in the 'ok' load state, force one immediate reload and
    // re-check; if it still cannot be read, refuse WITHOUT writing —
    // no flagged row, no parked wallet, nothing for a later run to
    // trip over. The admin simply retries once the data is readable.
    const lookupCollections = ['users', 'wallets', 'transactions'];
    let loadState = getCollectionLoadState();
    for (const col of lookupCollections) {
      if (loadState[col]?.status !== 'ok') {
        await refreshCollectionNow(col);
      }
    }
    loadState = getCollectionLoadState();
    const blindCollections = lookupCollections.filter(col => loadState[col]?.status !== 'ok');
    if (blindCollections.length > 0) {
      console.error(`Admin payment reconcile: refusing to resolve payer for ${reference} — collection(s) not readable on this instance: ${blindCollections.join(', ')}.`);
      return res.status(503).json({
        success: false, status: 'payer_lookup_unavailable', reason: 'payer_lookup_unavailable', reference,
        message: `The ${blindCollections.join(' / ')} data could not be read on this server right now, so the paying parent cannot be looked up safely. Nothing was written — wait a minute and run the reconcile again.`
      });
    }

    const chargeArgs = {
      reference,
      parentId: metadata.parentId,
      paymentType,
      amountNgnMinor,
      // The customer email inside Paystack's server-to-server verify
      // response carries the same assurance as the one inside a
      // signature-verified webhook event, so the shared path may
      // resolve the payer by it.
      customerEmail: tx.customer?.email || '',
      metadata,
      payload: {},
      audit: { trigger: 'admin_reconcile', adminUid: req.user.uid },
    };
    let result = await processSuccessfulCharge(chargeArgs);
    if (result.outcome === 'flagged' && result.details?.reason === 'payer_record_not_found') {
      // Convergence retry: the load-state guard above proves the
      // caches are readable, but a HEALTHY cache can still be STALE —
      // in production each instance refreshes hourly, so a parent who
      // (re-)registered seconds ago on another instance (exactly the
      // delete → re-register → reconcile recovery flow) may not be in
      // this instance's snapshot yet. Force one reload of the lookup
      // collections and run the shared path once more. The retry is
      // safe: the shared path's per-reference dedupe makes a second
      // pass idempotent (a first-pass parked/flagged trail becomes the
      // orphan trace the retry reconciles, never a second credit).
      await refreshCollectionNow('users');
      await refreshCollectionNow('wallets');
      await refreshCollectionNow('transactions');
      const retryResult = await processSuccessfulCharge(chargeArgs);
      if (retryResult.outcome !== 'flagged' || retryResult.details?.reason !== 'payer_record_not_found') {
        result = retryResult;
      }
    }
    const details = result.details || {};

    if (result.outcome === 'credited') {
      return res.json({
        success: true, status: 'credited', reference,
        email: details.parentEmail || null,
        amountKobo: details.amountNgnMinor,
        reconciled: Boolean(details.reconciledFrom),
        ...(details.reconciledFrom ? { reconciledFrom: details.reconciledFrom } : {}),
        message: details.reconciledFrom
          ? `Credited ₦${(details.amountNgnMinor / 100).toLocaleString()} to ${details.parentEmail || 'the parent'}'s wallet, moving it from the stranded wallet it was parked in.`
          : `Credited ₦${(details.amountNgnMinor / 100).toLocaleString()} to ${details.parentEmail || 'the parent'}'s wallet.`
      });
    }
    if (result.outcome === 'already_credited' || result.outcome === 'already_processed') {
      return res.json({
        success: true, status: 'already_credited', reference,
        email: details.parentEmail || null,
        amountKobo: details.amountNgnMinor ?? amountNgnMinor,
        message: "This payment was already credited to the parent's wallet. Nothing was written."
      });
    }
    if (result.outcome === 'flagged') {
      // Surface WHY, in machine-readable and human form. The generic
      // "recorded and flagged" text is what left a healthy parent's
      // payment looking unresolvable on 2 Dec; every flag now names
      // its reason and, for the not-found case, the exact recovery.
      const reason = details.reason || null;
      const verifiedEmail = tx.customer?.email || '';
      const flaggedMessages = {
        payer_record_not_found: `No parent account was found for this payment: neither the identifier on the original checkout nor the email Paystack verified for it${verifiedEmail ? ` (${verifiedEmail})` : ''} matches a current account. The payment was recorded and flagged; no wallet was credited. If the parent has deleted their account, the money stays flagged until they re-register with the same email — then run this reconcile again and it will credit them.`,
        cross_user_credit: "This payment was previously credited to a different account, so it was not moved. Manual reconciliation required before it can be credited again.",
        self_booking: "Booking flagged: a user cannot book a session with themselves. Payment requires manual reconciliation.",
        teacher_not_approved: "Booking flagged: the teacher is not approved. Payment requires manual reconciliation.",
        slot_conflict: "Booking flagged: the requested time slot is no longer available. Payment requires manual reconciliation."
      };
      return res.json({
        success: false, status: 'flagged', flagStatus: details.flagStatus || null, reason, reference,
        message: (reason && flaggedMessages[reason]) || result.body?.message || "The payment was recorded and flagged for manual reconciliation. No wallet was credited."
      });
    }
    if (result.outcome === 'booked') {
      return res.json({
        success: true, status: 'booked', reference, amountKobo: amountNgnMinor,
        message: "The payment was processed as a session booking through the standard webhook path."
      });
    }
    return res.status(result.httpStatus || 400).json({
      success: false, status: 'error', reference,
      error: result.body?.error || "Reconciliation failed."
    });
  } catch (err) {
    console.error("Error reconciling payment:", err);
    res.status(500).json({ error: "Failed to reconcile payment." });
  }
});

// GET all teacher applications & registered teachers (Admin listings with full dossier)
app.get(['/api/admin/applications', '/api/admin/teachers'], authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    // Collection-integrity guard: the vetting pipeline and the user
    // registry count are assembled from these collections — a blind
    // cache must not present as "no applications".
    const blind = await ensureCollectionsReadable(['teachers', 'users']);
    if (blind.length > 0) {
      return respondDataUnavailable(res, blind, 'The teacher applications list');
    }
    const teachers = db.find('teachers');
    const mapped = teachers.map(t => {
      const hoursElapsed = t.createdAt ? Math.max(1, Math.round((Date.now() - new Date(t.createdAt).getTime()) / (1000 * 60 * 60))) : 12;
      const isPending = t.status === 'pending_approval' || t.status === 'onboarding' || t.status === 'needs_revision' || t.status === 'info_requested';
      const cleanAvatar = getTeacherAvatar(t.avatar, t.name);
      
      // Tier display (admin only): DERIVED from the record under the
      // 5 Dec 2026 model — never the stored tier, which no longer
      // means anything. Pending applications show as Pending; an
      // approved teacher with an incomplete application shows as
      // Incomplete.
      const derivedGrade = getTeacherGrade(t).grade;
      const tier = derivedGrade || (isPending ? 'Pending' : 'Incomplete');

      return {
        ...t,
        id: t.uid || t.id,
        uid: t.uid || t.id,
        name: t.name || 'Verified Educator',
        username: t.username || '',
        // Signup email: the linked users record is authoritative, the
        // teacher record's own field is the fallback (same resolution as
        // the announcement recipients). ADMIN payload only — public
        // teacher payloads stay email-free via sanitizePublicTeacher.
        email: resolveTeacherSignupEmail({ db, teacher: t }),
        whatsapp: t.whatsapp || '',
        linkedin: t.linkedin || '',
        location: t.location || 'Nigeria',
        rate: t.rate || 350000,
        subjects: Array.isArray(t.subjects) ? t.subjects : [],
        curricula: Array.isArray(t.curricula) ? t.curricula : (Array.isArray(t.curriculums) ? t.curriculums : []),
        languages: Array.isArray(t.languages) ? t.languages : ['English'],
        bio: t.bio || '',
        status: t.status || (t.verified ? 'verified' : 'pending_approval'),
        verified: !!(t.verified || t.status === 'verified' || t.status === 'active'),
        tier,
        avatar: cleanAvatar,
        govId: t.govId || t.govIdUrl || '',
        degree: t.degree || t.degreeUrl || '',
        cvUrl: t.cvUrl || '',
        // Resolved across mirror + submitted application video, so the
        // vetting dossier plays a submitted upload even when its mirror
        // was never written (Modesayo, 28 Dec 2026).
        videoUrl: resolveIntroVideoUrl({
          videoUrl: decodeVideoUrl(t.videoUrl || ''),
          introVideoUploadUrl: decodeVideoUrl(t.introVideoUploadUrl),
          introVideoYoutubeUrl: decodeVideoUrl(t.introVideoYoutubeUrl),
        }),
        slaHoursElapsed: hoursElapsed,
        submittedTime: `${hoursElapsed}h ago`
        // NOTE: geminiBioScore / idMatch / duplicateCheck were removed —
        // no code ever computed them, yet the admin panel displayed them
        // as automated pre-check results. The panel now computes real
        // checks client-side (src/utils/vettingPrechecks.js).
      };
    });

    res.json(mapped);
  } catch (err) {
    console.error("Error listing admin teacher applications:", err);
    res.status(500).json({ error: "Failed to retrieve teacher applications." });
  }
});

// GET one teacher's Academy certificate (Admin only). Certificate viewing
// and downloading is an admin function. Certification is re-verified here
// from the server's own academy_progress records (lib/academy.js) — the
// teacher record's academyCompleted flag and the badge list are NOT
// sufficient proof on their own (an admin Grade A approval grants
// badge-ai-cert manually, and a flag without records must not mint a
// certificate). Every field in the response comes from the real record:
// the teacher's name, the completion date recorded when the final module
// was passed, and a reference derived deterministically from the
// teacher's uid + that completion date. Nothing is invented.
app.get('/api/admin/teachers/:id/certificate', authenticateToken, requireRole(['Admin']), (req, res) => {
  const { id } = req.params;
  const teacher = db.findOne('teachers', t => t.uid === id || t.id === id);
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }

  const teacherUid = teacher.uid || teacher.id;
  const progress = db.find('academy_progress', p => p.userId === teacherUid);
  if (!isAcademyCertified(progress)) {
    return res.status(404).json({ error: `No Academy certificate exists for this teacher. Certification requires server-verified completion of all ${ACADEMY_TOTAL_MODULES} EduVistar Academy modules.` });
  }

  const completedDates = progress
    .filter(p => p.status === 'Completed' && p.completedAt)
    .map(p => p.completedAt)
    .sort();
  const completedAt = teacher.academyCompletedAt || completedDates[completedDates.length - 1] || null;
  const reference = 'EVA-' + crypto.createHash('sha256')
    .update(`${teacherUid}|${completedAt || ''}`)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();

  res.json({
    certificate: {
      teacherName: teacher.name || '',
      teacherUid,
      programme: 'EduVistar Academy',
      modules: ACADEMY_MODULES.map(m => ({ id: m.id, title: m.title })),
      totalModules: ACADEMY_TOTAL_MODULES,
      completedAt,
      reference
    }
  });
});

// GET the Academy practical marking queue (Admin only). Practicals are
// marked by a human against the module's published rubric — there is no
// AI or automatic marking. The queue reads the teachers' own
// academy_progress records: a practical awaiting a decision has
// practicalStatus 'pending-review'. Each entry carries everything the
// marker needs: the submission itself, the module's rubric and pass
// standard, and the verification mode from the content file.
app.get('/api/admin/academy/practicals', authenticateToken, requireRole(['Admin']), (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'pending-review';
  const records = db.find('academy_progress', p => p.practicalStatus === status && p.practicalSubmission);
  const queue = records.map(p => {
    const teacher = db.findOne('teachers', t => t.uid === p.userId || t.id === p.userId);
    const mod = getAcademyModule(p.moduleId);
    return {
      recordId: p.id,
      userId: p.userId,
      teacherName: teacher ? (teacher.name || '') : '',
      teacherUid: teacher ? (teacher.uid || teacher.id) : p.userId,
      moduleId: Number(p.moduleId),
      moduleTitle: mod ? mod.title : `Module ${p.moduleId}`,
      submittedAt: p.practicalSubmission.submittedAt || null,
      submission: {
        text: p.practicalSubmission.text || '',
        artifactUrl: p.practicalSubmission.artifactUrl ? signUploadUrl(p.practicalSubmission.artifactUrl, req.user.uid) : null,
        checklistAttested: p.practicalSubmission.checklistAttested === true
      },
      quizPassed: p.quizPassed === true,
      rubric: mod ? mod.practical.rubric : [],
      passStandard: mod ? mod.practical.passStandard : '',
      verification: mod ? mod.practical.verification : 'admin-reviewed'
    };
  }).sort((a, b) => String(a.submittedAt || '').localeCompare(String(b.submittedAt || '')));
  res.json({ practicals: queue });
});

// POST a marking decision on one practical submission (Admin only).
// 'passed' records the pass; when the module's quiz is also passed the
// module completes (and may complete the teacher's certification).
// 'not-yet' returns the practical to the teacher WITH feedback — the
// feedback is required, because "not yet" without reasons is a dead
// end; the teacher may always resubmit. Decisions are final for that
// submission: a record that is not awaiting review cannot be marked.
app.post('/api/admin/academy/practicals/:recordId/mark', authenticateToken, academyLaunchGate, requireRole(['Admin']), async (req, res) => {
  const { recordId } = req.params;
  const { decision, feedback } = req.body || {};
  if (decision !== 'passed' && decision !== 'not-yet') {
    return res.status(400).json({ error: "decision must be 'passed' or 'not-yet'." });
  }
  const cleanFeedback = typeof feedback === 'string' ? feedback.trim() : '';
  if (decision === 'not-yet' && !cleanFeedback) {
    return res.status(400).json({ error: "Feedback is required when returning a practical as 'not-yet' — the teacher needs to know what to fix." });
  }

  const record = db.findOne('academy_progress', p => p.id === recordId);
  if (!record) {
    return res.status(404).json({ error: "Practical submission not found." });
  }
  if (record.practicalStatus !== 'pending-review') {
    return res.status(409).json({ error: "This practical is not awaiting review — it may already have been marked." });
  }

  const now = new Date().toISOString();
  await db.update('academy_progress', record.id, {
    practicalStatus: decision,
    practicalFeedback: cleanFeedback || null,
    practicalMarkedAt: now,
    practicalMarkedBy: req.user.uid
  });

  const fresh = db.findOne('academy_progress', p => p.id === recordId);
  const teacher = db.findOne('teachers', t => t.uid === record.userId || t.id === record.userId);
  let moduleCompleted = false;
  let academyCompleted = false;
  if (teacher) {
    moduleCompleted = await completeAcademyModuleIfReady(fresh);
    const sync = await syncTeacherAcademyState(teacher);
    academyCompleted = sync.isAllCompleted;
    const mod = getAcademyModule(record.moduleId);
    await createNotification(
      record.userId,
      'academy_practical_marked',
      decision === 'passed' ? '✅ Practical marked: Pass' : '📝 Practical returned: Not yet',
      decision === 'passed'
        ? `Your practical for "${mod ? mod.title : 'the module'}" has been marked as a Pass.${moduleCompleted ? ' The module is now complete.' : ' The module completes once its quiz is also passed.'}`
        : `Your practical for "${mod ? mod.title : 'the module'}" needs more work before it can pass. Feedback: ${cleanFeedback} You can revise and resubmit in the Academy.`
    );
  }

  res.json({
    success: true,
    recordId,
    practicalStatus: decision,
    moduleComplete: moduleCompleted,
    academyCompleted
  });
});

// GET all B2B Schools list
app.get('/api/admin/b2b-schools', authenticateToken, requireRole(['Admin']), async (req, res) => {
  // NO auto-seeding here. This handler previously inserted a default
  // school with a hardcoded, publicly known plaintext API key whenever
  // the collection was empty, which handed anyone full B2B API access as
  // that school (F-03). Schools are created only via
  // POST /api/admin/b2b-schools/create, which stores a SHA-256 hash of a
  // random key and shows the plaintext once.
  const schools = db.find('b2b_schools');
  res.json(schools.map(({ apiKey, ...rest }) => ({ ...rest, apiKey: apiKey ? '[stored]' : '' })));
});

// POST generate new B2B School API Key
app.post('/api/admin/b2b-schools/create', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: "School name is required." });
  }

  const apiKey = `eb_b2b_${crypto.randomBytes(18).toString('hex')}`;
  const newSchool = await db.insert('b2b_schools', {
    uid: `school_${Date.now()}`,
    id: `school_${Date.now()}`,
    name,
    apiKey: `sha256:${hashApiKey(apiKey)}`,
    status: "active",
    registeredStudentsCount: 0
  });

  // The plaintext key is shown ONCE at creation; only its hash is stored.
  res.json({ ...newSchool, apiKey, apiKeyNote: "Save this key now — only its hash is stored and it cannot be shown again." });
});

// POST revoke B2B School API key
app.post('/api/admin/b2b-schools/revoke', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { id } = req.body;
  if (!id) {
    return res.status(400).json({ error: "School identity is required." });
  }

  const updated = await db.update('b2b_schools', id, { status: "revoked" });
  res.json(updated);
});

// POST Comprehensive Tier Decision / Approval / Rejection (Admin trigger)
app.post(['/api/admin/applications/respond', '/api/admin/teachers/:id/decision'], authenticateToken, requireRole(['Admin']), async (req, res) => {
  const teacherUid = req.body.teacherUid || req.params.id;
  const action = req.body.action || 'ApproveGradeB';
  const reason = req.body.reason || req.body.notes || '';

  if (!teacherUid) {
    return res.status(400).json({ error: "Teacher identifier is required." });
  }

  const teacher = db.findOne('teachers', t => t.uid === teacherUid || t.id === teacherUid);
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }

  let updatedFields = {};
  let notifTitle = "Application Updated";
  let notifMessage = "";

  // Approval (5 Dec 2026 verification model): an admin decision
  // approves the APPLICATION — it never confers a grade. The grade is
  // derived from facts (application complete → Grade B; + Academy
  // completion → Grade A), so the legacy grade-named actions
  // (ApproveGradeA / ApproveGradeB / ApproveFreemium, kept as accepted
  // action names for client compatibility) all perform the SAME plain
  // approval: no tier write (tier is the subscription plan), no grade
  // or Academy badges granted, no VIP flags.
  switch (action) {
    case 'Approve':
    case 'ApproveGradeB':
    case 'ApproveGradeA':
    case 'ApproveFreemium': {
      if (!teacher.name || teacher.name.trim().length < 3 || !Array.isArray(teacher.subjects) || teacher.subjects.length === 0) {
        return res.status(400).json({ error: "Cannot verify teacher: onboarding details incomplete. Teacher must complete profile and select subjects." });
      }
      const existingBadges = teacher.badges || [];
      const badges = [...new Set([...existingBadges, 'badge-verified'])];
      updatedFields = {
        status: 'verified',
        verified: true,
        isEliteVip: false,
        isVipTeacher: false,
        badges
      };
      notifTitle = "Teacher Profile Verified";
      notifMessage = "Congratulations! Your application on EduVistar has been approved. Your grade is worked out from your completed application (Grade B) and the Academy course (Grade A) — it is shown on your profile and in your dashboard.";
      break;
    }
    case 'RequestRevisions':
    case 'info_requested': {
      updatedFields = {
        status: 'needs_revision',
        revisionNotes: reason || 'Please re-upload clearer verification documents.'
      };
      notifTitle = "Action Required: Credentials Revision Requested";
      notifMessage = reason || "The EduVista compliance team reviewed your application and requested updated verification documents. Please log in to update.";
      break;
    }
    case 'Reject': {
      updatedFields = {
        status: 'rejected',
        verified: false,
        rejectionReason: reason || 'Application did not meet pedagogical standards.'
      };
      notifTitle = "Application Status Notification";
      notifMessage = "Your teacher onboarding application was not approved at this time. Reason: " + (reason || 'Credentials verification incomplete.');
      break;
    }
    case 'Suspend': {
      updatedFields = {
        status: 'suspended',
        verified: false
      };
      notifTitle = "Account Notice: Profile Suspended";
      notifMessage = "Your teacher account has been suspended pending an administrative compliance review.";
      break;
    }
    case 'Activate': {
      updatedFields = {
        status: 'verified',
        verified: true
      };
      notifTitle = "Account Reactivated";
      notifMessage = "Your teacher account status has been reactivated. You are now active on the marketplace.";
      break;
    }
    case 'ReinstateBookings': {
      // No-show reinstatement (Emmanuel, 4 Dec 2026): clears ONLY the
      // booking pause the strike limit imposed. The strike count and
      // the per-strike history stay on the record permanently — a
      // reinstated teacher who no-shows again is at the limit again.
      updatedFields = {
        bookingsPaused: false,
        bookingsReinstatedAt: new Date().toISOString(),
        bookingsReinstatedBy: req.user.uid
      };
      notifTitle = "Bookings Reinstated";
      notifMessage = "Your EduVistar bookings have been reinstated — parents can book you again. Your no-show record remains on file, so please keep every confirmed lesson or cancel in good time.";
      break;
    }
    default: {
      return res.status(400).json({ error: `Unknown action: ${action}` });
    }
  }

  // Carry the application-stated years of experience onto the teacher record
  // in canonical numeric form at approval time. The application IS this
  // record's pre-approval state (the admin applications list reads the same
  // teachers collection, and the vetting view reads the stated value as
  // app.yearsExperience || app.experience) — but the value may sit under a
  // legacy field (experience / experienceYears) or in a stated string shape
  // ("7 years", "5+") that the Grade A engine cannot use as-is. Approval is
  // the moment an admin has vetted that statement against the teacher's CV,
  // so this is where it becomes part of the graded record. Never overwrite a
  // canonical value already on record; never copy an empty/invalid statement.
  if (['Approve', 'ApproveGradeB', 'ApproveGradeA', 'ApproveFreemium'].includes(action)
      && !hasCanonicalYearsExperience(teacher)) {
    const statedYears = applicationYearsExperience(teacher);
    if (statedYears !== null) {
      updatedFields = { ...updatedFields, yearsExperience: statedYears };
    }
  }

  // Approval-moment record: stamp the FIRST approval moment on the
  // teacher record. This endpoint historically recorded no decision
  // timestamp (see the admin-stats note elsewhere in this file:
  // db.update's updatedAt changes on every mutation, so it can never
  // say when approval happened). The stamp is kept purely as the
  // record of when approval happened — since 2 Dec 2026 no booking
  // decision reads it (the Academy booking gate that once compared
  // it against Academy activation is removed). Set once — a
  // re-approval or reactivation never moves the anchor.
  if (['Approve', 'ApproveGradeB', 'ApproveGradeA', 'ApproveFreemium', 'Activate'].includes(action)
      && !teacher.approvedAt) {
    updatedFields = { ...updatedFields, approvedAt: new Date().toISOString() };
  }

  const updatedTeacher = await db.update('teachers', teacher.id, updatedFields);

  // Sync users table
  const user = db.findOne('users', u => u.uid === teacherUid || u.id === teacherUid);
  if (user) {
    const userStatus = ['Approve', 'ApproveGradeA', 'ApproveGradeB', 'ApproveFreemium', 'Activate'].includes(action)
      ? 'active'
      : (action === 'Reject' || action === 'Suspend' ? 'suspended' : user.status);
    await db.update('users', user.id, {
      status: userStatus,
      // Suspension revokes live session tokens immediately.
      ...(userStatus === 'suspended' ? { tokenVersion: Number(user.tokenVersion || 0) + 1 } : {}),
    });
  }

  // Send in-app notification
  await createNotification(teacherUid, 'admin_decision', notifTitle, notifMessage);

  res.json({
    success: true,
    message: `${teacher.name} action '${action}' applied successfully.`,
    teacher: updatedTeacher
  });
});

// POST /api/admin/teachers/:id/update - Admin direct educator profile editor
app.post('/api/admin/teachers/:id/update', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const teacherId = req.params.id;
    const { subjects, curricula, bio, rate, hourlyRate, rateUsd, name, status, verified, languages, location } = req.body;

    const teacher = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
    if (!teacher) {
      return res.status(404).json({ error: "Teacher profile not found." });
    }

    const updates = {};
    if (subjects !== undefined) {
      updates.subjects = Array.isArray(subjects) 
        ? subjects.map(s => String(s).trim()).filter(Boolean)
        : String(subjects).split(',').map(s => s.trim()).filter(Boolean);
    }
    if (curricula !== undefined) {
      updates.curricula = Array.isArray(curricula) 
        ? curricula.map(c => String(c).trim()).filter(Boolean)
        : String(curricula).split(',').map(c => c.trim()).filter(Boolean);
    }
    if (bio !== undefined) {
      // Bio maximum (Emmanuel, 4 Dec 2026): admin edits are held to the
      // same cap as teacher saves — refused with a clear error, never
      // silently truncated.
      const cleanedAdminBio = decodeBioEntities(String(bio).trim());
      if (!isBioWithinMax(cleanedAdminBio)) {
        return res.status(400).json({ error: bioTooLongMessage(cleanedAdminBio) });
      }
      // Platform boilerplate is never a bio (5 Dec 2026): see bioRule.js.
      if (isPlatformBioBoilerplate(cleanedAdminBio)) {
        return res.status(400).json({ error: bioBoilerplateMessage() });
      }
      updates.bio = cleanedAdminBio;
    }
    if (rate !== undefined) updates.rate = parseInt(rate, 10);
    if (hourlyRate !== undefined) updates.hourlyRate = parseInt(hourlyRate, 10);
    if (rateUsd !== undefined) {
      const adminRateUsd = normalizeRateUsdMinorInput(rateUsd);
      if (adminRateUsd.error) return res.status(400).json({ error: adminRateUsd.error });
      updates.rateUsd = adminRateUsd.value;
    }
    if (name !== undefined) updates.name = String(name).trim();
    if (status !== undefined) updates.status = status;
    if (verified !== undefined) updates.verified = !!verified;
    if (languages !== undefined) {
      updates.languages = Array.isArray(languages)
        ? languages.map(l => String(l).trim()).filter(Boolean)
        : String(languages).split(',').map(l => l.trim()).filter(Boolean);
    }
    if (location !== undefined) updates.location = String(location).trim();
    updates.updatedAt = new Date().toISOString();

    const updatedTeacher = await db.update('teachers', teacher.id, updates);

    // Also update users collection if name updated
    if (name) {
      const user = db.findOne('users', u => u.uid === teacherId || u.id === teacherId);
      if (user) {
        await db.update('users', user.id, { displayName: String(name).trim() });
      }
    }

    // Sync to Firestore if available — ONLY while Firestore is the
    // active persistence backend. db.update() above already persisted
    // this change to the active store; this direct write is a legacy
    // belt-and-braces duplicate of it. Once the backend is MongoDB the
    // Firebase Admin app still exists (Auth rides on it), so the old
    // getApps() check alone would keep stamping partial updates into
    // the retired Firestore store under the raw route id — forking the
    // data the migration just moved. Gated on the backend, the
    // Firestore-path behaviour is unchanged.
    try {
      if (getApps().length > 0 && getActiveBackend() === 'firestore') {
        const { getFirestore } = await import('firebase-admin/firestore');
        const firestore = getFirestore();
        await firestore.collection('teachers').doc(teacherId).set(updates, { merge: true });
        console.log(`Synced teacher ${teacherId} update to Firestore.`);
      }
    } catch (fsErr) {
      console.warn("Firestore teacher update sync notice:", fsErr.message);
    }

    res.json({
      success: true,
      message: `${updatedTeacher.name || 'Teacher'} profile updated successfully.`,
      teacher: updatedTeacher
    });
  } catch (err) {
    console.error("Admin teacher update error:", err);
    res.status(500).json({ error: "Failed to update teacher profile." });
  }
});

// POST /api/admin/teachers/:id/visibility - Admin manual hide/show
// (Emmanuel, 9 Dec 2026). A manual hide is a VETO over the automatic
// public-display gate, never an override of it: public display =
// derived grade is Grade B/A AND not manually hidden. The flag is a
// DEDICATED field (`hiddenByAdmin`) — deliberately NOT the `featured`
// flag, whose save paths re-feature a complete teacher automatically
// (see the /api/teachers/profile and /onboard handlers), which would
// silently undo a hide stored there on the teacher's next edit.
// "Show" only removes the veto; it can never force an incomplete
// teacher into public view, because every public filter still applies
// the completeness gate first.
app.post('/api/admin/teachers/:id/visibility', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const teacherId = req.params.id;
    const hidden = req.body?.hidden === true;
    const teacher = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
    if (!teacher) {
      return res.status(404).json({ error: "Teacher profile not found." });
    }
    const updated = await db.update('teachers', teacher.id, {
      hiddenByAdmin: hidden,
      hiddenByAdminAt: hidden ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString(),
    });
    const record = updated || { ...teacher, hiddenByAdmin: hidden };
    return res.json({
      success: true,
      hiddenByAdmin: record.hiddenByAdmin === true,
      // The EFFECTIVE public state after this action, from the same
      // predicate the public surfaces honour — so the admin UI can
      // show the truth (a shown-but-incomplete teacher is still not
      // public, and the response says so).
      publiclyListed: isPubliclyListable(record),
      teacher: record,
    });
  } catch (err) {
    console.error("Admin teacher visibility error:", err);
    return res.status(500).json({ error: "Failed to update teacher visibility." });
  }
});

// POST /api/admin/teachers/:id/moderate - Admin removes a teacher
// detail that does not meet standard (Emmanuel, 13 Dec 2026): intro
// video, photo, bio, subjects, etc. Reason required. Clearing the
// fields reopens the derived application stage, so the public gate
// hides the teacher until they redo it. Audit-logged; teacher gets
// an in-app notification + email with the reason.
app.post('/api/admin/teachers/:id/moderate', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const plan = planModerationRemoval(req.body?.field, req.body?.reason);
    if (!plan.ok) return res.status(400).json({ error: plan.error });
    const teacher = db.findOne('teachers', t => t.uid === req.params.id || t.id === req.params.id);
    if (!teacher) return res.status(404).json({ error: "Teacher profile not found." });
    const now = new Date().toISOString();
    const updated = await db.update('teachers', teacher.id, {
      ...plan.updates, applicationStages: null, registrationComplete: null,
      moderationLog: [...(Array.isArray(teacher.moderationLog) ? teacher.moderationLog : []),
        { field: plan.field, label: plan.label, reason: plan.reason, adminUid: req.user.uid, at: now }],
      updatedAt: now,
    });
    const record = updated || { ...teacher, ...plan.updates };
    await db.insert('admin_audit', {
      action: 'teacher_detail_removed', teacherId: teacher.uid || teacher.id,
      field: plan.field, reason: plan.reason, adminUid: req.user.uid, date: now,
    });
    const msg = `Your ${plan.label.toLowerCase()} was removed by the EduVistar team because it does not meet our standard: ${plan.reason}. Please complete that step of your application again — your profile stays hidden from parents until it is done.`;
    await createNotification(teacher.uid || teacher.id, 'moderation', `${plan.label} removed — action needed`, msg);
    let emailSent = false;
    try {
      const r = await sendAdminTeacherEmail({ db, teacherId: teacher.uid || teacher.id, subject: `EduVistar: your ${plan.label.toLowerCase()} needs redoing`, message: msg });
      emailSent = Boolean(r.record) && r.record.status !== 'not_sent_no_provider';
    } catch { /* no email on file — in-app notification still stands */ }
    return res.json({
      success: true, field: plan.field, label: plan.label, stage: plan.stage,
      registrationComplete: isRegistrationComplete({ ...record, applicationStages: undefined, registrationComplete: undefined }),
      publiclyListed: isPubliclyListable({ ...record, applicationStages: undefined, registrationComplete: undefined }), emailSent, teacher: record,
    });
  } catch (err) {
    console.error("Admin moderation error:", err);
    return res.status(500).json({ error: "Failed to remove teacher detail." });
  }
});

// GET teacher by SEO-friendly username
// GET /teacher/:username — serve the SPA shell with per-teacher SEO meta
// injected (title, description, canonical, OG/Twitter tags). Until now
// every teacher page shipped the homepage head and the homepage canonical.
// Falls back to the unmodified shell whenever the teacher is unknown or
// the built template is unavailable, so behaviour never regresses below
// the old static serve. The JSON-LD block bytes are never altered (CSP
// hash pin — see server/lib/teacherMeta.js). On Vercel this route is
// reached via the /teacher/:username rewrite in vercel.json.
let spaTemplateCache = null;
function readSpaTemplate() {
  if (spaTemplateCache) return spaTemplateCache;
  const candidates = [
    path.join(__dirname, '..', 'dist', 'index.html'),
    ...(process.env.NODE_ENV === 'production' ? [path.join(__dirname, '..', 'index.html')] : [])
  ];
  for (const candidate of candidates) {
    try {
      spaTemplateCache = fs.readFileSync(candidate, 'utf8');
      return spaTemplateCache;
    } catch { /* try the next candidate */ }
  }
  return null;
}

// The one public-display gate (9 Dec 2026) for preview meta: approved,
// staged application complete, not unfeatured, not admin-hidden. A
// teacher outside it must not leak name/subjects/photo into a link
// preview — their URL answers 404 like an unknown one.
function isPublicTeacher(t) {
  return !!t && isApprovedTeacher(t) && isRegistrationComplete(t) &&
    t.featured !== false && t.hiddenByAdmin !== true && !isOwnerTestTeacher(t);
}

// GET /tutors — tutor directory page with its own preview meta.
app.get('/tutors', (req, res, next) => {
  const template = readSpaTemplate();
  if (!template) return next();
  res.type('html');
  return res.send(injectPageMeta(template, buildDirectoryMeta()));
});

app.get(['/mentors', '/mentors/register', '/mentors/apply', '/mentors/recommend', '/mentors/book'], (req, res, next) => {
  const template = readSpaTemplate();
  if (!template) return next();
  res.type('html');
  return res.send(injectPageMeta(template, buildMentorsMeta()));
});

// Phase A landing pages (1 Jan 2027): own preview meta, same pattern as
// /tutors and /mentors. Reached on Vercel via vercel.json rewrites.
app.get('/diaspora', (req, res, next) => {
  const template = readSpaTemplate();
  if (!template) return next();
  res.type('html');
  return res.send(injectPageMeta(template, buildDiasporaMeta()));
});

app.get('/exam-cohort', (req, res, next) => {
  const template = readSpaTemplate();
  if (!template) return next();
  res.type('html');
  return res.send(injectPageMeta(template, buildExamCohortMeta()));
});

app.get('/teacher/:username', async (req, res, next) => {
  const template = readSpaTemplate();
  if (!template) return next();
  res.type('html');
  try {
    const clean = decodeURIComponent(req.params.username || '').replace(/^@/, '').toLowerCase().trim();
    // Share kit: a teacher's PREVIOUS username (an alias recorded on a
    // rename) permanently redirects to the canonical URL, so links they
    // shared before renaming never die. The canonical name itself serves
    // the page with that teacher's meta, as before.
    const byName = findTeacherByUsername(db.find('teachers'), clean);
    const nameHit = byName.teacher ? byName : findTeacherByUsername(SEED_TEACHERS, clean);
    if (nameHit.teacher && nameHit.viaAlias) {
      const canonical = nameHit.teacher.username ? normalizeUsername(nameHit.teacher.username) : '';
      if (canonical && canonical !== clean && isPublicTeacher(nameHit.teacher)) {
        return res.redirect(301, `/teacher/${encodeURIComponent(canonical)}`);
      }
    }
    const matches = t =>
      (t.username && t.username.replace(/^@/, '').toLowerCase() === clean) ||
      (t.uid && t.uid.toLowerCase() === clean) ||
      (t.id && String(t.id).toLowerCase() === clean) ||
      (t.name && t.name.toLowerCase() === clean);
    const teacher = nameHit.teacher || db.findOne('teachers', matches) || SEED_TEACHERS.find(matches);
    if (!teacher) {
      // A miss against a blind cache proves nothing (see by-username):
      // serve the shell with homepage meta rather than a false 404.
      const blind = await ensureCollectionsReadable(['teachers']);
      if (blind.length > 0) return res.send(template);
      return res.status(404).send(template);
    }
    if (!isPublicTeacher(teacher) || !teacher.username) {
      return res.status(404).send(template);
    }
    const meta = buildTeacherMeta(sanitizePublicTeacher(teacher));
    return res.send(injectTeacherMeta(template, meta));
  } catch {
    return res.send(template);
  }
});

app.get('/api/teachers/by-username/:username', async (req, res) => {
  const rawParam = req.params.username || '';
  const clean = decodeURIComponent(rawParam).replace(/^@/, '').toLowerCase().trim();

  // Search strategy:
  // 1. Case-insensitive search in database. A teacher's previous usernames
  // (share-kit aliases) resolve to the same teacher, and the response
  // carries the canonical username — so the SPA lands on the one true
  // profile no matter which of the teacher's links was shared.
  const matchesClean = (t) =>
    (t.username && t.username.replace(/^@/, '').toLowerCase() === clean) ||
    teacherHasAlias(t, clean) ||
    (t.uid && t.uid.toLowerCase() === clean) ||
    (t.id && String(t.id).toLowerCase() === clean) ||
    (t.name && t.name.toLowerCase() === clean);
  const searchDb = () => db.findOne('teachers', matchesClean);
  const searchSeed = () => SEED_TEACHERS.find(matchesClean);

  let teacher = searchDb();

  if (!teacher) {
    // A miss against a BLIND cache proves nothing — the record may exist
    // in Firestore while this instance cannot see the collection at all.
    // Force one reload of just the teachers collection; if it still
    // cannot be read, refuse honestly (503) instead of issuing a false
    // 404 for a teacher who may well exist (the manny incident, 2 Dec).
    const blind = await ensureCollectionsReadable(['teachers']);
    if (blind.length > 0) {
      return respondDataUnavailable(res, blind, 'Teacher profiles');
    }
    teacher = searchDb();
  }

  // 2. Fall back to SEED_TEACHERS
  if (!teacher) {
    teacher = searchSeed();
  }

  if (!teacher) {
    // Convergence retry: the cache is readable but may be STALE — a
    // teacher created or approved on another instance appears here only
    // on the hourly refresh. One forced reload (rate-limited, see
    // DIRECTORY_CONVERGENCE_WINDOW_MS) before the miss may call itself
    // a 404.
    if (Date.now() - lastTeachersConvergenceAt >= DIRECTORY_CONVERGENCE_WINDOW_MS) {
      lastTeachersConvergenceAt = Date.now();
      await refreshCollectionNow('teachers');
      teacher = searchDb() || searchSeed();
    }
  }

  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  // Same approval gate as the public directory (F-04).
  if (!isApprovedTeacher(teacher)) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  // Featuring gate (5 Dec 2026): a public profile resolves only for a
  // featured teacher — application complete and not unfeatured by the
  // re-registration purge. An unfeatured teacher's link answers the
  // same 404 as an unknown one until they complete the application.
  // Gate reversal (9 Dec 2026): the 7 Dec relist override no longer
  // resolves an incomplete teacher's link — public display is the
  // derived grade alone (Grade B/A), and the payload states the
  // DERIVED completeness, never a hardcoded true. An admin-hidden
  // teacher (hiddenByAdmin veto, 9 Dec 2026) answers the same 404.
  if (!isRegistrationComplete(teacher) || teacher.featured === false || teacher.hiddenByAdmin === true || isOwnerTestTeacher(teacher)) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  const profileStages = applicationStageBooleans(teacher);
  res.json(sanitizePublicTeacher(teacher, {
    onlinePresenceUrl: onlinePresenceUrl(teacher),
    applicationStages: profileStages,
    registrationComplete: isRegistrationComplete(teacher),
    grade: getTeacherGrade(teacher).grade,
    lessonModes: Array.isArray(teacher.lessonModes) && teacher.lessonModes.length > 0 ? teacher.lessonModes : ['online'],
    ...teacherTeachingStats(teacher),
    // The public profile's weekly availability strip reads this flag:
    // it renders ONLY a grid the teacher actually declared, never
    // the display default substituted below (9 Dec 2026).
    availabilityDeclared: hasDeclaredAvailability(teacher),
    availability: (teacher.availability && Object.keys(teacher.availability).length > 0) ? teacher.availability : {
      "Monday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Tuesday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Wednesday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Thursday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Friday": ["9:00 AM", "11:00 AM", "2:00 PM", "4:00 PM", "6:00 PM"],
      "Saturday": ["10:00 AM", "12:00 PM", "2:00 PM", "4:00 PM"],
      "Sunday": ["12:00 PM", "2:00 PM", "4:00 PM"]
    },
    avatar: getTeacherAvatar(teacher.avatar, teacher.name)
  }));
});


// --- 3. PARENT & STUDENT ENDPOINTS ---

// GET Parent intelligence dashboard summary
app.post('/api/parents/students/add', authenticateToken, requireOwnerOrAdmin, async (req, res) => {
  const { parentId, name, dob, subjects } = req.body;
  if (!name) {
    return res.status(400).json({ error: "Child's name is required." });
  }

  // Create new student
  const studentUid = `student_${Date.now()}`;
  const newStudent = await db.insert('students', {
    uid: studentUid,
    parentUid: parentId,
    name: sanitizeText(name),
    dob: dob ? sanitizeText(dob) : "",
    subjects: subjects || [],
    xp: 0,
    badges: [],
    progressBySubject: {}
  });

  // Update parent children list in database
  const parent = db.findOne('parents', p => p.uid === parentId);
  if (parent) {
    const updatedChildren = Array.isArray(parent.children) ? [...parent.children, name] : [name];
    await db.update('parents', parent.id, { children: updatedChildren });
  }

  res.json({ success: true, student: newStudent });
});

// "For Myself": add the account holder THEMSELVES as the learner.
// Serves the dashboard's one-tap prompt for existing accounts that have
// no learner yet (accounts created before the signup fork existed, or
// that skipped it). Idempotent via ensureSelfLearner — a second call
// returns the same profile. When the account has no child learners,
// the choice also defines the account (parents.learnerType = 'self'),
// which is what adapts the dashboard's wording; an account that
// already has children keeps its existing type untouched.
app.post('/api/parents/students/add-self', authenticateToken, requireOwnerOrAdmin, async (req, res) => {
  const { parentId } = req.body;
  if (!parentId) {
    return res.status(400).json({ error: "Account id is required." });
  }
  const user = db.findOne('users', u => u.uid === parentId);
  if (!user) {
    return res.status(404).json({ error: "Account not found." });
  }

  const student = await ensureSelfLearner(parentId, user.displayName);

  const hasChildLearner = db.find('students', s => s.parentUid === parentId && s.isSelf !== true).length > 0;
  const parent = db.findOne('parents', p => p.uid === parentId);
  if (parent && !hasChildLearner && parent.learnerType !== 'self') {
    await db.update('parents', parent.id, { learnerType: 'self' });
  }

  res.json({ success: true, student });
});

app.get('/api/parents/dashboard/:uid', authenticateToken, requireOwnerOrAdmin, async (req, res) => {
  const { uid } = req.params;

  // Dashboard freshness: same treatment as the teacher dashboard —
  // re-read this dashboard's collections from the store before
  // building the payload (see refreshDashboardCollections).
  const blind = await refreshDashboardCollections(['parents', 'users', 'students', 'sessions', 'assignments', 'wallets', 'transactions', 'disputes']);
  if (blind.length) return respondDataUnavailable(res, blind, 'The parent dashboard');

  let parent = db.findOne('parents', p => p.uid === uid);
  if (!parent) {
    const user = db.findOne('users', u => u.uid === uid);
    // Capability, not primary role: a tutor exercising their Parent
    // capability gets their parent record created on first use, exactly
    // like a Parent-primary account.
    if (user && (hasCapability(user, 'Parent') || hasCapability(req.user, 'Parent'))) {
      parent = {
        uid,
        children: [],
        paymentMethods: [],
        preferredCurrency: "NGN",
        country: user.country || "Nigeria",
        referralHits: 0
      };
      // Fire-and-forget by design (the dashboard renders from the local
      // object either way), but never silently: db.insert now rejects
      // when the persist does not land, and an un-caught rejection here
      // would be an unhandled promise rejection — log it loudly so the
      // failed write is findable (see getPersistFailures in db.js).
      db.insert('parents', parent).catch((err) => {
        console.error(`DATABASE ALERT: parent record insert for uid ${uid} did not persist:`, err.message);
      });
    } else {
      return res.status(404).json({ error: "Parent dashboard not found." });
    }
  }

  const wallet = db.findOne('wallets', w => w.uid === uid);
  const students = db.find('students', s => s.parentUid === uid);

  // Ownership-scoped visibility (Phase 6, 5 Dec 2026): sessions are
  // the parent's by parentId, or by studentId linkage to one of the
  // parent's own student records — a shared first name NEVER widens
  // the set (the demo family's "Tunde Okafor" lessons leaked in
  // through exactly that). Assignments follow
  // assignmentBelongsToFamily: parentId/studentId stamps are the
  // authority; legacy unstamped records match only inside the
  // family's own teacher linkage.
  const studentIds = new Set(students.map(s => s.uid));
  const studentNamesLc = new Set(students.map(s => String(s.name || '').toLowerCase()));
  const activeSessions = db.find('sessions', s => s.parentId === uid || (s.studentId && studentIds.has(s.studentId)));
  const assignments = db.find('assignments', a => assignmentBelongsToFamily(a, {
    parentUid: uid,
    studentIds,
    studentNamesLc,
    teacherIds: familyTeacherIds(db, uid),
  }));
  const parentTransactions = db.find('transactions', t => t.fromUserId === uid);
  const parentDisputes = db.find('disputes', d => d.raisedBy === uid);

  res.json({
    parent,
    walletBalance: wallet ? wallet.balance : 0,
    escrowBalance: wallet ? wallet.escrow : 0,
    students,
    sessions: activeSessions,
    gradesLog: assignments.filter(a => a.status === 'Graded'),
    pendingAssignments: assignments.filter(a => a.status !== 'Graded'),
    transactions: parentTransactions,
    disputes: parentDisputes
  });
});

// ── Progress Passport (Phase 5) ─────────────────────────────────────────────
// The passport belongs to the family: only the parent who owns the
// learner record (or the learner's own account — the self-learner case,
// whose account uid IS the record's parentUid) or an Admin may read it.
// A teacher NEVER reads a passport through these routes — a teacher only
// ever receives the compact summary a parent chose to share on a tutor
// request (see passportContext in POST /api/tutor-requests).
async function loadPassportForRequest(req, res) {
  const blind = await ensureCollectionsReadable(['students', 'sessions', 'communication_books', 'assignments']);
  if (blind.length) {
    respondDataUnavailable(res, blind, 'The Progress Passport');
    return null;
  }
  const { studentId } = req.params;
  const student = db.findOne('students', s => s.uid === studentId || s.id === studentId);
  if (!student) {
    res.status(404).json({ error: "Learner profile not found." });
    return null;
  }
  const isOwner = req.user.uid === student.parentUid || req.user.uid === (student.uid || student.id);
  if (req.user.role !== 'Admin' && !isOwner) {
    res.status(403).json({ error: "Access forbidden. This passport belongs to another family." });
    return null;
  }
  return student;
}

app.get('/api/parents/students/:studentId/passport', authenticateToken, async (req, res) => {
  const student = await loadPassportForRequest(req, res);
  if (!student) return;
  res.json({ passport: buildLearnerPassport(db, student) });
});

// The portable artefact: the SAME aggregation rendered as a branded,
// print-friendly document the parent can hand to a new teacher or school.
app.get('/api/parents/students/:studentId/passport/download', authenticateToken, async (req, res) => {
  const student = await loadPassportForRequest(req, res);
  if (!student) return;
  const passport = buildLearnerPassport(db, student);
  const slug = String(student.name || 'learner').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'learner';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="eduvistar-progress-passport-${slug}.html"`);
  res.send(renderPassportHtml(passport));
});

// GET Student dashboard data
app.get('/api/students/dashboard/:uid', authenticateToken, (req, res) => {
  const { uid } = req.params;

  // Find student by UID or by username
  let student = db.findOne('students', s => s.uid === uid);
  if (!student) {
    // Fallback: try by name
    student = db.findOne('students', s => s.name.toLowerCase() === uid.toLowerCase());
  }

  if (!student) {
    return res.status(404).json({ error: "Student dashboard not found." });
  }

  // Authorization check: User must be Admin, the Student themselves, or the Parent of the student
  if (req.user.role !== 'Admin' && req.user.uid !== student.uid && req.user.uid !== student.parentUid) {
    return res.status(403).json({ error: "Access forbidden. You do not have permission to view this student's dashboard." });
  }

  // Ownership-scoped (Phase 6, 5 Dec 2026): the student's own sessions
  // by studentId; legacy records without a studentId match only
  // inside the student's own family (parentId is the student's
  // parentUid) with the name as confirmation — a same-named stranger's
  // session is never served. Assignments follow the same rule via
  // assignmentBelongsToFamily.
  const studentNameLc = student.name.toLowerCase();
  const studentSessions = db.find('sessions', s => s.studentId === student.uid
    || (!s.studentId && s.parentId === student.parentUid && s.studentName.toLowerCase() === studentNameLc));
  const studentFamilyTeacherIds = new Set(studentSessions.map(s => s.teacherId).filter(Boolean));
  const assignments = db.find('assignments', a => assignmentBelongsToFamily(a, {
    parentUid: student.parentUid,
    studentIds: new Set([student.uid]),
    studentNamesLc: new Set([studentNameLc]),
    teacherIds: studentFamilyTeacherIds,
  }));

  // Return dynamic student leaderboard sorted by XP
  // Only learners who opted IN appear, capped — the toggle existed in
  // the UI but the server listed every child by full name regardless.
  const allStudents = db.find('students', st => st.leaderboardOptIn !== false || st.uid === student.uid);
  const leaderboard = allStudents
    .map((s, idx) => ({
      rank: idx + 1, // Will be computed after sorting
      name: s.name + (s.uid === student.uid ? ' (You)' : ''),
      xp: s.xp || 0,
      active: s.uid === student.uid
    }))
    .sort((a, b) => b.xp - a.xp)
    .slice(0, 20)
    .map((s, idx) => ({ name: s.name, xp: s.xp, active: s.active, rank: idx + 1 }));

  res.json({
    student,
    sessions: studentSessions,
    gradesLog: assignments.filter(a => a.status === 'Graded'),
    pendingAssignments: assignments.filter(a => a.status !== 'Graded'),
    leaderboard
  });
});

// GET Teacher dashboard data
app.get('/api/teachers/dashboard/:uid', authenticateToken, async (req, res) => {
  const { uid } = req.params;

  // Authorization: Admin or the teacher themselves — canonicalised,
  // so the same person in a different uid form (Firebase vs local
  // record) is not stranded on "could not check your application".
  const selfRecord = resolveUserRecord(db, { uid: req.user.uid, email: req.user.email });
  const selfUid = selfRecord ? canonicalUid(selfRecord) : req.user.uid;
  const targetRecord = resolveUserRecord(db, { uid });
  const targetUid = targetRecord ? canonicalUid(targetRecord) : uid;
  // Ownership: a non-admin may read only their own dashboard. A
  // teacher record that resolves to somebody else is refused even
  // when no user record matches it (seed/imported/admin-created
  // teachers carry NIN, documents, WhatsApp and wallet data). An
  // unresolved presented uid with no matching teacher record is the
  // caller's alternate identifier form: serve their own dashboard,
  // keyed to their own record below, never to the presented uid.
  if (req.user.role !== 'Admin') {
    const ownTeacher = resolveOwnTeacherRecord(db, req.user);
    const requestedTeacher = db.findOne('teachers', t => t.uid === uid || t.id === uid || t.uid === targetUid || t.id === targetUid);
    const isOwnTeacher = requestedTeacher && ownTeacher
      && (requestedTeacher.id === ownTeacher.id || requestedTeacher.uid === ownTeacher.uid);
    if (requestedTeacher && !isOwnTeacher) {
      return res.status(403).json({ error: "Access forbidden. You do not have permission to view this dashboard." });
    }
    if (!requestedTeacher && targetRecord && selfUid !== targetUid && req.user.uid !== uid) {
      return res.status(403).json({ error: "Access forbidden. You do not have permission to view this dashboard." });
    }
    if (!requestedTeacher && !targetRecord && !ownTeacher && selfUid !== uid && req.user.uid !== uid) {
      return res.status(403).json({ error: "Access forbidden. You do not have permission to view this dashboard." });
    }
  }

  // Dashboard freshness: re-read this dashboard's collections from the
  // store before building the payload, so an approval, a new booking
  // or a wallet movement another instance committed a minute ago is
  // visible NOW, not at the hourly refresh (see
  // refreshDashboardCollections). A never-loaded collection refuses
  // honestly instead of fabricating an empty dashboard.
  const blind = await refreshDashboardCollections(['teachers', 'users', 'sessions', 'assignments', 'wallets', 'transactions', 'payout_requests', 'platform_config']);
  if (blind.length) return respondDataUnavailable(res, blind, 'The teacher dashboard');

  let teacher = db.findOne('teachers', t => t.uid === uid || t.id === uid || t.uid === targetUid || t.id === targetUid)
    || (req.user.role !== 'Admin' ? resolveOwnTeacherRecord(db, req.user) : null);
  if (!teacher) {
    const user = db.findOne('users', u => u.uid === uid || u.id === uid);
    if (user && (hasCapability(user, 'Teacher') || hasCapability(req.user, 'Teacher'))) {
      teacher = {
        id: uid,
        uid: uid,
        name: user?.displayName || req.user.displayName || 'Educator',
        username: user?.username || '',
        location: user?.country || 'Nigeria',
        rate: 400000,
        subjects: user?.subjects || [],
        curricula: user?.curricula || [],
        languages: ['English'],
        bio: user?.bio || '',
        avatar: user?.photoURL || user?.avatar || '',
        status: user?.status || 'verified',
        verified: true
      };
      db.insert('teachers', teacher).catch(() => {});
    } else {
      return res.status(404).json({ error: "Teacher dashboard not found." });
    }
  }

  if (req.user.role !== 'Admin') {
    const ownAfterRefresh = resolveOwnTeacherRecord(db, req.user);
    const stillOwn = (ownAfterRefresh && (teacher.id === ownAfterRefresh.id || teacher.uid === ownAfterRefresh.uid))
      || teacher.uid === selfUid || teacher.uid === req.user.uid;
    if (!stillOwn) {
      return res.status(403).json({ error: "Access forbidden. You do not have permission to view this dashboard." });
    }
  }
  const effectiveTeacherUid = teacher.uid || targetUid;
  const teacherSessions = db.find('sessions', s => s.teacherId === effectiveTeacherUid || s.teacherId === teacher.id);
  // Assignments by teacherId; the teacherName match survives only for
  // legacy records that carry no teacherId at all (Phase 6, 5 Dec
  // 2026) — a same-named colleague's stamped assignments are not
  // this teacher's.
  const teacherAssignments = db.find('assignments', a => a.teacherId === effectiveTeacherUid || a.teacherId === teacher.id || (!a.teacherId && teacher.name && a.teacherName === teacher.name));

  const wallet = db.findOne('wallets', w => w.uid === effectiveTeacherUid) || { balance: 0, escrow: 0 };
  const teacherTransactions = db.find('transactions', t => t.toUserId === effectiveTeacherUid);

  // Compute dynamic stats
  const completedSessions = teacherSessions.filter(s => s.status === 'Completed');
  // 'Reschedule_Pending' belongs in this list: the lesson is still
  // booked and its escrow still locked — an open proposal to move it
  // does not release the money. Without it, a paid booking vanished
  // from the teacher's escrow and session counts for as long as a
  // reschedule sat unanswered (Emmanuel, 4 Dec 2026: a ₦10 booking
  // in escrow read ₦0 on the teacher's own cards).
  const activeEscrowSessions = teacherSessions.filter(s => s.status === 'Scheduled' || s.status === 'Pending Confirmation' || s.status === 'Reschedule_Pending');
  
  const config = db.findOne('platform_config', c => c.id === 'default') || { commissionRate: 15 };
  const commissionRate = config.commissionRate || 15;

  const earnedThisMonth = completedSessions.reduce((sum, s) => sum + (s.cost - Math.round(s.cost * (commissionRate / 100))), 0);
  // "In escrow (pending)" = money ACTUALLY locked in escrow for this
  // teacher's sessions right now, at the GROSS amount locked — the same
  // figure the parent's wallet.escrow and the admin Money total carry
  // for the booking (the 85/15 split happens AT release, not while the
  // money waits; netting the commission here understated every hold,
  // and Emmanuel's 4 Dec report had a locked ₦10 reading ₦0). Counted:
  // upcoming paid bookings (the activeEscrowSessions set above) plus
  // delivered lessons awaiting release (Completed, escrow not yet
  // released). Excluded: released, refunded, rejected and cancelled
  // sessions, and dispute-frozen holds (reported on the dispute
  // surface, not as pending escrow).
  const escrowSessions = teacherSessions.filter(s =>
    s.status === 'Scheduled' || s.status === 'Pending Confirmation' || s.status === 'Reschedule_Pending' ||
    (s.status === 'Completed' && !s.escrowReleased)
  );
  const escrowBalance = escrowSessions.reduce((sum, s) => sum + (Number(s.cost) || 0), 0);
  const escrowCount = escrowSessions.filter(s => (Number(s.cost) || 0) > 0).length;
  // "Paid out to date" is computed from actual PAYOUTS (Phase 5,
  // 5 Dec 2026): the sum of this teacher's approved payout_requests —
  // money that really left for their bank. It used to be re-derived
  // from completed sessions, which labelled earnings-from-lessons as
  // money already paid out (manny2's panel showed ₦8.50 "paid out"
  // while his wallet held ₦0 and no payout had ever run).
  const paidOutToDate = db.find('payout_requests', p => (p.teacherId === effectiveTeacherUid || p.teacherId === teacher.id) && p.status === 'approved')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const commission = completedSessions.reduce((sum, s) => sum + Math.round(s.cost * (commissionRate / 100)), 0);

  // The stored payout bank account (teacher.bankDetails) never travels
  // to a client in full — not even to the teacher themselves. The
  // dashboard gets the masked view (bank + last four + resolved name)
  // as `bankAccount`; the full number stays server-side, where the
  // payout path reads it directly from the record.
  const { bankDetails: _storedBankDetails, ...teacherForClient } = teacher;

  res.json({
    // The teacher's own editing surfaces read the bio from this payload:
    // decode it here too, so a legacy-encoded bio shows (and re-saves)
    // as the real characters instead of re-storing the entities.
    // The intro-video URL gets the same treatment for the same reason.
    teacher: { ...teacherForClient, bio: decodeBioEntities(teacher.bio), videoUrl: resolveIntroVideoUrl({ videoUrl: decodeVideoUrl(teacher.videoUrl), introVideoUploadUrl: decodeVideoUrl(teacher.introVideoUploadUrl), introVideoYoutubeUrl: decodeVideoUrl(teacher.introVideoYoutubeUrl) }), bankAccount: bankAccountView(teacher), applicationStages: applicationStageBooleans(teacher), registrationComplete: isRegistrationComplete(teacher) },
    walletBalance: wallet.balance,
    escrowBalance,
    escrowCount,
    earnedThisMonth,
    paidOutToDate,
    commission,
    sessionsCount: completedSessions.length + activeEscrowSessions.length,
    // The arrival PIN is the PARENT's proof of presence: the handshake
    // only proves the teacher arrived if the teacher must ask the parent
    // for the code. The teacher's own payload therefore never carries it
    // (Phase 3, flagged by the Phase 2 lesson-home build). Nothing on
    // the teacher side reads it — the lesson home renders the PIN only
    // in its parent view, which is served by the parent payload.
    sessions: teacherSessions.map((s) => {
      const { arrivalPin, ...rest } = s;
      return rest;
    }),
    assignments: teacherAssignments,
    transactions: teacherTransactions
  });
});

// POST Parent wallet top-up / add funds
// SECURITY: a top-up is ONLY credited after Paystack confirms the reference
// was paid, for this parent, for exactly this amount. The old endpoint
// credited any amount on request (free money) and has been removed.
app.post('/api/parents/wallet/topup', authenticateToken, paymentRateLimiter, async (req, res) => {
  // Money guard: a top-up credits a wallet — never on an instance
  // that cannot prove it sees the real store (5 Dec 2026).
  if (!guardMoneyOr503(res, 'wallet top-up crediting')) return;
  const { amount, reference, paymentReference } = req.body;
  const ref = reference || paymentReference;
  let amountMinor = Math.round(Number(amount || 0));
  // A reference WITHOUT an amount is the Paystack return path (auto
  // top-up reconcile, 5 Dec 2026): the parent's browser comes back
  // from checkout carrying only ?trxref=<reference>, and the client
  // hands that reference here. The VERIFIED Paystack amount then
  // governs (derived below, exactly as the webhook derives it) — the
  // client cannot be trusted to state it, and the incident that
  // commissioned this build proves why: the parent asked for ₦200,
  // Paystack charged ₦203.05 with its fee on top, so any client-stated
  // amount would have failed the exact-match check below. A stated
  // amount keeps the original exact-match contract.
  if ((!amountMinor || amountMinor <= 0) && !ref) {
    return res.status(400).json({ error: "Invalid topup amount." });
  }
  // Canonical payer identity comes from the authenticated token, never
  // from a client-supplied id (same rule as /payments/checkout in
  // routes/payments.js): the old identity-mismatch 403 fired whenever
  // the client's stored id and the token disagreed on identifier FORM
  // for the same person. A body parentId is ignored for identity; the
  // credit below lands on the token user's canonical wallet.
  const payerRecord = resolveUserRecord(db, { uid: req.user.uid, email: req.user.email });
  const parentId = payerRecord ? canonicalUid(payerRecord) : req.user.uid;
  if (!ref) {
    return res.status(400).json({ error: "A Paystack payment reference is required. Complete payment at checkout first — wallet credit is only issued after Paystack verifies the payment." });
  }
  const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
  const isSandboxBypass = insecureSandboxAllowed() && process.env.ALLOW_SANDBOX_TOPUP === 'true';
  if (!paystackSecret && !isSandboxBypass) {
    return res.status(503).json({ error: "Payment processor is not configured. Wallet top-up is unavailable until Paystack is configured." });
  }
  if (paystackSecret && !isSandboxBypass) {
    try {
      const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`, {
        headers: { 'Authorization': `Bearer ${paystackSecret}` }
      });
      const verifyData = await verifyRes.json();
      const tx = verifyData?.data;
      if (!verifyRes.ok || !verifyData.status || !tx || tx.status !== 'success') {
        return res.status(400).json({ error: "Paystack could not confirm this payment. No funds were credited." });
      }
      if (!amountMinor || amountMinor <= 0) {
        // Reference-only (return path): derive the credit from the
        // VERIFIED charge exactly as the webhook does in
        // processSuccessfulCharge — the charged amount in NGN minor,
        // converting a non-NGN charge through the platform's stored
        // exchange rates — so a return-path credit always equals what
        // the webhook would have credited for the same charge, and the
        // two paths dedupe against each other on the reference.
        const chargeAmount = Math.round(Number(tx.amount || 0));
        if ((tx.currency || 'NGN') === 'NGN') {
          amountMinor = chargeAmount;
        } else {
          const config = db.findOne('platform_config', c => c.id === 'default') || {};
          const rates = config.exchangeRates || { NGN_USD: 0.00125 };
          amountMinor = Math.round(chargeAmount / (rates[`NGN_${tx.currency}`] || 1));
        }
        if (!amountMinor || amountMinor <= 0) {
          return res.status(400).json({ error: "Paystack could not confirm this payment. No funds were credited." });
        }
      } else if (Math.round(Number(tx.amount)) !== amountMinor) {
        return res.status(400).json({ error: "Paid amount does not match the requested top-up amount. No funds were credited." });
      }
      // The charge must BE a wallet top-up. Without this, a reference
      // paid for something else (Academy enrolment, a legacy booking)
      // could ALSO credit the wallet here — one payment, two values.
      let txMetadata = tx.metadata || {};
      if (typeof txMetadata === 'string') { try { txMetadata = JSON.parse(txMetadata); } catch { txMetadata = {}; } }
      if (txMetadata.paymentType && txMetadata.paymentType !== 'wallet_topup') {
        return res.status(400).json({ error: "This payment was not a wallet top-up. No funds were credited." });
      }
      const metaParent = txMetadata.parentId;
      if (!metaParent) {
        // No metadata parent (e.g. a dedicated-account transfer): the
        // verified customer email must be the caller's own, or anyone
        // who learns a reference could claim the deposit.
        const customerEmail = String(tx.customer?.email || '').trim().toLowerCase();
        const callerEmail = String(payerRecord?.email || req.user.email || '').trim().toLowerCase();
        if (!customerEmail || customerEmail !== callerEmail) {
          return res.status(400).json({ error: "Payment reference belongs to a different account. No funds were credited." });
        }
      }
      if (metaParent) {
        // Compare canonical-to-canonical: checkout metadata written
        // before the identity fix may carry any identifier form of the
        // SAME parent (record id / Firebase uid) and must still verify;
        // a reference initialized for a DIFFERENT parent is refused.
        const metaRecord = resolveUserByIdentifier(db, metaParent);
        const metaCanonical = metaRecord ? canonicalUid(metaRecord) : metaParent;
        if (metaCanonical !== parentId) {
          return res.status(400).json({ error: "Payment reference belongs to a different account. No funds were credited." });
        }
      }
    } catch (err) {
      console.error("Paystack topup verification failed:", err);
      return res.status(502).json({ error: "Payment verification is temporarily unavailable. No funds were credited — please retry." });
    }
  }
  if (!amountMinor || amountMinor <= 0) {
    // Reachable only on the sandbox bypass: a reference-only call has
    // no verified amount to credit, and a sandbox must never mint a
    // balance from an unverifiable figure.
    return res.status(400).json({ error: "Invalid topup amount." });
  }
  // Idempotency: a verified reference can only credit once. The check
  // and the credit run inside the per-reference lock the webhook also
  // takes — previously the check sat OUTSIDE the wallet lock, so two
  // concurrent calls with the same reference both credited.
  const topupOutcome = await withLock(`payment-reference:${ref}`, async () => {
  const existingTx = db.findOne('transactions', t => t.paymentReference === ref);
  if (existingTx) {
    const w = db.findOne('wallets', w => w.uid === parentId);
    return { duplicate: true, walletBalance: w?.balance ?? 0, escrowBalance: w?.escrow ?? 0 };
  }
  const result = await withLock(`wallet:${parentId}`, async () => {
    let wallet = db.findOne('wallets', w => w.uid === parentId);
    if (!wallet) {
      wallet = await db.insert('wallets', { uid: parentId, balance: amountMinor, escrow: 0 });
    } else {
      wallet = await db.update('wallets', wallet.id, { balance: Number(wallet.balance) + amountMinor });
    }
    await db.insert('transactions', {
      fromUserId: 'system', toUserId: parentId, amount: amountMinor,
      type: 'wallet_topup', paymentProcessor: 'paystack', paymentReference: ref,
      paymentTag: paymentTag('wallet_topup', { payerRef: parentId, payeeRef: parentId }),
      date: new Date().toISOString()
    });
    // Exactly once per payment reference, shared with the webhook /
    // sweeper / reconcile paths in routes/payments.js — the parent
    // sees one success message however many paths record the charge.
    await insertNotificationOnce(db, {
      userId: parentId, type: 'wallet_topup', title: 'Wallet Top-up Successful',
      body: `Successfully added funds to your wallet.`,
      dedupeKey: dedupeKeyFor('wallet_topup', ref),
    });
    return wallet;
  });
  return { duplicate: false, walletBalance: result.balance, escrowBalance: result.escrow };
  });
  res.json({ success: true, ...(topupOutcome.duplicate ? { duplicate: true } : {}), walletBalance: topupOutcome.walletBalance, escrowBalance: topupOutcome.escrowBalance });
});

// POST submit assignments score
app.post('/api/assignments/grade', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { id, score, feedback } = req.body;
  const assignment = db.findOne('assignments', a => a.id === id);
  if (!assignment) {
    return res.status(404).json({ error: "Assignment not found." });
  }

  // Verify ownership: Teacher is tutor of session
  if (assignment.teacherId && assignment.teacherId !== req.user.uid) {
    const matchedTeacher = db.findOne('teachers', t => t.uid === req.user.uid);
    if (!matchedTeacher || (assignment.teacherName && assignment.teacherName !== matchedTeacher.name)) {
      return res.status(403).json({ error: "Access forbidden. You are not the teacher of this assignment." });
    }
  }

  const numericScore = Number(score);
  if (!Number.isFinite(numericScore) || numericScore < 0 || numericScore > 100) {
    return res.status(400).json({ error: "Score must be between 0 and 100." });
  }
  const updated = await db.update('assignments', id, {
    status: "Graded",
    grade: {
      score: Math.round(numericScore),
      feedback: feedback ? sanitizeText(feedback) : "",
      date: "Just now"
    }
  });

  // Notify parent of graded assignment — the student is resolved
  // through the assignment's own linkage (Phase 6, 5 Dec 2026):
  // never a global name match, never the demo "parent_1" fallback,
  // never an email to the demo parent's address. Unresolved means no
  // parent notification is sent at all.
  const student = resolveAssignmentStudent(db, assignment);
  if (student) {
    const parentUid = student.parentUid;
    await createNotification(
      parentUid,
      "assignment_graded",
      "Assignment Graded",
      `${assignment.teacherName || 'Your teacher'} graded ${assignment.studentName}'s assignment: "${assignment.title}". Score: ${score}/100.`
    );

    // Trigger transactional email to parent
    const parentUser = db.findOne('users', u => u.uid === parentUid);
    if (parentUser && parentUser.email) {
      sendTransactionalEmail(parentUser.email, "EduVista: Assignment Graded Card", "assignment_graded", {
        studentName: assignment.studentName,
        title: assignment.title,
        score,
        feedback: feedback || "No comments."
      });
    }
  } else {
    console.warn(`Assignment ${assignment.id} was graded but its student could not be resolved through the assignment's own linkage — no parent notification sent.`);
  }

  res.json(updated);
});

// POST create new assignment (Teacher)
app.post('/api/assignments/create', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { title, description, studentName, dueDate } = req.body;
  if (!title || !studentName) {
    return res.status(400).json({ error: "Title and Student Name are required." });
  }

  const teacher = db.findOne('teachers', t => t.uid === req.user.uid) || { name: "Teacher" };

  // Resolve the student among THIS TEACHER'S OWN session students
  // (Phase 6, 5 Dec 2026) and stamp the linkage on the record, so
  // every later read can scope by ownership instead of by name. A
  // name the teacher has never taught resolves to nothing: the
  // assignment is still created (the teacher typed it), but it
  // carries no family linkage and notifies nobody — the old code
  // resolved globally by name and fell back to notifying the demo
  // parent "parent_1".
  const taughtIds = new Set(
    db.find('sessions', s => s.teacherId === req.user.uid).map(s => s.studentId).filter(Boolean),
  );
  const studentObj = db.findOne('students', s => taughtIds.has(s.uid) && s.name.toLowerCase() === studentName.toLowerCase()) || null;

  const newAssignment = await db.insert('assignments', {
    title: sanitizeText(title),
    description: description ? sanitizeText(description) : "",
    teacherId: req.user.uid,
    teacherName: teacher.name,
    studentName,
    ...(studentObj ? { studentId: studentObj.uid, parentId: studentObj.parentUid } : {}),
    dueDate: dueDate || "Next Week",
    status: "Pending",
    createdAt: new Date().toISOString()
  });

  // Notify parent of new homework — only the resolved parent.
  if (studentObj) {
    await createNotification(
      studentObj.parentUid,
      "assignment_assigned",
      "New Homework Assigned",
      `A new assignment "${title}" has been set for ${studentName} by ${teacher.name || "Teacher"}.`
    );
  }

  res.json(newAssignment);
});

// POST submit assignment (Student/Parent)
app.post('/api/assignments/submit', authenticateToken, async (req, res) => {
  const { id, submissionText } = req.body;
  const assignment = db.findOne('assignments', a => a.id === id);
  if (!assignment) {
    return res.status(404).json({ error: "Assignment not found." });
  }

  // Verify capability: Must hold the Parent or Student capability (a
  // tutor-parent submits for their own child via the Parent capability).
  if (req.user.role !== 'Admin' && !hasCapability(req.user, 'Parent') && !hasCapability(req.user, 'Student')) {
    return res.status(403).json({ error: "Access forbidden. Only students or parents can submit homework." });
  }

  // Verify Ownership: Requester must be the Student themselves or the Parent of the student.
  // The student is resolved through the assignment's own linkage
  // (Phase 6, 5 Dec 2026) — a same-named stranger's parent can no
  // longer submit against this assignment.
  const student = resolveAssignmentStudent(db, assignment);
  if (req.user.role !== 'Admin') {
    const isTheStudent = !!student && student.uid === req.user.uid;
    const isTheirParent = !!student && student.parentUid === req.user.uid;
    if (!isTheStudent && !isTheirParent) {
      return res.status(403).json({
        error: hasCapability(req.user, 'Parent') && !hasCapability(req.user, 'Student')
          ? "Access forbidden. You are not the parent of the student assigned to this homework."
          : "Access forbidden. You are not the student assigned to this homework."
      });
    }
  }

  const updated = await db.update('assignments', id, {
    status: "Submitted",
    submission: sanitizeText(submissionText),
    submittedAt: new Date().toISOString()
  });

  // Automated email alert to teacher
  try {
    const studentObj = student || db.findOne('students', s => s.uid === assignment.studentId) || { name: "Student" };
    const teacherUser = db.findOne('users', u => u.uid === assignment.teacherId);
    if (teacherUser && teacherUser.email) {
      sendTransactionalEmail(teacherUser.email, "EduVista: Homework Assignment Submitted", "assignment_submitted", {
        studentName: studentObj.name,
        title: assignment.title,
        submittedAt: new Date().toLocaleDateString()
      });
    }
  } catch (err) {
    console.error("Failed to send homework submission email alert:", err);
  }

  res.json(updated);
});

// --- 4. SESSION BOOKINGS & ESCROW ---

// POST Book a session
app.post('/api/sessions/book', authenticateToken, bookingRateLimiter, requireRole(['Parent']), requireOwnerOrAdmin, async (req, res) => {
  // Money guard: booking debits the parent's wallet into escrow — it
  // must never run on an instance that cannot prove it sees the real
  // store (5 Dec 2026).
  if (!guardMoneyOr503(res, 'booking wallet debit')) return;
  const { teacherId, teacherName, studentId, studentName, parentId, slots, subject, curriculum, recurrence, bookingType, selectedPackage, isSiblingBundle } = req.body;
  const idempotencyKey = req.headers['idempotency-key'] || req.body.idempotencyKey;
  if (idempotencyKey && !claimIdempotencyKey(`book:${parentId}:${idempotencyKey}`)) {
    return res.status(409).json({ error: "This booking request was already submitted. Please check your bookings before retrying." });
  }

  const demoUids = ['teacher_1', 'teacher_2', 'teacher_3', 'teacher_4', 'teacher_5', 'teacher_test_pay'];
  if (demoUids.includes(teacherId)) {
    return res.status(400).json({ error: "Booking sessions with demo content tutors is disabled." });
  }

  // Self-booking guard: dual-capability accounts (tutors who are also
  // parents) may book OTHER teachers for their children — never themselves.
  if (teacherId === req.user.uid) {
    return res.status(400).json({ error: "You cannot book a session with yourself. Please choose another tutor for your child." });
  }

  // Phase 4 — recurring term booking: a weekly series is expanded
  // SERVER-SIDE from its recurrence pattern (first lesson date + time +
  // lesson count); the client never supplies the occurrence list, so a
  // "series" cannot smuggle in arbitrary slots. The expanded slots then
  // flow through the exact same duration / conflict / pricing / escrow
  // path below as a manual multi-slot booking: a series is ordinary
  // sessions linked by a seriesId, each with its own escrow hold and
  // lifecycle. Wallet-funded only in v1 (see report).
  let bookingSlots = slots;
  let seriesId = null;
  let seriesLessons = 0;
  if (recurrence != null) {
    const validated = validateRecurrence(recurrence);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }
    bookingSlots = expandWeeklySeries(validated);
    seriesLessons = validated.lessons;
    seriesId = `series_${crypto.randomUUID()}`;
  }

  if (!bookingSlots || !Array.isArray(bookingSlots) || bookingSlots.length === 0) {
    return res.status(400).json({ error: "No slots selected." });
  }
  if (bookingSlots.length > 64) {
    return res.status(400).json({ error: "Too many lesson slots in one booking." });
  }
  // A dated slot that has already ended is not a lesson anyone can
  // teach — booking it only manufactures a completable escrow hold.
  // (Undated legacy slot labels cannot be placed and keep old behaviour.)
  for (const slot of bookingSlots) {
    const interval = slotIntervalMs(slot);
    if (interval && interval.end <= Date.now()) {
      return res.status(400).json({ error: "One of the selected lesson times is in the past. Please pick a future time." });
    }
  }
  // The learner must be the caller's own: a studentId belonging to
  // another family must never be stamped onto this booking (it would
  // leak the lesson into that family's records and passport).
  if (studentId) {
    const learner = db.findOne('students', st => st.uid === studentId || st.id === studentId);
    if (learner && learner.parentUid && learner.parentUid !== parentId && req.user.role !== 'Admin') {
      return res.status(403).json({ error: "Access forbidden. That learner does not belong to your account." });
    }
  }

  // Monthly bundle (retainer) tiers — the BookingModal has presented
  // Starter 8 / Standard 12 (5% off) / Intensive 16 (10% off) for as
  // long as it has existed, but the booking path never priced them:
  // the server charged the full rate × slots and never checked the
  // count, so the displayed bundle price was not the charged price.
  // The tier is now honoured server-side from the ONE canonical table
  // (src/utils/bundlePackages.js): the slot count must be exactly the
  // tier's session count, and the discounted per-session cost is
  // applied to the server's own pricing below. A series is priced at
  // the full rate × lessons (the modal never offers discounts there),
  // so a tier or the sibling discount alongside a recurrence is a
  // malformed request, not a pricing choice.
  let bundleTier = null;
  if (bookingType === 'package') {
    bundleTier = getBundleTier(selectedPackage);
    if (!bundleTier) {
      return res.status(400).json({ error: "Please choose a valid monthly bundle package." });
    }
    if (seriesId) {
      return res.status(400).json({ error: "A term series cannot also be a monthly bundle — please book one or the other." });
    }
    if (bookingSlots.length !== bundleTier.sessions) {
      return res.status(400).json({ error: `The ${bundleTier.label} bundle covers exactly ${bundleTier.sessions} lessons — please select ${bundleTier.sessions} lesson slots.` });
    }
  }
  // The sibling discount (10% off the per-session cost for concurrent
  // sibling classes) rides on single and bundle bookings; a series is
  // priced at the full rate, so the flag is ignored there — the modal
  // clears it in series mode too.
  // The sibling discount is verified, not self-declared: the account
  // must actually hold 2+ child learners. (The checkbox alone was a
  // 10%-off coupon for every booking.)
  const childLearnerCount = db.find('students', st => st.parentUid === parentId && st.isSelf !== true).length;
  const siblingBundleApplied = isSiblingBundle === true && !seriesId && childLearnerCount >= 2;

  // Fixed duration: every lesson is exactly one hour. A client-supplied
  // duration that says otherwise is rejected, never honoured.
  for (const slot of bookingSlots) {
    const durationError = slotDurationError(slot);
    if (durationError) {
      return res.status(400).json({ error: durationError });
    }
  }

  // Slot exclusivity + escrow + session creation run inside a per-teacher
  // lock: the conflict check and the inserts are one atomic step on this
  // instance, so two simultaneous requests for the same slot cannot both
  // pass the check before either writes (the previous check ran unlocked
  // and only compared time strings for exact equality).
  const bookingOutcome = await withLock(`booking:teacher:${teacherId}`, async () => {
    // Price is read from the TEACHER RECORD on the server — never the client.
    const teacherProfile = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
    if (!teacherProfile) {
      return { error: { status: 404, message: "Teacher not found." } };
    }
    // Self-booking guard (record-id form): the client may address the teacher
    // by record id rather than uid — resolve to the profile first, then apply
    // the same rule.
    if (teacherProfile.uid === req.user.uid) {
      return { error: { status: 400, message: "You cannot book a session with yourself. Please choose another tutor for your child." } };
    }
    // Approval gate (F-15): existence is not enough — a pending, rejected,
    // onboarding or needs-revision teacher must not be bookable, or escrow
    // could be locked to an unvetted teacher by anyone who knows their uid,
    // bypassing the directory's approval gate. Uses the same canonical
    // isApprovedTeacher() check as the public directory/profile routes.
    if (!isApprovedTeacher(teacherProfile)) {
      return { error: { status: 403, message: "This teacher is not currently approved for bookings." } };
    }
    // No-show pause (Emmanuel, 4 Dec 2026): a teacher whose recorded
    // no-shows reached the strike limit takes no NEW bookings until an
    // admin reinstates them. Existing bookings are untouched — this
    // gate only refuses the creation of new ones.
    if (teacherProfile.bookingsPaused) {
      return { error: { status: 403, message: "This tutor is not currently taking new bookings. Please choose another tutor." } };
    }

    // Academy readiness is NOT a booking condition (Emmanuel, 2 Dec
    // 2026 — the Part 2 booking gate and its grandfather window are
    // removed): every approved teacher is bookable whatever their
    // Academy progress. Readiness still feeds Academy certification
    // and the Grade A criterion — it just never blocks a booking.

    // Double-booking check: 60-minute interval overlap against the teacher's
    // ACTIVE sessions (pending, scheduled, … — only cancelled / rejected /
    // refunded / expired sessions free their slot), plus duplicates inside
    // this very request. Group-lesson SEATS are excluded — a seat does not
    // occupy the teacher, the class occurrence does — and the teacher's
    // open/confirmed class occurrences are folded in as occupied slots,
    // so a one-to-one booking can never be taken over a group lesson.
    const existingBookings = db.find('sessions', s => s.teacherId === teacherId && !s.groupClassId);
    for (const gc of db.find('group_classes', g => g.teacherId === teacherId && (g.status === 'open' || g.status === 'confirmed'))) {
      existingBookings.push({ teacherId, status: 'Scheduled', slot: gc.slot, groupClassId: gc.id });
    }
    if (seriesId) {
      // A series is refused as a whole — never partially created — and
      // EVERY clashing occurrence is named so the parent can re-pick in
      // one pass. Nothing has been debited or created at this point.
      const conflicts = findAllSlotConflicts(existingBookings, teacherId, bookingSlots);
      if (conflicts.length > 0) {
        const named = conflicts.map(c => `${c.slot.day} at ${c.slot.time}`).join('; ');
        return { error: { status: 409, message: `Some lessons in this weekly series clash with existing bookings: ${named}. No lessons were booked and no payment was taken — please pick a different start date or time.` } };
      }
    } else {
      const conflict = findSlotConflict(existingBookings, teacherId, bookingSlots);
      if (conflict) {
        return { error: { status: 409, message: `That time was just booked — please pick another slot. (${conflict.slot.day} at ${conflict.slot.time})` } };
      }
    }

    // Dual pricing (Emmanuel, 4 Dec 2026): an international parent —
    // by the country on their account — is priced at the teacher's USD
    // rate when one is set, converted to ₦ once, here, at the platform
    // FX. Everyone else gets the ₦ computation exactly as before. The
    // resulting ₦ cost is the only figure money moves on below.
    // Live FX (4 Dec 2026): the rate is the FX service's resolved rate
    // (server/lib/fxRates.js), resolved only for the international
    // audience that can price in USD — a local booking never waits on
    // FX, and an FX outage degrades to the service's fallback ladder,
    // never to a refused booking.
    const bookingParent = db.findOne('users', u => u.uid === parentId);
    const bookingInternational = parentIsInternational(bookingParent);
    const bookingFx = bookingInternational ? await getFxRates(db) : null;
    const pricing = computeBookingPricing(teacherProfile, bookingSlots, {
      international: bookingInternational,
      fx: bookingFx,
    });
    if (!pricing) {
      return { error: { status: 400, message: "This teacher has no valid rate set yet, so booking is unavailable." } };
    }
    let { costPerSession, totalCost } = pricing;
    // Bundle tier / sibling discount: applied to the SERVER's own
    // per-session price (dual pricing already resolved above), rounded
    // per session so every session's escrow hold is equal — the total
    // is the per-session cost × the slot count, exactly as the client
    // now mirrors it (src/utils/bundlePackages.js).
    if (bundleTier || siblingBundleApplied) {
      costPerSession = discountedSessionCost(costPerSession, { siblingBundle: siblingBundleApplied, tier: bundleTier });
      totalCost = costPerSession * bookingSlots.length;
    }

    // 1+2. Check wallet and lock escrow — serialised per wallet so two
    // concurrent bookings cannot both spend the same balance.
    const wallet = await withLock(`wallet:${parentId}`, async () => {
      const w = db.findOne('wallets', w => w.uid === parentId);
      if (!w || w.balance < totalCost) return null;
      return db.update('wallets', w.id, {
        balance: w.balance - totalCost,
        escrow: w.escrow + totalCost
      });
    });
    if (!wallet) {
      return { error: { status: 400, message: seriesId
        ? `Insufficient wallet balance for the full ${seriesLessons}-lesson series (₦${(totalCost / 100).toLocaleString('en-US')} needed). No lessons were booked and nothing was charged — top up your wallet or choose fewer lessons.`
        : "Insufficient wallet balance." } };
    }
    const defaultSubject = (teacherProfile && teacherProfile.subjects && teacherProfile.subjects[0]) || "General Class";
    const defaultCurriculum = (teacherProfile && teacherProfile.curricula && teacherProfile.curricula[0]) || "Standard";
    // Seed the teacher's REAL classroom link or EMPTY — never the
    // platform placeholder (Commission 8, 5 Dec 2026). Every consumer
    // reads classLink through usable-link semantics, for which empty
    // and the placeholder mean the same "no link yet"; storing the
    // placeholder only ever risked a surface presenting it as a real
    // room (the teacher card did exactly that). The literal below
    // mirrors PLACEHOLDER_CLASS_LINK in src/utils/lessonHome.js —
    // keep the two in step. The card-checkout path (payments.js)
    // already seeds ''.
    const storedClassLink = (teacherProfile && typeof teacherProfile.classroomLink === 'string') ? teacherProfile.classroomLink.trim() : '';
    const teacherClassLink = storedClassLink === 'https://eduvistar.com/classroom' ? '' : storedClassLink;

    // 3. Create Session Records with Secure Handshake PIN
    // Pre-lesson context (gap audit T2): snapshot the child's level
    // onto the session at booking time, from data that already exists
    // (server/lib/studentLevel.js). Absent a source, no level is
    // stored — the teacher's card omits it rather than guessing.
    const studentClassSnapshot = resolveStudentLevelSnapshot(db, { parentId, studentId });
    const createdSessions = [];
    let lastSession = null;
    let slotIndex = 0;
    for (const slot of bookingSlots) {
      slotIndex += 1;
      const arrivalPin = generateArrivalPin();
      const newSession = await db.insert('sessions', {
        teacherId,
        teacherName,
        studentId,
        studentName,
        parentId,
        ...(studentClassSnapshot ? { studentClass: studentClassSnapshot } : {}),
        cost: costPerSession,
        // Dual pricing stamp (USD-priced bookings only): the USD rate
        // the parent was charged and the FX that produced `cost`, kept
        // on the record so the conversion is auditable. `cost` itself
        // stays the ₦ amount every money path reads.
        ...bookingPriceStamp(pricing),
        // Phase 4: series membership — additive fields only, present
        // solely on series lessons. seriesIndex is 1-based so the
        // dashboards can label "Lesson 3 of 10".
        ...(seriesId ? { seriesId, seriesIndex: slotIndex, seriesCount: seriesLessons } : {}),
        // Bundle stamps (additive, present only on discounted
        // bookings): which tier priced this session, and whether the
        // sibling discount was part of its per-session cost — the
        // audit trail for why `cost` is below the teacher's rate.
        ...(bundleTier ? { bundleTier: bundleTier.id, bundleSessions: bundleTier.sessions } : {}),
        ...(siblingBundleApplied ? { siblingBundle: true } : {}),
        slot: { ...slot, durationMinutes: SESSION_DURATION_MINUTES },
        durationMinutes: SESSION_DURATION_MINUTES,
        // The zone the slot's wall-clock times belong to: the teacher's
        // stored timezone (Emmanuel, 3 Dec 2026). Captured at booking so
        // both sides can be shown the same time WITH its zone label;
        // the timing engine itself stays zone-naive by design.
        timezone: teacherProfile.timezone || 'Africa/Lagos',
        fundingSource: "wallet",
        status: "Pending Confirmation",
        arrivalPin,
        handshakeVerified: false,
        clockedIn: false,
        clockLog: [],
        recordingConsent: { teacher: true, parent: true },
        subject: subject || defaultSubject,
        curriculum: curriculum || defaultCurriculum,
        classLink: teacherClassLink
      });
      createdSessions.push(newSession);
      lastSession = newSession;
    }

    // 4. Log Transaction
    if (lastSession) {
      await db.insert('transactions', {
        amount: totalCost,
        amountMinorUnits: totalCost,
        currency: "NGN",
        commission: 0,
        status: "secured",
        fromUserId: parentId,
        toUserId: teacherId,
        sessionId: lastSession.id,
        ...(seriesId ? { seriesId } : {}),
        paymentProcessor: "escrow",
        paymentReference: newEvReference('escrow_hold'),
        paymentTag: paymentTag('escrow_hold', { payerRef: parentId, payeeRef: teacherId, bookingRef: lastSession.id }),
        payoutStatus: "locked"
      });
    }

    return { teacherProfile, wallet, createdSessions, lastSession, costPerSession };
  });

  if (bookingOutcome.error) {
    const { status, message, code } = bookingOutcome.error;
    return res.status(status).json(code ? { error: message, code } : { error: message });
  }
  const { teacherProfile, wallet, createdSessions, lastSession } = bookingOutcome;
  const costPerSession = bookingOutcome.costPerSession;
  const defaultSubject = (teacherProfile && teacherProfile.subjects && teacherProfile.subjects[0]) || "General Class";

  const cost = costPerSession;
  const slot = bookingSlots[0];
  const parentDisplayName = (() => { const pu = db.findOne('users', u => u.uid === parentId); return pu?.displayName || 'A parent'; })();

  // Dispatch Notifications
  await createNotification(
    parentId,
    "booking_secured",
    "Escrow Secured",
    seriesId
      ? `₦${(cost * createdSessions.length) / 100} has been locked in escrow for your ${createdSessions.length}-lesson weekly series with ${teacherName}.`
      : `₦${cost/100} has been locked in escrow for your session with ${teacherName}.`
  );
  await createNotification(
    teacherId,
    "booking_received",
    "New Booking Request",
    seriesId
      ? `You have a new ${createdSessions.length}-lesson weekly series request from ${parentDisplayName} for ${studentName || 'their child'}, starting ${slot.day} at ${slot.time}.`
      : `You have a new session request from ${parentDisplayName} for ${studentName || 'their child'} on ${slot.day} at ${slot.time}.`
  );

  // Retrieve parent email to notify
  const parentUser = db.findOne('users', u => u.uid === parentId) || { email: "parent@eduvista.com" };
  sendTransactionalEmail(parentUser.email, "EduVista: Session Escrow Secured", "booking_secured", {
    teacherName,
    formattedCost: `₦${cost/100}`,
    slot
  });

  // Booking invoice (Emmanuel, 2 Dec 2026): every successful booking
  // emails the parent a numbered, itemised invoice. issueBookingInvoice
  // enforces exactly-once per booking and never throws — an invoice
  // problem cannot fail or roll back a completed booking. Phase 4: a
  // series is ONE booking, so it gets ONE invoice whose line items are
  // the N lessons and whose total is the series total; the number is
  // stamped on every session of the series, keeping exactly-once.
  try {
    await issueBookingInvoice({ parent: parentUser, sessions: createdSessions, paymentMethod: 'Wallet' });
  } catch (invoiceErr) {
    console.error("Failed to issue booking invoice (booking unaffected):", invoiceErr);
  }

  // Automated notification and email alert to the teacher
  try {
    const teacherUser = db.findOne('users', u => u.uid === teacherId);
    if (teacherUser && teacherUser.email) {
      sendTransactionalEmail(teacherUser.email, "EduVista: New Session Booking Request", "booking_received", {
        parentName: parentUser.displayName || parentUser.email.split('@')[0],
        studentName,
        subject,
        curriculum,
        slot,
        formattedPayout: `₦${((cost * 0.85) / 100).toFixed(2)}`
      });
    }
  } catch (err) {
    console.error("Failed to send booking notification email to teacher:", err);
  }

  // Transactional WhatsApp notifications (Phase 1, env-gated dark):
  // the booking is created and escrow is locked — tell both parties.
  // notifyWhatsApp never throws and no-ops when disabled; dedupe is
  // anchored on the first session of the booking so a multi-slot
  // booking messages each party exactly once.
  const firstSession = createdSessions[0];
  if (firstSession) {
    await notifyWhatsApp({
      event: 'booking_confirmed_parent',
      dedupeKey: `booking_confirmed_parent:${firstSession.id}`,
      userId: parentId,
      context: { session: firstSession, parentName: parentUser.displayName || 'Parent' },
    });
    await notifyWhatsApp({
      event: 'booking_confirmed_teacher',
      dedupeKey: `booking_confirmed_teacher:${firstSession.id}`,
      userId: teacherId,
      teacherId,
      context: { session: firstSession, teacherName, parentName: parentUser.displayName || 'Parent' },
    });
  }

  res.json({
    session: lastSession,
    sessions: createdSessions,
    ...(seriesId ? { seriesId } : {}),
    walletBalance: wallet.balance,
    escrowBalance: wallet.escrow
  });
});

// Refund a still-pending booking IN FULL and move it to a terminal status.
// Shared by teacher decline ('Rejected') and the 24h no-response expiry
// ('Expired') so both paths reverse escrow identically:
//  - wallet-funded: the parent's escrow hold returns to their balance;
//  - card-funded (Paystack): the teacher-escrow payout share and the admin
//    commission share are reversed and the parent is credited the full cost
//    to their wallet — no commission is kept on a lesson that never happens.
// Serialised per session and status-guarded: only a session still in
// "Pending Confirmation" can be refunded, so a double decline / decline
// racing the expiry sweep can never refund twice. The funding source is the
// one stamped at creation; legacy sessions without the stamp fall back to
// the same escrow-balance heuristic releaseSessionEscrow uses.
async function refundPendingBooking(session, { newStatus, reason }) {
  // Money guard: a refund moves money back — same divergent-instance
  // hazard as a release (5 Dec 2026).
  assertMoneyPathSafe(moneyGuardState(), 'booking refund');
  return withLock(`escrow-refund:${session.id}`, async () => {
    const fresh = db.findOne('sessions', s => s.id === session.id) || session;
    if (fresh.status !== 'Pending Confirmation') {
      return { refunded: false, session: fresh };
    }
    const config = db.findOne('platform_config', c => c.id === 'default') || { commissionRate: 15 };
    const commissionRate = config.commissionRate || 15;
    const commission = Math.round(fresh.cost * (commissionRate / 100));
    const payout = fresh.cost - commission;

    const parentWallet = db.findOne('wallets', w => w.uid === fresh.parentId);
    const fundingSource = fresh.fundingSource
      || (parentWallet && Number(parentWallet.escrow) >= fresh.cost ? 'wallet' : 'card');

    if (fundingSource === 'wallet') {
      if (parentWallet) {
        await db.update('wallets', parentWallet.id || parentWallet.uid, {
          balance: Number(parentWallet.balance) + fresh.cost,
          escrow: Math.max(0, Number(parentWallet.escrow) - fresh.cost)
        });
      }
    } else {
      const teacherWallet = db.findOne('wallets', w => w.uid === fresh.teacherId);
      if (teacherWallet) {
        await db.update('wallets', teacherWallet.id || teacherWallet.uid, {
          escrow: Math.max(0, Number(teacherWallet.escrow) - payout)
        });
      }
      const adminUser = db.findOne('users', u => u.role === 'Admin') || { uid: 'admin_1' };
      const adminWallet = db.findOne('wallets', w => w.uid === adminUser.uid);
      if (adminWallet) {
        await db.update('wallets', adminWallet.id || adminWallet.uid, {
          balance: Math.max(0, Number(adminWallet.balance) - commission)
        });
      }
      if (parentWallet) {
        await db.update('wallets', parentWallet.id || parentWallet.uid, {
          balance: Number(parentWallet.balance) + fresh.cost
        });
      } else {
        await db.insert('wallets', { uid: fresh.parentId, balance: fresh.cost, escrow: 0 });
      }
    }

    const updated = await db.update('sessions', fresh.id, {
      status: newStatus,
      refundedAt: new Date().toISOString(),
      refundReason: reason
    });
    await db.insert('transactions', {
      amount: fresh.cost,
      amountMinorUnits: fresh.cost,
      currency: "NGN",
      commission: 0,
      status: "refunded",
      type: "booking_refund",
      fromUserId: fresh.teacherId,
      toUserId: fresh.parentId,
      sessionId: fresh.id,
      paymentProcessor: "escrow",
      payoutStatus: "refunded",
      refundReason: reason,
      paymentReference: newEvReference('refund'),
      paymentTag: paymentTag('refund', { payerRef: fresh.teacherId, payeeRef: fresh.parentId, bookingRef: fresh.id }),
      date: new Date().toISOString()
    });
    return { refunded: true, session: updated };
  });
}

// ── Teacher no-show: full refund + strike (Emmanuel, 4 Dec 2026) ─────
// A CONFIRMED lesson the teacher never clocked into, reported by the
// parent once the platform start + 20-minute grace has passed
// (eligibility: server/lib/noShow.js). The money reversal is
// refundPendingBooking's reversal exactly — the hold returns IN FULL
// and no commission is taken on a lesson that never happened — but the
// state guard differs: this path serves confirmed sessions (Scheduled /
// Reschedule_Pending), and the claim (terminal 'No Show' status + the
// noShow record + auto-release disarmed) is stamped BEFORE any wallet
// moves, the releaseSessionEscrow discipline, so a double report — or
// a report racing a sign-off — can never refund twice or refund AND
// release. The strike lands on the teacher record inside the same
// locked step; at NO_SHOW_STRIKE_LIMIT strikes new bookings pause
// until an admin reinstates them (pause only — never the history).
async function executeTeacherNoShow(session, { reporterUid }) {
  // Money guard: the no-show refund moves money back — same
  // divergent-instance hazard as a release (5 Dec 2026).
  assertMoneyPathSafe(moneyGuardState(), 'teacher no-show refund');
  return withLock(`teacher-no-show:${session.id}`, async () => {
    const fresh = db.findOne('sessions', s => s.id === session.id) || session;
    if (fresh.status === NO_SHOW_STATUS && fresh.noShow) {
      return { refunded: false, alreadyReported: true, session: fresh, noShow: fresh.noShow };
    }
    const verdict = teacherNoShowEligibility(fresh);
    if (!verdict.eligible) {
      return { refunded: false, session: fresh, verdict };
    }

    const reportedAt = new Date().toISOString();

    // The strike this report produces is part of the claim, computed
    // before the session closes, so the session's noShow record and
    // the teacher's own history can never disagree about it.
    const teacher = db.findOne('teachers', t => t.uid === fresh.teacherId || t.id === fresh.teacherId);
    // Group lessons: one missed class is ONE event, however many
    // parents report it. When a sibling seat of the same occurrence
    // already carries this no-show's strike, this report reuses that
    // strike number and the teacher record is not struck again.
    const siblingStrike = fresh.groupClassId
      ? db.findOne('sessions', s => s.groupClassId === fresh.groupClassId && s.id !== fresh.id && s.noShow && s.noShow.reason === 'teacher_no_show')
      : null;
    const strikeNumber = siblingStrike
      ? siblingStrike.noShow.strikeNumber
      : (Number(teacher?.noShowStrikes) || 0) + 1;
    const bookingsPaused = siblingStrike
      ? siblingStrike.noShow.teacherBookingsPaused === true
      : strikeNumber >= NO_SHOW_STRIKE_LIMIT;

    const noShow = {
      reportedBy: reporterUid,
      reportedAt,
      amountRefunded: fresh.cost,
      strikeNumber,
      teacherBookingsPaused: bookingsPaused,
      reason: 'teacher_no_show'
    };

    // Claim BEFORE money moves.
    const claimUpdates = {
      status: NO_SHOW_STATUS,
      noShow,
      refundedAt: reportedAt,
      refundReason: 'teacher_no_show',
      autoReleaseAt: null
    };
    // An open start-confirmation request dies with the lesson: left
    // 'Pending' it would keep the parent's "waiting on you" count and
    // the lesson-home prompt pointing at a lesson that no longer runs.
    if (fresh.startConfirmationRequest && fresh.startConfirmationRequest.status === 'Pending') {
      claimUpdates.startConfirmationRequest = {
        ...fresh.startConfirmationRequest,
        status: 'NoShow',
        resolvedBy: reporterUid,
        resolvedAt: reportedAt
      };
    }
    await db.update('sessions', fresh.id, claimUpdates);

    // Reverse the escrow hold — identical to refundPendingBooking:
    // wallet-funded holds sit in the parent's wallet escrow; the card
    // path's split (teacher-escrow payout + admin commission) unwinds.
    const config = db.findOne('platform_config', c => c.id === 'default') || { commissionRate: 15 };
    const commissionRate = config.commissionRate || 15;
    const commission = Math.round(fresh.cost * (commissionRate / 100));
    const payout = fresh.cost - commission;

    const parentWallet = db.findOne('wallets', w => w.uid === fresh.parentId);
    const fundingSource = fresh.fundingSource
      || (parentWallet && Number(parentWallet.escrow) >= fresh.cost ? 'wallet' : 'card');

    if (fundingSource === 'wallet') {
      if (parentWallet) {
        await db.update('wallets', parentWallet.id || parentWallet.uid, {
          balance: Number(parentWallet.balance) + fresh.cost,
          escrow: Math.max(0, Number(parentWallet.escrow) - fresh.cost)
        });
      }
    } else {
      const teacherWallet = db.findOne('wallets', w => w.uid === fresh.teacherId);
      if (teacherWallet) {
        await db.update('wallets', teacherWallet.id || teacherWallet.uid, {
          escrow: Math.max(0, Number(teacherWallet.escrow) - payout)
        });
      }
      const adminUser = db.findOne('users', u => u.role === 'Admin') || { uid: 'admin_1' };
      const adminWallet = db.findOne('wallets', w => w.uid === adminUser.uid);
      if (adminWallet) {
        await db.update('wallets', adminWallet.id || adminWallet.uid, {
          balance: Math.max(0, Number(adminWallet.balance) - commission)
        });
      }
      if (parentWallet) {
        await db.update('wallets', parentWallet.id || parentWallet.uid, {
          balance: Number(parentWallet.balance) + fresh.cost
        });
      } else {
        await db.insert('wallets', { uid: fresh.parentId, balance: fresh.cost, escrow: 0 });
      }
    }

    await db.insert('transactions', {
      amount: fresh.cost,
      amountMinorUnits: fresh.cost,
      currency: "NGN",
      commission: 0,
      status: "refunded",
      type: "booking_refund",
      fromUserId: fresh.teacherId,
      toUserId: fresh.parentId,
      sessionId: fresh.id,
      paymentProcessor: "escrow",
      payoutStatus: "refunded",
      refundReason: 'teacher_no_show',
      paymentReference: newEvReference('refund'),
      paymentTag: paymentTag('refund', { payerRef: fresh.teacherId, payeeRef: fresh.parentId, bookingRef: fresh.id }),
      date: reportedAt
    });

    // The strike itself: count + per-strike history on the teacher
    // record, and the pause when the limit is reached. Skipped when a
    // sibling seat already struck for this group occurrence.
    if (teacher && !siblingStrike) {
      const history = [...(Array.isArray(teacher.noShowHistory) ? teacher.noShowHistory : []), {
        sessionId: fresh.id,
        date: reportedAt,
        amountRefunded: fresh.cost,
        strikeNumber
      }];
      await db.update('teachers', teacher.id, {
        noShowStrikes: strikeNumber,
        noShowHistory: history,
        ...(bookingsPaused && teacher.bookingsPaused !== true
          ? { bookingsPaused: true, bookingsPausedAt: reportedAt, bookingsPausedReason: 'two_no_show_strikes' }
          : {})
      });
    }

    const updated = db.findOne('sessions', s => s.id === fresh.id);
    return { refunded: true, session: updated, noShow, strikeNumber, bookingsPaused };
  });
}

// A booking the teacher never responds to must not hold the parent's money
// or the teacher's slot hostage: after 24 hours in "Pending Confirmation"
// it expires with the same full refund as a decline, and the slot frees.
const PENDING_BOOKING_TTL_MS = 24 * 60 * 60 * 1000;
async function runPendingBookingExpiryCron(now = new Date()) {
  const cutoff = now.getTime() - PENDING_BOOKING_TTL_MS;
  const stale = db.find('sessions', s =>
    s.status === 'Pending Confirmation' &&
    s.createdAt &&
    new Date(s.createdAt).getTime() <= cutoff
  );
  let expiredCount = 0;
  for (const session of stale) {
    try {
      const result = await refundPendingBooking(session, { newStatus: 'Expired', reason: 'teacher_no_response_24h' });
      if (result.refunded) {
        expiredCount++;
        await createNotification(
          session.parentId,
          "booking_expired",
          "Booking Expired — Refunded",
          `Your booking request with ${session.teacherName} expired without a response from the teacher. ₦${(session.cost / 100).toLocaleString()} has been refunded in full to your wallet.`
        );
        await createNotification(
          session.teacherId,
          "booking_expired",
          "Booking Request Expired",
          `A booking request for ${session.slot?.day || 'a scheduled day'} at ${session.slot?.time || ''} expired because it was not confirmed within 24 hours. The parent has been refunded and the slot is open again.`
        );
      }
    } catch (err) {
      console.error(`[BOOKING EXPIRY] Failed to expire session ${session.id}:`, err);
    }
  }
  if (expiredCount > 0) {
    console.log(`[BOOKING EXPIRY] Expired ${expiredCount} unanswered booking(s) at ${now.toISOString()}`);
  }
  return { expiredCount, checkedAt: now.toISOString() };
}

// ── Group Lessons (Emmanuel, 8 Dec 2026) ─────────────────────────────────
// Teacher-opened classes; parents book seats. The money rules are the
// one-to-one rules, per seat: each seat is an ordinary session (with
// groupClassId set) whose escrow holds, releases on the parent's own
// sign-off / 24h backstop, and refunds exactly like any other booking.
// The occurrence record (group_classes) holds no money — only the
// class definition, its seat bounds and its lifecycle status.

// Refund ONE group seat in full and move it to a terminal status —
// refundPendingBooking's reversal exactly (wallet hold returns to the
// parent's balance; a card-funded split unwinds), but status-guarded
// for a seat's lifecycle: a seat sits 'Scheduled' from booking (the
// teacher committed by opening the class — there is no per-seat
// confirmation step), so this path serves 'Scheduled' seats that have
// not been completed or released. Serialised on the same lock key as
// the pending refund, so a seat can never be refunded twice or race a
// decline/expiry refund of the same record.
async function refundGroupSeat(session, { newStatus, reason }) {
  assertMoneyPathSafe(moneyGuardState(), 'group seat refund');
  return withLock(`escrow-refund:${session.id}`, async () => {
    const fresh = db.findOne('sessions', s => s.id === session.id) || session;
    if (!fresh.groupClassId || fresh.escrowReleased) {
      return { refunded: false, session: fresh };
    }
    if (fresh.status !== 'Scheduled' && fresh.status !== 'Pending Confirmation') {
      return { refunded: false, session: fresh };
    }
    const config = db.findOne('platform_config', c => c.id === 'default') || { commissionRate: 15 };
    const commissionRate = config.commissionRate || 15;
    const commission = Math.round(fresh.cost * (commissionRate / 100));
    const payout = fresh.cost - commission;

    const parentWallet = db.findOne('wallets', w => w.uid === fresh.parentId);
    const fundingSource = fresh.fundingSource
      || (parentWallet && Number(parentWallet.escrow) >= fresh.cost ? 'wallet' : 'card');

    if (fundingSource === 'wallet') {
      if (parentWallet) {
        await db.update('wallets', parentWallet.id || parentWallet.uid, {
          balance: Number(parentWallet.balance) + fresh.cost,
          escrow: Math.max(0, Number(parentWallet.escrow) - fresh.cost)
        });
      }
    } else {
      const teacherWallet = db.findOne('wallets', w => w.uid === fresh.teacherId);
      if (teacherWallet) {
        await db.update('wallets', teacherWallet.id || teacherWallet.uid, {
          escrow: Math.max(0, Number(teacherWallet.escrow) - payout)
        });
      }
      const adminUser = db.findOne('users', u => u.role === 'Admin') || { uid: 'admin_1' };
      const adminWallet = db.findOne('wallets', w => w.uid === adminUser.uid);
      if (adminWallet) {
        await db.update('wallets', adminWallet.id || adminWallet.uid, {
          balance: Math.max(0, Number(adminWallet.balance) - commission)
        });
      }
      if (parentWallet) {
        await db.update('wallets', parentWallet.id || parentWallet.uid, {
          balance: Number(parentWallet.balance) + fresh.cost
        });
      } else {
        await db.insert('wallets', { uid: fresh.parentId, balance: fresh.cost, escrow: 0 });
      }
    }

    const updated = await db.update('sessions', fresh.id, {
      status: newStatus,
      refundedAt: new Date().toISOString(),
      refundReason: reason,
      autoReleaseAt: null
    });
    await db.insert('transactions', {
      amount: fresh.cost,
      amountMinorUnits: fresh.cost,
      currency: "NGN",
      commission: 0,
      status: "refunded",
      type: "booking_refund",
      fromUserId: fresh.teacherId,
      toUserId: fresh.parentId,
      sessionId: fresh.id,
      ...(fresh.groupClassId ? { groupClassId: fresh.groupClassId } : {}),
      paymentProcessor: "escrow",
      payoutStatus: "refunded",
      refundReason: reason,
      paymentReference: newEvReference('refund'),
      paymentTag: paymentTag('refund', { payerRef: fresh.teacherId, payeeRef: fresh.parentId, bookingRef: fresh.id }),
      date: new Date().toISOString()
    });
    return { refunded: true, session: updated };
  });
}

// Settle an occurrence whose confirmation cutoff has passed — exactly
// once. The owner's final rule (8 Dec 2026: no minimum at all — the
// platform never auto-cancels a class for low bookings): the teacher's
// minSeats is advisory only and gates nothing here. Two or more active
// seats ⇒ 'confirmed' as a group (and it then runs even if a parent
// later drops out). Exactly one active seat ⇒ 'converted': the booking
// defaults to a one-to-one class — the lone seat detaches and becomes
// a standalone one-to-one session at the price already held in escrow,
// with NO refund and NO additional charge, and the occurrence closes
// as converted. Zero seats ⇒ the empty occurrence closes ('cancelled',
// reason 'no_bookings'; nothing was charged, so nothing is refunded).
// Settlement moves no money at all. It runs lazily from the group
// read/write paths and from the cron sweep; the status leaves 'open'
// only inside the per-run lock with a fresh re-read, so concurrent
// settles and re-runs convert, confirm and close nothing twice.
// Settlement is per occurrence: in a weekly run, one occurrence may
// convert while another confirms, independently.
async function settleGroupClassCutoff(occurrence, now = new Date()) {
  if (!occurrence || occurrence.status !== 'open') return occurrence;
  const cutoffMs = groupClassCutoffMs(occurrence);
  if (cutoffMs === null || now.getTime() < cutoffMs) return occurrence;
  return withLock(`group-run:${occurrence.groupRunId || occurrence.id}`, async () => {
    const fresh = db.findOne('group_classes', g => g.id === occurrence.id) || occurrence;
    if (fresh.status !== 'open') return fresh;
    const freshCutoff = groupClassCutoffMs(fresh);
    if (freshCutoff === null || now.getTime() < freshCutoff) return fresh;
    const seats = db.find('sessions', s => s.groupClassId === fresh.id);
    const active = activeSeatsFor(fresh.id, seats);
    const evaluatedAt = now.toISOString();

    // Exactly one learner: the booking defaults to a one-to-one class
    // (the owner's words, 8 Dec 2026). The seat keeps the amount
    // already held in escrow — no refund, no top-up — and detaches
    // from the class, so every downstream path (sign-off, 24h
    // backstop, lesson report, disputes, money views, clash checks)
    // treats it as the ordinary one-to-one booking it now is.
    // Provenance stays on the session as convertedFromGroupClassId
    // so the teacher's group roster can still show who the lesson
    // became. The class link, if the teacher set one on the class,
    // carries over (seat sessions already mirror it; this re-stamps
    // it so the converted lesson can never lose it).
    if (active.length === 1) {
      const seat = active[0];
      const updated = await db.update('group_classes', fresh.id, {
        status: 'converted',
        cutoffEvaluatedAt: evaluatedAt,
        convertedSessionId: seat.id,
        convertedAt: evaluatedAt
      });
      await db.update('sessions', seat.id, {
        groupClassId: null,
        convertedFromGroupClassId: fresh.id,
        convertedAt: evaluatedAt,
        ...(fresh.classLink ? { classLink: fresh.classLink } : {})
      });
      await createNotification(
        seat.parentId,
        "group_class_converted",
        "Your Lesson Is Now One-to-One",
        `Only one learner booked the ${fresh.subject} group lesson on ${fresh.slot.day} at ${fresh.slot.time}, so it will run as a one-to-one lesson with ${fresh.teacherName} instead — same day, same time, same price. The ₦${(seat.cost / 100).toLocaleString()} already held in escrow is unchanged: there is nothing more to pay and nothing has been refunded.`
      );
      await createNotification(
        fresh.teacherId,
        "group_class_converted",
        "Group Lesson Became One-to-One",
        `Only one learner booked your ${fresh.subject} group lesson on ${fresh.slot.day} at ${fresh.slot.time}, so it will run as a one-to-one lesson instead — same time, at the seat price already held in escrow. You'll find it in your normal lesson list.`
      );
      return updated;
    }

    // Two or more learners: the class is confirmed as a group,
    // whatever the teacher's advisory minimum says.
    if (active.length >= 2) {
      const updated = await db.update('group_classes', fresh.id, {
        status: 'confirmed',
        cutoffEvaluatedAt: evaluatedAt
      });
      for (const seat of active) {
        await createNotification(
          seat.parentId,
          "group_class_confirmed",
          "Group Lesson Confirmed",
          `The ${fresh.subject} group lesson on ${fresh.slot.day} at ${fresh.slot.time} will run as planned.`
        );
      }
      await createNotification(
        fresh.teacherId,
        "group_class_confirmed",
        "Group Lesson Confirmed",
        `Your ${fresh.subject} group lesson on ${fresh.slot.day} at ${fresh.slot.time} is confirmed — ${active.length} learner(s) are booked in.`
      );
      return updated;
    }

    // No bookings at all: the empty occurrence closes. Nothing was
    // charged, so nothing is refunded — this is bookkeeping, not a
    // cancellation of anyone's lesson.
    const updated = await db.update('group_classes', fresh.id, {
      status: 'cancelled',
      cancelReason: 'no_bookings',
      cutoffEvaluatedAt: evaluatedAt
    });
    await createNotification(
      fresh.teacherId,
      "group_class_closed",
      "Group Lesson Closed — No Bookings",
      `Your ${fresh.subject} group lesson on ${fresh.slot.day} at ${fresh.slot.time} closed at the confirmation cutoff with no seats booked. Nothing was charged, so nothing needed refunding.`
    );
    return updated;
  });
}

// Cron driver for the cutoff settlement: every still-'open' occurrence
// whose cutoff has passed. Isolated per occurrence — one failure never
// stops the rest, and a guard refusal simply leaves the occurrence for
// the next run.
async function runGroupClassCutoffSweep(now = new Date()) {
  const open = db.find('group_classes', g => g.status === 'open');
  let settled = 0;
  for (const occurrence of open) {
    const cutoffMs = groupClassCutoffMs(occurrence);
    if (cutoffMs === null || now.getTime() < cutoffMs) continue;
    try {
      const before = occurrence.status;
      const after = await settleGroupClassCutoff(occurrence, now);
      if (after && after.status !== before) settled++;
    } catch (err) {
      console.error(`[GROUP CLASS] Cutoff settlement failed for ${occurrence.id}:`, err);
    }
  }
  if (settled > 0) {
    console.log(`[GROUP CLASS] Settled ${settled} occurrence(s) at the confirmation cutoff at ${now.toISOString()}`);
  }
  return { settledCount: settled, checkedAt: now.toISOString() };
}

// Lazy settlement on read/write paths: settle ONE occurrence if its
// cutoff has passed, swallowing money-guard refusals (the record stays
// 'open' and the cron retries) so a read never fails over money state.
async function settleGroupClassIfDue(occurrence) {
  if (!occurrence || occurrence.status !== 'open') return occurrence;
  try {
    return await settleGroupClassCutoff(occurrence);
  } catch (err) {
    console.error(`[GROUP CLASS] Lazy cutoff settlement deferred for ${occurrence.id}:`, err.message);
    return db.findOne('group_classes', g => g.id === occurrence.id) || occurrence;
  }
}

// The teacher summary a class card carries — the same slim record the
// directory serves, so the grade badge on a class card is computed
// from exactly the fields a teacher card uses.
function groupClassTeacherSlim(teacherId) {
  const teacher = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
  return teacher ? toSlimTeacherRecord(teacher) : null;
}

// Public display gate (Emmanuel, 9 Dec 2026): a group class is a public
// surface, so it is displayed only while its teacher is publicly
// listable in their own right — approved, staged application complete
// (the derived Grade B/A) and not unfeatured. A class whose teacher
// has not completed the application is not listed, and its public
// views answer the same 404 as an unknown class; the moment the
// teacher completes, their classes reappear automatically. Private
// views (the teacher's own /mine list, seat management for parents
// already booked) are unaffected.
function isGroupClassTeacherPublic(teacherId) {
  const teacher = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
  if (!teacher) return false;
  return isApprovedTeacher(teacher) && isRegistrationComplete(teacher) && teacher.featured !== false && teacher.hiddenByAdmin !== true && !isOwnerTestTeacher(teacher);
}

// POST Create a group lesson (Teacher) — a single occurrence, or a
// weekly run of occurrences when `recurrence` is supplied (the same
// server-side expansion as a term series: the client sends the
// pattern, never the occurrence list).
app.post('/api/group-classes', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const teacherProfile = db.findOne('teachers', t => t.uid === req.user.uid || t.id === req.user.uid);
  if (!teacherProfile) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  if (!isApprovedTeacher(teacherProfile)) {
    return res.status(403).json({ error: "This teacher is not currently approved for bookings." });
  }
  if (teacherProfile.bookingsPaused) {
    return res.status(403).json({ error: "This tutor is not currently taking new bookings. Please choose another tutor." });
  }
  const validated = validateGroupClassInput(req.body);
  if (validated.error) {
    return res.status(400).json({ error: validated.error });
  }

  // Occurrence slots: a single date/time, or the weekly series pattern
  // expanded server-side exactly as session series are.
  let slots;
  if (req.body.recurrence != null) {
    const rec = validateRecurrence(req.body.recurrence);
    if (rec.error) {
      return res.status(400).json({ error: rec.error });
    }
    slots = expandWeeklySeries(rec);
  } else {
    const single = buildSingleGroupSlot(req.body);
    if (single.error) {
      return res.status(400).json({ error: single.error });
    }
    slots = [single.slot];
  }

  // Lead time: the first occurrence must start at least 24h from now,
  // so the confirmation cutoff is always still ahead at creation.
  const now = Date.now();
  const firstStart = groupClassStartMs({ slot: slots[0] });
  if (firstStart === null || firstStart - now < GROUP_MIN_LEAD_MS) {
    return res.status(400).json({ error: "A group lesson must start at least 24 hours from now, so parents have time to book before the confirmation cutoff." });
  }

  const teacherId = teacherProfile.uid;
  const outcome = await withLock(`group-create:${teacherId}`, async () => {
    // Clash check: the teacher's ordinary active sessions (group seats
    // excluded — the occurrence is the occupation) plus their other
    // open/confirmed occurrences, against EVERY requested slot; a run
    // is refused whole, with all clashing dates named.
    const occupied = db.find('sessions', s => s.teacherId === teacherId && !s.groupClassId)
      .map(s => ({ teacherId, status: s.status, slot: s.slot }));
    for (const gc of db.find('group_classes', g => g.teacherId === teacherId && (g.status === 'open' || g.status === 'confirmed'))) {
      occupied.push({ teacherId, status: 'Scheduled', slot: gc.slot });
    }
    const conflicts = findAllSlotConflicts(occupied, teacherId, slots);
    if (conflicts.length > 0) {
      const named = conflicts.map(c => `${c.slot.day} at ${c.slot.time}`).join('; ');
      return { error: { status: 409, message: `Some lessons in this class clash with your existing bookings: ${named}. No class was created — please pick a different start date or time.` } };
    }

    const storedClassLink = typeof teacherProfile.classroomLink === 'string' ? teacherProfile.classroomLink.trim() : '';
    const classLink = storedClassLink === PLACEHOLDER_CLASS_LINK ? '' : storedClassLink;
    const groupRunId = `grun_${crypto.randomUUID()}`;
    const created = [];
    for (const slot of slots) {
      created.push(await db.insert('group_classes', {
        groupRunId: slots.length > 1 ? groupRunId : undefined,
        teacherId,
        teacherName: teacherProfile.name || req.user.displayName || 'Educator',
        subject: validated.subject,
        level: validated.level,
        description: validated.description,
        slot,
        timezone: teacherProfile.timezone || 'Africa/Lagos',
        pricePerSeat: validated.pricePerSeat,
        minSeats: validated.minSeats,
        maxSeats: validated.maxSeats,
        status: 'open',
        classLink
      }));
    }
    // A single-occurrence class is its own run.
    if (slots.length === 1) {
      const one = await db.update('group_classes', created[0].id, { groupRunId: created[0].id });
      created[0] = one || created[0];
    }
    return { created };
  });

  if (outcome.error) {
    return res.status(outcome.error.status).json({ error: outcome.error.message });
  }
  const slim = groupClassTeacherSlim(teacherId);
  res.status(201).json({
    success: true,
    classes: outcome.created.map(gc => publicGroupClassView(gc, [], slim)),
    groupRunId: outcome.created[0].groupRunId || outcome.created[0].id
  });
});

// GET the signed-in teacher's own classes, with rosters (Teacher)
app.get('/api/group-classes/mine', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const mine = db.find('group_classes', g => g.teacherId === req.user.uid)
    .sort((a, b) => (groupClassStartMs(a) || 0) - (groupClassStartMs(b) || 0));
  const settled = [];
  for (const gc of mine) {
    settled.push(await settleGroupClassIfDue(gc));
  }
  const slim = groupClassTeacherSlim(req.user.uid);
  const classes = settled.map(gc => teacherGroupClassView(gc, db.find('sessions', s => s.groupClassId === gc.id || s.convertedFromGroupClassId === gc.id), slim));
  res.json({ success: true, classes });
});

// GET one run's occurrences (public) — the booking modal reads the
// run's remaining occurrences for the series / bundle shapes.
app.get('/api/group-classes/run/:runId', async (req, res) => {
  const runId = req.params.runId;
  const occurrences = db.find('group_classes', g => (g.groupRunId || g.id) === runId)
    .sort((a, b) => (groupClassStartMs(a) || 0) - (groupClassStartMs(b) || 0));
  if (occurrences.length === 0 || !isGroupClassTeacherPublic(occurrences[0].teacherId)) {
    return res.status(404).json({ error: "Group lesson not found." });
  }
  const settled = [];
  for (const gc of occurrences) {
    settled.push(await settleGroupClassIfDue(gc));
  }
  const slim = groupClassTeacherSlim(settled[0].teacherId);
  const seats = db.find('sessions', s => settled.some(gc => gc.id === s.groupClassId));
  res.json({
    success: true,
    classes: settled.map(gc => publicGroupClassView(gc, seats, slim))
  });
});

// GET group lessons open for booking (public directory surface).
// Only occurrences that are still bookable are listed: status open or
// confirmed, starting in the future, with seats left.
app.get('/api/group-classes', async (req, res) => {
  const { subject, teacherId } = req.query || {};
  let occurrences = db.find('group_classes', g => g.status === 'open' || g.status === 'confirmed')
    .filter(g => isGroupClassTeacherPublic(g.teacherId));
  if (teacherId) {
    occurrences = occurrences.filter(g => g.teacherId === teacherId);
  }
  if (subject) {
    occurrences = occurrences.filter(g => g.subject === subject);
  }
  const settled = [];
  for (const gc of occurrences) {
    settled.push(await settleGroupClassIfDue(gc));
  }
  const now = Date.now();
  const seats = db.find('sessions', s => s.groupClassId);
  const views = settled
    .map(gc => publicGroupClassView(gc, seats, groupClassTeacherSlim(gc.teacherId)))
    .filter(v => (v.status === 'open' || v.status === 'confirmed')
      && (groupClassStartMs(v) || 0) > now
      && v.seatsLeft > 0)
    .sort((a, b) => (groupClassStartMs(a) || 0) - (groupClassStartMs(b) || 0));
  const mp = parsePagination(req.query, 50, 200);
  res.json({ success: true, classes: paginate(views, mp), total: views.length });
});

// GET one occurrence (public view — never the roster)
app.get('/api/group-classes/:id', async (req, res) => {
  let gc = db.findOne('group_classes', g => g.id === req.params.id);
  if (!gc || !isGroupClassTeacherPublic(gc.teacherId)) {
    return res.status(404).json({ error: "Group lesson not found." });
  }
  gc = await settleGroupClassIfDue(gc);
  const seats = db.find('sessions', s => s.groupClassId === gc.id);
  res.json({ success: true, class: publicGroupClassView(gc, seats, groupClassTeacherSlim(gc.teacherId)) });
});

// Create ONE seat session inside an occurrence — the caller holds the
// run lock and has already validated capacity, duplicates and wallet.
// The seat is an ordinary session in every money respect: wallet →
// escrow at booking, release on the parent's sign-off or the 24h
// backstop after completion, refund by the group refund path.
async function insertGroupSeat({ occurrence, parentId, studentId, studentName, cost, shape, tier }) {
  const teacherProfile = db.findOne('teachers', t => t.uid === occurrence.teacherId || t.id === occurrence.teacherId);
  const studentClassSnapshot = resolveStudentLevelSnapshot(db, { parentId, studentId });
  return db.insert('sessions', {
    teacherId: occurrence.teacherId,
    teacherName: occurrence.teacherName,
    studentId,
    studentName,
    parentId,
    ...(studentClassSnapshot ? { studentClass: studentClassSnapshot } : {}),
    cost,
    slot: { ...occurrence.slot, durationMinutes: SESSION_DURATION_MINUTES },
    durationMinutes: SESSION_DURATION_MINUTES,
    timezone: occurrence.timezone || 'Africa/Lagos',
    fundingSource: "wallet",
    // 'Scheduled' from creation: the teacher committed by opening the
    // class, and the confirmation cutoff — not a per-seat response —
    // is the gate that confirms the class (2+ seats) or converts a
    // lone seat to a one-to-one lesson. (This also keeps seats out of
    // the pending-booking expiry, which serves unanswered requests.)
    status: "Scheduled",
    arrivalPin: generateArrivalPin(),
    handshakeVerified: false,
    clockedIn: false,
    clockLog: [],
    recordingConsent: { teacher: true, parent: true },
    subject: occurrence.subject,
    curriculum: (teacherProfile && teacherProfile.curricula && teacherProfile.curricula[0]) || "Standard",
    classLink: occurrence.classLink || '',
    groupClassId: occurrence.id,
    groupRunId: occurrence.groupRunId || occurrence.id,
    groupShape: shape,
    ...(tier ? { bundleTier: tier.id, bundleSessions: tier.sessions } : {})
  });
}

// Shared seat-booking core for the single and run shapes. Everything
// is validated before any money moves; the wallet is debited once for
// the whole booking and the seats are created — or nothing is.
async function bookGroupSeats({ req, occurrences, studentId, studentName, shape, tier }) {
  const parentId = req.user.uid;
  const first = occurrences[0];
  return withLock(`group-run:${first.groupRunId || first.id}`, async () => {
    // Fresh reads inside the lock: capacity and status are decided on
    // current state, never on the caller's snapshot.
    const freshOccurrences = [];
    for (const occ of occurrences) {
      let fresh = db.findOne('group_classes', g => g.id === occ.id) || occ;
      fresh = await settleGroupClassIfDue(fresh);
      freshOccurrences.push(fresh);
    }
    const now = Date.now();
    for (const fresh of freshOccurrences) {
      if (fresh.status !== 'open' && fresh.status !== 'confirmed') {
        return { error: { status: 409, message: `The ${fresh.subject} group lesson on ${fresh.slot.day} is no longer open for booking.` } };
      }
      if ((groupClassStartMs(fresh) || 0) <= now) {
        return { error: { status: 409, message: `The ${fresh.subject} group lesson on ${fresh.slot.day} has already started.` } };
      }
      const seats = db.find('sessions', s => s.groupClassId === fresh.id);
      if (activeSeatsFor(fresh.id, seats).length >= fresh.maxSeats) {
        return { error: { status: 409, message: `The ${fresh.subject} group lesson on ${fresh.slot.day} is fully booked.` } };
      }
      const duplicate = seats.some(s => s.parentId === parentId && s.studentId === studentId && isActiveSeat(s));
      if (duplicate) {
        return { error: { status: 409, message: `${studentName || 'This learner'} already has a seat in the ${fresh.subject} group lesson on ${fresh.slot.day}.` } };
      }
    }

    // Price: the class's published per-seat price; a bundle applies
    // the canonical tier multiplier per seat, rounded per seat so
    // every seat's escrow hold is equal (the one-to-one bundle rule).
    const perSeatCost = tier
      ? discountedSessionCost(first.pricePerSeat, { tier })
      : first.pricePerSeat;
    const totalCost = perSeatCost * freshOccurrences.length;

    const wallet = await withLock(`wallet:${parentId}`, async () => {
      const w = db.findOne('wallets', w => w.uid === parentId);
      if (!w || w.balance < totalCost) return null;
      return db.update('wallets', w.id, {
        balance: w.balance - totalCost,
        escrow: w.escrow + totalCost
      });
    });
    if (!wallet) {
      return { error: { status: 400, message: `Insufficient wallet balance for ${freshOccurrences.length > 1 ? 'these seats' : 'this seat'} (₦${(totalCost / 100).toLocaleString('en-US')} needed). Nothing was booked and nothing was charged — please top up your wallet.` } };
    }

    const createdSeats = [];
    for (const fresh of freshOccurrences) {
      createdSeats.push(await insertGroupSeat({
        occurrence: fresh, parentId, studentId, studentName,
        cost: perSeatCost, shape, tier
      }));
    }

    await db.insert('transactions', {
      amount: totalCost,
      amountMinorUnits: totalCost,
      currency: "NGN",
      commission: 0,
      status: "secured",
      fromUserId: parentId,
      toUserId: first.teacherId,
      sessionId: createdSeats[0].id,
      groupRunId: first.groupRunId || first.id,
      paymentProcessor: "escrow",
      paymentReference: newEvReference('escrow_hold'),
      paymentTag: paymentTag('escrow_hold', { payerRef: parentId, payeeRef: first.teacherId, bookingRef: createdSeats[0].id }),
      payoutStatus: "locked"
    });

    const parentUser = db.findOne('users', u => u.uid === parentId) || { email: "parent@eduvista.com" };
    try {
      await issueBookingInvoice({ parent: parentUser, sessions: createdSeats, paymentMethod: 'Wallet' });
    } catch (invoiceErr) {
      console.error("Failed to issue group booking invoice (booking unaffected):", invoiceErr);
    }

    await createNotification(
      parentId,
      "booking_secured",
      "Group Lesson Seat Secured",
      freshOccurrences.length > 1
        ? `₦${(totalCost / 100).toLocaleString()} has been locked in escrow for ${createdSeats.length} seats in the ${first.subject} group lesson series with ${first.teacherName}.`
        : `₦${(totalCost / 100).toLocaleString()} has been locked in escrow for a seat in the ${first.subject} group lesson with ${first.teacherName} on ${first.slot.day} at ${first.slot.time}.`
    );
    await createNotification(
      first.teacherId,
      "group_seat_booked",
      "New Group Lesson Seat Booked",
      `${studentName || 'A learner'} booked a seat in your ${first.subject} group lesson on ${first.slot.day} at ${first.slot.time}.`
    );

    return { createdSeats, wallet, perSeatCost, totalCost };
  });
}

// POST Book ONE seat in an occurrence (Parent)
app.post('/api/group-classes/:id/book-seat', authenticateToken, bookingRateLimiter, requireRole(['Parent']), async (req, res) => {
  if (!guardMoneyOr503(res, 'group seat booking wallet debit')) return;
  const gc = db.findOne('group_classes', g => g.id === req.params.id);
  if (!gc) {
    return res.status(404).json({ error: "Group lesson not found." });
  }
  if (gc.teacherId === req.user.uid) {
    return res.status(400).json({ error: "You cannot book a seat in your own group lesson." });
  }
  const { studentId, studentName } = req.body || {};
  if (!studentId) {
    return res.status(400).json({ error: "Please choose the learner this seat is for." });
  }
  const outcome = await bookGroupSeats({
    req, occurrences: [gc], studentId, studentName, shape: 'single', tier: null
  });
  if (outcome.error) {
    return res.status(outcome.error.status).json({ error: outcome.error.message });
  }
  res.status(201).json({
    success: true,
    seats: outcome.createdSeats,
    walletBalance: outcome.wallet.balance,
    escrowBalance: outcome.wallet.escrow
  });
});

// POST Book seats across a run (Parent) — the term-series shape (every
// remaining occurrence from the chosen start) or the monthly-bundle
// shape (the tier's count of consecutive occurrences from the chosen
// start, at the tier's per-seat price). Refused whole when the run
// cannot supply the shape — never partially booked.
app.post('/api/group-classes/book-run', authenticateToken, bookingRateLimiter, requireRole(['Parent']), async (req, res) => {
  if (!guardMoneyOr503(res, 'group seat booking wallet debit')) return;
  const { runId, startOccurrenceId, shape, tier: tierId, studentId, studentName } = req.body || {};
  if (!runId || !startOccurrenceId) {
    return res.status(400).json({ error: "Please choose the group lesson and where the booking starts." });
  }
  if (!studentId) {
    return res.status(400).json({ error: "Please choose the learner these seats are for." });
  }
  let tier = null;
  if (shape === 'bundle') {
    tier = getBundleTier(tierId);
    if (!tier) {
      return res.status(400).json({ error: "Please choose a valid monthly bundle package." });
    }
  } else if (shape !== 'series') {
    return res.status(400).json({ error: "Please choose how to book: the full series, or a monthly bundle." });
  }

  const runOccurrences = db.find('group_classes', g => (g.groupRunId || g.id) === runId)
    .sort((a, b) => (groupClassStartMs(a) || 0) - (groupClassStartMs(b) || 0));
  const startIdx = runOccurrences.findIndex(g => g.id === startOccurrenceId);
  if (startIdx === -1) {
    return res.status(404).json({ error: "Group lesson not found." });
  }
  if (runOccurrences[0].teacherId === req.user.uid) {
    return res.status(400).json({ error: "You cannot book a seat in your own group lesson." });
  }
  const now = Date.now();
  const remaining = runOccurrences.slice(startIdx)
    .filter(g => (g.status === 'open' || g.status === 'confirmed') && (groupClassStartMs(g) || 0) > now);
  const wanted = shape === 'bundle' ? tier.sessions : remaining.length;
  if (remaining.length < wanted || wanted === 0) {
    return res.status(400).json({ error: shape === 'bundle'
      ? `This bundle needs ${tier.sessions} upcoming lessons in the run, but only ${remaining.length} remain — please choose a different start or the series shape.`
      : "There are no upcoming lessons left in this run to book." });
  }
  const occurrences = remaining.slice(0, wanted);
  const outcome = await bookGroupSeats({
    req, occurrences, studentId, studentName, shape, tier
  });
  if (outcome.error) {
    return res.status(outcome.error.status).json({ error: outcome.error.message });
  }
  res.status(201).json({
    success: true,
    seats: outcome.createdSeats,
    walletBalance: outcome.wallet.balance,
    escrowBalance: outcome.wallet.escrow
  });
});

// POST Cancel ONE occurrence (Teacher owner) — every active seat is
// refunded in full; the occurrence closes. A completed or already
// cancelled occurrence cannot be cancelled again.
app.post('/api/group-classes/:id/cancel', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  if (!guardMoneyOr503(res, 'group class cancellation refunds')) return;
  const gc = db.findOne('group_classes', g => g.id === req.params.id);
  if (!gc) {
    return res.status(404).json({ error: "Group lesson not found." });
  }
  if (gc.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. You are not the teacher of this group lesson." });
  }
  const settled = await settleGroupClassIfDue(gc);
  if (settled.status === 'cancelled') {
    return res.json({ success: true, alreadyCancelled: true, class: settled });
  }
  if (settled.status === 'completed') {
    return res.status(400).json({ error: "This group lesson has already taken place and cannot be cancelled." });
  }
  if (settled.status === 'converted') {
    return res.status(400).json({ error: "This group lesson became a one-to-one lesson at the confirmation cutoff — manage or cancel it from your normal lesson list." });
  }
  const outcome = await withLock(`group-run:${settled.groupRunId || settled.id}`, async () => {
    const fresh = db.findOne('group_classes', g => g.id === settled.id) || settled;
    if (fresh.status === 'cancelled') return { alreadyCancelled: true, class: fresh };
    const updated = await db.update('group_classes', fresh.id, {
      status: 'cancelled',
      cancelReason: 'teacher_cancelled'
    });
    const seats = db.find('sessions', s => s.groupClassId === fresh.id);
    let refunded = 0;
    for (const seat of seats) {
      if (!isActiveSeat(seat)) continue;
      const result = await refundGroupSeat(seat, { newStatus: 'Cancelled', reason: 'group_class_teacher_cancelled' });
      if (result.refunded) {
        refunded++;
        await createNotification(
          seat.parentId,
          "group_class_cancelled",
          "Group Lesson Cancelled — Refunded",
          `The ${fresh.subject} group lesson on ${fresh.slot.day} at ${fresh.slot.time} has been cancelled by the teacher. ₦${(seat.cost / 100).toLocaleString()} has been refunded in full to your wallet.`
        );
      }
    }
    return { class: updated, refunded };
  });
  res.json({ success: true, ...outcome });
});

// POST Set the class link for an occurrence (Teacher owner) — the
// link is the lesson's, as everywhere: it lands on the occurrence and
// on every still-active seat, whose own surfaces read session.classLink.
app.post('/api/group-classes/:id/link', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const gc = db.findOne('group_classes', g => g.id === req.params.id);
  if (!gc) {
    return res.status(404).json({ error: "Group lesson not found." });
  }
  if (gc.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. You are not the teacher of this group lesson." });
  }
  const classLink = typeof req.body?.classLink === 'string' ? req.body.classLink.trim() : '';
  if (!classLink || !isPersistableUrl(classLink)) {
    return res.status(400).json({ error: "Please provide a valid class link." });
  }
  const updated = await db.update('group_classes', gc.id, { classLink });
  const seats = db.find('sessions', s => s.groupClassId === gc.id);
  for (const seat of seats) {
    if (isActiveSeat(seat)) {
      await db.update('sessions', seat.id, { classLink });
    }
  }
  res.json({ success: true, class: updated });
});

// POST Mark attendance for an occurrence's seats (Teacher owner).
// Attendance is a record and a prompt filter — never a money gate: an
// absent seat's escrow stays exactly where a one-to-one learner
// no-show leaves it (held, with the dispute path open to both sides).
app.post('/api/group-classes/:id/attendance', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const gc = db.findOne('group_classes', g => g.id === req.params.id);
  if (!gc) {
    return res.status(404).json({ error: "Group lesson not found." });
  }
  if (gc.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. You are not the teacher of this group lesson." });
  }
  const startMs = groupClassStartMs(gc);
  if (startMs === null || Date.now() < startMs) {
    return res.status(400).json({ error: "Attendance can be marked once the lesson has started." });
  }
  const marks = Array.isArray(req.body?.marks) ? req.body.marks : [];
  if (marks.length === 0) {
    return res.status(400).json({ error: "No attendance marks were supplied." });
  }
  const markedAt = new Date().toISOString();
  const updatedSeats = [];
  for (const mark of marks) {
    const seat = db.findOne('sessions', s => s.id === mark?.sessionId && s.groupClassId === gc.id);
    if (!seat) continue;
    const updated = await db.update('sessions', seat.id, {
      attendance: mark.attended === false ? 'absent' : 'attended',
      attendanceMarkedAt: markedAt,
      attendanceMarkedBy: req.user.uid
    });
    if (updated) updatedSeats.push(updated);
  }
  res.json({ success: true, seats: updatedSeats });
});

// POST Cancel ONE seat (Parent, own seat) — the seat's escrow hold
// returns in full, the platform's only cancellation-shaped money
// outcome (a declined or expired booking refunds in full; there is no
// partial-refund policy anywhere in the product). The occurrence
// itself is untouched: before the cutoff the freed seat simply lowers
// the count the cutoff will see (two or more seats confirm the class;
// a lone remaining seat converts it to a one-to-one lesson); after
// settlement the outcome is permanent, whatever happens later.
app.post('/api/group-classes/seats/:sessionId/cancel', authenticateToken, requireRole(['Parent']), async (req, res) => {
  if (!guardMoneyOr503(res, 'group seat cancellation refund')) return;
  const seat = db.findOne('sessions', s => s.id === req.params.sessionId);
  if (!seat || !seat.groupClassId) {
    return res.status(404).json({ error: "Seat not found." });
  }
  if (seat.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the parent on this booking." });
  }
  const startMs = groupClassStartMs(db.findOne('group_classes', g => g.id === seat.groupClassId) || { slot: seat.slot });
  if (startMs !== null && Date.now() >= startMs) {
    return res.status(400).json({ error: "This lesson has already started, so its seat can no longer be cancelled." });
  }
  const result = await refundGroupSeat(seat, { newStatus: 'Cancelled', reason: 'parent_cancelled_seat' });
  if (!result.refunded) {
    return res.status(400).json({ error: "This seat can no longer be cancelled." });
  }
  await createNotification(
    seat.teacherId,
    "group_seat_cancelled",
    "Group Lesson Seat Cancelled",
    `A parent cancelled their seat in your ${seat.subject} group lesson on ${seat.slot.day} at ${seat.slot.time}. The seat has been refunded.`
  );
  res.json({ success: true, session: result.session, refundedAmount: seat.cost });
});

// POST Respond to booking requests (manual confirmation)
app.post('/api/sessions/respond', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { sessionId, action } = req.body;
  if (!sessionId || !action) {
    return res.status(400).json({ error: "Session ID and action are required." });
  }

  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }

  if (session.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. You are not the teacher of this session." });
  }

  // Only a still-pending request can be responded to. Before this guard, a
  // "Reject" against an already-scheduled (e.g. card-paid) session credited
  // the parent's wallet without any matching escrow hold — money from
  // nowhere — and a double response could refund twice.
  if (session.status !== 'Pending Confirmation') {
    return res.status(400).json({ error: "This booking request has already been responded to." });
  }

  if (action === "Confirm") {
    const updated = await db.update('sessions', session.id, {
      status: "Scheduled"
    });
    await createNotification(
      session.parentId,
      "booking_confirmed",
      "Booking Confirmed",
      `Your session with ${session.teacherName} has been confirmed for ${session.slot.day} at ${session.slot.time}.`
    );

    // Automated email to Parent
    try {
      const parentUser = db.findOne('users', u => u.uid === session.parentId);
      if (parentUser && parentUser.email) {
        sendTransactionalEmail(parentUser.email, "EduVista: Booking Request Confirmed", "booking_confirmed", {
          teacherName: session.teacherName,
          slot: session.slot
        });
      }
    } catch (err) {
      console.error("Failed to send booking confirmation email to parent:", err);
    }

    // WhatsApp to the parent (Phase 1, env-gated, deduped per session).
    await notifyWhatsApp({
      event: 'booking_accepted',
      dedupeKey: `booking_accepted:${session.id}`,
      userId: session.parentId,
      context: { session },
    });

    return res.json(updated);
  } else if (action === "Reject") {
    // Full refund to the parent, reversing whichever escrow hold funded
    // this booking (parent-wallet hold, or the card path's teacher-escrow
    // payout + admin commission). No commission on a lesson that never
    // happens; the slot frees immediately with the status change.
    const { session: updated } = await refundPendingBooking(session, { newStatus: 'Rejected', reason: 'teacher_declined' });
    await createNotification(
      session.parentId,
      "booking_rejected",
      "Booking Declined",
      `Your booking request was declined by ${session.teacherName}. Funds have been refunded to your wallet.`
    );

    // Automated email to Parent
    try {
      const parentUser = db.findOne('users', u => u.uid === session.parentId);
      if (parentUser && parentUser.email) {
        sendTransactionalEmail(parentUser.email, "EduVista: Booking Request Declined", "booking_rejected", {
          teacherName: session.teacherName,
          formattedCost: `₦${session.cost/100}`
        });
      }
    } catch (err) {
      console.error("Failed to send booking rejection email to parent:", err);
    }

    // WhatsApp to the parent (Phase 1, env-gated, deduped per session).
    // The refund itself already happened inside refundPendingBooking —
    // this message only reports the outcome.
    await notifyWhatsApp({
      event: 'booking_declined',
      dedupeKey: `booking_declined:${session.id}`,
      userId: session.parentId,
      context: { session },
    });

    return res.json(updated);
  } else {
    return res.status(400).json({ error: "Invalid action. Must be 'Confirm' or 'Reject'." });
  }
});

// Phase 4 — accept a whole recurring series in one action. Every
// still-pending lesson in the series transitions exactly as a
// /api/sessions/respond 'Confirm' does (Pending Confirmation →
// Scheduled; confirming moves no money — each lesson's escrow was
// held at booking). Decline deliberately stays per-session (the
// endpoint above) so a teacher can refuse one week — refunding just
// that lesson — without cancelling the term. The parent receives ONE
// summary notification / email / WhatsApp for the series instead of
// N identical copies.
app.post('/api/sessions/respond-series', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { seriesId, action } = req.body;
  if (!seriesId) {
    return res.status(400).json({ error: "Series ID is required." });
  }
  if (action !== 'Confirm') {
    return res.status(400).json({ error: "Only 'Confirm' applies to a whole series — decline individual lessons one at a time instead." });
  }

  const mine = db.find('sessions', s => s.seriesId === seriesId && s.teacherId === req.user.uid);
  if (mine.length === 0) {
    return res.status(404).json({ error: "Series not found." });
  }
  const pending = mine
    .filter(s => s.status === 'Pending Confirmation')
    .sort((a, b) => (a.seriesIndex || 0) - (b.seriesIndex || 0));
  if (pending.length === 0) {
    return res.status(400).json({ error: "Every lesson in this series has already been responded to." });
  }

  const confirmed = [];
  for (const s of pending) {
    confirmed.push(await db.update('sessions', s.id, { status: "Scheduled" }));
  }
  const first = confirmed[0];

  await createNotification(
    first.parentId,
    "booking_confirmed",
    "Booking Series Confirmed",
    `${first.teacherName} confirmed all ${confirmed.length} lessons of your weekly series, starting ${first.slot.day} at ${first.slot.time}.`
  );

  try {
    const parentUser = db.findOne('users', u => u.uid === first.parentId);
    if (parentUser && parentUser.email) {
      sendTransactionalEmail(parentUser.email, "EduVista: Booking Series Confirmed", "booking_confirmed", {
        teacherName: first.teacherName,
        slot: first.slot
      });
    }
  } catch (err) {
    console.error("Failed to send series confirmation email to parent:", err);
  }

  // One WhatsApp for the series, deduped on the series id (the
  // per-session key is used by individual confirms).
  await notifyWhatsApp({
    event: 'booking_accepted',
    dedupeKey: `booking_accepted_series:${seriesId}`,
    userId: first.parentId,
    context: { session: first },
  });

  return res.json({ seriesId, confirmed, count: confirmed.length });
});

// GET messages for a session
app.get('/api/messages/:sessionId', authenticateToken, (req, res) => {
  const { sessionId } = req.params;
  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }
  if (session.teacherId !== req.user.uid && session.parentId !== req.user.uid && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access forbidden. You are not a participant of this class." });
  }
  
  const messages = db.find('messages', m => m.sessionId === sessionId);
  messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const mp = parsePagination(req.query, 100, 500);
  res.json(messages.slice(mp.offset, mp.offset + mp.limit).map(m => (
    m.attachment?.fileUrl
      ? { ...m, attachment: { ...m.attachment, fileUrl: signUploadUrl(m.attachment.fileUrl, req.user.uid) } }
      : m
  )));
});

// POST send message (with optional attachment)
app.post('/api/messages', authenticateToken, async (req, res) => {
  const { sessionId, senderId, senderName, text, attachment } = req.body;
  if (!sessionId || (!text && !attachment)) {
    return res.status(400).json({ error: "Session ID and message text or attachment are required." });
  }

  if (senderId && senderId !== req.user.uid && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access forbidden. Sender ID mismatch." });
  }

  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }
  if (session.teacherId !== req.user.uid && session.parentId !== req.user.uid && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access forbidden. You are not a participant of this class." });
  }

  if (text !== undefined && (typeof text !== 'string' || text.length > 5000)) {
    return res.status(400).json({ error: "Message text is too long." });
  }
  // Attachment is rendered as a link for the other participant: only a
  // persistable http(s)/uploads URL with bounded labels may be stored.
  let safeAttachment = null;
  if (attachment) {
    const fileUrl = typeof attachment.fileUrl === 'string' ? attachment.fileUrl.trim().split('?access=')[0] : '';
    if (!isPersistableUrl(fileUrl)) {
      return res.status(400).json({ error: "Attachment link is not valid." });
    }
    safeAttachment = {
      fileUrl,
      fileName: typeof attachment.fileName === 'string' ? attachment.fileName.slice(0, 200) : 'Attachment',
      fileType: typeof attachment.fileType === 'string' ? attachment.fileType.slice(0, 100) : '',
      fileSize: Number.isFinite(Number(attachment.fileSize)) ? Number(attachment.fileSize) : null,
    };
  }
  const senderRecord = db.findOne('users', u => u.uid === req.user.uid);
  const resolvedSenderName = senderRecord?.displayName || req.user.displayName || req.user.name || 'User';
  const newMessage = await db.insert('messages', {
    id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
    sessionId,
    senderId: req.user.uid,
    senderName: resolvedSenderName,
    text: text ? sanitizeText(text) : '',
    attachment: safeAttachment,
    createdAt: new Date().toISOString()
  });

  // Dispatch Notifications
  const recipientId = req.user.uid === session.teacherId ? session.parentId : session.teacherId;
  if (recipientId) {
    await createNotification(
      recipientId,
      "message_received",
      `New Message from ${resolvedSenderName}`,
      safeAttachment ? `[Shared ${safeAttachment.fileName}] ${text || ''}` : (text.length > 50 ? `${text.substring(0, 50)}...` : text)
    );
  }

  res.json(newMessage);
});

// POST Session telemetry / clock events
app.post('/api/sessions/clock', authenticateToken, async (req, res) => {
  const { sessionId, eventType, timestamp } = req.body;
  if (!sessionId || !eventType) {
    return res.status(400).json({ error: "Session ID and eventType are required." });
  }

  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session record not found." });
  }

  if (session.teacherId !== req.user.uid && session.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. Not a participant." });
  }

  const CLOCK_EVENTS = ['start', 'pause', 'resume', 'end', 'clock_in', 'clock_out', 'lesson_started', 'lesson_ended', 'heartbeat', 'joined', 'left'];
  if (typeof eventType !== 'string' || !CLOCK_EVENTS.includes(eventType)) {
    return res.status(400).json({ error: "Unknown clock event." });
  }
  const clockLog = Array.isArray(session.clockLog) ? session.clockLog.slice(-199) : [];
  // Server clock only: a client-supplied timestamp could backdate
  // attendance evidence.
  clockLog.push({ event: eventType, timestamp: new Date().toISOString(), actorUid: req.user.uid });

  const updated = await db.update('sessions', sessionId, { clockLog });
  res.json({ success: true, clockLog: updated.clockLog });
});

const handshakeRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20,
  message: { error: "Too many PIN attempts. Please try again later." },
  standardHeaders: true, legacyHeaders: false,
});

// The ONE write that records a verified arrival / lesson start. Both
// verification methods land here — the teacher entering the parent's
// arrival PIN, and the parent tapping "Confirm lesson start" — so the
// two can never drift apart in what clock-in sets. The audit entry
// records HOW presence was verified (method), WHO confirmed it
// (actorUid) and when. This never moves money: escrow still releases
// only on the parent's departure sign-off or the 24h backstop.
async function applyVerifiedClockIn(session, { method, actorUid, extraUpdates = {}, extraLog = [] } = {}) {
  const clockLog = [...(session.clockLog || []), ...extraLog];
  clockLog.push({ event: "handshake_clock_in", method, actorUid, timestamp: new Date().toISOString() });
  return db.update('sessions', session.id, {
    handshakeVerified: true,
    clockedIn: true,
    clockInTime: new Date().toISOString(),
    status: 'In Progress',
    clockLog,
    ...extraUpdates
  });
}
// POST Verify Arrival Handshake PIN (In-Person Home Lesson Clock-In)
app.post('/api/sessions/:id/handshake/verify', handshakeRateLimiter, authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { id } = req.params;
  const { pin } = req.body;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (session.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the assigned educator." });
  }

  // A no-show session is closed and refunded: clocking it in would
  // revive a lesson whose escrow has already gone back to the parent.
  if (session.status === NO_SHOW_STATUS) {
    return res.status(400).json({ error: "This lesson was recorded as a no-show and refunded to the parent, so it can no longer be clocked in." });
  }

  if (!session.arrivalPin) {
    return res.status(400).json({ error: "This session has no arrival PIN set, so arrival cannot be verified. Please contact EduVistar support to issue a PIN before the lesson." });
  }
  const attempts = Number(session.pinAttempts || 0);
  if (session.pinLockedUntil && new Date(session.pinLockedUntil).getTime() > Date.now()) {
    return res.status(429).json({ error: "Too many incorrect PIN attempts. Arrival verification is locked for 30 minutes — please contact support." });
  }
  if (!pin || !timingSafeEqualStr(String(session.arrivalPin).trim(), String(pin).trim())) {
    const nextAttempts = attempts + 1;
    const lockUpdate = { pinAttempts: nextAttempts };
    if (nextAttempts >= 5) lockUpdate.pinLockedUntil = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await db.update('sessions', session.id, lockUpdate);
    return res.status(400).json({ error: "Invalid Handshake PIN. Please ask parent for the 4-digit code." });
  }
  await db.update('sessions', session.id, { pinAttempts: 0, pinLockedUntil: null });

  const updated = await applyVerifiedClockIn(session, { method: 'pin', actorUid: req.user.uid });

  // Notify the parent on WhatsApp that the tutor has arrived and the
  // lesson has started (Phase 1 template engine; env-gated, deduped per
  // session). The arrival PIN itself is never a message parameter — it
  // lives in the parent's app, which the message prompts them to open.
  await notifyWhatsApp({
    event: 'lesson_arrival',
    dedupeKey: `lesson_arrival:${session.id}`,
    userId: session.parentId,
    context: { session },
  });

  res.json({ success: true, message: "Arrival handshake verified! Lesson clock started.", session: updated });
});

// POST Teacher requests lesson-start confirmation (Confirm-Button Clock-In)
// Emmanuel, 4 Dec 2026: "build the confirm-button version" — the teacher
// should not have to ask the parent for the arrival PIN as the primary
// flow. The teacher taps "I'm here"; the parent confirms with one tap
// (see handshake/confirm below). The PIN remains as the fallback and is
// untouched. Requesting changes NO session state beyond recording the
// open request — the lesson clock starts only on the parent's confirm
// (or a correct PIN), through the same applyVerifiedClockIn write.
app.post('/api/sessions/:id/handshake/request', handshakeRateLimiter, authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { id } = req.params;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (session.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the assigned educator." });
  }

  if (session.handshakeVerified || session.clockedIn) {
    return res.status(400).json({ error: "This lesson has already been clocked in." });
  }
  if (session.status !== 'Scheduled') {
    return res.status(400).json({ error: `Cannot request confirmation for a ${String(session.status || 'session').toLowerCase()} session.` });
  }

  // Idempotent: a second tap while a request is already open returns the
  // open request — no duplicate notifications or emails.
  const existing = session.startConfirmationRequest;
  if (existing && existing.status === 'Pending') {
    return res.json({ success: true, message: "Confirmation already requested — waiting for the parent.", startConfirmationRequest: existing, session });
  }

  const startConfirmationRequest = {
    id: `startreq_${Date.now()}`,
    requestedBy: req.user.uid,
    requestedAt: new Date().toISOString(),
    status: 'Pending'
  };
  const clockLog = session.clockLog || [];
  clockLog.push({ event: "start_confirmation_requested", method: 'parent_button', actorUid: req.user.uid, timestamp: new Date().toISOString() });
  const updated = await db.update('sessions', id, { startConfirmationRequest, clockLog });

  await createNotification(
    session.parentId,
    'lesson_start_confirmation_requested',
    'Confirm Your Lesson Start',
    `${session.teacherName || 'Your tutor'} is ready to start ${session.studentName || 'your child'}'s ${session.subject || 'lesson'} (${session.slot?.day || 'scheduled day'} at ${session.slot?.time || 'scheduled time'}). Open your dashboard and tap "Confirm lesson start" — or "Tutor hasn't arrived" if they are not there.`
  );

  // Email mirrors the in-app notification, as with the other session
  // events (booking confirmed/received email both parties).
  try {
    const parentUser = db.findOne('users', u => u.uid === session.parentId);
    if (parentUser && parentUser.email) {
      sendTransactionalEmail(parentUser.email, "EduVista: Confirm Your Lesson Start", "lesson_start_requested", {
        teacherName: session.teacherName,
        studentName: session.studentName,
        subject: session.subject,
        slot: session.slot
      });
    }
  } catch (err) {
    console.error("Failed to send lesson start confirmation email to parent:", err);
  }

  res.json({ success: true, message: "Confirmation requested — the parent has been notified.", startConfirmationRequest, session: updated });
});

// POST Parent confirms the lesson start (one tap = the PIN's verification)
// Only the session's own parent, only while a teacher request is open.
// Confirming performs EXACTLY the clock-in write a correct PIN performs
// (applyVerifiedClockIn) and resolves the request in the same update.
app.post('/api/sessions/:id/handshake/confirm', handshakeRateLimiter, authenticateToken, requireRole(['Parent']), async (req, res) => {
  const { id } = req.params;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (session.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the parent on this booking." });
  }

  // A no-show session is closed and refunded — no confirmation can
  // start it now.
  if (session.status === NO_SHOW_STATUS) {
    return res.status(400).json({ error: "This lesson was recorded as a no-show and refunded to your wallet, so it can no longer be started." });
  }

  // Idempotent: a double-tap after the lesson already started (by either
  // method) is a success, not an error — the state the parent asked for
  // is already true.
  if (session.handshakeVerified || session.clockedIn) {
    return res.json({ success: true, message: "Lesson already started.", session });
  }

  const request = session.startConfirmationRequest;
  if (!request || request.status !== 'Pending') {
    return res.status(400).json({ error: "Your tutor has not requested confirmation yet. Ask them to tap \"I'm here\" in their dashboard — or give them your arrival PIN instead." });
  }

  const resolvedRequest = {
    ...request,
    status: 'Confirmed',
    method: 'parent_button',
    resolvedBy: req.user.uid,
    resolvedAt: new Date().toISOString()
  };
  const updated = await applyVerifiedClockIn(session, {
    method: 'parent_button',
    actorUid: req.user.uid,
    extraLog: [{ event: "start_confirmation_confirmed", method: 'parent_button', actorUid: req.user.uid, timestamp: new Date().toISOString() }],
    extraUpdates: { startConfirmationRequest: resolvedRequest }
  });

  await createNotification(
    session.teacherId,
    'lesson_start_confirmed',
    'Lesson Started',
    `The parent confirmed — ${session.studentName || 'the student'}'s ${session.subject || 'lesson'} has started and the lesson clock is running.`
  );

  // Same parent-facing "lesson has started" WhatsApp event the PIN path
  // fires (env-gated, deduped per session across both methods).
  await notifyWhatsApp({
    event: 'lesson_arrival',
    dedupeKey: `lesson_arrival:${session.id}`,
    userId: session.parentId,
    context: { session },
  });

  res.json({ success: true, message: "Lesson start confirmed — the lesson clock has started.", session: updated });
});

// POST Parent responds "Tutor hasn't arrived" to a confirmation request.
// Dismisses the open request WITHOUT clocking anything in; the teacher
// gets a plain in-app notice and can re-request (or use the PIN) once
// they actually arrive.
app.post('/api/sessions/:id/handshake/decline', handshakeRateLimiter, authenticateToken, requireRole(['Parent']), async (req, res) => {
  const { id } = req.params;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (session.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the parent on this booking." });
  }

  if (session.handshakeVerified || session.clockedIn) {
    return res.status(400).json({ error: "This lesson has already started." });
  }

  const request = session.startConfirmationRequest;
  // Idempotent: repeating the same response to an already-declined
  // request is a success — the state the parent asked for is true.
  if (request && request.status === 'Declined') {
    return res.json({ success: true, message: "You already responded that the tutor hasn't arrived.", session });
  }
  if (!request || request.status !== 'Pending') {
    return res.status(400).json({ error: "There is no open confirmation request for this lesson." });
  }

  const resolvedRequest = {
    ...request,
    status: 'Declined',
    method: 'parent_button',
    resolvedBy: req.user.uid,
    resolvedAt: new Date().toISOString()
  };
  const clockLog = session.clockLog || [];
  clockLog.push({ event: "start_confirmation_declined", method: 'parent_button', actorUid: req.user.uid, timestamp: new Date().toISOString() });
  const updated = await db.update('sessions', id, { startConfirmationRequest: resolvedRequest, clockLog });

  await createNotification(
    session.teacherId,
    'lesson_start_declined',
    "Parent Says You Haven't Arrived",
    `The parent responded that you have not arrived for ${session.studentName || 'the student'}'s ${session.subject || 'lesson'} yet. When you arrive, request confirmation again — or ask the parent for their arrival PIN.`
  );

  res.json({ success: true, message: "Noted — your tutor has been told you haven't seen them yet.", session: updated });
});

// POST Parent Departure Sign-off & Instant Escrow Release
app.post('/api/sessions/:id/departure/signoff', authenticateToken, requireRole(['Parent']), async (req, res) => {
  const { id } = req.params;
  const { rating, feedback } = req.body;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (session.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the parent on this booking." });
  }

  // A no-show session was refunded in full: there is no lesson to sign
  // off and no escrow left to release.
  if (session.status === NO_SHOW_STATUS) {
    return res.status(400).json({ error: "This lesson was recorded as a no-show and refunded to your wallet. There is nothing to sign off." });
  }

  const clockLog = session.clockLog || [];
  clockLog.push({ event: "parent_departure_signoff", timestamp: new Date().toISOString() });

  // Sign-off records ONLY what the parent actually supplied. The old
  // code defaulted a missing rating to 5 and the dashboard client sent a
  // hard-coded "Excellent lesson delivery" — together they wrote a
  // fabricated 5-star opinion onto every signed-off lesson (Phase 3).
  // The real review now lives in the reviews collection via
  // POST /api/reviews; this endpoint just stops inventing one.
  const signoffUpdates = {
    status: 'Completed',
    parentSignedOff: true,
    completedAt: new Date().toISOString(),
    clockLog
  };
  if (rating !== undefined && rating !== null && rating !== '') signoffUpdates.rating = rating;
  if (feedback) signoffUpdates.parentFeedback = feedback;
  const updated = await db.update('sessions', id, signoffUpdates);

  // Release escrow ONLY through the guarded helper. The previous inline
  // release never checked or set `escrowReleased`, so every repeat sign-off
  // call credited the teacher again (F-02, money creation). The helper
  // claims the flag atomically before moving money; a repeat call is a
  // harmless no-op that still records the sign-off above.
  const freshSession = db.findOne('sessions', s => s.id === id);
  const release = await releaseSessionEscrow(freshSession, 'parent_departure_signoff');
  const finalSession = db.findOne('sessions', s => s.id === id);

  res.json({
    success: true,
    message: release.success
      ? "Lesson signed off successfully! Escrow released to educator."
      : "Lesson signed off successfully! Escrow was already released for this session.",
    session: finalSession || updated
  });
});

// POST End a live lesson early (Parent or Teacher)
// Emmanuel's end-lesson policy (2 Dec 2026): BOTH parties may end a lesson
// early. Ending is a RECORD, not a settlement: it stamps who ended the
// lesson and how many of the 60 minutes had elapsed, then prompts the
// parent's sign-off. It deliberately does NOT change the session status,
// does NOT touch wallets or escrow, and does NOT set any completion or
// sign-off field — escrow still moves only via the parent's explicit
// sign-off (departure/signoff above, whose guarded release claims
// `escrowReleased` exactly once) or the existing 24h auto-release cron.
// The ended state lives in additive `lessonEnded*` fields so every other
// reader (slot blocking, the cron, the parent guide) keeps working on the
// unchanged status.
app.post('/api/sessions/:id/end', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  const isParent = session.parentId === req.user.uid;
  const isTeacher = session.teacherId === req.user.uid;
  if (!isParent && !isTeacher) {
    return res.status(403).json({ error: "Access forbidden. Not a participant in this session." });
  }
  const endedByRole = isParent ? 'Parent' : 'Teacher';

  // Idempotent: a repeat end call returns the recorded state untouched.
  if (session.lessonEnded) {
    return res.json({ success: true, alreadyEnded: true, session });
  }

  // Endable only while the lesson is live: a confirmed booking whose
  // scheduled start has arrived, or a lesson the teacher has clocked into.
  const interval = slotIntervalMs(session.slot);
  const scheduledStartMs = interval ? interval.start : null;
  const clockInMs = session.clockInTime ? Date.parse(session.clockInTime) : NaN;
  const hasClockIn = session.clockedIn === true || Number.isFinite(clockInMs);
  const nowMs = Date.now();
  const startReached = scheduledStartMs !== null && nowMs >= scheduledStartMs;
  const endableStatus = session.status === 'Scheduled' || session.status === 'In Progress';
  if (!endableStatus || (!hasClockIn && !startReached)) {
    return res.status(400).json({ error: "This lesson is not live yet, so it cannot be ended." });
  }

  // Elapsed minutes run from the scheduled start — or from the clock-in
  // when the teacher clocked in earlier than the scheduled start —
  // clamped to the fixed 60-minute lesson length.
  let anchorMs = scheduledStartMs;
  if (Number.isFinite(clockInMs) && (anchorMs === null || clockInMs < anchorMs)) {
    anchorMs = clockInMs;
  }
  if (anchorMs === null) {
    return res.status(400).json({ error: "This lesson's start time cannot be determined, so it cannot be ended." });
  }
  const elapsedMinutes = Math.max(0, Math.min(SESSION_DURATION_MINUTES, Math.floor((nowMs - anchorMs) / 60000)));

  const endedAt = new Date(nowMs).toISOString();
  const clockLog = session.clockLog || [];
  clockLog.push({ event: 'lesson_ended', timestamp: endedAt, byRole: endedByRole, elapsedMinutes });

  const updated = await db.update('sessions', id, {
    lessonEnded: true,
    endedByUid: req.user.uid,
    endedByRole,
    lessonEndedAt: endedAt,
    lessonElapsedMinutes: elapsedMinutes,
    clockLog
  });

  // Prompt the other party: the parent gets the sign-off prompt when the
  // teacher ends; the teacher learns the parent ended and sign-off is due.
  if (isTeacher) {
    await createNotification(
      session.parentId,
      'lesson_ended',
      'Lesson Ended by Your Tutor',
      `${session.teacherName || 'Your tutor'} ended the lesson with ${session.studentName || 'your child'} after ${elapsedMinutes} of ${SESSION_DURATION_MINUTES} minutes. Please confirm the lesson to release payment — or report an issue if it was not delivered.`
    );
    // WhatsApp sign-off prompt (Phase 1, env-gated, deduped per
    // session): the parent's confirmation is what releases payment,
    // and parents live on WhatsApp — this is the message that gets the
    // teacher paid without a chase.
    await notifyWhatsApp({
      event: 'signoff_needed',
      dedupeKey: `signoff_needed:${session.id}`,
      userId: session.parentId,
      context: { session },
    });
  } else {
    await createNotification(
      session.teacherId,
      'lesson_ended',
      'Lesson Ended by Parent',
      `The parent ended the lesson with ${session.studentName || 'the student'} after ${elapsedMinutes} of ${SESSION_DURATION_MINUTES} minutes. Payment is released once the parent confirms the lesson.`
    );
  }

  res.json({ success: true, session: updated });
});

// POST Update session class link
app.post('/api/sessions/link', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { sessionId, classLink } = req.body;
  if (!sessionId || !classLink) {
    return res.status(400).json({ error: "Session ID and class link are required." });
  }

  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }

  if (session.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. Not your session." });
  }

  if (typeof classLink !== 'string' || !isPersistableUrl(classLink.trim())) {
    return res.status(400).json({ error: "Please paste a valid meeting link (https://…)." });
  }
  const cleanLink = sanitizeText(classLink).trim();
  // The platform placeholder is not a meeting room (usable-link
  // semantics, Commission 8): never let it be saved as a lesson's link.
  if (cleanLink === PLACEHOLDER_CLASS_LINK) {
    return res.status(400).json({ error: "That is the platform placeholder, not a meeting link — paste the link for this lesson (Zoom, Google Meet or Jitsi)." });
  }

  const updated = await db.update('sessions', sessionId, {
    classLink: cleanLink
  });

  // Standing default (Option 1, Emmanuel, 6 Dec 2026): the profile's
  // "Preferred Classroom Link" is only a DEFAULT that prefills new
  // bookings — most teachers generate a fresh link per lesson, so a
  // per-lesson save never overwrites an existing default. But a
  // teacher who has NO usable default yet gets this link saved as it,
  // so their next booking starts prefilled instead of empty.
  let standingDefaultSaved = false;
  const teacherProfile = db.findOne('teachers', t => t.uid === session.teacherId);
  const standingLink = (teacherProfile && typeof teacherProfile.classroomLink === 'string') ? teacherProfile.classroomLink.trim() : '';
  if (teacherProfile && (!standingLink || standingLink === PLACEHOLDER_CLASS_LINK)) {
    await db.update('teachers', teacherProfile.id, { classroomLink: cleanLink });
    standingDefaultSaved = true;
  }

  res.json({ ...updated, standingDefaultSaved });
});

// Helper function: Release escrow funds for a completed session.
// Idempotency (F-02): calls are serialised per session and the
// `escrowReleased` flag is claimed (check-and-set) BEFORE any wallet moves.
// A repeat or concurrent call — sign-off retry, cron + manual approval
// racing — observes the claimed flag and credits nothing.
async function releaseSessionEscrow(session, reason = 'auto_release_24h') {
  // Money guard FIRST (5 Dec 2026): the release must refuse on an
  // instance that fell back to the local JSON store or whose money
  // collections did not load — BEFORE the claim below, so a refused
  // release leaves the session visibly unreleased and retryable
  // (the 24h cron will pick it up on a healthy instance).
  assertMoneyPathSafe(moneyGuardState(), 'escrow release');
  return withLock(`escrow-release:${session.id}`, async () => {
    const fresh = db.findOne('sessions', s => s.id === session.id) || session;
    if (fresh.escrowReleased) {
      return { success: false, message: "Escrow funds have already been released." };
    }
    await db.update('sessions', fresh.id, {
      escrowReleased: true,
      escrowReleasedAt: new Date().toISOString(),
      escrowReleaseReason: reason,
      disputeStatus: fresh.disputeStatus || null
    });
    try {
      return await releaseSessionEscrowClaimed(fresh, reason);
    } catch (err) {
      // The claim STANDS — it is never rolled back: un-claiming would
      // let a retry credit twice. The failure is logged loudly and
      // the audited reconciliation tool (POST
      // /api/admin/sessions/:id/reconcile-escrow) is the repair path.
      console.error(`ESCROW RELEASE ALERT: session ${fresh.id} was claimed for release but the money movement failed: ${err.message}. The claim stands (never un-claimed — a retry must not double-credit); reconcile via the audited reconciliation tool.`);
      throw err;
    }
  });
}

async function releaseSessionEscrowClaimed(session, reason = 'auto_release_24h') {
  const config = db.findOne('platform_config', c => c.id === 'default') || { commissionRate: 15 };
  const commissionRate = config.commissionRate || 15;
  const commission = Math.round(session.cost * (commissionRate / 100));
  const payout = session.cost - commission;

  // Branch selection is EXPLICIT (5 Dec 2026): the funding source
  // stamped at booking/charge time decides which branch runs. The
  // legacy inference (parent wallet escrow covers the cost) survives
  // ONLY as the fallback for records that predate the stamp — the
  // same pattern refundPendingBooking uses. A wallet-funded booking
  // whose parent wallet cannot be found, or whose escrow no longer
  // covers the cost, is an ERROR that surfaces (the claim stands and
  // the reconciliation tool repairs) — never a silent fall-through
  // to the card branch. That fall-through is exactly how the 5 Dec
  // 2026 release skipped the parent debit, the admin commission and
  // the canonical teacher credit while still writing the ledger
  // record and sending the "funds released" email.
  const parentProbe = findWalletForUid(db, session.parentId);
  const parentWallet = parentProbe.wallet;
  const fundingSource = session.fundingSource
    || (parentWallet && Number(parentWallet.escrow) >= session.cost ? 'wallet' : 'card');

  if (fundingSource === 'wallet') {
    if (!parentWallet) {
      throw new Error(`Escrow release for session ${session.id}: funding source is 'wallet' but no wallet record exists for parent ${session.parentId}. Refusing to fall through to the card branch — the parent's escrow debit would be silently skipped.`);
    }
    if (Number(parentWallet.escrow) < session.cost) {
      throw new Error(`Escrow release for session ${session.id}: parent wallet escrow (${Number(parentWallet.escrow)}) is below the session cost (${session.cost}) for a wallet-funded booking. Refusing to release against an inconsistent store — reconcile first.`);
    }
    // Booked via Parent Wallet: release parent escrow, credit platform commission to admin, and credit teacher payout
    await db.update('wallets', parentWallet.id || parentWallet.uid, {
      escrow: Math.max(0, Number(parentWallet.escrow) - session.cost)
    });

    const teacherWallet = await findOrCreateWalletForUid(db, session.teacherId);
    await db.update('wallets', teacherWallet.id || teacherWallet.uid, {
      balance: Number(teacherWallet.balance) + payout
    });

    const adminWallet = await findOrCreateWalletForUid(db, 'admin_1');
    await db.update('wallets', adminWallet.id || adminWallet.uid, {
      balance: Number(adminWallet.balance) + commission
    });
  } else {
    // Booked via Card checkout: payout was held in teacher's escrow; release it to teacher balance
    const teacherWallet = await findOrCreateWalletForUid(db, session.teacherId);
    await db.update('wallets', teacherWallet.id || teacherWallet.uid, {
      escrow: Math.max(0, Number(teacherWallet.escrow) - payout),
      balance: Number(teacherWallet.balance) + payout
    });
  }

  // (The session record's escrowReleased flag was already claimed by
  // releaseSessionEscrow before any money moved — see above.)

  // Log transaction
  await db.insert('transactions', {
    amount: session.cost,
    amountMinorUnits: session.cost,
    currency: "NGN",
    commission,
    payout,
    status: "settled",
    type: "escrow_release",
    fromUserId: session.parentId,
    toUserId: session.teacherId,
    sessionId: session.id,
    releaseReason: reason,
    paymentProcessor: "payout",
    paymentReference: newEvReference('escrow_release'),
    paymentTag: paymentTag('escrow_release', { payerRef: session.parentId, payeeRef: session.teacherId, bookingRef: session.id }),
    payoutStatus: "completed",
    date: new Date().toISOString()
  });

  // Notify teacher
  await createNotification(
    session.teacherId,
    "escrow_released",
    "Escrow Payout Settled",
    `Payout of ₦${(payout/100).toLocaleString()} for session with ${session.studentName || 'student'} has been settled to your wallet balance.`
  );

  // Send transactional email
  try {
    const teacherUser = db.findOne('users', u => u.uid === session.teacherId);
    if (teacherUser && teacherUser.email) {
      sendTransactionalEmail(teacherUser.email, "EduVista: Escrow Funds Released", "escrow_released", {
        formattedPayout: `₦${(payout/100).toLocaleString()}`,
        formattedCommission: `₦${(commission/100).toLocaleString()}`
      });
    }
  } catch (err) {
    console.error("Failed to send escrow release email:", err);
  }

  return { success: true, payout, commission };
}

// Background Cron Worker: Scans and auto-releases escrow for sessions past their 24h cooling window
async function runAutomatedEscrowReleaseCron() {
  const now = new Date().toISOString();
  const eligibleSessions = db.find('sessions', s => 
    s.status === 'Completed' && 
    !s.escrowReleased && 
    s.autoReleaseAt && 
    s.autoReleaseAt <= now &&
    s.status !== 'Disputed' &&
    s.disputeStatus !== 'Open - Under Investigation'
  );

  let releasedCount = 0;
  for (const session of eligibleSessions) {
    try {
      await releaseSessionEscrow(session, 'auto_release_24h_cron');
      releasedCount++;
    } catch (err) {
      console.error(`[ESCROW CRON] Failed to auto-release session ${session.id}:`, err);
    }
  }

  if (releasedCount > 0) {
    console.log(`[ESCROW CRON] Auto-released escrow for ${releasedCount} eligible sessions at ${now}`);
  }
  return { releasedCount, checkedAt: now };
}

// ── Auto top-up reconcile sweeper (5 Dec 2026) ───────────────────────
// Backstop for wallet top-ups whose charge.success webhook never
// landed: Paystack's webhook delivery is Paystack-controlled and sat
// "Pending" for 35+ minutes on a real ₦203.05 top-up (5 Dec 2026) —
// the parent's wallet only credited when an admin ran the manual
// Reconcile a Payment tool. The PRIMARY automatic path is the browser
// return (POST /api/parents/wallet/topup with the reference alone);
// this sweeper covers the case where the browser never returns either
// (tab closed, network dropped). It reads the 'pending_topups'
// records written at checkout initialisation (server/routes/
// payments.js), verifies each stranded one with Paystack, and credits
// through the SAME processSuccessfulCharge the webhook uses — so the
// paymentReference dedupe keeps webhook / return path / admin
// reconcile / sweep exactly-once against each other, and unresolved
// payers are flagged exactly as the webhook flags them. The audit
// stamp on the credit is trigger 'auto_reconcile_sweep'.
// Scheduling follows the escrow cron's pattern — boot + interval in
// the standalone runner below and a piggyback on the daily Vercel
// cron handler — deliberately NOT a sub-daily vercel.json cron.
async function runTopupReconcileSweep(options = {}) {
  const checkedAt = new Date().toISOString();
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const graceMs = Number.isFinite(options.graceMs)
    ? options.graceMs
    : (Number(process.env.TOPUP_SWEEP_GRACE_MS) || 10 * 60 * 1000);
  const batchLimit = Number.isFinite(options.batchLimit)
    ? options.batchLimit
    : (Number(process.env.TOPUP_SWEEP_BATCH) || 20);
  const summary = { checked: 0, credited: 0, alreadyCredited: 0, flagged: 0, abandoned: 0, skipped: 0, guardRefused: false, checkedAt };

  // Money guard, whole-run: a fallback/blind instance must not move
  // money or stamp records from state it cannot prove. Nothing is
  // written on refusal — not even the run record.
  try {
    assertMoneyPathSafe(moneyGuardState(), 'auto top-up reconcile sweep');
  } catch (guardErr) {
    summary.guardRefused = true;
    console.error('[TOPUP SWEEP] Refused:', guardErr.message);
    return summary;
  }

  const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
  if (!paystackSecret) {
    console.log('[TOPUP SWEEP] Skipped: Paystack is not configured on this instance.');
    return summary;
  }

  const cutoff = nowMs - graceMs;
  const candidates = db.find('pending_topups', r =>
    r && r.status === 'initialised' &&
    r.createdAt && Date.parse(r.createdAt) <= cutoff
  ).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, Math.max(0, batchLimit));

  for (const record of candidates) {
    summary.checked++;
    try {
      // Fast path: a NON-flagged wallet_topup ledger row for this
      // reference means one of the paths (webhook, browser return,
      // admin reconcile, an earlier sweep) already credited it — seal
      // the record without spending a Paystack verify call. Flagged
      // rows (status 'flagged_*') are NOT credits: the money is
      // parked for a human, and the record must stay live below.
      const creditedRow = db.findOne('transactions', t =>
        t && t.paymentReference === record.reference && t.type === 'wallet_topup' &&
        !(typeof t.status === 'string' && t.status.startsWith('flagged'))
      );
      if (creditedRow) {
        await db.update('pending_topups', record.id, {
          status: 'credited',
          settledAt: creditedRow.date || checkedAt,
          settledVia: creditedRow.trigger || 'already_credited',
        });
        summary.alreadyCredited++;
        continue;
      }

      const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(record.reference)}`, {
        headers: { 'Authorization': `Bearer ${paystackSecret}` }
      });
      const verifyData = await verifyRes.json().catch(() => null);
      const tx = verifyData?.data;
      if (!verifyRes.ok || !verifyData?.status || !tx) {
        // Unknown to Paystack (yet) or a transient verify failure:
        // skip silently — the record stays initialised for a later run.
        summary.skipped++;
        continue;
      }
      if (tx.status !== 'success') {
        if (tx.status === 'failed' || tx.status === 'abandoned' || tx.status === 'reversed') {
          await db.update('pending_topups', record.id, {
            status: 'abandoned',
            settledAt: checkedAt,
            settledVia: 'auto_reconcile_sweep',
            paystackStatus: tx.status,
          });
          summary.abandoned++;
        } else {
          // 'pending' / 'ongoing' / 'processing' / 'queued': not a
          // final state — leave the record for a later run.
          summary.skipped++;
        }
        continue;
      }
      if (tx.authorization?.channel === 'dedicated_nuban') {
        // Defensive, mirroring the admin reconcile: a checkout record
        // should never point at a dedicated-account deposit — DVA
        // deposits credit through their own webhook branch. Flag for
        // a human rather than crediting through the top-up path.
        await db.update('pending_topups', record.id, {
          status: 'flagged',
          settledAt: checkedAt,
          settledVia: 'auto_reconcile_sweep',
          flagReason: 'dva_out_of_scope',
        });
        summary.flagged++;
        continue;
      }

      // Amount + metadata derivation mirrors the admin reconcile and
      // the webhook exactly: the VERIFIED charge governs, never the
      // record's initialisation-time figures.
      const chargeAmount = Math.round(Number(tx.amount || 0));
      const currency = tx.currency || 'NGN';
      let amountNgnMinor;
      if (currency === 'NGN') {
        amountNgnMinor = chargeAmount;
      } else {
        const config = db.findOne('platform_config', c => c.id === 'default') || {};
        const rates = config.exchangeRates || { NGN_USD: 0.00125 };
        amountNgnMinor = Math.round(chargeAmount / (rates[`NGN_${currency}`] || 1));
      }
      let metadata = tx.metadata || {};
      if (typeof metadata === 'string') {
        try { metadata = JSON.parse(metadata); } catch { metadata = {}; }
      }
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) metadata = {};

      const result = await processSuccessfulCharge({
        reference: record.reference,
        parentId: metadata.parentId || record.parentId,
        paymentType: 'wallet_topup',
        amountNgnMinor,
        customerEmail: tx.customer?.email || '',
        metadata,
        payload: {},
        audit: { trigger: 'auto_reconcile_sweep', adminUid: 'system' },
      });

      if (result.outcome === 'credited') {
        await db.update('pending_topups', record.id, {
          status: 'credited', settledAt: checkedAt, settledVia: 'auto_reconcile_sweep',
        });
        summary.credited++;
      } else if (result.outcome === 'already_credited' || result.outcome === 'already_processed') {
        await db.update('pending_topups', record.id, {
          status: 'credited', settledAt: checkedAt, settledVia: 'already_credited',
        });
        summary.alreadyCredited++;
      } else if (result.outcome === 'flagged') {
        // Flagged exactly as the webhook flags: the shared path has
        // parked the money / written its flagged ledger row; the
        // record leaves the sweep queue for manual reconciliation.
        await db.update('pending_topups', record.id, {
          status: 'flagged', settledAt: checkedAt, settledVia: 'auto_reconcile_sweep',
          flagReason: result.details?.reason || result.details?.flagStatus || 'flagged',
        });
        summary.flagged++;
      } else {
        // 'error' (the shared path's own guard refused mid-run) or an
        // unexpected outcome: leave the record initialised so a later
        // run retries. Nothing was credited.
        summary.skipped++;
      }
    } catch (err) {
      console.error(`[TOPUP SWEEP] Failed to reconcile pending top-up ${record.reference}:`, err);
      summary.skipped++;
    }
  }

  if (summary.checked > 0) {
    console.log(`[TOPUP SWEEP] Checked ${summary.checked} stranded top-up(s): ${summary.credited} credited, ${summary.alreadyCredited} already credited, ${summary.flagged} flagged, ${summary.abandoned} abandoned, ${summary.skipped} skipped.`);
  }
  return summary;
}

// POST End session and begin 24h Escrow Review Window
app.post('/api/sessions/end', authenticateToken, requireRole(['Parent']), async (req, res) => {
  const { sessionId, rating, comment, immediateRelease } = req.body;

  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) {
    return res.status(404).json({ error: "Session record not found." });
  }

  if (session.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. You are not the parent of this session." });
  }

  if (session.status === NO_SHOW_STATUS) {
    return res.status(400).json({ error: "This lesson was recorded as a no-show and refunded to your wallet. It cannot be completed." });
  }

  if (session.status === "Completed") {
    return res.status(400).json({ error: "Session is already completed." });
  }

  const now = new Date();
  const autoReleaseAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

  // 1. Update session status
  await db.update('sessions', sessionId, {
    status: "Completed",
    actualEnd: now.toISOString(),
    sessionEndedAt: now.toISOString(),
    autoReleaseAt,
    escrowReleased: false,
    disputeStatus: null
  });

  // Submit review if rating is supplied. Phase 3 honesty rules apply to
  // this legacy writer too: the score is stored under BOTH field names
  // the readers use; NO dimension scores are written (the old code
  // copied the single overall rating into five invented "dimensions");
  // and no comment is fabricated when the parent wrote none.
  if (rating) {
    const numRating = Math.min(5, Math.max(1, Number(rating)));
    const insertedReview = await db.insert('reviews', {
      sessionId,
      parentId: session.parentId,
      teacherId: session.teacherId,
      rating: numRating,
      overallRating: numRating,
      comment: comment ? sanitizeText(comment) : "",
      createdAt: now.toISOString()
    });
    if (insertedReview && insertedReview.id) {
      await db.update('sessions', sessionId, {
        reviewId: insertedReview.id,
        reviewedAt: now.toISOString()
      });
    }
    await recomputeTeacherRating(db, session.teacherId);
  }

  // If parent opted for immediate escrow release on satisfaction
  if (immediateRelease === true) {
    const updatedSession = db.findOne('sessions', s => s.id === sessionId);
    const releaseResult = await releaseSessionEscrow(updatedSession, 'parent_immediate_release');
    return res.json({
      status: "Success",
      mode: "immediate_release",
      payoutAmount: releaseResult.payout,
      commissionAmount: releaseResult.commission,
      message: "Session ended and escrow funds released immediately to tutor wallet."
    });
  }

  // 24-Hour Review Window notifications
  await createNotification(
    session.parentId,
    "session_completed",
    "Session Completed (24h Escrow Protection)",
    `Your session with ${session.teacherName} is complete. EduVista Timed Escrow will auto-disburse payment in 24 hours. You may release funds early or report an issue before auto-settlement.`
  );

  await createNotification(
    session.teacherId,
    "escrow_locked",
    "Session Completed (24h Escrow Hold)",
    `Session with ${session.studentName || 'student'} is complete. Payout is secured in 24h escrow and will auto-release at ${new Date(autoReleaseAt).toLocaleTimeString()}.`
  );

  try {
    const parentUser = db.findOne('users', u => u.uid === session.parentId);
    if (parentUser && parentUser.email) {
      sendTransactionalEmail(parentUser.email, "EduVista: Tutoring Session Completed Summary", "session_completed", {
        teacherName: session.teacherName
      });
    }
  } catch (err) {
    console.error("Failed to send session ended email:", err);
  }

  res.json({
    status: "Success",
    mode: "escrow_24h_window",
    autoReleaseAt,
    message: "Session completed. Escrow locked for 24-hour review before auto-release."
  });
});

// POST Parent early approval of escrow release
app.post('/api/sessions/:id/approve-escrow', authenticateToken, requireRole(['Parent']), async (req, res) => {
  const session = db.findOne('sessions', s => s.id === req.params.id);
  if (!session) return res.status(404).json({ error: "Session not found." });
  if (session.parentId !== req.user.uid) return res.status(403).json({ error: "Access forbidden." });
  if (session.escrowReleased) return res.status(400).json({ error: "Escrow funds already released." });
  if (session.status === NO_SHOW_STATUS) return res.status(400).json({ error: "This lesson was recorded as a no-show and refunded to your wallet. There is no escrow to release." });
  if (session.status === 'Disputed') return res.status(400).json({ error: "Cannot release escrow while under active dispute." });

  const result = await releaseSessionEscrow(session, 'parent_manual_approval');
  res.json({ success: true, ...result, message: "Escrow released successfully to tutor wallet." });
});

// ==========================================
// RESCHEDULING & ATTENDANCE PROTOCOLS
// ==========================================

// POST Reschedule request (Parent or Teacher)
app.post('/api/sessions/:id/reschedule/request', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { proposedSlot, reason } = req.body;
  if (!proposedSlot || !proposedSlot.day || !proposedSlot.time) {
    return res.status(400).json({ error: "Proposed day and time are required." });
  }

  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  // Group seats keep the class's slot: moving one seat would silently
  // unseat it from the occurrence its price, capacity and cutoff are
  // governed by. The parent's remedy is to cancel the seat (refunded
  // in full) and book another class.
  if (session.groupClassId) {
    return res.status(400).json({ error: "A group lesson seat can't be rescheduled — cancel the seat for a full refund and book another class instead." });
  }

  // Structured proposals (the calendar picker's shape) are validated
  // against the teacher's stored availability and rebuilt in canonical
  // form before they are stored — a real dateString, a published time,
  // and a display label that always matches the date. Free-text
  // proposals from cached old bundles carry no dateString and keep the
  // legacy behaviour below, unchanged.
  let slotToStore = proposedSlot;
  if (typeof proposedSlot.dateString === 'string' && proposedSlot.dateString.trim()) {
    const teacherRecord = db.findOne('teachers', t => t.uid === session.teacherId || t.id === session.teacherId);
    const verdict = validateProposedSlot(teacherRecord, proposedSlot, {
      timezone: session.timezone || teacherRecord?.timezone || 'Africa/Lagos'
    });
    if (verdict.error) return res.status(400).json({ error: verdict.error });
    slotToStore = verdict.slot;
  }

  const isParent = session.parentId === req.user.uid;
  const isTeacher = session.teacherId === req.user.uid;
  if (!isParent && !isTeacher && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access denied. You are not a participant in this session." });
  }

  if (session.status === 'Completed' || session.status === 'Refunded' || session.status === 'Cancelled' || session.status === NO_SHOW_STATUS) {
    return res.status(400).json({ error: `Cannot reschedule a ${session.status.toLowerCase()} session.` });
  }

  // One open proposal at a time: a second request would silently
  // replace the proposal the other side is still deciding on. The
  // proposer must withdraw the open one first (reschedule/cancel).
  if (session.rescheduleRequest && session.rescheduleRequest.status === 'Pending_Approval') {
    return res.status(400).json({ error: "A reschedule proposal is already waiting for a response. Withdraw it before proposing another time." });
  }

  const requesterRole = isParent ? 'Parent' : (isTeacher ? 'Teacher' : 'Admin');
  const recipientUid = isParent ? session.teacherId : session.parentId;
  const requesterUser = db.findOne('users', u => u.uid === req.user.uid);
  const requesterName = requesterUser?.displayName || (isParent ? 'Parent' : 'Teacher');

  const rescheduleRequest = {
    id: `resched_${Date.now()}`,
    proposedBy: req.user.uid,
    requesterRole,
    requesterName,
    originalSlot: session.slot,
    // The status the session carried before this proposal, so a
    // withdrawal can restore it exactly (a proposal made while the
    // booking was still 'Pending Confirmation' must not confirm the
    // booking by being withdrawn).
    previousStatus: session.status,
    proposedSlot: slotToStore,
    reason: reason ? sanitizeText(reason) : 'Schedule adjustment requested',
    status: 'Pending_Approval',
    createdAt: new Date().toISOString()
  };

  await db.update('sessions', session.id, {
    rescheduleRequest,
    status: 'Reschedule_Pending'
  });

  // Notify recipient
  await createNotification(
    recipientUid,
    'reschedule_requested',
    'Session Reschedule Requested',
    `${requesterName} requested to reschedule session on ${session.slot?.day || 'scheduled date'} to ${slotToStore.day} at ${slotToStore.time}. Please review in your dashboard.`
  );

  res.json({
    success: true,
    message: "Reschedule request submitted successfully.",
    rescheduleRequest
  });
});

// POST Reschedule response (Accept or Decline)
app.post('/api/sessions/:id/reschedule/respond', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { action, responseNotes } = req.body; // action: 'Accept' | 'Decline'
  if (!action || !['Accept', 'Decline'].includes(action)) {
    return res.status(400).json({ error: "Action must be 'Accept' or 'Decline'." });
  }

  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (!session.rescheduleRequest || session.rescheduleRequest.status !== 'Pending_Approval') {
    return res.status(400).json({ error: "No pending reschedule request for this session." });
  }

  const isParent = session.parentId === req.user.uid;
  const isTeacher = session.teacherId === req.user.uid;
  if (!isParent && !isTeacher && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access denied." });
  }

  // Must not be the person who proposed the reschedule
  if (session.rescheduleRequest.proposedBy === req.user.uid && req.user.role !== 'Admin') {
    return res.status(400).json({ error: "You cannot respond to your own reschedule request." });
  }

  const history = session.rescheduleHistory || [];
  const responder = db.findOne('users', u => u.uid === req.user.uid);
  const responderName = responder?.displayName || 'Counterparty';

  if (action === 'Accept') {
    const updatedSlot = session.rescheduleRequest.proposedSlot;
    const resolvedRequest = {
      ...session.rescheduleRequest,
      status: 'Accepted',
      resolvedAt: new Date().toISOString(),
      resolvedBy: req.user.uid,
      notes: responseNotes ? sanitizeText(responseNotes) : ''
    };

    history.push(resolvedRequest);

    await db.update('sessions', session.id, {
      slot: updatedSlot,
      status: 'Scheduled',
      rescheduleRequest: resolvedRequest,
      rescheduleHistory: history
    });

    await createNotification(
      session.rescheduleRequest.proposedBy,
      'reschedule_accepted',
      'Reschedule Request Accepted',
      `Your request to reschedule the session to ${updatedSlot.day} at ${updatedSlot.time} was accepted by ${responderName}.`
    );

    return res.json({
      success: true,
      message: "Reschedule request accepted. Session slot updated.",
      slot: updatedSlot
    });
  } else {
    const resolvedRequest = {
      ...session.rescheduleRequest,
      status: 'Declined',
      resolvedAt: new Date().toISOString(),
      resolvedBy: req.user.uid,
      notes: responseNotes ? sanitizeText(responseNotes) : 'Reschedule proposal declined.'
    };

    history.push(resolvedRequest);

    await db.update('sessions', session.id, {
      status: 'Scheduled',
      rescheduleRequest: resolvedRequest,
      rescheduleHistory: history
    });

    await createNotification(
      session.rescheduleRequest.proposedBy,
      'reschedule_declined',
      'Reschedule Request Declined',
      `Your request to reschedule the session on ${session.slot?.day || 'scheduled date'} was declined by ${responderName}. The original time slot remains active.`
    );

    return res.json({
      success: true,
      message: "Reschedule request declined. Original session slot preserved.",
      slot: session.slot
    });
  }
});

// POST Withdraw a pending reschedule request (the proposer only — the
// other participant's remedy is Decline). Until this endpoint existed
// a proposer was locked into their proposal: the dashboards could show
// it pending but offered no way back (Emmanuel, 4 Dec 2026).
app.post('/api/sessions/:id/reschedule/cancel', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (!session.rescheduleRequest || session.rescheduleRequest.status !== 'Pending_Approval') {
    return res.status(400).json({ error: "No pending reschedule request for this session." });
  }

  if (session.rescheduleRequest.proposedBy !== req.user.uid && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Only the person who proposed this reschedule can withdraw it." });
  }

  const history = session.rescheduleHistory || [];
  const withdrawer = db.findOne('users', u => u.uid === req.user.uid);
  const withdrawerName = withdrawer?.displayName || 'The other party';

  const resolvedRequest = {
    ...session.rescheduleRequest,
    status: 'Cancelled',
    resolvedAt: new Date().toISOString(),
    resolvedBy: req.user.uid,
    notes: 'Proposal withdrawn by its proposer.'
  };
  history.push(resolvedRequest);

  // Restore the status the session carried before the proposal —
  // recorded on the request itself at creation; legacy proposals
  // without it fall back to 'Scheduled', the state the respond paths
  // also restore.
  const restoredStatus = session.rescheduleRequest.previousStatus || 'Scheduled';

  await db.update('sessions', session.id, {
    status: restoredStatus,
    rescheduleRequest: resolvedRequest,
    rescheduleHistory: history
  });

  // Notify the participant who was waiting to respond.
  const recipientUid = session.rescheduleRequest.proposedBy === session.parentId
    ? session.teacherId
    : session.parentId;
  await createNotification(
    recipientUid,
    'reschedule_cancelled',
    'Reschedule Proposal Withdrawn',
    `${withdrawerName} withdrew the proposal to move the session on ${session.slot?.day || 'scheduled date'}. The original time slot remains active.`
  );

  res.json({
    success: true,
    message: "Reschedule proposal withdrawn. Original session slot preserved.",
    slot: session.slot
  });
});

// POST Parent reports a TEACHER no-show (Teacher No-Show Flow,
// Emmanuel, 4 Dec 2026). Distinct from the legacy /no-show/report
// below: that endpoint opens a dispute ticket for either party's
// attendance complaint and moves no money. This one is the parent's
// remedy when the teacher never arrived — past the lesson's start +
// 20-minute grace with no clock-in by either method, the report closes
// the session as 'No Show', refunds the escrow hold to the parent's
// wallet IN FULL automatically, and records a strike on the teacher
// (executeTeacherNoShow above; eligibility in server/lib/noShow.js).
app.post('/api/sessions/:id/no-show/report-teacher', authenticateToken, requireRole(['Parent']), async (req, res) => {
  const { id } = req.params;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  if (session.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the parent on this booking." });
  }

  // Idempotent: a repeat report returns the recorded outcome. The
  // refund wording is rendered ONLY from this stored record — i.e.
  // after the refund actually executed — never promised up front.
  if (session.status === NO_SHOW_STATUS && session.noShow) {
    return res.json({
      success: true,
      alreadyReported: true,
      refunded: true,
      amountRefunded: session.noShow.amountRefunded,
      message: `The full ₦${(session.noShow.amountRefunded / 100).toLocaleString()} held for this lesson has been returned to your wallet.`,
      session
    });
  }

  const verdict = teacherNoShowEligibility(session);
  if (!verdict.eligible) {
    return res.status(400).json({ error: verdict.error, code: verdict.code });
  }

  const result = await executeTeacherNoShow(session, { reporterUid: req.user.uid });
  if (!result.refunded) {
    // Lost a race (a clock-in or a duplicate report landed first):
    // answer from the fresh state, never with a false success.
    if (result.alreadyReported && result.noShow) {
      return res.json({
        success: true,
        alreadyReported: true,
        refunded: true,
        amountRefunded: result.noShow.amountRefunded,
        message: `The full ₦${(result.noShow.amountRefunded / 100).toLocaleString()} held for this lesson has been returned to your wallet.`,
        session: result.session
      });
    }
    const freshVerdict = result.verdict || teacherNoShowEligibility(result.session);
    return res.status(400).json({ error: freshVerdict.error || 'This lesson cannot be reported as a no-show.', code: freshVerdict.code });
  }

  const { noShow } = result;
  const formattedRefund = `₦${(noShow.amountRefunded / 100).toLocaleString()}`;

  // Teacher: in-app + email — the established session-event pattern.
  await createNotification(
    session.teacherId,
    'teacher_no_show_recorded',
    'No-Show Recorded — Lesson Refunded',
    `You did not arrive for ${session.studentName || 'your student'}'s ${session.subject || 'lesson'} (${session.slot?.day || 'scheduled day'} at ${session.slot?.time || 'scheduled time'}). The parent reported a no-show and the full ${formattedRefund} held for the lesson has been returned to their wallet. This is no-show ${noShow.strikeNumber} on your record${noShow.teacherBookingsPaused ? ' — new bookings on your account are now paused pending review' : ''}.`
  );
  try {
    const teacherUser = db.findOne('users', u => u.uid === session.teacherId);
    if (teacherUser && teacherUser.email) {
      sendTransactionalEmail(teacherUser.email, "EduVista: No-Show Recorded", "teacher_no_show", {
        teacherName: session.teacherName,
        studentName: session.studentName,
        subject: session.subject,
        slot: session.slot,
        formattedRefund,
        strikeNumber: noShow.strikeNumber,
        bookingsPaused: noShow.teacherBookingsPaused
      });
    }
  } catch (err) {
    console.error("Failed to send teacher no-show email:", err);
  }

  // Parent: in-app confirmation of the refund that just executed.
  await createNotification(
    session.parentId,
    'no_show_refund_issued',
    'No-Show Refunded to Your Wallet',
    `Your tutor did not arrive for ${session.studentName || 'your child'}'s ${session.subject || 'lesson'}. The full ${formattedRefund} held for this lesson has been returned to your wallet.`
  );

  // Admins: an immediate alert; the landing's no-show lists (admin
  // stats `noShows`) carry the running detail.
  const admins = db.find('users', u => u.role === 'Admin');
  for (const admin of admins) {
    await createNotification(
      admin.uid,
      'teacher_no_show_recorded',
      'Teacher No-Show — Auto-Refunded',
      `${session.teacherName || 'A tutor'} did not arrive for a ${session.subject || 'lesson'} (${session.slot?.day || 'scheduled day'} at ${session.slot?.time || 'scheduled time'}). ${formattedRefund} was refunded to the parent in full. Strike ${noShow.strikeNumber} recorded${noShow.teacherBookingsPaused ? '; bookings now paused' : ''}.`
    );
  }

  res.json({
    success: true,
    refunded: true,
    amountRefunded: noShow.amountRefunded,
    strikeNumber: noShow.strikeNumber,
    teacherBookingsPaused: noShow.teacherBookingsPaused,
    message: `The full ${formattedRefund} held for this lesson has been returned to your wallet.`,
    session: result.session
  });
});

// POST Report No-Show / Attendance Failure
app.post('/api/sessions/:id/no-show/report', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { reason, minutesWaited } = req.body;

  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });

  const isParent = session.parentId === req.user.uid;
  const isTeacher = session.teacherId === req.user.uid;
  if (!isParent && !isTeacher && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access denied." });
  }

  // A session already closed by the teacher-no-show flow is terminal:
  // this legacy ticket path must not overwrite its refunded state.
  if (session.status === NO_SHOW_STATUS) {
    return res.status(400).json({ error: "A no-show has already been recorded for this lesson and the amount held was refunded to the parent's wallet." });
  }

  const reporterRole = isParent ? 'Parent' : (isTeacher ? 'Teacher' : 'Admin');
  const reporterUser = db.findOne('users', u => u.uid === req.user.uid);
  const reporterName = reporterUser?.displayName || reporterRole;

  const reportedStatus = isParent ? 'Teacher_NoShow_Reported' : 'Student_NoShow_Reported';

  const noShowRecord = {
    reportedBy: req.user.uid,
    reporterRole,
    reporterName,
    reportedStatus,
    reason: reason ? sanitizeText(reason) : `${reporterRole} reported counterpart did not arrive for scheduled class.`,
    minutesWaited: Number(minutesWaited) || 15,
    timestamp: new Date().toISOString()
  };

  // Update session and freeze escrow release
  await db.update('sessions', session.id, {
    status: reportedStatus,
    noShowRecord,
    escrowReleased: false,
    autoReleaseAt: null
  });

  // Freeze any corresponding transaction
  const transaction = db.findOne('transactions', t => t.sessionId === session.id);
  if (transaction) {
    await db.update('transactions', transaction.id, { payoutStatus: 'frozen' });
  }

  // Create an automated priority dispute ticket for admin investigation
  const ticketRef = `EDU-DISP-${Date.now().toString().slice(-6)}`;
  const dispute = await db.insert('disputes', {
    id: `disp_${crypto.randomUUID()}`,
    ticketRef,
    sessionId: session.id,
    category: isParent ? 'tutor_no_show' : 'student_no_show',
    parentId: session.parentId,
    parentName: session.parentName || 'Parent',
    teacherId: session.teacherId,
    teacherName: session.teacherName || 'Teacher',
    reason: `${reporterRole} Reported No-Show (${isParent ? 'Teacher' : 'Student'} absent)`,
    description: noShowRecord.reason,
    status: 'Submitted',
    priority: 'High',
    amount: session.cost || session.amount || 4000000,
    evidenceUrl: `Reported by ${reporterRole} after waiting ${noShowRecord.minutesWaited} mins`,
    timeline: [
      {
        timestamp: new Date().toISOString(),
        actor: reporterRole,
        event: `${reporterRole} Logged No-Show Report`,
        notes: noShowRecord.reason
      }
    ],
    internalNotes: `Automated SLA alert: No-show logged by ${reporterRole}. Requires immediate verification.`,
    parentUpdate: `Your report of a session no-show has been logged under reference ${ticketRef}. Our operations team will contact you within 2 hours.`,
    createdAt: new Date().toISOString()
  });

  // Notify Admin
  const admins = db.find('users', u => u.role === 'Admin');
  for (const admin of admins) {
    await createNotification(
      admin.uid,
      'no_show_reported',
      `SLA Alert: ${reportedStatus} (#${session.id})`,
      `${reporterName} logged a no-show for session #${session.id}. Escrow auto-release suspended. Dispute ticket: ${ticketRef}.`
    );
  }

  // Notify Counterpart
  const counterpartUid = isParent ? session.teacherId : session.parentId;
  await createNotification(
    counterpartUid,
    'no_show_logged',
    'Class No-Show Logged',
    `${reporterName} reported that you were not present for the scheduled class on ${session.slot?.day || 'scheduled date'}. Please contact support if this was in error.`
  );

  res.json({
    success: true,
    message: `No-show report filed successfully under reference ${ticketRef}. Support has been notified.`,
    ticketRef,
    dispute
  });
});

// ==========================================
// COMPREHENSIVE DISPUTE & RESOLUTION SYSTEM
// ==========================================

// POST Parent files a dispute claim
app.post('/api/disputes/create', authenticateToken, requireRole(['Parent']), async (req, res) => {
  const { sessionId, reason, details, category } = req.body;
  if (!sessionId || !reason) {
    return res.status(400).json({ error: "Session ID and dispute reason are required." });
  }

  const session = db.findOne('sessions', s => s.id === sessionId);
  if (!session) return res.status(404).json({ error: "Session not found." });
  if (session.parentId !== req.user.uid) return res.status(403).json({ error: "Access forbidden." });
  if (session.escrowReleased) return res.status(400).json({ error: "Escrow already released for this session. Contact admin support." });
  // Only a session still holding escrow can be disputed, and only once:
  // a second dispute on the same lesson (or one on an already-refunded
  // lesson) is a second refund waiting for an admin to approve it.
  if (['Cancelled', 'Rejected', 'Refunded', 'Expired', 'No Show'].includes(session.status)) {
    return res.status(400).json({ error: "This lesson is already closed and its payment settled, so it cannot be disputed. Contact admin support if you need help." });
  }
  const openDispute = db.findOne('disputes', d => d.sessionId === session.id && !String(d.status || '').startsWith('Resolved'));
  if (openDispute) {
    return res.status(409).json({ error: "A dispute is already open for this lesson.", disputeId: openDispute.id, ticketRef: openDispute.ticketRef });
  }

  const parentUser = db.findOne('users', u => u.uid === req.user.uid);
  const teacherUser = db.findOne('users', u => u.uid === session.teacherId);
  const teacherObj = db.findOne('teachers', t => t.uid === session.teacherId);

  // Freeze session auto-release
  await db.update('sessions', session.id, {
    status: 'Disputed',
    disputeStatus: 'Open - Under Investigation',
    disputeReason: sanitizeText(reason),
    disputeDetails: sanitizeText(details || ''),
    autoReleaseAt: null
  });

  const transaction = db.findOne('transactions', t => t.sessionId === sessionId);
  if (transaction) {
    await db.update('transactions', transaction.id, {
      status: "disputed",
      payoutStatus: "frozen"
    });
  }

  const ticketRef = `EDU-DISP-${Date.now().toString().slice(-6)}`;
  const dispute = await db.insert('disputes', {
    id: `disp_${Date.now()}`,
    ticketRef,
    sessionId: session.id,
    category: category || 'service_quality',
    parentId: req.user.uid,
    parentName: parentUser ? parentUser.displayName : 'Parent',
    teacherId: session.teacherId,
    teacherName: teacherObj ? teacherObj.name : (teacherUser ? teacherUser.displayName : session.teacherName || 'Tutor'),
    reason: sanitizeText(reason),
    description: sanitizeText(details || reason),
    status: 'Submitted',
    priority: 'Normal',
    amount: session.cost || session.amount || 4000000,
    clockLog: session.clockLog && session.clockLog.length > 0 ? `${session.clockLog.length} clock sync events logged` : 'Standard classroom telemetry',
    evidenceUrl: 'Classroom live recording snapshot and transcript',
    timeline: [
      {
        timestamp: new Date().toISOString(),
        actor: 'Parent',
        event: 'Dispute Lodged',
        notes: sanitizeText(details || reason)
      }
    ],
    internalNotes: '',
    parentUpdate: `Your dispute ticket ${ticketRef} has been received. Our operations team is reviewing the session telemetry.`,
    createdAt: new Date().toISOString()
  });

  // Notify admins
  const admins = db.find('users', u => u.role === 'Admin');
  for (const admin of admins) {
    await createNotification(
      admin.uid,
      'dispute',
      `New Dispute Filed [${ticketRef}]`,
      `Parent ${parentUser?.displayName || 'User'} opened ticket ${ticketRef} for session ${session.id}: "${reason}". Escrow is locked.`
    );
  }

  // Notify teacher
  await createNotification(
    session.teacherId,
    'dispute_opened',
    'Session Disputed by Parent',
    `A dispute [${ticketRef}] was filed for your session on ${session.slot?.day || 'scheduled date'}. Escrow payout is held pending review.`
  );

  // Send transactional emails
  try {
    if (teacherUser && teacherUser.email) {
      sendTransactionalEmail(teacherUser.email, "EduVista: Billing Dispute Opened", "dispute_created", {
        slot: session.slot,
        parentName: parentUser ? parentUser.displayName : 'Parent',
        reason
      });
    }
    if (parentUser && parentUser.email) {
      sendTransactionalEmail(parentUser.email, `EduVista: Dispute Ticket ${ticketRef} Registered`, "admin_notification", {
        displayName: parentUser.displayName || "Parent",
        message: `Your dispute ticket ${ticketRef} has been registered. Our education support team will review classroom telemetry and contact you within 24 hours.`
      });
    }
  } catch (emailErr) {
    console.error("Dispute email dispatch error:", emailErr);
  }

  res.json({ success: true, dispute, ticketRef, message: `Dispute ticket ${ticketRef} lodged. Escrow funds locked pending administrative review.` });
});

// GET user disputes (Parent or Teacher) - redact internalNotes
app.get('/api/disputes/my', authenticateToken, (req, res) => {
  const uid = req.user.uid;
  const list = db.find('disputes', d => d.parentId === uid || d.teacherId === uid || d.raisedBy === uid);
  // Redact internal notes for non-admins
  const safeList = list.map(d => {
    const { internalNotes, ...rest } = d;
    return rest;
  });
  safeList.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ success: true, disputes: safeList });
});

// GET all disputes (Admin)
app.get('/api/admin/disputes', authenticateToken, requireRole(['Admin']), (req, res) => {
  let list = db.find('disputes');
  if (!list || list.length === 0) {
    list = [];
  }
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(list);
});

// POST Admin update dispute status / notes / timeline
app.post('/api/admin/disputes/:id/update', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { id } = req.params;
  const { status, priority, internalNotes, parentUpdate, newTimelineEvent } = req.body;

  const dispute = db.findOne('disputes', d => d.id === id || d.ticketRef === id);
  if (!dispute) return res.status(404).json({ error: "Dispute not found." });

  // A resolved dispute is final (F-09): its settlement has already moved
  // money, so it must not be moved back to an open status — from there,
  // /api/disputes/resolve would pay out a second time. Notes, priority
  // and corrections between resolved labels remain editable.
  if (status && typeof dispute.status === 'string' && dispute.status.startsWith('Resolved') && !String(status).startsWith('Resolved')) {
    return res.status(409).json({ error: "This dispute is already resolved and cannot be reopened — its settlement has already been applied." });
  }

  const timeline = dispute.timeline || [];
  if (newTimelineEvent) {
    timeline.push({
      timestamp: new Date().toISOString(),
      actor: 'Admin',
      event: sanitizeText(newTimelineEvent.event || 'Status Updated'),
      notes: sanitizeText(newTimelineEvent.notes || '')
    });
  } else if (status && status !== dispute.status) {
    timeline.push({
      timestamp: new Date().toISOString(),
      actor: 'Admin',
      event: `Status changed to ${status}`,
      notes: parentUpdate ? sanitizeText(parentUpdate) : ''
    });
  }

  const updates = {
    status: status || dispute.status,
    priority: priority || dispute.priority || 'Normal',
    internalNotes: internalNotes !== undefined ? sanitizeText(internalNotes) : dispute.internalNotes,
    parentUpdate: parentUpdate !== undefined ? sanitizeText(parentUpdate) : dispute.parentUpdate,
    timeline,
    updatedAt: new Date().toISOString()
  };

  await db.update('disputes', dispute.id, updates);

  if (parentUpdate && dispute.parentId) {
    await createNotification(
      dispute.parentId,
      'dispute_update',
      `Update on Dispute [${dispute.ticketRef || dispute.id}]`,
      sanitizeText(parentUpdate)
    );
  }

  res.json({ success: true, dispute: { ...dispute, ...updates } });
});

// POST Resolve dispute (Admin) — the handler is registered below, wrapped
// in a per-dispute lock. Resolution moves money, so it must be idempotent
// (F-09): the already-resolved guard inside, plus serialisation per
// dispute, makes a retried or double-clicked resolve a safe no-op.
async function handleDisputeResolve(req, res) {
  const { disputeId, action, resolutionNotes } = req.body;
  if (!disputeId || !action) {
    return res.status(400).json({ error: "Dispute ID and action are required." });
  }
  // Money guard: every resolution action moves escrow money
  // (refund, release or split) — never on an instance that cannot
  // prove it sees the real store (5 Dec 2026).
  if (!guardMoneyOr503(res, 'dispute resolution')) return;

  const dispute = db.findOne('disputes', d => d.id === disputeId || d.ticketRef === disputeId);
  if (!dispute) {
    return res.status(404).json({ error: "Dispute not found." });
  }
  if (typeof dispute.status === 'string' && dispute.status.startsWith('Resolved')) {
    return res.status(409).json({
      error: "This dispute has already been resolved. No further action was taken.",
      alreadyResolved: true,
      status: dispute.status
    });
  }
  const session = db.findOne('sessions', s => s.id === dispute.sessionId);

  const isParentFavor = action === 'refund_parent' || action === 'Ruled in favor of Parent';
  const isTeacherFavor = action === 'pay_teacher' || action === 'release_teacher' || action === 'Ruled in favor of Teacher';
  const isSplit = action === 'split' || action === 'Split 50/50';

  const amount = dispute ? (dispute.amount || (session ? session.cost : 4000000)) : 4000000;
  let statusMsg = '';
  const safeNotes = resolutionNotes ? sanitizeText(resolutionNotes) : 'Administrative arbitration completed.';

  const timeline = dispute?.timeline || [];
  timeline.push({
    timestamp: new Date().toISOString(),
    actor: 'Admin',
    event: `Arbitration Decision: ${action}`,
    notes: safeNotes
  });

  if (isParentFavor) {
    if (dispute && dispute.parentId) {
      let parentWallet = db.findOne('wallets', w => w.uid === dispute.parentId || w.userUid === dispute.parentId);
      if (!parentWallet) {
        await db.insert('wallets', { uid: dispute.parentId, balance: amount, escrow: 0 });
      } else {
        await db.update('wallets', parentWallet.id, {
          balance: Number(parentWallet.balance || 0) + Number(amount),
          escrow: Math.max(0, Number(parentWallet.escrow || 0) - Number(amount)),
          updatedAt: new Date().toISOString()
        });
      }

      // Record transaction
      await db.insert('transactions', {
        id: `tx_ref_${Date.now()}`,
        userUid: dispute.parentId,
        sessionId: session ? session.id : dispute.sessionId,
        amount,
        type: "Refund",
        paymentTag: paymentTag('refund', { payerRef: dispute.teacherId, payeeRef: dispute.parentId, bookingRef: session ? session.id : dispute.sessionId }),
        status: "completed",
        date: new Date().toISOString(),
        description: `Full refund for disputed session #${dispute.sessionId}`
      });

      await createNotification(dispute.parentId, 'dispute_resolved', 'Dispute Resolved in Your Favor', `A 100% refund of ₦${(amount / 100).toLocaleString()} has been credited to your wallet balance.`);
      await createNotification(dispute.teacherId, 'dispute_resolved', 'Dispute Ruled in Favor of Parent', `Dispute for session was ruled in parent favor. Reason: ${safeNotes}.`);
    }

    if (dispute) {
      await db.update('disputes', dispute.id, {
        status: 'Resolved - Refunded to Parent',
        resolutionNotes: safeNotes,
        timeline,
        parentUpdate: `Dispute resolved in your favor. Full refund credited to your wallet balance. Reason: ${safeNotes}`,
        resolvedAt: new Date().toISOString(),
        resolvedBy: req.user.uid
      });
    }

    if (session) {
      await db.update('sessions', session.id, {
        status: 'Refunded',
        disputeStatus: 'Resolved - Refunded',
        escrowReleased: true
      });
    }

    statusMsg = `Dispute settled: 100% refund credited to parent wallet.`;

  } else if (isTeacherFavor) {
    if (session) {
      await releaseSessionEscrow(session, 'dispute_resolved_in_teacher_favor');
      await db.update('sessions', session.id, {
        status: 'Completed',
        disputeStatus: 'Resolved - Paid to Teacher',
        escrowReleased: true
      });
    } else if (dispute) {
      let teacherWallet = db.findOne('wallets', w => w.uid === dispute.teacherId || w.userUid === dispute.teacherId);
      const payout = Math.round(amount * 0.85);
      if (teacherWallet) {
        await db.update('wallets', teacherWallet.id, { balance: Number(teacherWallet.balance || 0) + payout });
      }
    }

    if (dispute) {
      await db.update('disputes', dispute.id, {
        status: 'Resolved - Paid to Teacher',
        resolutionNotes: safeNotes,
        timeline,
        parentUpdate: `Dispute reviewed and resolved. Teacher session delivery verified.`,
        resolvedAt: new Date().toISOString(),
        resolvedBy: req.user.uid
      });
      await createNotification(dispute.teacherId, 'dispute_resolved', 'Dispute Ruled in Your Favor', `Dispute dismissed. Escrow payout has been transferred to your wallet.`);
      await createNotification(dispute.parentId, 'dispute_resolved', 'Dispute Ruled in Favor of Tutor', `Dispute reviewed. Reason: ${safeNotes}.`);
    }

    statusMsg = `Dispute settled: Escrow payout released to teacher.`;

  } else if (isSplit) {
    const halfAmount = Math.round(amount / 2);
    const teacherPayout = Math.round(halfAmount * 0.85);

    if (dispute) {
      let parentWallet = db.findOne('wallets', w => w.uid === dispute.parentId || w.userUid === dispute.parentId);
      if (parentWallet) {
        await db.update('wallets', parentWallet.id, {
          balance: Number(parentWallet.balance || 0) + halfAmount,
          escrow: Math.max(0, Number(parentWallet.escrow || 0) - Number(amount))
        });
      }

      let teacherWallet = db.findOne('wallets', w => w.uid === dispute.teacherId || w.userUid === dispute.teacherId);
      if (teacherWallet) {
        await db.update('wallets', teacherWallet.id, {
          balance: Number(teacherWallet.balance || 0) + teacherPayout
        });
      }

      await db.update('disputes', dispute.id, {
        status: 'Resolved - Split 50/50',
        resolutionNotes: safeNotes,
        timeline,
        parentUpdate: `Dispute settled with 50/50 split. 50% refund returned to your wallet.`,
        resolvedAt: new Date().toISOString(),
        resolvedBy: req.user.uid
      });

      await createNotification(dispute.parentId, 'dispute_resolved', 'Dispute Settled (50/50 Split)', `A 50% refund of ₦${(halfAmount / 100).toLocaleString()} has been returned to your wallet.`);
      await createNotification(dispute.teacherId, 'dispute_resolved', 'Dispute Settled (50/50 Split)', `Dispute settled. 50% payout of ₦${(teacherPayout / 100).toLocaleString()} has been released to your wallet.`);
    }

    if (session) {
      await db.update('sessions', session.id, {
        status: 'Completed',
        disputeStatus: 'Resolved - Split 50/50',
        escrowReleased: true
      });
    }

    statusMsg = `Dispute settled with 50/50 split between parent and teacher.`;
  } else {
    return res.status(400).json({ error: "Invalid action type. Expected 'refund_parent', 'release_teacher', or 'split'." });
  }

  res.json({ success: true, message: statusMsg });
}

app.post('/api/disputes/resolve', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { disputeId } = req.body || {};
  if (!disputeId) return handleDisputeResolve(req, res); // 400 validation lives in the handler
  const peek = db.findOne('disputes', d => d.id === disputeId || d.ticketRef === disputeId);
  if (!peek) {
    return res.status(404).json({ error: "Dispute not found." });
  }
  // Serialise resolutions of the same dispute so a concurrent retry
  // observes the already-resolved guard instead of racing it.
  return withLock(`dispute-resolve:${peek.id}`, () => handleDisputeResolve(req, res));
});

// GET Active Escrow Holds (Admin)
app.get('/api/admin/escrow/active', authenticateToken, requireRole(['Admin']), (req, res) => {
  const activeHolds = db.find('sessions', s => 
    s.status === 'Completed' && 
    !s.escrowReleased &&
    s.status !== 'Disputed'
  );
  const now = Date.now();
  const enriched = activeHolds.map(s => {
    const autoReleaseTime = s.autoReleaseAt ? new Date(s.autoReleaseAt).getTime() : (now + 24 * 3600 * 1000);
    const msLeft = Math.max(0, autoReleaseTime - now);
    const hoursLeft = Math.floor(msLeft / (1000 * 60 * 60));
    const minsLeft = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
    return {
      ...s,
      timeLeftFormatted: `${hoursLeft}h ${minsLeft}m`,
      isReadyForRelease: msLeft === 0
    };
  });
  res.json(enriched);
});

// Best-effort email copy of the weekly digest (L4-5). Only attempted when a
// mail provider is actually configured; returns false otherwise so the
// sweep can count it. The in-app notification is the primary delivery —
// email failure or absence never affects the digest itself.
function sendDigestEmailCopy(parentId, digest, plainText) {
  if (!process.env.ZEPTOMAIL_API_KEY && !process.env.SMTP_PASS) return false;
  const parentUser = db.findOne('users', u => u.uid === parentId);
  if (!parentUser || !parentUser.email) return false;
  sendTransactionalEmail(parentUser.email, 'Your EduVistar Weekly Progress Digest', 'custom', {
    displayName: parentUser.displayName || 'Parent',
    message: plainText
  });
  return true;
}

// GET/POST Vercel Cron trigger for 24h escrow release — protected by CRON_SECRET
app.all('/api/cron/escrow-release', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  const provided = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '') || req.headers['x-cron-secret'];
  if (!secret || !provided || !timingSafeEqualStr(String(provided), String(secret))) {
    return res.status(401).json({ error: "Cron authorization required." });
  }
  try {
    const result = await runAutomatedEscrowReleaseCron();
    // Run record (gap audit A6): the operator's health line reads
    // this to prove the cron ran. Best-effort — a recording failure
    // must never change the escrow outcome.
    try {
      await recordEscrowCronRun(db, { source: 'cron', status: 'ok', releasedCount: result.releasedCount, checkedAt: result.checkedAt });
    } catch (recordErr) {
      console.error("Escrow cron run-record failed (escrow result unaffected):", recordErr);
    }
    // Weekly parent digest (L4-5): piggybacks on this daily cron — on
    // Mondays (UTC) it also generates the per-parent progress digests.
    // Fully isolated: a digest failure must never change the escrow
    // outcome above, so it runs after the sweep in its own try/catch and
    // only contributes a summary field to the response.
    let digest = { ran: false, reason: 'not_monday' };
    try {
      digest = await maybeRunWeeklyDigests({ db, sendEmail: sendDigestEmailCopy });
    } catch (digestErr) {
      console.error("Weekly digest sweep failed (escrow result unaffected):", digestErr);
      digest = { ran: false, error: 'digest_failed' };
    }
    // Teacher documentation reminders: piggybacks on this daily cron —
    // emails teachers whose vetting documentation is still incomplete,
    // listing exactly what they still have to provide. Self-limited to
    // one reminder per teacher per 7 days inside the sweep. Fully
    // isolated like the digest above.
    let docReminders = { ran: false };
    try {
      docReminders = await maybeRunDocReminders({ db });
    } catch (docErr) {
      console.error("Doc reminder sweep failed (escrow result unaffected):", docErr);
      docReminders = { ran: false, error: 'doc_reminders_failed' };
    }
    // Parent activation drip (Funnel E2): piggybacks on this daily cron —
    // registered parents who have never booked get up to three emails at
    // ~day 2 / 5 / 10 after registration, stopping the moment they book.
    // Self-limiting via per-parent touch stamps on the user record.
    // Fully isolated like the sweeps above.
    let parentActivation = { ran: false };
    try {
      parentActivation = await maybeRunParentActivation({ db });
    } catch (activationErr) {
      console.error("Parent activation sweep failed (escrow result unaffected):", activationErr);
      parentActivation = { ran: false, error: 'parent_activation_failed' };
    }
    // Pending-booking expiry: bookings a teacher never responded to within
    // 24h are refunded in full and their slots freed. Fully isolated like
    // the sweeps above — a failure here never changes the escrow outcome.
    let bookingExpiry = { expiredCount: 0 };
    try {
      bookingExpiry = await runPendingBookingExpiryCron();
    } catch (expiryErr) {
      console.error("Booking expiry sweep failed (escrow result unaffected):", expiryErr);
      bookingExpiry = { expiredCount: 0, error: 'booking_expiry_failed' };
    }
    // Group-lesson cutoff settlement (8 Dec 2026): occurrences whose
    // 24h-before-start confirmation cutoff has passed are confirmed
    // (minimum met) or cancelled with every seat refunded in full.
    // Lazy settlement on the group routes is the primary path; this
    // daily pass is the backstop for classes nobody touched. Fully
    // isolated like the sweeps above.
    let groupClassCutoff = { settledCount: 0 };
    try {
      groupClassCutoff = await runGroupClassCutoffSweep();
    } catch (groupErr) {
      console.error("Group class cutoff sweep failed (escrow result unaffected):", groupErr);
      groupClassCutoff = { settledCount: 0, error: 'group_class_cutoff_failed' };
    }
    // Commission sweep — MANUAL ONLY (Emmanuel's directive, 5 Dec
    // 2026, superseding the 2 Dec daily auto-sweep design): platform
    // commission is RETAINED on the platform until the admin releases
    // it from the Money view ("Release commission to bank" →
    // POST /api/admin/commission/release, which runs the same
    // commissionSweep machinery on demand with its full safety
    // contract). The daily cron therefore no longer moves commission
    // automatically; the machinery stays in server/lib/
    // commissionSweep.js, exercised by the manual endpoint.
    const commissionSweep = { ran: false, reason: 'manual_release_only' };
    // WhatsApp lesson reminders (Phase 1): day-before reminders for
    // tomorrow's confirmed lessons, to parent and teacher. Env-gated
    // dark — with WhatsApp notifications unconfigured this is a clean
    // no-op. Fully isolated like the sweeps above.
    let lessonReminders = { ran: false };
    try {
      lessonReminders = await maybeRunLessonReminders({ db });
    } catch (reminderErr) {
      console.error("Lesson reminder sweep failed (escrow result unaffected):", reminderErr);
      lessonReminders = { ran: false, error: 'lesson_reminders_failed' };
    }
    // Review nudge (Phase 3): one gentle email per completed lesson
    // whose parent never left a review. Exactly-once via the session's
    // reviewNudgeSentAt stamp plus a fresh reviewed-set check on every
    // run. Email only — WhatsApp stays dark for review nudges. Fully
    // isolated like the sweeps above.
    let reviewNudge = { ran: false };
    try {
      reviewNudge = await maybeRunReviewNudge({ db });
    } catch (nudgeErr) {
      console.error("Review nudge sweep failed (escrow result unaffected):", nudgeErr);
      reviewNudge = { ran: false, error: 'review_nudge_failed' };
    }
    // Class-link nudge (Option 1, 6 Dec 2026): one in-app notification
    // to a teacher whose confirmed lesson starts within ~1 hour and
    // whose BOOKING still has no usable class link. Exactly-once via
    // the session's classLinkNudgeSentAt stamp plus the deduped
    // notification store. This daily pass is only the backstop — the
    // standalone runner's 5-minute interval (below) is what lands the
    // nudge ~1 hour before in practice. Fully isolated like the
    // sweeps above.
    let classLinkNudge = { ran: false };
    try {
      classLinkNudge = await maybeRunClassLinkNudgeSweep({ db });
    } catch (nudgeErr) {
      console.error("Class-link nudge sweep failed (escrow result unaffected):", nudgeErr);
      classLinkNudge = { ran: false, error: 'class_link_nudge_failed' };
    }
    // Auto top-up reconcile sweep (5 Dec 2026): piggybacks on this
    // daily cron — credits wallet top-ups whose Paystack webhook
    // never landed and whose browser never returned. The in-process
    // interval (standalone runner) sweeps far more often; this daily
    // pass is the Vercel backstop. Fully isolated like the sweeps
    // above — a failure here never changes the escrow outcome.
    let topupSweep = { ran: false };
    try {
      const sweepSummary = await runTopupReconcileSweep();
      topupSweep = { ran: true, ...sweepSummary };
      try {
        await recordTopupSweepRun(db, { source: 'cron', status: sweepSummary.guardRefused ? 'refused' : 'ok', summary: sweepSummary });
      } catch (recordErr) {
        console.error("Top-up sweep run-record failed (sweep result unaffected):", recordErr);
      }
    } catch (sweepErr) {
      console.error("Top-up reconcile sweep failed (escrow result unaffected):", sweepErr);
      topupSweep = { ran: false, error: 'topup_sweep_failed' };
    }
    res.json({ success: true, releasedCount: result.releasedCount, checkedAt: result.checkedAt, digest, docReminders, parentActivation, bookingExpiry, groupClassCutoff, commissionSweep, lessonReminders, reviewNudge, classLinkNudge, topupSweep });
  } catch (err) {
    console.error("Escrow cron (Vercel) error:", err);
    // A failed run is recorded too (best-effort): "last run failed"
    // is exactly what the health line exists to surface.
    try {
      await recordEscrowCronRun(db, { source: 'cron', status: 'failed' });
    } catch { /* the 500 below is the answer; the record is a bonus */ }
    res.status(500).json({ error: "Escrow release failed." });
  }
});

// POST Manual Trigger of Teacher Documentation Reminders (Admin)
// Body may include { force: true } to bypass the per-teacher 7-day
// cooldown — it never bypasses the mail-configuration check.
app.post('/api/admin/doc-reminders/run', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const summary = await runDocReminders({ db, force: req.body?.force === true });
    res.json({ success: true, ...summary });
  } catch (err) {
    console.error("Doc reminders manual run error:", err);
    res.status(500).json({ error: "Failed to run documentation reminders." });
  }
});

// POST Years-of-experience backfill (Admin only) — the in-production twin
// of scripts/backfill-years-experience.js, for environments where the CLI
// cannot reach the database. Body { apply: true } writes; anything else
// (including an absent body) is a DRY-RUN: the plan is computed with the
// shared lib and returned for review, and nothing is written. Apply
// re-plans against the live records at call time, so a second apply is a
// no-op (every record it would have changed is already recorded).
app.post('/api/admin/years-backfill', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const apply = req.body?.apply === true;
    const teachers = db.find('teachers');
    const plan = planYearsExperienceBackfill(teachers);
    if (!apply) {
      return res.json({
        success: true,
        apply: false,
        scanned: teachers.length,
        changes: plan.changes,
        alreadyRecorded: plan.alreadyRecorded,
        skipped: plan.skipped,
      });
    }
    const applied = await executeYearsExperienceBackfill(plan, (id, updates) => db.update('teachers', id, updates));
    res.json({
      success: true,
      apply: true,
      scanned: teachers.length,
      updated: applied.length,
      alreadyRecorded: plan.alreadyRecorded.length,
      skipped: plan.skipped.length,
    });
  } catch (err) {
    console.error("Years backfill error:", err);
    res.status(500).json({ error: "Failed to run years-of-experience backfill." });
  }
});

// POST Intro-video URL entity backfill (Admin only) — the in-production
// twin of scripts/backfill-video-urls.js, for environments where the CLI
// cannot reach the database. Body { apply: true } writes; anything else
// (including an absent body) is a DRY-RUN: the plan is computed with the
// shared lib and returned for review, and nothing is written. Apply
// re-plans against the live records at call time, so a second apply is a
// no-op (every record it would have changed is already clean). Public
// payloads decode on read regardless — this backfill repairs the STORED
// values so admin/dossier views and future reads see the real URL too.
app.post('/api/admin/video-url-backfill', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const apply = req.body?.apply === true;
    const teachers = db.find('teachers');
    const plan = planVideoUrlBackfill(teachers);
    if (!apply) {
      return res.json({
        success: true,
        apply: false,
        scanned: teachers.length,
        changes: plan.changes,
        alreadyClean: plan.alreadyClean,
        skipped: plan.skipped,
      });
    }
    const applied = await executeVideoUrlBackfill(plan, (id, updates) => db.update('teachers', id, updates));
    res.json({
      success: true,
      apply: true,
      scanned: teachers.length,
      updated: applied.length,
      alreadyClean: plan.alreadyClean.length,
      skipped: plan.skipped.length,
    });
  } catch (err) {
    console.error("Video URL backfill error:", err);
    res.status(500).json({ error: "Failed to run intro-video URL backfill." });
  }
});

// POST Unfeature-all (Admin only) — the 5 Dec 2026 re-registration
// purge (VERIFICATION_PROCESS_SPEC.md §4), the in-production twin of
// scripts/unfeature-all-teachers.js. Body { apply: true } writes;
// anything else (including an absent body) is a DRY-RUN: the plan is
// computed with the shared lib (server/lib/unfeatureTeachers.js) and
// returned for review — the legacy-featured set with each teacher's
// session counts and wallet figures — and nothing is written. Apply
// re-plans against the live records at call time, flips ONLY
// `featured`/`unfeaturedAt` on each planned record, and is idempotent
// (a second apply plans zero changes). No record is ever deleted.
app.post('/api/admin/teachers/unfeature-all', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const apply = req.body?.apply === true;
    const teachers = db.find('teachers');
    const plan = planUnfeatureAll(teachers, {
      sessions: db.find('sessions'),
      wallets: db.find('wallets'),
    });
    if (!apply) {
      return res.json({
        success: true,
        apply: false,
        scanned: teachers.length,
        changes: plan.changes,
        alreadyUnfeatured: plan.alreadyUnfeatured,
        notFeaturedCount: plan.notFeatured.length,
      });
    }
    const applied = await executeUnfeatureAll(plan, (id, updates) => db.update('teachers', id, updates));
    res.json({
      success: true,
      apply: true,
      scanned: teachers.length,
      updated: applied.length,
      alreadyUnfeatured: plan.alreadyUnfeatured.length,
      notFeaturedCount: plan.notFeatured.length,
    });
  } catch (err) {
    console.error("Unfeature-all error:", err);
    res.status(500).json({ error: "Failed to run the unfeature-all operation." });
  }
});

// POST Relist-cohort (Admin only) — the 7 Dec 2026 gate override
// (Emmanuel: "Relist all 22 now"), the in-production twin of
// scripts/relist-cohort-teachers.js. Body { apply: true } writes;
// anything else (including an absent body) is a DRY-RUN: the plan is
// computed with the shared lib (server/lib/relistCohort.js) and
// returned for review — each of the 22 cohort teachers with their
// session counts, wallet figures and per-teacher data gaps (the
// working checklist for completing their applications by hand) — and
// nothing is written. Apply re-plans against the live records at call
// time and flips ONLY `relisted`/`relistedAt`/`featured`/`unfeaturedAt`
// on each planned record; it is idempotent (a second apply plans zero
// changes). Application data is never touched: completeness and grades
// stay derived, so a relisted teacher with an incomplete application
// holds no grade until they actually complete it. Cohort members whose
// record fails the approval/profile basics are reported as blocked,
// never written — re-running after the blocker clears picks them up.
app.post('/api/admin/teachers/relist-cohort', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const apply = req.body?.apply === true;
    const teachers = db.find('teachers');
    const plan = planRelistCohort(teachers, {
      sessions: db.find('sessions'),
      wallets: db.find('wallets'),
    });
    if (!apply) {
      return res.json({
        success: true,
        apply: false,
        scanned: teachers.length,
        cohortSize: plan.cohortSize,
        changes: plan.changes,
        alreadyRelisted: plan.alreadyRelisted,
        alreadyListed: plan.alreadyListed,
        blocked: plan.blocked,
        missing: plan.missing,
      });
    }
    const applied = await executeRelistCohort(plan, (id, updates) => db.update('teachers', id, updates));
    res.json({
      success: true,
      apply: true,
      scanned: teachers.length,
      cohortSize: plan.cohortSize,
      updated: applied.length,
      alreadyRelisted: plan.alreadyRelisted.length,
      alreadyListed: plan.alreadyListed.length,
      blocked: plan.blocked,
      missing: plan.missing,
    });
  } catch (err) {
    console.error("Relist-cohort error:", err);
    res.status(500).json({ error: "Failed to run the relist-cohort operation." });
  }
});

// POST Firestore → MongoDB migration (Admin) — Stage 2 of the database
// migration off Firestore. The logic lives in
// server/lib/firestoreToMongoMigration.js; this route is the thin shell.
//   - { apply: false } (or an absent flag) is a DRY-RUN: per-collection
//     source/target counts and content checksums, ZERO writes.
//   - { apply: true } copies every collection's raw stored documents
//     into MongoDB (upserts keyed by document id — re-runs converge,
//     never duplicate), then re-reads the target and verifies counts +
//     checksums before calling a collection migrated.
// Safety posture: the tool only runs while THIS instance's active
// backend is Firestore (the source of truth being copied); a collection
// whose load state is not 'ok' is REFUSED rather than copied blind (see
// the lib). Firestore itself is never written to — the copy is one-way
// and the source remains the rollback target.
app.post('/api/admin/migrate-firestore-to-mongo', authenticateToken, requireRole(['Admin']), async (req, res) => {
  let target = null;
  try {
    const apply = req.body?.apply === true;
    if (getActiveBackend() !== 'firestore') {
      return res.status(409).json({
        error: `Migration source must be the active Firestore backend — this instance is running on '${getActiveBackend()}'.`,
        activeBackend: getActiveBackend(),
      });
    }
    if (!process.env.MONGODB_URI) {
      return res.status(503).json({ error: "MONGODB_URI is not configured — the migration target is unavailable." });
    }
    try {
      target = await createMongoTarget(process.env.MONGODB_URI);
    } catch (connErr) {
      console.error("Firestore→Mongo migration: could not connect to the MongoDB target:", connErr);
      return res.status(503).json({ error: "Could not connect to the MongoDB target." });
    }
    const result = await runFirestoreToMongoMigration({ ...buildMigrationDeps({ apply }), target });
    res.json({
      success: result.success,
      apply: result.apply,
      startedAt: result.startedAt,
      finishedAt: result.finishedAt,
      refused: result.refused,
      failed: result.failed,
      sourceDocuments: result.sourceDocuments,
      collections: result.collections,
    });
  } catch (err) {
    console.error("Firestore→Mongo migration error:", err);
    res.status(500).json({ error: "Failed to run the Firestore → MongoDB migration." });
  } finally {
    if (target) {
      try { await target.close(); } catch { /* connection already closed */ }
    }
  }
});

// POST Manual Trigger of 24h Escrow Release Cron (Admin)
app.post('/api/admin/escrow/auto-release', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const result = await runAutomatedEscrowReleaseCron();
    // Same run record as the scheduled cron, marked as a manual run
    // so the health line never mistakes a hand trigger for the
    // schedule firing (gap audit A6). Best-effort, as there.
    try {
      await recordEscrowCronRun(db, { source: 'manual', status: 'ok', releasedCount: result.releasedCount, checkedAt: result.checkedAt });
    } catch (recordErr) {
      console.error("Escrow manual-run record failed (release result unaffected):", recordErr);
    }
    res.json({
      success: true,
      releasedCount: result.releasedCount,
      checkedAt: result.checkedAt,
      message: `Escrow cron executed: ${result.releasedCount} sessions auto-released.`
    });
  } catch (err) {
    console.error("Escrow auto-release error:", err);
    res.status(500).json({ error: "Failed to run escrow auto-release." });
  }
});

// --- CHAT MESSAGING & FILE ATTACHMENTS API ---

// POST File Upload Endpoint for Homework, Worksheets, PDFs, and Past Papers
app.post('/api/upload', authenticateToken, uploadRateLimiter, async (req, res) => {
  try {
    const { fileData, fileName, fileType } = req.body;
    if (!fileData || typeof fileData !== 'string') {
      return res.status(400).json({ error: "No file data provided." });
    }
    if ((fileName !== undefined && typeof fileName !== 'string') || (fileType !== undefined && typeof fileType !== 'string')) {
      return res.status(400).json({ error: "Invalid file metadata." });
    }
    const ALLOWED = {
      '.pdf': ['application/pdf'],
      '.jpg': ['image/jpeg'], '.jpeg': ['image/jpeg'], '.png': ['image/png'],
      '.webp': ['image/webp'], '.gif': ['image/gif'],
      '.mp4': ['video/mp4'], '.webm': ['video/webm'], '.mov': ['video/quicktime'],
      '.doc': ['application/msword'], '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      '.txt': ['text/plain']
    };
    const rawName = (fileName || 'document.pdf');
    const ext = ('.' + (rawName.split('.').pop() || '')).toLowerCase();
    if (!ALLOWED[ext]) {
      return res.status(400).json({ error: `File type ${ext || '(none)'} is not allowed. Allowed: PDF, JPG, PNG, WebP, GIF, MP4, WebM, MOV, DOC/DOCX, TXT. HTML/SVG and other executable types are blocked for safety.` });
    }
    if (fileType && !ALLOWED[ext].includes(fileType) && fileType !== 'application/octet-stream') {
      return res.status(400).json({ error: "File type does not match its extension." });
    }
    const base64Clean = String(fileData).replace(/^data:[^;]+;base64,/, '');
    // Reject oversize BEFORE decoding (base64 inflates ~4/3).
    if (base64Clean.length > Math.ceil(20 * 1024 * 1024 * 4 / 3) + 1024) {
      return res.status(400).json({ error: "File exceeds 20MB limit." });
    }
    const buffer = Buffer.from(base64Clean, 'base64');
    if (buffer.length === 0) {
      return res.status(400).json({ error: "File is empty." });
    }
    if (buffer.length > 20 * 1024 * 1024) {
      return res.status(400).json({ error: "File exceeds 20MB limit." });
    }
    // Magic bytes for EVERY accepted format (server/lib/security.js):
    // extension + declared MIME are client claims, the bytes must agree.
    if (!uploadMagicOk(ext, buffer)) {
      return res.status(400).json({ error: "File contents do not match its type. Upload rejected." });
    }
    const cleanBaseName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
    // Private by default (31 Dec 2026): every upload is owner-bound
    // unless it is explicitly public profile media. Purpose is a
    // request, not a decision: public-media is honoured only for
    // image/video from a Teacher/Admin account, and documents are
    // always private whatever the client claims. Homework, chat
    // attachments and Academy work therefore never become link-public
    // because a client omitted or chose a purpose.
    const isDocumentUpload = req.body.purpose === 'document'
      || ['.pdf', '.doc', '.docx', '.txt'].includes(ext);
    const isPublicMedia = !isDocumentUpload
      && req.body.purpose === 'public-media'
      && ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.webm', '.mov'].includes(ext)
      && (hasCapability(req.user, 'Teacher') || req.user.role === 'Admin');
    const uniqueSuffix = crypto.randomBytes(12).toString('hex');
    const safeName = isPublicMedia
      ? `pub-${Date.now()}-${uniqueSuffix}-${cleanBaseName}`
      : `${isDocumentUpload ? 'doc' : 'priv'}-${req.user.uid}-${Date.now()}-${uniqueSuffix}-${cleanBaseName}`;
    // Durable document storage: when Vercel Blob is configured
    // (BLOB_READ_WRITE_TOKEN set), identity documents are stored in the
    // private Blob store and the client persists the returned Blob URL on
    // the teacher record (govIdUrl / degreeUrl / cvUrl) — the same fields
    // that hold the local path today. The local uploads dir on Vercel is
    // per-instance /tmp and its files 404 once the instance recycles.
    // If the Blob write fails we fall back to the local write so an
    // upload is never lost outright; the failure is logged loudly.
    if (isBlobStorageEnabled()) {
      try {
        const blobUrl = await storeDocumentBlob(safeName, buffer, fileType || ALLOWED[ext][0]);
        return res.json({
          success: true,
          // Documents keep the private Blob URL on the vetting field
          // (served only through the guard by file name); every other
          // file is referenced by its guarded /uploads path.
          url: req.body.purpose === 'document' ? blobUrl : `/uploads/${safeName}`,
          fileName: fileName || safeName,
          fileType: fileType || ALLOWED[ext][0],
          fileSize: buffer.length
        });
      } catch (blobErr) {
        console.error("Blob storage upload failed; falling back to local uploads dir:", blobErr);
      }
    }
    const destinationPath = path.join(uploadsDir, safeName);
    fs.writeFileSync(destinationPath, buffer);
    res.json({
      success: true,
      url: `/uploads/${safeName}`,
      fileName: fileName || safeName,
      fileType: fileType || ALLOWED[ext][0],
      fileSize: buffer.length
    });
  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({ error: "Failed to process upload." });
  }
});

// --- Uploaded files serving ---
// Public profile media (pub- names, mentor intro media, and legacy
// files a public profile field references) stays readable so profile
// pages work. Everything else is private: vetting documents, homework,
// chat attachments and Academy work are served only to the owner, a
// session participant for chat attachments, or an Admin. Direct
// browser navigation uses a short-lived, file-bound access token
// (POST /api/uploads/access, or signed into message payloads); the
// 7-day session JWT is never accepted in a URL.
const DOCUMENT_REF_FIELDS = ['govIdUrl', 'govId', 'degreeUrl', 'degree', 'cvUrl'];
const PUBLIC_REF_FIELDS = ['avatar', 'photoURL', 'photo', 'videoUrl', 'introVideoUploadUrl', 'introVideoYoutubeUrl'];

function protectedUploadOwnerUid(fileName) {
  const owner = uploadOwnerUid(fileName);
  if (owner) return owner;
  const suffix = `/uploads/${fileName}`;
  const mentorCv = db.findOne('mentors', m => typeof m.cvUrl === 'string' && m.cvUrl.endsWith(suffix));
  if (mentorCv) return 'mentorcv';
  const teacher = db.findOne('teachers', t =>
    DOCUMENT_REF_FIELDS.some(f => typeof t[f] === 'string' && t[f].endsWith(suffix)) ||
    DOCUMENT_REF_FIELDS.some(f => isBlobUrl(t[f]) && blobFileNameFromUrl(t[f]) === fileName));
  return teacher ? (teacher.uid || teacher.id) : null;
}

// The private Blob URL a teacher/mentor record references for this
// file name, or null. Used only after uploadsGuard has authorised.
function teacherBlobDocumentUrl(fileName) {
  const mentor = db.findOne('mentors', m => isBlobUrl(m.cvUrl) && blobFileNameFromUrl(m.cvUrl) === fileName);
  if (mentor) return mentor.cvUrl;
  const teacher = db.findOne('teachers', t =>
    DOCUMENT_REF_FIELDS.some(f => isBlobUrl(t[f]) && blobFileNameFromUrl(t[f]) === fileName));
  if (!teacher) return null;
  const field = DOCUMENT_REF_FIELDS.find(f => isBlobUrl(teacher[f]) && blobFileNameFromUrl(teacher[f]) === fileName);
  return field ? teacher[field] : null;
}

function isPublicUpload(fileName) {
  if (isPublicUploadName(fileName)) return true;
  if (isPrivateUploadName(fileName)) return false;
  const suffix = `/uploads/${fileName}`;
  // Legacy names: a file referenced by a private surface (vetting
  // document, chat attachment, Academy work) is private; a file a
  // public profile references is public. Unreferenced legacy image
  // and video files keep serving as before so old profile links do
  // not break; unreferenced legacy documents fail closed. New
  // uploads always carry priv-/doc-/pub- names and never rely on this.
  if (protectedUploadOwnerUid(fileName)) return false;
  const inMessage = db.findOne('messages', m =>
    typeof m.attachment?.fileUrl === 'string' && m.attachment.fileUrl.split('?')[0].endsWith(suffix));
  if (inMessage) return false;
  const teacher = db.findOne('teachers', t =>
    PUBLIC_REF_FIELDS.some(f => typeof t[f] === 'string' && t[f].endsWith(suffix)));
  if (teacher) return true;
  const mentor = db.findOne('mentors', m =>
    (typeof m.photoUrl === 'string' && m.photoUrl.endsWith(suffix))
    || (typeof m.introVideoUrl === 'string' && m.introVideoUrl.endsWith(suffix)));
  if (mentor) return true;
  return /\.(png|jpe?g|webp|gif|mp4|webm|mov|m4v)$/i.test(fileName);
}

function isProtectedUpload(fileName) {
  return !isPublicUpload(fileName);
}

function canAccessUpload(user, fileName) {
  if (!user) return false;
  if (user.role === 'Admin') return true;
  const ownerUid = protectedUploadOwnerUid(fileName);
  if (ownerUid && String(ownerUid) === String(user.uid)) return true;
  // Chat attachment: the session participants may read it.
  const suffix = `/uploads/${fileName}`;
  const message = db.findOne('messages', m =>
    typeof m.attachment?.fileUrl === 'string' && m.attachment.fileUrl.split('?')[0].endsWith(suffix));
  if (message) {
    const session = db.findOne('sessions', x => x.id === message.sessionId);
    if (session && (session.teacherId === user.uid || session.parentId === user.uid)) return true;
  }
  return false;
}

// Sign a private /uploads URL for a caller already authorised to see
// it (message participants, admin queues). Public and external URLs
// pass through unchanged.
function signUploadUrl(url, uid) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return url;
  const fileName = url.slice('/uploads/'.length).split('?')[0];
  if (!fileName || fileName.includes('/') || isPublicUpload(fileName)) return url;
  return `/uploads/${fileName}?access=${mintFileAccessToken(fileName, uid, JWT_SECRET)}`;
}

function uploadsGuard(req, res, next) {
  let fileName = '';
  try { fileName = decodeURIComponent((req.path || '').replace(/^\/+/, '')); } catch { fileName = ''; }
  if (!fileName || fileName.includes('/')) {
    return res.status(404).json({ error: "File not found." });
  }
  if (isPublicUpload(fileName)) return next();
  // Short-lived file-bound token for direct browser navigation.
  if (req.query.access) {
    const grant = verifyFileAccessToken(String(req.query.access), fileName, JWT_SECRET);
    if (grant) return next();
    return res.status(403).json({ error: "This file link has expired. Please open it again from EduVistar." });
  }
  return authenticateToken(req, res, () => {
    if (canAccessUpload(req.user, fileName)) return next();
    return res.status(403).json({ error: "Access denied. This file is private." });
  });
}

// Mint a short-lived access link for a private file the caller may
// read. The session token stays in the Authorization header.
app.post('/api/uploads/access', authenticateToken, uploadRateLimiter, (req, res) => {
  const raw = cleanString(req.body?.fileName || req.body?.url, 500);
  const fileName = raw.split('/uploads/').pop().split('?')[0];
  if (!fileName || fileName.includes('/') || fileName.includes('..')) {
    return sendError(res, 400, 'File name is required.');
  }
  if (!isPublicUpload(fileName) && !canAccessUpload(req.user, fileName)) {
    return sendError(res, 403, 'Access denied. This file is private.');
  }
  res.json({ url: signUploadUrl(`/uploads/${fileName}`, req.user.uid), expiresInSeconds: 600 });
});

// Durable documents (Blob mode): when a vetting field references a
// private Blob URL and no local file exists, stream the bytes from Blob
// server-side. This runs AFTER uploadsGuard, so the request has already
// been authorised exactly like a local document (Admin or owning
// teacher); the Blob URL itself is never a serving path and the store
// stays private. Local files always win, so documents uploaded before
// Blob was enabled — and uploads that fell back to local after a Blob
// error — keep serving exactly as before.
async function blobDocumentFallback(req, res, next) {
  if (!isBlobStorageEnabled()) return next();
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let fileName = '';
  try { fileName = decodeURIComponent((req.path || '').replace(/^\/+/, '')); } catch { fileName = ''; }
  if (!fileName || fileName.includes('/')) return next();
  if (fs.existsSync(path.join(uploadsDir, fileName))) return next();
  const blobUrl = teacherBlobDocumentUrl(fileName);
  try {
    // Document: fetch by its referenced Blob URL. Public media: fetch
    // by pathname (safeName) — uploadsGuard above has already refused
    // protected documents to anyone but owner/Admin.
    const doc = await fetchDocumentBlob(blobUrl || fileName);
    if (!doc) return next();
    res.setHeader('Content-Type', doc.contentType);
    if (doc.size != null) res.setHeader('Content-Length', doc.size);
    // Mirror express.static's headers below: never let an uploaded file
    // execute/render as a page on our domain.
    if (!/\.(png|jpe?g|webp|gif|mp4|webm|mov|m4v)$/i.test(fileName)) res.setHeader('Content-Disposition', 'attachment');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'HEAD') return res.end();
    Readable.fromWeb(doc.stream).pipe(res);
  } catch (err) {
    console.error("Blob document fetch failed:", err);
    return next();
  }
}

app.use('/uploads', uploadsGuard, blobDocumentFallback, express.static(uploadsDir, {
  setHeaders: (res, filePath) => {
    // Never let an uploaded file execute/render as a page on our domain.
    if (!/\.(png|jpe?g|webp|gif)$/i.test(filePath)) res.setHeader('Content-Disposition', 'attachment');
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
}));

// Helper function to execute a bank transfer via Paystack Transfer APIs
// The Paystack balance payouts actually draw on (GET /balance on the
// rail): card top-ups settle into it on business days (T+1) — a
// SEPARATE event from lesson escrow being released into a teacher's
// wallet on this platform. On 5 Dec 2026 the first real payout
// approval (₦178.50) was refused by the rail ("Your balance is not
// enough to fulfil this request") because the day's top-up had not
// settled yet; the admin console showed no way to see that coming.
// Returns the NGN available balance in minor units, or null when no
// live key is configured or the rail cannot be read — never a
// fabricated figure.
async function fetchPaystackAvailableBalanceMinor() {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  const looksTest = !secretKey || secretKey.startsWith('pk_') || secretKey.includes('mock') || secretKey.startsWith('sk_test');
  if (looksTest) return null;
  try {
    const res = await fetch('https://api.paystack.co/balance', {
      headers: { Authorization: `Bearer ${secretKey}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.status || !Array.isArray(data.data)) return null;
    const ngn = data.data.find((b) => b && b.currency === 'NGN') || data.data[0];
    const balance = Number(ngn?.balance);
    return Number.isFinite(balance) ? balance : null;
  } catch {
    return null;
  }
}

// GET Paystack available balance (Admin): the disbursable amount,
// shown beside the payout queue so an approval is never attempted
// blind against an unsettled rail balance.
app.get('/api/admin/paystack-balance', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const availableBalanceMinor = await fetchPaystackAvailableBalanceMinor();
  res.json({ availableBalanceMinor });
});

async function executePaystackTransfer(amountMinor, recipient, { reference = newEvReference('teacher_payout') } = {}) {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  const looksTest = !secretKey || secretKey.startsWith('pk_') || secretKey.includes('mock') || secretKey.startsWith('sk_test');
  if (looksTest) {
    if (!insecureSandboxAllowed()) {
      console.error('[PAYSTACK TRANSFER] BLOCKED: a test/mock Paystack key is configured in production. Payout NOT simulated as success.');
      return { status: 'failed', error: 'Paystack live key is not configured. Payout cannot be processed.' };
    }
    console.log(`[PAYSTACK TRANSFER] Sandbox simulation: transfer of ${amountMinor} minor to ${logRef(recipient.accountNumber || recipient.name)}`);
    return { status: 'success', reference, sandbox: true };
  }

  try {
    const recipientResponse = await fetch('https://api.paystack.co/transferrecipient', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${secretKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        type: 'nuban',
        name: recipient.name,
        account_number: recipient.accountNumber,
        bank_code: recipient.bankCode,
        currency: 'NGN'
      })
    });

    const recipientData = await recipientResponse.json();
    if (!recipientResponse.ok || !recipientData.status) {
      throw new Error(recipientData.message || 'Failed to create transfer recipient on Paystack');
    }

    const recipientCode = recipientData.data.recipient_code;

    const transferResponse = await fetch('https://api.paystack.co/transfer', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${secretKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        source: 'balance',
        amount: Math.round(amountMinor),
        recipient: recipientCode,
        // Payment tagging (11 Dec 2026): EV-PAYOUT merchant reference
        // + product/entity reason, so the transfer is attributable to
        // EduVistar/Morichcare from Paystack's own history alone.
        reference,
        reason: transferReason('teacher_payout')
      })
    });

    const transferData = await transferResponse.json();
    if (!transferResponse.ok || !transferData.status) {
      throw new Error(transferData.message || 'Failed to execute bank transfer on Paystack');
    }

    return {
      status: transferData.data.status,
      reference: transferData.data.reference || reference
    };
  } catch (err) {
    console.error("[PAYSTACK TRANSFER] API Error:", err.message);
    throw err;
  }
}

// --- TEACHER PAYOUT BANK ACCOUNT (Build 4) ---
// One verified account on file per teacher (server/lib/teacherBankAccount.js):
// collected at onboarding or here in the dashboard, name-verified live via
// Paystack resolution BEFORE saving, displayed masked, and used
// automatically by payout requests. Clients only ever see the masked view.

// (The GET handlers for this section live above GET /api/teachers/:uid —
// that public route would otherwise swallow /banks and /bank-account as
// a uid. The POSTs below have no such collision.)

// POST resolve an account name WITHOUT saving — the teacher confirms the
// name the bank returns before anything is stored.
app.post('/api/teachers/bank-account/resolve', authenticateToken, paymentRateLimiter, requireRole(['Teacher', 'Parent']), async (req, res) => {
  const client = createBankAccountClient(process.env);
  try {
    const details = await verifyAndBuildBankDetails(client, req.body || {});
    // Only the resolved name goes back — never the number that was sent.
    res.json({ accountName: details.accountName, bankName: details.bankName, simulated: Boolean(client.simulated) });
  } catch (err) {
    const failure = bankErrorResponse(err);
    return res.status(failure.status).json({ error: failure.error });
  }
});

// POST save (or replace) the signed-in teacher's payout account. The
// server RE-resolves the name here — a client-supplied name is never
// trusted — and a failed resolution saves nothing.
app.post('/api/teachers/bank-account', authenticateToken, paymentRateLimiter, requireRole(['Teacher']), async (req, res) => {
  const client = createBankAccountClient(process.env);
  let details;
  try {
    details = await verifyAndBuildBankDetails(client, req.body || {});
  } catch (err) {
    const failure = bankErrorResponse(err);
    return res.status(failure.status).json({ error: failure.error });
  }

  let teacher = db.findOne('teachers', t => t.uid === req.user.uid || t.id === req.user.uid);
  if (!teacher) {
    // Mirror the dashboard's stub creation for capability holders so a
    // teacher is never stranded by a missing record; anyone else gets
    // the honest 404.
    const user = db.findOne('users', u => u.uid === req.user.uid || u.id === req.user.uid);
    if (!user || !hasCapability(user, 'Teacher')) {
      return res.status(404).json({ error: "Teacher profile not found. Complete your teacher profile first, then add your bank account." });
    }
    teacher = await db.insert('teachers', {
      id: req.user.uid,
      uid: req.user.uid,
      name: user.displayName || 'Educator',
      username: user.username || '',
      location: 'Nigeria',
      rate: 400000,
      subjects: [],
      curricula: [],
      languages: ['English'],
      bio: '',
      avatar: user.avatar || '',
      status: 'onboarding',
      verified: false
    });
  }

  const updated = await db.update('teachers', teacher.id, { bankDetails: details });
  const view = bankAccountView(updated);
  res.json({ success: true, hasBankAccount: Boolean(view), bankAccount: view });
});

// --- PAYOUT ENDPOINTS ---

// POST Request Payout (Teacher & Admin)
app.post('/api/payout/request', authenticateToken, paymentRateLimiter, requireRole(['Teacher', 'Admin']), lockMiddleware((req) => `wallet:${req.user?.uid}`), async (req, res) => {
  // Money guard: a payout request deducts the wallet immediately —
  // never on an instance that cannot prove it sees the real store.
  if (!guardMoneyOr503(res, 'payout request')) return;
  const { amount } = req.body;
  let { payoutMethod, bankDetails } = req.body;
  // Integer minor units only, bounded — and the whole handler runs
  // under the per-wallet lock (route middleware), so concurrent
  // requests cannot both spend the same balance.
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000_00) {
    return res.status(400).json({ error: "Valid amount is required." });
  }

  // Teachers (Build 4): the payout destination is the Paystack-verified
  // account on file — never details typed into the request. Client-sent
  // bankDetails are ignored, and with no account on file the request is
  // refused BEFORE any wallet deduction. (Admins keep the historical
  // per-request details for their own commission withdrawals.)
  if (req.user.role === 'Teacher') {
    const teacher = db.findOne('teachers', t => t.uid === req.user.uid || t.id === req.user.uid);
    const stored = getStoredBankDetails(teacher);
    if (!stored) {
      return res.status(400).json({ error: "Add your bank account before requesting a payout. Open Earnings → Payout Bank Account, verify your account name, then request again — payouts can only go to your verified account on file." });
    }
    payoutMethod = 'Paystack Bank Account';
    bankDetails = payoutBankDetailsSnapshot(teacher);
  }

  const wallet = db.findOne('wallets', w => w.uid === req.user.uid);
  if (!wallet || wallet.balance < amount) {
    return res.status(400).json({ error: "Insufficient wallet balance." });
  }

  // Deduct from wallet balance to prevent double requests
  const newBal = Number(wallet.balance) - Number(amount);
  await db.update('wallets', wallet.id, { balance: newBal });

  const payoutReq = await db.insert('payout_requests', {
    teacherId: req.user.uid,
    paymentTag: paymentTag('teacher_payout', { payerRef: 'platform', payeeRef: req.user.uid }),
    amount: Number(amount),
    payoutMethod: payoutMethod || 'Wise Bank Direct',
    bankDetails: bankDetails || null,
    status: 'pending',
    requestedAt: new Date().toISOString()
  });

  // Notify admins: in-app for every Admin account, plus one email to
  // the notification inbox (morichcare@gmail.com) — a payout request
  // previously produced no email at all until approval/rejection.
  const admins = db.find('users', u => u.role === 'Admin');
  for (const admin of admins) {
    await createNotification(
      admin.uid,
      'system',
      'Payout Request',
      `${req.user.role === 'Admin' ? 'Admin' : 'Teacher'} ${req.user.displayName || req.user.uid} requested a payout of ₦${amount/100} via ${payoutMethod || 'Wise Bank Direct'}.`
    );
  }
  sendAdminNotificationEmail("EduVista: Payout Request",
    `${req.user.role === 'Admin' ? 'Admin' : 'Teacher'} ${req.user.displayName || req.user.uid} requested a payout of ₦${amount/100} via ${payoutMethod || 'Wise Bank Direct'}. It is pending approval in the admin dashboard.`);

  res.json({ success: true, payoutRequest: payoutReq, newBalance: newBal });
});

// GET Admin Wallet Balance
app.get('/api/admin/wallet', authenticateToken, requireRole(['Admin']), async (req, res) => {
  // Lookup-integrity guard (same discipline as the payment reconcile):
  // this endpoint find-or-INSERTS a wallet. Against a blind wallets
  // cache (failed load), the find would miss a wallet that really
  // exists and the insert would mint a duplicate/phantom one — so the
  // collection must be proven readable (one forced reload) before any
  // find-or-insert; while blind it refuses honestly with zero writes.
  const blind = await ensureCollectionsReadable(['wallets']);
  if (blind.length > 0) {
    return respondDataUnavailable(res, blind, 'The admin wallet');
  }
  let wallet = db.findOne('wallets', w => w.uid === req.user.uid);
  if (!wallet) {
    wallet = await db.insert('wallets', {
      uid: req.user.uid,
      balance: 0,
      escrow: 0
    });
  }
  res.json({
    walletBalance: wallet.balance,
    escrowBalance: wallet.escrow
  });
});

// GET Payout Requests (Admin)
app.get('/api/admin/payouts', authenticateToken, requireRole(['Admin']), async (req, res) => {
  // Freshness (5 Dec 2026): this list was a bare cache read with no
  // guard at all — a real payout request (wallet already deducted,
  // admins notified) stayed invisible here for 12+ minutes because
  // the answering instance had loaded payout_requests before the
  // request was written and nothing ever re-read the store. Force
  // the same targeted reload the dashboards use; a collection that
  // has never loaded on this instance refuses honestly (503) rather
  // than presenting a fabricated empty queue.
  const blind = await refreshDashboardCollections(['payout_requests', 'teachers', 'users']);
  if (blind.length > 0) {
    return respondDataUnavailable(res, blind, 'The payout queue');
  }
  const payouts = db.find('payout_requests');
  // Enhance with teacher / admin user info
  const enhanced = payouts.map(p => {
    const t = db.findOne('teachers', t => t.uid === p.teacherId) || {};
    const u = db.findOne('users', u => u.uid === p.teacherId) || {};
    return { ...p, teacherName: u.displayName || t.name || p.teacherId };
  });
  enhanced.sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt));
  res.json(enhanced);
});

// Refund a payout request's amount to the teacher's wallet — the one
// wallet write every payout failure path shares (transfer throw,
// returned failure object, re-check failure). The wallet was deducted
// when the request was made; a failure that does not refund strands
// the teacher's money in limbo (the 7 Dec 2026 incident).
async function refundPayoutToWallet(payoutReq) {
  const wallet = db.findOne('wallets', w => w.uid === payoutReq.teacherId);
  if (wallet) {
    await db.update('wallets', wallet.id, { balance: Number(wallet.balance) + Number(payoutReq.amount) });
  }
  return wallet;
}

// The "money is on its way" notifications (in-app + WhatsApp + email).
// Sent ONLY when a transfer is verified 'success' at Paystack — at
// approval time, or later when a re-check settles a processing payout.
// Never sent for processing or failed outcomes: a teacher must never
// be told money was sent when it was not (7 Dec 2026).
async function sendPayoutSentNotifications(payoutReq) {
  await createNotification(payoutReq.teacherId, 'payout_approved', 'Payout Approved', `Your payout of ₦${payoutReq.amount/100} has been processed and sent to your bank account.`);

  // WhatsApp to the teacher (Phase 1, env-gated, deduped per payout
  // request): the money has left for their bank — the message they
  // will actually see today.
  await notifyWhatsApp({
    event: 'payout_sent',
    dedupeKey: `payout_sent:${payoutReq.id}`,
    userId: payoutReq.teacherId,
    teacherId: payoutReq.teacherId,
    context: { formattedAmount: `₦${(payoutReq.amount / 100).toLocaleString('en-US')}` },
  });

  try {
    const teacherUser = db.findOne('users', u => u.uid === payoutReq.teacherId);
    if (teacherUser && teacherUser.email) {
      sendTransactionalEmail(teacherUser.email, "EduVista: Payout Request Approved", "payout_approved", {
        formattedAmount: `₦${payoutReq.amount/100}`
      });
    }
  } catch (err) {
    console.error("Failed to send payout approved email:", err);
  }
}

// POST Approve/Reject Payout (Admin)
app.post('/api/admin/payouts/:id/respond', authenticateToken, requireRole(['Admin']), lockMiddleware((req) => `payout-respond:${req.params.id}`), async (req, res) => {
  // Money guard: approval fires a real bank transfer and rejection
  // refunds the wallet — never on an instance that cannot prove it
  // sees the real store.
  if (!guardMoneyOr503(res, 'payout approval')) return;
  const { action } = req.body;
  const payoutReq = db.findOne('payout_requests', p => p.id === req.params.id);
  
  if (!payoutReq || payoutReq.status !== 'pending') {
    return res.status(400).json({ error: "Invalid or already processed payout request." });
  }

  if (action === 'approve') {
    // Destination (7 Dec 2026 fix): the request's own snapshot first;
    // if it is unusable — above all a missing bank code, the shape
    // that used to take the silent-skip branch — fall back to the
    // teacher's Paystack-verified account on file. If NEITHER yields a
    // complete destination, the approval REFUSES with a 400: the
    // request stays 'pending' (its amount stays deducted, exactly as
    // pending semantics already are) and the admin can reject to
    // refund. The old else branch marked such requests 'approved'
    // with NO transfer attempted — a payout announced as paid that
    // never existed. Never again.
    let bankDetails = payoutReq.bankDetails;
    if (!bankDetails || !bankDetails.accountNumber || !bankDetails.bankCode) {
      const teacher = db.findOne('teachers', t => t.uid === payoutReq.teacherId || t.id === payoutReq.teacherId);
      const resolved = payoutBankDetailsSnapshot(teacher);
      if (resolved) bankDetails = resolved;
    }
    if (!bankDetails || !bankDetails.accountNumber || !bankDetails.bankCode) {
      return res.status(400).json({ error: "This payout cannot be approved: no complete verified bank destination is available — the request carries no bank code and the teacher has no verified bank account on file. Nothing was sent and nothing was marked paid. The request stays pending (reject it to refund the teacher's wallet), or ask the teacher to add a verified bank account and then approve again." });
    }

    let transferResult;
    try {
      transferResult = await executePaystackTransfer(payoutReq.amount, {
        name: bankDetails.accountName || 'EduVista Partner',
        accountNumber: bankDetails.accountNumber,
        bankCode: bankDetails.bankCode,
        bankName: bankDetails.bankName
      }, { reference: newEvReference('teacher_payout') });
    } catch (transferErr) {
      console.error("[PAYOUT] Paystack Transfer failed:", transferErr.message);
      await refundPayoutToWallet(payoutReq);
      await db.update('payout_requests', payoutReq.id, {
        status: 'failed',
        errorDetails: transferErr.message,
        processedAt: new Date().toISOString()
      });
      return res.status(500).json({ error: `Transfer failed: ${transferErr.message}. Funds refunded to tutor wallet.` });
    }

    // Verify the RETURNED outcome before anything is called "paid"
    // (7 Dec 2026 fix — the incident): executePaystackTransfer can
    // RETURN a failure object without throwing (its production
    // test-key guard does exactly that), and a real Paystack
    // initiation can come back 'pending'/'otp'. The old code checked
    // neither: it recorded 'approved' — with transferReference
    // 'simulated' from an `|| 'simulated'` fallback — and announced
    // the money as sent while Paystack's own history showed no
    // transfer at all. Only a returned 'success' settles a payout.
    if (!transferResult || transferResult.status === 'failed') {
      const reason = (transferResult && transferResult.error) || 'Paystack transfer failed.';
      console.error("[PAYOUT] Paystack Transfer returned failure:", reason);
      await refundPayoutToWallet(payoutReq);
      await db.update('payout_requests', payoutReq.id, {
        status: 'failed',
        errorDetails: reason,
        processedAt: new Date().toISOString()
      });
      return res.status(500).json({ error: `Transfer failed: ${reason}. Funds refunded to tutor wallet.` });
    }

    if (transferResult.status === 'success') {
      await db.update('payout_requests', payoutReq.id, {
        status: 'approved',
        processedAt: new Date().toISOString(),
        transferReference: transferResult.reference || null,
        transferStatus: 'success'
      });
      await sendPayoutSentNotifications(payoutReq);
      return res.json({ success: true, status: 'approved', transferStatus: 'success', transferReference: transferResult.reference || null });
    }

    // Non-final Paystack state ('pending', 'otp', …): the transfer
    // was accepted but the money is NOT proven sent. Record it as
    // 'processing' with the real reference/status, send NO success
    // notifications, and let the admin re-check action
    // (POST /api/admin/payouts/:id/recheck) settle it against
    // Paystack's final state.
    await db.update('payout_requests', payoutReq.id, {
      status: 'processing',
      processedAt: new Date().toISOString(),
      transferReference: transferResult.reference || null,
      transferStatus: transferResult.status
    });
    return res.json({
      success: true,
      status: 'processing',
      transferStatus: transferResult.status,
      transferReference: transferResult.reference || null,
      message: `Paystack accepted the transfer but has not confirmed it (status: ${transferResult.status}). The payout is marked PROCESSING — not paid. Re-check it from the payout queue to settle the final state.`
    });
  } else if (action === 'reject') {
    await db.update('payout_requests', payoutReq.id, { status: 'rejected', processedAt: new Date().toISOString() });
    
    // Refund to wallet
    const wallet = db.findOne('wallets', w => w.uid === payoutReq.teacherId);
    if (wallet) {
      await db.update('wallets', wallet.id, { balance: wallet.balance + payoutReq.amount });
    }
    await createNotification(payoutReq.teacherId, 'payout_rejected', 'Payout Rejected', `Your payout of ₦${payoutReq.amount/100} was rejected and refunded to your wallet.`);

    try {
      const teacherUser = db.findOne('users', u => u.uid === payoutReq.teacherId);
      if (teacherUser && teacherUser.email) {
        sendTransactionalEmail(teacherUser.email, "EduVista: Payout Request Declined", "payout_rejected", {
          formattedAmount: `₦${payoutReq.amount/100}`,
          reason: "Administrative verification check required."
        });
      }
    } catch (err) {
      console.error("Failed to send payout rejected email:", err);
    }
  } else {
    return res.status(400).json({ error: "Action must be approve or reject." });
  }

  // Only the reject branch reaches this line — every approve outcome
  // returns from inside its branch with the verified transfer state.
  res.json({ success: true, status: 'rejected' });
});

// POST Re-check a PROCESSING payout against Paystack (Admin) — the
// settle action for a payout whose transfer came back non-final
// ('pending'/'otp') at approval time. Re-queries the transfer by
// reference: 'success' settles the record to 'approved' and sends the
// payout notifications (the only other path allowed to announce money
// sent); 'failed'/'abandoned'/'reversed' — or no transfer found under
// the reference — refunds the wallet and marks 'failed'; still
// non-final leaves it 'processing' with the freshest status stored. A
// verification error writes NOTHING (an unproven state never moves
// money in either direction).
app.post('/api/admin/payouts/:id/recheck', authenticateToken, requireRole(['Admin']), async (req, res) => {
  if (!guardMoneyOr503(res, 'payout transfer re-check')) return;
  const payoutReq = db.findOne('payout_requests', p => p.id === req.params.id);
  if (!payoutReq) {
    return res.status(404).json({ error: "Payout request not found." });
  }
  if (payoutReq.status !== 'processing') {
    return res.status(400).json({ error: `Only a processing payout can be re-checked (this one is '${payoutReq.status}').` });
  }
  if (!payoutReq.transferReference) {
    return res.status(400).json({ error: "This processing payout has no Paystack transfer reference to re-check." });
  }
  const paystack = createPayoutPaystackClient(process.env);
  let verify;
  try {
    verify = await paystack.fetchTransferByReference(payoutReq.transferReference);
  } catch (err) {
    console.error("[PAYOUT] Transfer re-check failed:", err.message);
    return res.status(502).json({ error: `Could not verify the transfer with Paystack: ${err.message}. Nothing was changed.` });
  }
  if (verify.found && verify.status === 'success') {
    await db.update('payout_requests', payoutReq.id, {
      status: 'approved',
      transferStatus: 'success',
      settledAt: new Date().toISOString()
    });
    await sendPayoutSentNotifications(payoutReq);
    return res.json({ success: true, status: 'approved', transferStatus: 'success', transferReference: payoutReq.transferReference });
  }
  if (!verify.found || ['failed', 'abandoned', 'reversed'].includes(verify.status)) {
    const reason = !verify.found
      ? 'Paystack has no transfer under the stored reference — the money never moved.'
      : `Paystack reports this transfer as ${verify.status}.`;
    await refundPayoutToWallet(payoutReq);
    await db.update('payout_requests', payoutReq.id, {
      status: 'failed',
      transferStatus: verify.found ? verify.status : payoutReq.transferStatus,
      errorDetails: reason,
      processedAt: new Date().toISOString()
    });
    return res.json({ success: true, status: 'failed', refunded: true, message: `${reason} The amount has been refunded to the teacher's wallet.` });
  }
  await db.update('payout_requests', payoutReq.id, { transferStatus: verify.status });
  return res.json({ success: true, status: 'processing', transferStatus: verify.status, message: `Paystack still reports this transfer as ${verify.status} — nothing has been settled yet.` });
});

// POST Recover unverified payouts (Admin only) — the audited repair
// for payout approvals recorded 'approved' WITHOUT a Paystack-verified
// successful transfer (the 7 Dec 2026 incident: an approval announced
// as disbursed while Paystack's own history proved no transfer ever
// ran, and the teacher's wallet stayed deducted). The in-production
// twin of scripts/recover-unverified-payouts.js. Body { apply: true }
// writes; anything else is a DRY-RUN: every in-scope record's stored
// fields come back (they also reveal which defective path marked it
// paid) and NOTHING is written and Paystack is never called. Apply
// settles each record against Paystack truth via
// server/lib/payoutRecovery.js — verified transfers are corrected,
// provably-never-sent amounts are refunded to the teacher's wallet
// exactly once, unprovable records are skipped untouched. Idempotent:
// a second apply plans zero candidates.
app.post('/api/admin/payouts/recover-unverified', authenticateToken, requireRole(['Admin']), async (req, res) => {
  if (!guardMoneyOr503(res, 'payout recovery')) return;
  try {
    const blind = await refreshDashboardCollections(['payout_requests', 'wallets', 'teachers', 'users']);
    if (blind.length > 0) {
      return respondDataUnavailable(res, blind, 'The payout recovery');
    }
    const apply = req.body?.apply === true;
    const allRequests = db.find('payout_requests');
    const teachers = db.find('teachers');
    const users = db.find('users');
    const nameFor = (teacherId) => {
      const u = users.find((x) => x.uid === teacherId || x.id === teacherId);
      const t = teachers.find((x) => x.uid === teacherId || x.id === teacherId);
      return u?.displayName || t?.name || null;
    };
    const candidates = planPayoutRecovery(allRequests, nameFor);
    if (!apply) {
      return res.json({ success: true, apply: false, scanned: allRequests.length, candidates });
    }
    const paystack = createPayoutPaystackClient(process.env);
    const results = await executePayoutRecovery({ db, paystack, candidates });
    res.json({ success: true, apply: true, scanned: allRequests.length, results });
  } catch (err) {
    console.error("Payout recovery error:", err);
    res.status(500).json({ error: "Failed to run the payout recovery operation." });
  }
});

// POST Reconcile the payout recovery (Admin only) — the audited
// repair for the recovery's own mis-settlement of 7 Dec 2026: its
// single-transfer lookup collapsed a Paystack response into
// "not found" and refunded manny2's ₦178.50 payout even though the
// transfer had been OTP-finalised and the teacher's bank credited —
// the teacher held the money twice (bank + wallet). The in-production
// twin of scripts/reconcile-recovery-payouts.js. Scope is ONLY the
// records that recovery stamped 'refunded_transfer_not_found'. Body
// { apply: true } writes; anything else is a DRY-RUN: every in-scope
// record comes back with its stored reference's diagnostics (length /
// charset — settling whether the looked-up reference was
// byte-complete) and NOTHING is written and Paystack is never called.
// Apply verifies each transfer with the HARDENED two-lookup check
// (server/lib/payoutRecovery.js verifyTransferForPayout, evidence
// preserved) and reverses the erroneous refund exactly once ONLY
// when Paystack verifies the transfer successful; a definitive
// not-found leaves the record exactly as the recovery left it, and
// anything unprovable is skipped untouched. Idempotent: a second
// apply plans zero candidates.
app.post('/api/admin/payouts/reconcile-recovery', authenticateToken, requireRole(['Admin']), async (req, res) => {
  if (!guardMoneyOr503(res, 'payout recovery reconciliation')) return;
  try {
    const blind = await refreshDashboardCollections(['payout_requests', 'wallets', 'teachers', 'users']);
    if (blind.length > 0) {
      return respondDataUnavailable(res, blind, 'The payout recovery reconciliation');
    }
    const apply = req.body?.apply === true;
    const allRequests = db.find('payout_requests');
    const teachers = db.find('teachers');
    const users = db.find('users');
    const nameFor = (teacherId) => {
      const u = users.find((x) => x.uid === teacherId || x.id === teacherId);
      const t = teachers.find((x) => x.uid === teacherId || x.id === teacherId);
      return u?.displayName || t?.name || null;
    };
    const candidates = planPayoutReconcile(allRequests, nameFor);
    if (!apply) {
      return res.json({ success: true, apply: false, scanned: allRequests.length, candidates });
    }
    const paystack = createPayoutPaystackClient(process.env);
    const results = await executePayoutReconcile({ db, paystack, candidates });
    res.json({ success: true, apply: true, scanned: allRequests.length, results });
  } catch (err) {
    console.error("Payout recovery reconciliation error:", err);
    res.status(500).json({ error: "Failed to run the payout recovery reconciliation operation." });
  }
});


// --- 6. REPUTATION ENGINE ENDPOINTS ---

// GET /api/leaderboard (Full pool of verified elite tutors for dynamic 1-minute rotation)
app.get('/api/leaderboard', (req, res) => {
  // The SAME public pool as the directory (complete + approved + not
  // admin-hidden): the leaderboard previously filtered on approval
  // alone, so incomplete and admin-hidden teachers were publicly
  // listed here — a side door around the 9 Dec display gate.
  let teachers = getPublicTeacherPool();
  
  // Dynamic Score logic: Higher rating, higher reviewsCount, and platform achievements/badges.
  // The rating fed into the score — and returned on the record — is the
  // honest one (Phase 3): the true average of real reviews, or null for
  // an unrated teacher. An unrated teacher contributes 0 rating points;
  // the old code scored (and published) a missing rating as 5.0.
  const { reviewsByTeacher } = computeTeacherAggregates();
  teachers = teachers.map(t => {
    const teacherReviews = [...(reviewsByTeacher.get(t.uid) || []), ...(t.id && t.id !== t.uid ? (reviewsByTeacher.get(t.id) || []) : [])];
    const { rating, reviewsCount } = honestTeacherRating(t, teacherReviews);
    const badgesCount = (t.badges || []).length;
    const isElite = t.tier === 'Grade A' || t.isEliteVip || (t.badges || []).includes('badge-ai-cert');
    const score = Math.round(((rating || 0) * 20) + (reviewsCount * 5) + (badgesCount * 15) + (isElite ? 25 : 0));
    return sanitizePublicTeacher(t, {
      lessonModes: Array.isArray(t.lessonModes) && t.lessonModes.length > 0 ? t.lessonModes : ['online'],
      avatar: getTeacherAvatar(t.avatar, t.name),
      rating,
      reviewsCount,
      leaderboardScore: score
    });
  });
  teachers.sort((a, b) => b.leaderboardScore - a.leaderboardScore);
  res.json(teachers); // Return full pool so client can rotate every 1 minute
});

// POST /api/reviews/reply
app.post('/api/reviews/reply', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { reviewId, replyText } = req.body;
  if (!reviewId || !replyText) return res.status(400).json({ error: "Missing fields" });
  
  const review = db.findOne('reviews', r => r.id === reviewId);
  if (review && review.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. Review recipient mismatch." });
  }

  if (review) {
    const updated = await db.update('reviews', review.id, { reply: sanitizeText(replyText) });
    res.json({ success: true, review: updated });
  } else {
    res.json({ success: true, review: { id: reviewId, reply: sanitizeText(replyText) } });
  }
});


// --- 5. ACADEMY & ELITE TEACHERS ACADEMY ENDPOINTS ---

// Academy enrolment payment (Emmanuel, 2 Dec 2026): the Academy is a
// PAID certification at ₦50,000 and the payment is REAL. The legacy
// POST /api/academy/enroll mock ("Process mock subscription charging" —
// it never charged anyone, yet enrolled) is DELETED. Enrolment is now
// granted only against a verified payment record (see
// server/lib/academyPayment.js):
//   - POST /api/academy/enroll/checkout starts a payment: wallet in
//     full (available balance only, never escrow), card via Paystack,
//     or a split (wallet reserves its portion against the payment
//     reference; the card charges only the remainder).
//   - POST /api/academy/enroll/verify settles the return from Paystack
//     server-to-server through the SAME shared charge path as the
//     webhook (processSuccessfulCharge), and releases the wallet
//     reservation in full when the card leg did not complete.
// Tutor registration itself is FREE — the ₦50,000 is only ever the
// Academy Certification price, and the client copy says so.

// Verifies a charge with Paystack server-to-server and, when it is a
// successful Academy charge, runs it through the shared charge path.
// Returns the shared path's outcome ('enrolled' | 'already_processed' |
// 'flagged'), or null when the charge cannot be settled from here
// (unverifiable, not successful, or not an Academy charge).
async function verifyAndSettleAcademyPayment(reference) {
  const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
  if (!paystackSecret || paystackSecret.includes('mock_paystack_secret_key')) return null;
  let tx;
  try {
    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { 'Authorization': `Bearer ${paystackSecret}` }
    });
    const verifyData = await verifyRes.json().catch(() => null);
    if (!verifyRes.ok || !verifyData?.status || !verifyData?.data) return null;
    tx = verifyData.data;
  } catch (err) {
    console.error('[ACADEMY] Paystack verification failed:', err);
    return null;
  }
  if (tx.status !== 'success') return null;
  let metadata = tx.metadata || {};
  if (typeof metadata === 'string') {
    try { metadata = JSON.parse(metadata); } catch { metadata = {}; }
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) metadata = {};
  if (metadata.paymentType !== ACADEMY_PAYMENT_TYPE) return null;
  let amountNgnMinor;
  const chargeAmount = Math.round(Number(tx.amount || 0));
  const currency = tx.currency || 'NGN';
  if (currency === 'NGN') {
    amountNgnMinor = chargeAmount;
  } else {
    const config = db.findOne('platform_config', c => c.id === 'default') || {};
    const rates = config.exchangeRates || { NGN_USD: 0.00125 };
    const rate = rates[`NGN_${currency}`] || 1;
    amountNgnMinor = Math.round(chargeAmount / rate);
  }
  const result = await processSuccessfulCharge({
    reference,
    parentId: metadata.parentId || metadata.teacherId,
    paymentType: ACADEMY_PAYMENT_TYPE,
    amountNgnMinor,
    customerEmail: tx.customer?.email || '',
    metadata,
    payload: {},
    audit: { trigger: 'academy_verify', actorUid: null },
  });
  return result.outcome;
}

// POST Start Academy enrolment payment (card / wallet / split)
app.post('/api/academy/enroll/checkout', authenticateToken, academyLaunchGate, requireRole(['Teacher']), paymentRateLimiter, async (req, res) => {
  try {
    // Money guard: checkout can debit the teacher's wallet for the
    // enrolment fee — never on an instance that cannot prove it sees
    // the real store (5 Dec 2026).
    if (!guardMoneyOr503(res, 'academy enrolment wallet debit')) return;
    const useWallet = req.body?.useWallet === true;
    const userRecord = resolveUserRecord(db, { uid: req.user.uid, email: req.user.email });
    const teacherUid = userRecord ? canonicalUid(userRecord) : req.user.uid;
    const teacherForms = [teacherUid, req.user.uid];
    let teacher = db.findOne('teachers', t => teacherForms.includes(t.uid) || teacherForms.includes(t.id));
    if (!teacher) {
      return res.status(404).json({ error: "Teacher profile not found." });
    }

    // Phase 1 (locked): grandfathering / already-enrolled check and
    // triage of any unfinished earlier attempt.
    const triage = await withLock(`academy-payment:${teacherUid}`, async () => {
      teacher = db.findOne('teachers', t => t.id === teacher.id) || teacher;
      if (teacherHasAcademyAccess(db, teacher, teacherForms)) {
        // Grandfathering: access earned before paid enrolment (the
        // enrolled flag, or any module progress) is kept untouched —
        // the flag is simply healed where progress proves access.
        if (!teacher.academyEnrolled) {
          await db.update('teachers', teacher.id, { academyEnrolled: true, academyEnrolledVia: 'grandfathered_progress' });
        }
        return { kind: 'already_enrolled' };
      }
      const active = findActiveAcademyPayment(db, [teacherUid, teacher.uid, teacher.id]);
      if (active) {
        const ageMs = Date.now() - new Date(active.createdAt).getTime();
        if (active.checkoutUrl && ageMs < ACADEMY_PAYMENT_RESUME_WINDOW_MS) return { kind: 'resumed', record: active };
        if (!active.checkoutUrl && ageMs < ACADEMY_PAYMENT_RESUME_WINDOW_MS) return { kind: 'in_progress', record: active };
        return { kind: 'stale', record: active };
      }
      return { kind: 'fresh' };
    });

    if (triage.kind === 'already_enrolled') {
      return res.json({ success: true, alreadyEnrolled: true, enrolled: true, message: "You already have Academy access." });
    }
    if (triage.kind === 'resumed') {
      const r = triage.record;
      return res.json({
        success: true, resumed: true, method: r.method, checkoutUrl: r.checkoutUrl, reference: r.reference,
        walletPortionMinor: r.walletPortionMinor, cardPortionMinor: r.cardPortionMinor,
      });
    }
    if (triage.kind === 'in_progress') {
      return res.status(409).json({ error: "A payment is already being prepared for your account. Please wait a moment and try again.", reference: triage.record.reference });
    }
    if (triage.kind === 'stale') {
      // Settle the old attempt if its card leg actually completed
      // (the shared path takes its own per-teacher lock), otherwise
      // release its wallet reservation before starting fresh.
      const stale = triage.record;
      if (stale.cardPortionMinor > 0) {
        const outcome = await verifyAndSettleAcademyPayment(stale.reference);
        if (outcome === 'enrolled' || outcome === 'already_processed') {
          return res.json({ success: true, alreadyEnrolled: true, enrolled: true, message: "Your earlier Academy payment was verified — your enrollment is active." });
        }
      }
      await withLock(`academy-payment:${teacherUid}`, async () => {
        const current = findAcademyPaymentByReference(db, stale.reference);
        if (current) await releaseAcademyReservation(db, { record: current, reason: 'superseded_by_new_attempt' });
      });
    }

    // Phase 2 (locked): compute the split from the SERVER's price and
    // the wallet's AVAILABLE balance (escrow is never spendable),
    // create the payment record before any money moves, and take the
    // wallet leg (full payment, or the split reservation).
    const prepared = await withLock(`academy-payment:${teacherUid}`, async () => {
      teacher = db.findOne('teachers', t => t.id === teacher.id) || teacher;
      if (teacherHasAcademyAccess(db, teacher, teacherForms)) return { kind: 'already_enrolled' };
      const wallet = findTeacherWallet(db, [teacherUid, teacher.uid, teacher.id]);
      const available = walletAvailableMinor(wallet);
      const walletPortion = useWallet ? Math.min(available, ACADEMY_ENROLLMENT_PRICE_MINOR) : 0;

      if (walletPortion >= ACADEMY_ENROLLMENT_PRICE_MINOR) {
        // FULL WALLET: internal debit + immediate enrolment. No
        // Paystack call is made at all.
        const record = await createAcademyPaymentRecord(db, {
          teacher, teacherUid, method: 'wallet',
          walletPortionMinor: walletPortion, cardPortionMinor: 0,
          walletId: wallet.id, status: 'processing',
          audit: { trigger: 'academy_checkout', actorUid: req.user.uid },
        });
        await db.update('wallets', wallet.id, { balance: Number(wallet.balance) - walletPortion });
        await db.insert('transactions', {
          fromUserId: teacherUid, toUserId: 'system', amount: walletPortion,
          type: ACADEMY_PAYMENT_LEDGER_TYPE, status: 'completed', method: 'wallet',
          paymentProcessor: 'wallet', paymentReference: record.reference,
          paymentTag: paymentTag('academy_enrollment', { payerRef: teacherUid, bookingRef: record.reference }),
          date: new Date().toISOString(),
        });
        await grantAcademyEnrollment(db, { record, teacher, audit: { trigger: 'academy_checkout', actorUid: req.user.uid } });
        return { kind: 'wallet_paid', record };
      }

      // A card leg is needed. The production test-key guard fires
      // BEFORE any record or hold is written — nothing moves and the
      // payment is never simulated.
      const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
      if (!insecureSandboxAllowed() && paystackKeyLooksTest(paystackSecret)) {
        console.error('[ACADEMY] BLOCKED: a test/mock Paystack key is configured in production. Enrolment payment NOT simulated.');
        return { kind: 'blocked_test_key' };
      }
      if (!paystackSecret || paystackSecret.includes('mock_paystack_secret_key')) {
        return { kind: 'not_configured' };
      }

      const cardPortion = ACADEMY_ENROLLMENT_PRICE_MINOR - walletPortion;
      const record = await createAcademyPaymentRecord(db, {
        teacher, teacherUid, method: walletPortion > 0 ? 'split' : 'card',
        walletPortionMinor: walletPortion, cardPortionMinor: cardPortion,
        walletId: wallet?.id || null, status: walletPortion > 0 ? 'reserved' : 'card_pending',
        audit: { trigger: 'academy_checkout', actorUid: req.user.uid },
      });
      if (walletPortion > 0) {
        // Reserve the wallet leg against this reference: debited now
        // (the payout-request pattern), settled on card success,
        // released back in full if the card leg never completes.
        await db.update('wallets', wallet.id, { balance: Number(wallet.balance) - walletPortion });
        await db.insert('transactions', {
          fromUserId: teacherUid, toUserId: 'system', amount: walletPortion,
          type: ACADEMY_PAYMENT_LEDGER_TYPE, status: 'reserved', method: 'split',
          paymentProcessor: 'wallet', paymentReference: record.reference,
          paymentTag: paymentTag('academy_enrollment', { payerRef: teacherUid, bookingRef: record.reference }),
          date: new Date().toISOString(),
        });
      }
      return { kind: 'card_pending', record, email: (userRecord && userRecord.email) || teacher.email || req.user.email };
    });

    if (prepared.kind === 'already_enrolled') {
      return res.json({ success: true, alreadyEnrolled: true, enrolled: true, message: "You already have Academy access." });
    }
    if (prepared.kind === 'wallet_paid') {
      return res.json({ success: true, method: 'wallet', enrolled: true, reference: prepared.record.reference, message: "Academy certification paid from your wallet. Your access is active." });
    }
    if (prepared.kind === 'blocked_test_key') {
      return res.status(503).json({ error: "Card payment is unavailable right now. Please try again later or contact support." });
    }
    if (prepared.kind === 'not_configured') {
      return res.status(503).json({ error: "Payment processor is not configured. Please contact support." });
    }

    // Phase 3: initialize the card leg with Paystack under OUR
    // reference, so the webhook, the verify call and the payment
    // record all name the same payment. A failed initialize releases
    // the wallet reservation in full — the teacher is made whole.
    const record = prepared.record;
    const appBase = (process.env.APP_URL || process.env.CLIENT_ORIGIN || 'https://eduvistar.com').replace(/\/$/, '');
    let authorizationUrl = null;
    try {
      const initRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: prepared.email,
          amount: record.cardPortionMinor,
          currency: 'NGN',
          reference: record.reference,
          callback_url: `${appBase}/#dashboard`,
          metadata: {
            ...paystackTagMetadata('academy_enrollment', { payerRef: teacherUid, bookingRef: record.reference }),
            paymentType: ACADEMY_PAYMENT_TYPE,
            teacherId: teacherUid,
            parentId: teacherUid,
            walletPortionMinor: record.walletPortionMinor,
            cardPortionMinor: record.cardPortionMinor,
            amountNgnMinor: record.cardPortionMinor
          }
        })
      });
      const initData = await initRes.json().catch(() => null);
      if (!initRes.ok || !initData?.status || !initData?.data?.authorization_url) {
        throw new Error(initData?.message || 'Paystack initialization failed.');
      }
      authorizationUrl = initData.data.authorization_url;
    } catch (initErr) {
      console.error('[ACADEMY] Paystack initialization failed:', initErr);
      await withLock(`academy-payment:${teacherUid}`, async () => {
        const current = findAcademyPaymentByReference(db, record.reference);
        if (current) await releaseAcademyReservation(db, { record: current, reason: 'initialize_failed' });
      });
      return res.status(502).json({ error: "Payment could not be started. Nothing was charged — please try again." });
    }

    await db.update(ACADEMY_PAYMENT_COLLECTION, record.id, { checkoutUrl: authorizationUrl, updatedAt: new Date().toISOString() });
    return res.json({
      success: true, method: record.method, checkoutUrl: authorizationUrl, reference: record.reference,
      walletPortionMinor: record.walletPortionMinor, cardPortionMinor: record.cardPortionMinor,
      amount: record.cardPortionMinor, currency: 'NGN'
    });
  } catch (err) {
    console.error('[ACADEMY] Checkout error:', err);
    return res.status(500).json({ error: "Internal payment error. Please try again." });
  }
});

// POST Verify an Academy card payment on return from Paystack
app.post('/api/academy/enroll/verify', authenticateToken, academyLaunchGate, requireRole(['Teacher']), paymentRateLimiter, async (req, res) => {
  try {
    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim() : '';
    if (!reference) {
      return res.status(400).json({ error: "A payment reference is required." });
    }
    const userRecord = resolveUserRecord(db, { uid: req.user.uid, email: req.user.email });
    const teacherUid = userRecord ? canonicalUid(userRecord) : req.user.uid;
    const record = findAcademyPaymentByReference(db, reference);
    if (!record || ![teacherUid, req.user.uid].includes(record.teacherId)) {
      return res.status(404).json({ error: "Payment not found." });
    }
    if (record.status === 'settled') {
      return res.json({ success: true, enrolled: true, status: 'settled', method: record.method });
    }
    if (record.method === 'wallet' || record.cardPortionMinor <= 0) {
      return res.json({ success: false, enrolled: false, status: record.status });
    }
    if (record.status === 'released') {
      return res.json({ success: false, enrolled: false, status: 'released', walletRestored: record.walletPortionMinor > 0 });
    }

    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    if (!paystackSecret || paystackSecret.includes('mock_paystack_secret_key')) {
      return res.status(503).json({ error: "Payment processor is not configured." });
    }
    let tx;
    try {
      const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: { 'Authorization': `Bearer ${paystackSecret}` }
      });
      const verifyData = await verifyRes.json().catch(() => null);
      if (!verifyRes.ok || !verifyData?.status || !verifyData?.data) {
        return res.json({ success: false, enrolled: false, status: 'not_found' });
      }
      tx = verifyData.data;
    } catch (err) {
      console.error('[ACADEMY] Paystack verification failed:', err);
      return res.status(502).json({ error: "Payment verification is temporarily unavailable — please retry." });
    }

    if (tx.status !== 'success') {
      // The card leg did not complete (failed, abandoned, or still
      // pending at Paystack): release the wallet reservation in full
      // so the teacher is made whole, and report honestly.
      let walletRestored = false;
      await withLock(`academy-payment:${record.teacherId}`, async () => {
        const current = findAcademyPaymentByReference(db, reference);
        if (current && current.status !== 'settled' && current.status !== 'released') {
          await releaseAcademyReservation(db, { record: current, reason: `card_${tx.status || 'not_completed'}` });
          walletRestored = current.walletPortionMinor > 0;
        }
      });
      return res.json({ success: false, enrolled: false, status: 'not_successful', paystackStatus: tx.status, walletRestored });
    }

    let metadata = tx.metadata || {};
    if (typeof metadata === 'string') {
      try { metadata = JSON.parse(metadata); } catch { metadata = {}; }
    }
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) metadata = {};
    if (metadata.paymentType !== ACADEMY_PAYMENT_TYPE) {
      return res.status(400).json({ error: "This reference is not an Academy certification payment." });
    }
    let amountNgnMinor;
    const chargeAmount = Math.round(Number(tx.amount || 0));
    const currency = tx.currency || 'NGN';
    if (currency === 'NGN') {
      amountNgnMinor = chargeAmount;
    } else {
      const config = db.findOne('platform_config', c => c.id === 'default') || {};
      const rates = config.exchangeRates || { NGN_USD: 0.00125 };
      const rate = rates[`NGN_${currency}`] || 1;
      amountNgnMinor = Math.round(chargeAmount / rate);
    }
    const result = await processSuccessfulCharge({
      reference,
      parentId: metadata.parentId || metadata.teacherId,
      paymentType: ACADEMY_PAYMENT_TYPE,
      amountNgnMinor,
      customerEmail: tx.customer?.email || '',
      metadata,
      payload: {},
      audit: { trigger: 'academy_verify', actorUid: req.user.uid },
    });
    if (result.outcome === 'enrolled' || result.outcome === 'already_processed') {
      return res.json({ success: true, enrolled: true, status: 'settled', method: record.method });
    }
    if (result.outcome === 'flagged') {
      return res.json({ success: false, enrolled: false, flagged: true, status: result.details?.flagStatus || 'flagged', reason: result.details?.reason || null });
    }
    return res.json({ success: false, enrolled: false, status: 'error' });
  } catch (err) {
    console.error('[ACADEMY] Verify error:', err);
    return res.status(500).json({ error: "Internal payment error. Please try again." });
  }
});

// GET Academy Enrollment & Progress Status
app.get('/api/academy/status/:userId', authenticateToken, requireRole(['Teacher']), (req, res) => {
  const { userId } = req.params;
  if (userId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden." });
  }

  const teacher = db.findOne('teachers', t => t.uid === userId || t.id === userId);
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }

  const progress = db.find('academy_progress', p => p.userId === userId);
  // Enrolment payment state for the paywall: the price comes from the
  // server (the client never hardcodes it), the wallet figure is the
  // AVAILABLE balance only (escrow is never spendable), and any
  // unfinished payment attempt is surfaced so the teacher can resume
  // or see its state instead of paying twice.
  const statusWallet = findTeacherWallet(db, [userId, teacher.uid, teacher.id]);
  const pendingPayment = findActiveAcademyPayment(db, [userId, teacher.uid, teacher.id]);
  // Certification is derived here from the server's own verified progress
  // records (lib/academy.js) — never from anything the client claims. The
  // module structure is served so surfaces like the dashboard Academy tab
  // can show the real curriculum without hardcoding titles client-side.
  const certified = isAcademyCertified(progress);
  const completedDates = progress
    .filter(p => p.status === 'Completed' && p.completedAt)
    .map(p => p.completedAt)
    .sort();
  const completedModuleIds = getCompletedModuleIds(progress);
  const states = computeModuleStates(progress);
  const recordByModule = new Map(progress.map(p => [Number(p.moduleId), p]));
  res.json({
    active: isAcademyActive(),
    enrolled: !!teacher.academyEnrolled,
    plan: teacher.academyPlan || null,
    enrolledAt: teacher.academyEnrolledAt || null,
    enrollmentPriceMinor: ACADEMY_ENROLLMENT_PRICE_MINOR,
    walletAvailableMinor: walletAvailableMinor(statusWallet),
    pendingAcademyPayment: pendingPayment ? {
      reference: pendingPayment.reference,
      method: pendingPayment.method,
      status: pendingPayment.status,
      walletPortionMinor: pendingPayment.walletPortionMinor,
      cardPortionMinor: pendingPayment.cardPortionMinor,
    } : null,
    completedModules: completedModuleIds,
    xp: completedModuleIds.length * 200,
    totalModules: ACADEMY_TOTAL_MODULES,
    modules: ACADEMY_MODULES.map(m => ({ id: m.id, title: m.title, tools: m.tools, track: m.track, prerequisite: m.prerequisite, estimatedMinutes: m.estimatedMinutes })),
    // Per-module learning state (curriculum integration, Part 1): the
    // state machine from lib/academy.js plus the teacher's own evidence,
    // so any surface can render exactly where this teacher stands.
    moduleStates: ACADEMY_MODULES.map(m => {
      const rec = recordByModule.get(m.id);
      return {
        moduleId: m.id,
        state: states[m.id],
        quizPassed: !!(rec && rec.quizPassed),
        practicalStatus: rec ? (rec.practicalStatus || 'not-submitted') : 'not-submitted',
        practicalFeedback: rec ? (rec.practicalFeedback || null) : null,
        lessonsViewed: rec && Array.isArray(rec.lessonsViewed) ? rec.lessonsViewed.length : 0,
        lessonsTotal: (m.lessons || []).length
      };
    }),
    // Track readiness (Core / Online / Home) computed from the completed
    // set — informational only: it drives the dashboard's Academy
    // certification-progress panel. It never gates bookings.
    readiness: getAcademyReadiness(progress),
    certified,
    completedAt: certified
      ? (teacher.academyCompletedAt || completedDates[completedDates.length - 1] || null)
      : null
  });
});

// POST Submit module quiz
// GET Academy module content (question + shuffled options) for an
// enrolled teacher. The client bundle no longer ships the quiz data:
// previously the questions sat in Academy.jsx with the correct answer
// as option 0, so the "server-side" grading key was public. This
// payload carries NO correctness markers — grading happens only in
// /api/academy/submit-quiz against the server's hash key.
app.get('/api/academy/modules', authenticateToken, requireRole(['Teacher']), (req, res) => {
  const teacher = db.findOne('teachers', t => t.uid === req.user.uid || t.id === req.user.uid);
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  if (!teacher.academyEnrolled) {
    return res.status(403).json({ error: "Enrollment required to access course content." });
  }
  // Content + the requester's own per-module state and evidence, so the
  // Academy page renders lessons, quiz, practical and locking from one
  // fetch. Content carries no correctness markers (lib/academy.js).
  const progress = db.find('academy_progress', p => p.userId === req.user.uid);
  const states = computeModuleStates(progress);
  const recordByModule = new Map(progress.map(p => [Number(p.moduleId), p]));
  const modules = getAcademyModulesForClient().map(m => {
    const rec = recordByModule.get(m.id);
    return {
      ...m,
      state: states[m.id],
      myProgress: rec ? {
        lessonsViewed: Array.isArray(rec.lessonsViewed) ? rec.lessonsViewed : [],
        quizPassed: rec.quizPassed === true,
        quizAttempts: rec.quizAttempts || 0,
        practicalStatus: rec.practicalStatus || 'not-submitted',
        practicalFeedback: rec.practicalFeedback || null,
        practicalSubmission: rec.practicalSubmission || null
      } : {
        lessonsViewed: [],
        quizPassed: false,
        quizAttempts: 0,
        practicalStatus: 'not-submitted',
        practicalFeedback: null,
        practicalSubmission: null
      }
    };
  });
  res.json({ modules });
});

app.post('/api/academy/submit-quiz', authenticateToken, academyLaunchGate, requireRole(['Teacher']), async (req, res) => {
  const { userId, moduleId, answers } = req.body || {};

  if (userId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. User identity mismatch." });
  }

  const teacher = db.findOne('teachers', t => t.uid === userId || t.id === userId);
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }

  if (!teacher.academyEnrolled) {
    return res.status(403).json({ error: "Enrollment required to access course content." });
  }

  const mod = getAcademyModule(moduleId);
  if (!mod) {
    return res.status(404).json({ error: "Academy module not found." });
  }

  // The assessment is the module's 5-question bank (curriculum
  // integration, Part 1). The client submits the selected answers' TEXTS
  // in served question order; grading is server-side against per-question
  // hashes (lib/academy.js). The retired contracts stay dead: a bare
  // option index, or a single answerText for the old one-question quiz,
  // is a malformed submission — there is no uniformly-correct index and
  // no single question that can mint progress (F-07's rule, preserved).
  const graded = gradeAcademyQuiz(mod.id, answers);
  if (!graded) {
    return res.status(400).json({ error: `answers must be an array of ${QUIZ_QUESTIONS_PER_MODULE} answer texts, one per quiz question, in order.` });
  }

  // Prerequisite chain: module N unlocks only when module N−1 is
  // complete (quiz + practical). Enforced here, server-side — the
  // client's locking is only a display of this rule.
  const allProgress = db.find('academy_progress', p => p.userId === userId);
  if (!isModuleUnlocked(allProgress, mod.id)) {
    return res.status(403).json({
      error: `Module ${mod.id} is locked. Complete module ${mod.prerequisite} first — the Academy path is taken in order.`,
      code: 'ACADEMY_PREREQUISITE_INCOMPLETE'
    });
  }

  const record = await getOrCreateAcademyProgress(userId, mod.id);

  // Already passed: the quiz does not need re-sitting.
  if (record.quizPassed) {
    const sync = await syncTeacherAcademyState(teacher);
    return res.json({
      success: true,
      alreadyPassed: true,
      quizPassed: true,
      moduleComplete: record.status === 'Completed',
      completedCount: sync.modulesCompletedCount,
      academyCompleted: sync.isAllCompleted,
      message: "You have already passed this module's quiz."
    });
  }

  await db.update('academy_progress', record.id, {
    quizAttempts: (record.quizAttempts || 0) + 1,
    quizBestScore: Math.max(record.quizBestScore || 0, graded.correctCount),
    ...(graded.passed ? { quizPassed: true, quizPassedAt: new Date().toISOString() } : {})
  });

  if (!graded.passed) {
    return res.json({
      success: false,
      quizPassed: false,
      correctCount: graded.correctCount,
      totalQuestions: graded.total,
      passRequired: QUIZ_PASS_MIN_CORRECT,
      message: `You scored ${graded.correctCount} of ${graded.total}. The pass mark is ${QUIZ_PASS_MIN_CORRECT} of ${graded.total} — review the lessons and try again. There is no attempt limit.`
    });
  }

  // Quiz passed. The module completes only when the practical has also
  // been marked Pass — that may already have happened (practicals can
  // be submitted before the quiz is passed).
  const fresh = db.findOne('academy_progress', p => p.id === record.id);
  const moduleCompleted = await completeAcademyModuleIfReady(fresh);
  const sync = await syncTeacherAcademyState(teacher);

  res.json({
    success: true,
    correctCount: graded.correctCount,
    totalQuestions: graded.total,
    passRequired: QUIZ_PASS_MIN_CORRECT,
    quizPassed: true,
    moduleComplete: moduleCompleted || (fresh && fresh.status === 'Completed'),
    completedCount: sync.modulesCompletedCount,
    academyCompleted: sync.isAllCompleted,
    message: sync.isAllCompleted
      ? `🎉 All ${ACADEMY_TOTAL_MODULES} modules completed! You are now EduVistar Academy Certified.`
      : (moduleCompleted
        ? "Quiz passed — and with your practical already marked, this module is complete."
        : "Quiz passed. This module completes once your practical is submitted and marked as a Pass.")
  });
});

// POST record that a lesson was read (curriculum integration, Part 1).
// Lesson progress is part of a module's evidence trail (it drives the
// 'in-progress' state); completion itself still requires quiz +
// practical. Gated like every Academy mutation.
app.post('/api/academy/lesson-progress', authenticateToken, academyLaunchGate, requireRole(['Teacher']), async (req, res) => {
  const { userId, moduleId, lessonId } = req.body || {};

  if (userId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. User identity mismatch." });
  }

  const teacher = db.findOne('teachers', t => t.uid === userId || t.id === userId);
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  if (!teacher.academyEnrolled) {
    return res.status(403).json({ error: "Enrollment required to access course content." });
  }

  const mod = getAcademyModule(moduleId);
  if (!mod) {
    return res.status(404).json({ error: "Academy module not found." });
  }
  if (!(mod.lessons || []).some(l => l.id === lessonId)) {
    return res.status(400).json({ error: "lessonId does not belong to this module." });
  }

  const allProgress = db.find('academy_progress', p => p.userId === userId);
  if (!isModuleUnlocked(allProgress, mod.id)) {
    return res.status(403).json({
      error: `Module ${mod.id} is locked. Complete module ${mod.prerequisite} first — the Academy path is taken in order.`,
      code: 'ACADEMY_PREREQUISITE_INCOMPLETE'
    });
  }

  const record = await getOrCreateAcademyProgress(userId, mod.id);
  const viewed = new Set(Array.isArray(record.lessonsViewed) ? record.lessonsViewed : []);
  viewed.add(lessonId);
  await db.update('academy_progress', record.id, { lessonsViewed: [...viewed] });

  res.json({ success: true, lessonsViewed: [...viewed] });
});

// POST submit a module practical for marking (curriculum integration,
// Part 1). The submission is stored on the module's progress record and
// enters the admin marking queue as 'pending-review'. What a valid
// submission looks like per module (typed text / checklist attestation
// / uploaded artifact) is defined by the module file and enforced by
// validatePracticalSubmission in lib/academy.js. Resubmission is allowed
// only from 'not-yet' — a pending submission cannot be overwritten
// while an admin is marking it, and a passed practical is final.
app.post('/api/academy/submit-practical', authenticateToken, academyLaunchGate, requireRole(['Teacher']), async (req, res) => {
  const { userId, moduleId, text, artifactUrl, checklistAttested } = req.body || {};

  if (userId !== req.user.uid) {
    return res.status(403).json({ error: "Access forbidden. User identity mismatch." });
  }

  const teacher = db.findOne('teachers', t => t.uid === userId || t.id === userId);
  if (!teacher) {
    return res.status(404).json({ error: "Teacher profile not found." });
  }
  if (!teacher.academyEnrolled) {
    return res.status(403).json({ error: "Enrollment required to access course content." });
  }

  const mod = getAcademyModule(moduleId);
  if (!mod) {
    return res.status(404).json({ error: "Academy module not found." });
  }

  const allProgress = db.find('academy_progress', p => p.userId === userId);
  if (!isModuleUnlocked(allProgress, mod.id)) {
    return res.status(403).json({
      error: `Module ${mod.id} is locked. Complete module ${mod.prerequisite} first — the Academy path is taken in order.`,
      code: 'ACADEMY_PREREQUISITE_INCOMPLETE'
    });
  }

  const record = await getOrCreateAcademyProgress(userId, mod.id);
  if (record.status === 'Completed' || record.practicalStatus === 'passed') {
    return res.status(409).json({ error: "This practical has already been marked as a Pass." });
  }
  if (record.practicalStatus === 'pending-review') {
    return res.status(409).json({ error: "Your submission is already awaiting review. You can resubmit once it has been marked." });
  }

  const validationError = validatePracticalSubmission(mod.id, { text, artifactUrl, checklistAttested });
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  await db.update('academy_progress', record.id, {
    practicalStatus: 'pending-review',
    practicalAttempts: (record.practicalAttempts || 0) + 1,
    practicalSubmission: {
      text: typeof text === 'string' ? text.trim() : '',
      artifactUrl: typeof artifactUrl === 'string' && artifactUrl.trim() ? artifactUrl.trim() : null,
      checklistAttested: checklistAttested === true,
      submittedAt: new Date().toISOString()
    }
  });

  res.json({
    success: true,
    practicalStatus: 'pending-review',
    message: "Practical submitted. It will be marked against the module rubric by the EduVistar team; you will be notified of the outcome."
  });
});

// POST Gemini Roleplay Classroom Simulation Endpoint
app.post('/api/academy/roleplay', authenticateToken, academyLaunchGate, requireRole(['Teacher']), async (req, res) => {
  const { scenario, message, history } = req.body;
  if (!scenario || !message) {
    return res.status(400).json({ error: "scenario and message are required." });
  }

  // Scenario description setups
  const personas = {
    classroom_distraction: {
      name: "Chidi",
      role: "Student",
      desc: "A distracted 14-year-old student who keeps playing games on his smartphone during class.",
      systemPrompt: "You are Chidi, a distracted 14-year-old high school student. You are in a tutoring class with your teacher. You are currently looking at your phone playing a mobile game. Respond briefly, defensively or distractedly. You speak in informal teen slang. The teacher is trying to get your attention and keep you engaged. Do not be overly cooperative immediately — make the teacher work to get your interest. Keep replies under 3 sentences."
    },
    parent_conflict: {
      name: "Mrs. Bello",
      role: "Parent",
      desc: "An angry parent whose daughter's quiz grades dropped from 92% to 68%.",
      systemPrompt: "You are Mrs. Bello, an anxious and demanding parent. You paid for tutoring sessions but your daughter's last math quiz grade dropped significantly. You are confronting the tutor. You are skeptical, protective of your daughter, and a bit angry. You want explanations and a concrete plan of action. Keep your tone firm, strict, and parent-like. Keep replies under 3 sentences."
    },
    syllabus_alignment: {
      name: "Principal Mensah",
      role: "Principal",
      desc: "A strict school principal auditing if the tutor's session plans align with the Cambridge and WAEC criteria.",
      systemPrompt: "You are Principal Mensah, a strict, professional school academic auditor. You are vetting the tutor to check if their lesson outline is properly structured and aligned with both Cambridge and WAEC curriculum guidelines. You ask technical questions about lesson structures, assessments, and syllabus code references. Speak formally, professionally, and critically. Keep replies under 3 sentences."
    }
  };

  const persona = personas[scenario] || personas.classroom_distraction;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    // Elegant local fallback dialogue tree responses
    let reply = `[${persona.role} ${persona.name}]: I hear you, teacher. But I'm not really sure if this is relevant to what I want right now.`;
    const msgLower = message.toLowerCase();

    if (scenario === 'classroom_distraction') {
      if (msgLower.includes('phone') || msgLower.includes('put') || msgLower.includes('away') || msgLower.includes('stop')) {
        reply = "[Student Chidi]: Aw, come on, teach! I was just checking a notification. Fine, I'll put it facedown on the desk. What were you saying about the quadratic formula again?";
      } else if (msgLower.includes('game') || msgLower.includes('playing') || msgLower.includes('chidi')) {
        reply = "[Student Chidi]: Bro, this level is so hard though! Fine, fine, I'm locking the screen. I'm listening. Show me how to solve this equation.";
      } else if (msgLower.includes('interesting') || msgLower.includes('fun') || msgLower.includes('active')) {
        reply = "[Student Chidi]: An active worksheet? Like, solving it on the digital board? Okay, that sounds better than just reading slides. I'll join the workspace.";
      }
    } else if (scenario === 'parent_conflict') {
      if (msgLower.includes('sorry') || msgLower.includes('apologize') || msgLower.includes('understand')) {
        reply = "[Parent Mrs. Bello]: I appreciate the apology, but excuses won't get her into university. What specific topics did she fail on, and how will you fix it this week?";
      } else if (msgLower.includes('plan') || msgLower.includes('strategy') || msgLower.includes('drill') || msgLower.includes('practice')) {
        reply = "[Parent Mrs. Bello]: A daily practice drill? Yes, that sounds sensible. She needs structure. Can you send me the scores directly after each session so I can verify?";
      } else if (msgLower.includes('focus') || msgLower.includes('attention') || msgLower.includes('distracted')) {
        reply = "[Parent Mrs. Bello]: Are you saying she isn't paying attention? She is usually very focused. But I will talk to her. Please make sure the lessons are engaging.";
      }
    } else if (scenario === 'syllabus_alignment') {
      if (msgLower.includes('waec') || msgLower.includes('cambridge') || msgLower.includes('syllabus')) {
        reply = "[Principal Mensah]: Excellent. Having exact objective reference marks in your syllabus is critical. Which module units will you cover for the coordinate geometry exam?";
      } else if (msgLower.includes('assessment') || msgLower.includes('test') || msgLower.includes('quiz')) {
        reply = "[Principal Mensah]: A weekly pre-test is good practice. How do you track the student's telemetry progression scores? Is there a progress dashboard?";
      } else if (msgLower.includes('active') || msgLower.includes('notion') || msgLower.includes('classroom')) {
        reply = "[Principal Mensah]: Google Classroom and Notion are acceptable setups. Ensure that assignment links are shared securely and accessible for parent review.";
      }
    }
    return res.json({ reply });
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent`;
    const contents = [];
    if (history && Array.isArray(history)) {
      history.forEach(h => {
        contents.push({
          role: h.sender === 'user' ? 'user' : 'model',
          parts: [{ text: h.text }]
        });
      });
    }
    contents.push({
      role: 'user',
      parts: [{ text: message }]
    });

    const systemInstruction = {
      parts: [{ text: persona.systemPrompt }]
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents, systemInstruction })
    });

    const data = await response.json();
    const reply = data.candidates?.[0]?.content?.parts?.[0]?.text || `[${persona.name}]: I'm listening.`;
    res.json({ reply });
  } catch (err) {
    console.error("Gemini roleplay API error:", err);
    res.status(500).json({ error: "Failed to connect to simulation partner." });
  }
});

// GET list forum posts
app.get('/api/academy/forum', (req, res) => {
  const posts = db.find('academy_forum');
  posts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const mp = parsePagination(req.query, 50, 100);
  res.json(posts.slice(mp.offset, mp.offset + mp.limit));
});

// POST create forum post or comment
app.post('/api/academy/forum', authenticateToken, publicActionRateLimiter, academyLaunchGate, async (req, res) => {
  const { title, content, parentId } = req.body;
  if (!content || typeof content !== 'string' || content.length > 5000
    || (title !== undefined && (typeof title !== 'string' || title.length > 200))) {
    return res.status(400).json({ error: "Content is required (at most 5000 characters)." });
  }

  if (parentId) {
    const post = db.findOne('academy_forum', p => p.id === parentId);
    if (!post) return res.status(404).json({ error: "Parent post not found." });
    
    const comments = post.comments || [];
    const newComment = {
      id: crypto.randomUUID(),
      authorName: req.user.displayName || "Elite Tutor",
      content,
      createdAt: new Date().toISOString()
    };
    comments.push(newComment);
    await db.update('academy_forum', post.id, { comments });
    return res.json({ success: true, post: db.findOne('academy_forum', p => p.id === parentId) });
  }

  if (!title) {
    return res.status(400).json({ error: "Title is required for a new thread." });
  }

  const newPost = await db.insert('academy_forum', {
    title,
    content,
    authorName: req.user.displayName || "Elite Tutor",
    authorRole: req.user.role,
    comments: [],
    likes: 0
  });

  res.json({ success: true, post: newPost });
});

// --- 7. NOTIFICATION, DISPUTE & REPORT ENDPOINTS ---

// GET notifications list
app.get('/api/notifications/:uid', authenticateToken, requireOwnerOrAdmin, async (req, res) => {
  const { uid } = req.params;

  // Placeholder nudge (L4-3): when a teacher loads their notifications,
  // surface Communication Book placeholders older than 24h — one
  // notification per entry, fired once. `placeholderNudgedAt` is stamped
  // on the entry (standalone record + the session's embedded copy) BEFORE
  // notifying, so repeat loads never re-notify.
  try {
    const targetUser = db.findOne('users', u => u.uid === uid || u.id === uid);
    if (targetUser?.role === 'Teacher') {
      const stale = findStalePlaceholders(db, uid);
      for (const entry of stale) {
        const nudgedAt = new Date().toISOString();
        await db.update('communication_books', entry.id, { placeholderNudgedAt: nudgedAt });
        const session = db.findOne('sessions', s => s.id === entry.sessionId);
        if (session?.communicationBook) {
          await db.update('sessions', session.id, {
            communicationBook: { ...session.communicationBook, placeholderNudgedAt: nudgedAt }
          });
        }
        await createNotification(
          uid,
          'commbook_report_pending',
          'Lesson Report Still Pending',
          `The Communication Book report for your ${entry.subject || 'lesson'} lesson with ${entry.studentName || 'your student'} is still unwritten, over a day after the session. Open the session and tap "Draft with AI" to start from your lesson notes.`
        );
      }
    }
  } catch (err) {
    console.error("Placeholder nudge sweep failed:", err);
  }

  const list = db.find('notifications', n => n.userId === uid);
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(list);
});

// POST Mark notification as read
app.post('/api/notifications/:id/read', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const notification = db.findOne('notifications', n => n.id === id);
  if (notification) {
    if (notification.userId !== req.user.uid) {
      return res.status(403).json({ error: "Access forbidden. You do not own this notification." });
    }
    const updated = await db.update('notifications', notification.id, { read: true });
    return res.json(updated);
  }
  res.status(404).json({ error: "Notification not found." });
});

// POST Mark all notifications as read
app.post('/api/notifications/read-all/:uid', authenticateToken, requireOwnerOrAdmin, async (req, res) => {
  const { uid } = req.params;
  const list = db.find('notifications', n => n.userId === uid && !n.read);
  for (const n of list) {
    await db.update('notifications', n.id, { read: true });
  }
  res.json({ success: true, count: list.length });
});

// --- ADMIN EMAIL & NOTIFICATION CLIENT ROUTES ---

// GET all users (Admin only)
app.get('/api/admin/users', authenticateToken, requireRole(['Admin']), async (req, res) => {
  // Collection-integrity guard: an unreadable users collection must not
  // be served as an empty registry.
  const blind = await ensureCollectionsReadable(['users']);
  if (blind.length > 0) {
    return respondDataUnavailable(res, blind, 'The user registry');
  }
  // Never return credential material — this previously sent every user's
  // passwordHash + salt to any admin session (F-05).
  const users = db.find('users');
  res.json(users.map(sanitizeUserRecord));
});

// DELETE one user and their own footprint (Admin only)
// Purpose: removing test/seed accounts and erasure requests. The guards
// below make it impossible to silently destroy live financial history —
// an account with money in motion must be settled first, so in practice
// only clean (e.g. test) accounts can be deleted. Records that belong to
// OTHER users' history (sessions, transactions, reviews, disputes where
// this user was merely the counterparty) are deliberately NOT touched.
app.delete('/api/admin/users/:uid', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const { uid } = req.params;
    const user = db.findOne('users', u => u.uid === uid);
    const teacherRecord = db.findOne('teachers', t => t.uid === uid);
    const parentRecord = db.findOne('parents', p => p.uid === uid);
    if (!user && !teacherRecord && !parentRecord) {
      return res.status(404).json({ error: "User not found." });
    }

    // Guard: never delete your own account through this endpoint.
    if (req.user.uid === uid) {
      return res.status(400).json({ error: "You cannot delete your own admin account." });
    }

    // Guard: admin accounts are never deletable here.
    const targetRoles = [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])];
    if (targetRoles.includes('Admin')) {
      return res.status(403).json({ error: "Admin accounts cannot be deleted." });
    }

    // Guard: wallet must be empty — a non-zero balance or escrow hold
    // means real money is still attached to this account.
    const wallet = db.findOne('wallets', w => w.uid === uid);
    if (wallet && (Number(wallet.balance) > 0 || Number(wallet.escrow) > 0)) {
      return res.status(409).json({ error: "This user still has wallet funds (balance or escrow). Settle the wallet before deleting the account." });
    }

    // Guard: no session with money still in motion, on either side of the
    // booking. Uses the platform's own escrow vocabulary: Scheduled /
    // Pending Confirmation hold escrow, Completed without escrowReleased
    // is inside the 24h release window, Disputed freezes the funds.
    const moneyActiveSession = db.findOne('sessions', s =>
      (s.parentId === uid || s.teacherId === uid) &&
      (s.status === 'Scheduled' || s.status === 'Pending Confirmation' || s.status === 'Disputed' ||
        (s.status === 'Completed' && !s.escrowReleased))
    );
    if (moneyActiveSession) {
      return res.status(409).json({ error: "This user has a session with money still in motion (escrow held, awaiting release, or disputed). Settle it before deleting the account." });
    }

    // Guard: a pending payout request means money is owed to this teacher.
    const pendingPayout = db.findOne('payout_requests', p => p.teacherId === uid && p.status === 'pending');
    if (pendingPayout) {
      return res.status(409).json({ error: "This teacher has a payout request still pending. Resolve it before deleting the account." });
    }

    // Cascade: everything keyed by this uid that is the user's OWN
    // footprint. db.delete removes one record per call, so loop.
    const removed = { users: 0, teachers: 0, parents: 0, students: 0, wallets: 0, notifications: 0, academy_progress: 0 };
    const deleteAll = async (collection, predicate, key) => {
      for (const record of db.find(collection, predicate)) {
        if (await db.delete(collection, record.id || record.uid)) removed[key]++;
      }
    };
    await deleteAll('students', s => s.parentUid === uid, 'students');
    await deleteAll('notifications', n => n.userId === uid, 'notifications');
    await deleteAll('academy_progress', p => p.userId === uid, 'academy_progress');
    await deleteAll('wallets', w => w.uid === uid, 'wallets');
    await deleteAll('teachers', t => t.uid === uid, 'teachers');
    await deleteAll('parents', p => p.uid === uid, 'parents');
    await deleteAll('users', u => u.uid === uid, 'users');

    res.json({ deleted: true, uid, removed });
  } catch (err) {
    console.error("Error deleting user:", err);
    res.status(500).json({ error: "Failed to delete user." });
  }
});

// GET all sent emails (Admin only) — reads the database-backed audit
// log ('sentEmails' collection via the mailer service), so records are
// visible platform-wide instead of living in one instance's /tmp file.
app.get('/api/admin/emails', authenticateToken, requireRole(['Admin']), async (req, res) => {
  try {
    const emails = await readSentEmails();
    res.json(emails);
  } catch (err) {
    res.status(500).json({ error: "Failed to read sent emails logs." });
  }
});

// POST send welcome email (Admin only)
app.post('/api/admin/emails/send-welcome', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { email, displayName, role } = req.body;
  if (!email || !displayName || !role) {
    return res.status(400).json({ error: "Email, display name, and role are required." });
  }
  try {
    // The learner-addressed welcome variant is selected by the exact
    // value 'self'. An explicit one in the request wins; otherwise the
    // account's stored "For Myself" fork value is used (parents record,
    // joined via the users record by email — the same lookup the
    // activation and review-nudge sweeps use). The admin UI's resend
    // button sends no learnerType, so without this lookup a resent
    // welcome to a self-learner would render the child copy. Anything
    // unresolved renders the original parent copy.
    let learnerType = req.body.learnerType;
    if (learnerType !== 'self' && role === 'Parent') {
      const account = db.findOne('users', (u) => typeof u.email === 'string' && u.email.toLowerCase() === String(email).toLowerCase());
      const parentRecord = account ? db.findOne('parents', (p) => p.uid === account.uid) : null;
      if (parentRecord && parentRecord.learnerType === 'self') learnerType = 'self';
    }
    const record = sendTransactionalEmail(email, "Welcome to EduVista Africa!", "welcome", {
      displayName,
      role,
      learnerType
    });
    res.json({ success: true, email: record });
  } catch (err) {
    res.status(500).json({ error: "Failed to send welcome email." });
  }
});

// POST send admin notification (Admin only)
app.post('/api/admin/emails/send-notification', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { userId, title, body } = req.body;
  if (!userId || !title || !body) {
    return res.status(400).json({ error: "userId, title, and body are required." });
  }

  try {
    let targets = [];
    if (userId === 'all') {
      targets = db.find('users');
    } else {
      const user = db.findOne('users', u => u.uid === userId);
      if (!user) {
        return res.status(404).json({ error: "User not found." });
      }
      targets = [user];
    }

    const sentRecords = [];
    for (const target of targets) {
      // 1. Create in-app notification
      await createNotification(target.uid, 'admin_broadcast', title, body);
      
      // 2. Send email notification
      const emailRecord = sendTransactionalEmail(target.email, title, 'admin_notification', {
        displayName: target.displayName,
        message: body
      });
      sentRecords.push(emailRecord);
    }

    res.json({ success: true, sentCount: targets.length });
  } catch (err) {
    res.status(500).json({ error: "Failed to broadcast notification." });
  }
});

// POST admin announcement (Admin only) — one send fans out to an email
// per recipient (existing mailer, 'announcement' template) plus an in-app
// notification per recipient. Recipient hygiene mirrors the doc-reminder
// sweep (fixtures / inactive / test-pattern addresses excluded). An
// identical audience+subject+body re-sent within 10 minutes returns the
// prior result with duplicate:true instead of double-sending.
app.post('/api/admin/announcements', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { audience = 'approved_teachers', subject, body, notificationText } = req.body || {};
  if (!ANNOUNCEMENT_AUDIENCES.includes(audience)) {
    return res.status(400).json({ error: `Audience must be one of: ${ANNOUNCEMENT_AUDIENCES.join(', ')}.` });
  }
  if (!subject || !String(subject).trim() || !body || !String(body).trim()) {
    return res.status(400).json({ error: "Announcement subject and body are required." });
  }
  try {
    const result = await sendAnnouncement({
      db,
      audience,
      subject: String(subject).trim(),
      body: String(body),
      notificationText: notificationText ? String(notificationText) : undefined,
      createNotification,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error("Admin announcement error:", err);
    res.status(500).json({ error: "Failed to send announcement." });
  }
});

// GET announcement recipient count for an audience (Admin only) — powers
// the composer's recipient-count preview / send confirmation.
app.get('/api/admin/announcements/count', authenticateToken, requireRole(['Admin']), (req, res) => {
  const audience = req.query.audience || 'approved_teachers';
  if (!ANNOUNCEMENT_AUDIENCES.includes(audience)) {
    return res.status(400).json({ error: `Audience must be one of: ${ANNOUNCEMENT_AUDIENCES.join(', ')}.` });
  }
  try {
    const recipients = resolveAnnouncementRecipients({ db, audience });
    res.json({ audience, recipients: recipients.length });
  } catch (err) {
    console.error("Admin announcement count error:", err);
    res.status(500).json({ error: "Failed to count announcement recipients." });
  }
});

// POST direct email to ONE teacher (Admin only) — the dossier composer's
// send. Deliberately unlike announcements: no audience hygiene exclusions
// (the admin is writing to a specific teacher in front of them), no
// duplicate guard, no in-app notification. The send goes through the
// shared mailer, so it lands in the 'sentEmails' audit log under the
// 'admin_direct_email' template. With no provider configured the mailer
// records not_sent_no_provider and the response says so (sent: false).
app.post('/api/admin/teachers/:id/email', authenticateToken, requireRole(['Admin']), async (req, res) => {
  const { subject, message } = req.body || {};
  try {
    const { teacherId, to, record } = await sendAdminTeacherEmail({
      db,
      teacherId: req.params.id,
      subject,
      message,
    });
    res.json({
      success: true,
      teacherId,
      to,
      status: record?.status || 'pending',
      sent: Boolean(record) && record.status !== 'not_sent_no_provider',
      email: record || null,
    });
  } catch (err) {
    // Coded lib errors carry a client-safe publicMessage + httpStatus;
    // anything else is a plain 500 with a static message.
    if (err.publicMessage && err.httpStatus) {
      return res.status(err.httpStatus).json({ error: err.publicMessage });
    }
    console.error("Admin teacher email error:", err);
    res.status(500).json({ error: "Failed to send email." });
  }
});

// POST Complete Session & Trigger Escrow Release Countdown + Communication Book Note
app.post('/api/sessions/:id/complete', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { classSummary, homework, topicsCovered, studentEngagement, nextFocus } = req.body || {};
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }

  // Who may complete (F-16): this route is the TEACHER's completion and
  // Communication Book path — its only caller in the product is
  // TeacherDashboard. Parents complete through their own flows
  // (/api/sessions/end, departure sign-off), which move escrow only via
  // the guarded releaseSessionEscrow helper. Previously ANY participant
  // could complete a session in ANY status.
  if (session.teacherId !== req.user.uid && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access forbidden. Not authorized to complete this session." });
  }

  // Idempotent re-complete: a repeat call must not reset the 24-hour
  // auto-release clock or duplicate the Communication Book entry.
  if (session.status === 'Completed') {
    const existingBook = session.communicationBook
      || db.findOne('communication_books', cb => cb.sessionId === session.id);
    return res.json({
      success: true,
      alreadyCompleted: true,
      message: "Session was already completed. No changes were made.",
      communicationBook: existingBook || null,
      autoReleaseAt: session.autoReleaseAt || null
    });
  }

  // State-machine guard (F-16): a booking that was never confirmed, or
  // sits in a terminal/disputed state, has no delivered lesson to
  // complete — completing it would start the payout clock for a lesson
  // that never happened.
  const NON_COMPLETABLE_STATUSES = ['Pending Confirmation', 'Cancelled', 'Rejected', 'Refunded', 'Disputed'];
  if (NON_COMPLETABLE_STATUSES.includes(session.status)) {
    return res.status(409).json({ error: `This session cannot be completed while it is "${session.status}".` });
  }

  // A lesson whose scheduled start is still in the future has not been
  // delivered yet, so it cannot be completed by anyone. The start is
  // read through slotIntervalMs — the same zone-aware interval helper
  // the /end path uses — so the slot's wall time is honoured in the
  // session's timezone (Africa/Lagos, stamped on the session at
  // booking) instead of the server runtime's own zone: an 18:00 Lagos
  // lesson previously read as 19:00 Lagos to this gate on a UTC host,
  // blocking completion for the first hour after every lesson. And a
  // lesson that has verifiably begun — the teacher clocked in, the
  // arrival handshake was verified, or it sits In Progress — has taken
  // place by definition, whatever the scheduled-start comparison says
  // (an early clock-in precedes its slot). A slot that cannot be
  // placed on the timeline at all (legacy records) stays "unknown",
  // never "in the future" — the same treatment the old gate gave it.
  const interval = slotIntervalMs(session.slot);
  const scheduledStartMs = interval ? interval.start : null;
  const clockInMs = session.clockInTime ? Date.parse(session.clockInTime) : NaN;
  const hasClockIn = session.clockedIn === true || Number.isFinite(clockInMs);
  const lessonUnderway = hasClockIn || session.handshakeVerified === true || session.status === 'In Progress';
  const startReached = scheduledStartMs !== null && Date.now() >= scheduledStartMs;
  if (!lessonUnderway && !startReached && scheduledStartMs !== null) {
    return res.status(409).json({ error: "This lesson has not taken place yet, so it cannot be completed." });
  }

  const now = new Date();
  const autoReleaseAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

  // Create Communication Book Diary Entry.
  // Only the teacher's own words may appear as a lesson report. When the
  // teacher wrote nothing (the plain "mark complete" path sends no body),
  // the entry is created as a clearly flagged system PLACEHOLDER with empty
  // fields — never generic filler text dressed up as the teacher's report.
  const hasText = (v) => typeof v === 'string' && v.trim().length > 0;
  const teacherWroteNote = hasText(classSummary) || hasText(homework) || hasText(topicsCovered) || hasText(nextFocus);
  const communicationBook = {
    id: `cb_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    sessionId: session.id,
    parentId: session.parentId,
    teacherId: session.teacherId,
    teacherName: session.teacherName || req.user.displayName || 'Educator',
    studentName: session.studentName || 'Student',
    subject: session.subject || 'Class',
    slot: session.slot,
    isPlaceholder: !teacherWroteNote,
    classSummary: hasText(classSummary) ? sanitizeText(classSummary) : '',
    homework: hasText(homework) ? sanitizeText(homework) : '',
    topicsCovered: hasText(topicsCovered) ? sanitizeText(topicsCovered) : '',
    studentEngagement: hasText(studentEngagement) ? studentEngagement : '',
    nextFocus: hasText(nextFocus) ? sanitizeText(nextFocus) : '',
    createdAt: now.toISOString()
  };

  await db.update('sessions', session.id, {
    status: "Completed",
    completedAt: now.toISOString(),
    autoReleaseAt,
    communicationBook
  });

  // Store entry in communication_books table for aggregate parent diary
  try {
    await db.insert('communication_books', communicationBook);
  } catch (e) {
    console.warn("Could not insert communication_books record:", e);
  }

  // Notify the parent on WhatsApp that the lesson report is ready
  // (Phase 1 template engine; env-gated). Skipped for placeholder
  // entries: there is no teacher note to point at yet. Deduped per
  // session, so the teacher's own communication-book write below can
  // never message the parent a second time.
  if (!communicationBook.isPlaceholder) {
    await notifyWhatsApp({
      event: 'lesson_report_ready',
      dedupeKey: `lesson_report_ready:${session.id}`,
      userId: session.parentId,
      context: { session },
    });
  }

  // Notify Parent in-app to rate, review, and view Communication Book.
  // The wording must match reality: a placeholder means no note was logged.
  if (communicationBook.isPlaceholder) {
    await createNotification(
      session.parentId,
      "session_completed",
      "Session Completed — Lesson Report Pending",
      `Your session with ${session.teacherName || 'your tutor'} is complete. The teacher has not written the Communication Book report for this lesson yet — it will appear in your diary as soon as they do.`
    );
  } else {
    await createNotification(
      session.parentId,
      "session_completed",
      "Session Completed & Communication Book Note Logged",
      `Your session with ${session.teacherName || 'your tutor'} is complete. The teacher logged today's Communication Book note & homework. Tap to view!`
    );
  }

  res.json({ 
    success: true, 
    message: "Session marked as completed & Communication Book note sent to parent.", 
    communicationBook,
    autoReleaseAt 
  });
});

// GET Communication Book entries for authenticated Parent or Teacher
app.get('/api/communication-books', authenticateToken, async (req, res) => {
  try {
    const userUid = req.user.uid;
    let entries = db.find('communication_books', cb =>
      cb.parentId === userUid || cb.teacherId === userUid || req.user.role === 'Admin'
    );
    // Also include any sessions with communicationBook that might not be in standalone table
    const sessionsWithNotes = db.find('sessions', s =>
      (s.parentId === userUid || s.teacherId === userUid || req.user.role === 'Admin') && s.communicationBook
    );
    for (const s of sessionsWithNotes) {
      if (!entries.some(e => e.sessionId === s.id)) {
        entries.push(s.communicationBook);
      }
    }

    entries.sort((a, b) => new Date(b.createdAt || b.submittedAt || 0) - new Date(a.createdAt || a.submittedAt || 0));
    const mySessions = db.find('sessions', x => x.parentId === userUid || x.teacherId === userUid || req.user.role === 'Admin');
    const summary = communicationBookSummary(mySessions, entries);
    res.json({ success: true, entries, summary: { noteCount: summary.noteCount, homeworkCount: summary.homeworkCount, pendingCount: summary.pendingCount } });
  } catch (err) {
    console.error("Failed to fetch communication books:", err);
    res.status(500).json({ error: "Failed to fetch communication book records." });
  }
});

// POST / Update Communication Book Entry specifically for a session
app.post('/api/sessions/:id/communication-book', authenticateToken, requireRole(['Teacher', 'Admin']), async (req, res) => {
  const { id } = req.params;
  const { classSummary, homework, topicsCovered, studentEngagement, nextFocus } = req.body || {};
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });
  if (session.teacherId !== req.user.uid && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access denied. Not the assigned tutor." });
  }

  const now = new Date();
  // Preserve only REAL prior content: a previous placeholder (or a legacy
  // entry carrying the old auto-filler sentence) contributes nothing, so a
  // teacher's first real write replaces it cleanly instead of inheriting
  // filler. The entry stops being a placeholder once a real summary exists.
  const LEGACY_CB_FILLER = 'Class completed successfully. Good participation and curriculum focus.';
  const prevBook = session.communicationBook || {};
  const prevIsPlaceholder = prevBook.isPlaceholder === true || prevBook.classSummary === LEGACY_CB_FILLER;
  const prevSummary = prevIsPlaceholder ? '' : (prevBook.classSummary || '');
  const finalSummary = classSummary ? sanitizeText(classSummary) : prevSummary;
  const communicationBook = {
    ...prevBook,
    id: prevBook.id || `cb_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    sessionId: session.id,
    parentId: session.parentId,
    teacherId: session.teacherId,
    teacherName: session.teacherName || req.user.displayName || 'Educator',
    studentName: session.studentName || 'Student',
    subject: session.subject || 'Class',
    slot: session.slot,
    isPlaceholder: !finalSummary,
    classSummary: finalSummary,
    homework: homework !== undefined ? sanitizeText(homework) : (prevIsPlaceholder ? '' : (prevBook.homework || '')),
    topicsCovered: topicsCovered ? sanitizeText(topicsCovered) : (prevIsPlaceholder ? '' : (prevBook.topicsCovered || '')),
    studentEngagement: studentEngagement || (prevIsPlaceholder ? '' : (prevBook.studentEngagement || '')),
    nextFocus: nextFocus !== undefined ? sanitizeText(nextFocus) : (prevBook.nextFocus || ''),
    updatedAt: now.toISOString(),
    createdAt: prevBook.createdAt || now.toISOString()
  };

  await db.update('sessions', session.id, { communicationBook });

  const existingEntry = db.findOne('communication_books', cb => cb.sessionId === session.id);
  if (existingEntry) {
    await db.update('communication_books', existingEntry.id, communicationBook);
  } else {
    await db.insert('communication_books', communicationBook);
  }

  // Notify the parent on WhatsApp that the lesson report is ready
  // (Phase 1 template engine; env-gated). Only when there is a real
  // teacher note to point at — a placeholder has nothing to show.
  // Deduped per session: later edits to the entry update the in-app
  // diary without re-messaging the parent.
  if (!communicationBook.isPlaceholder) {
    await notifyWhatsApp({
      event: 'lesson_report_ready',
      dedupeKey: `lesson_report_ready:${session.id}`,
      userId: session.parentId,
      context: { session },
    });
  }

  res.json({ success: true, message: "Communication book entry updated and sent to parent.", communicationBook });
});

// POST the structured Lesson Report for a session (Communication Book,
// spec 7 Dec 2026). Teacher-owner ONLY — not even Admin writes a report
// in the teacher's name. The report is stored as `lessonReport` on the
// session record and surfaces to the parent through the existing session
// reads (sign-off screen + lesson history).
//
// HARD RULE: this write NEVER touches escrow, status, or sign-off state,
// and the release paths never read `lessonReport` — sign-off and the 24h
// backstop work exactly as they do with no report present (pinned by
// tests/lessonReport.test.js).
app.post('/api/sessions/:id/report', authenticateToken, requireRole(['Teacher']), async (req, res) => {
  const { id } = req.params;
  const session = db.findOne('sessions', s => s.id === id);
  if (!session) return res.status(404).json({ error: "Session not found." });
  if (session.teacherId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Only the session's teacher can write its lesson report." });
  }
  if (!isLessonDelivered(session)) {
    return res.status(409).json({ error: "The lesson report can only be written after the lesson has ended." });
  }
  if (isLessonReportLocked(session)) {
    return res.status(409).json({ error: "This lesson report is locked — the parent has signed off or the 24-hour edit window has passed." });
  }

  const { value, errors } = validateLessonReportInput(req.body);
  if (errors) {
    return res.status(400).json({
      error: `Please complete the required report fields: ${errors.join(', ')}.`,
      missingFields: errors.filter(f => LESSON_REPORT_REQUIRED_FIELDS.includes(f))
    });
  }

  const nowIso = new Date().toISOString();
  const isFirstSubmission = !session.lessonReport;
  const lessonReport = buildLessonReport(session.lessonReport, {
    topicsCovered: sanitizeText(value.topicsCovered),
    strengths: sanitizeText(value.strengths),
    areasToImprove: sanitizeText(value.areasToImprove),
    homework: sanitizeText(value.homework),
    note: sanitizeText(value.note)
  }, nowIso);

  const updated = await db.update('sessions', session.id, { lessonReport });

  // First submission only: tell the parent the report is ready to read
  // before they sign off. Edits update silently — the parent's session
  // reads already carry the freshest copy.
  if (isFirstSubmission) {
    await createNotification(
      session.parentId,
      'lesson_report_ready',
      'Lesson Report Ready',
      `${session.teacherName || 'Your tutor'} has written the lesson report for ${session.studentName || 'your child'}'s ${session.subject || 'lesson'}. Read it in the lesson before you sign off.`
    );
  }

  res.json({ success: true, lessonReport, session: updated });
});

// POST Generate a Communication Book DRAFT for the teacher to review (L4-3)
// The draft is returned to the entry form only — it is NEVER saved or sent
// here. The teacher edits it and saves through the existing save routes,
// which is also what clears the entry's placeholder flag.
app.post('/api/ai/commbook-draft', authenticateToken, aiRateLimiter, requireRole(['Teacher', 'Admin']), async (req, res) => {
  const { sessionId, entryId } = req.body || {};
  let session = null;
  if (entryId) {
    const entry = db.findOne('communication_books', cb => cb.id === entryId);
    if (!entry) return res.status(404).json({ error: "Communication Book entry not found." });
    session = db.findOne('sessions', s => s.id === entry.sessionId);
  } else if (sessionId) {
    session = db.findOne('sessions', s => s.id === sessionId);
  }
  if (!session) {
    return res.status(404).json({ error: "Session not found." });
  }
  if (session.teacherId !== req.user.uid && req.user.role !== 'Admin') {
    return res.status(403).json({ error: "Access denied. Not the assigned tutor." });
  }

  try {
    const { draft, aiGenerated, source } = await generateCommBookDraft({ db, session });
    res.json({
      success: true,
      sessionId: session.id,
      draft,
      aiGenerated,
      source,
      note: aiGenerated
        ? 'AI draft — review and edit before saving.'
        : 'Template draft built from the session record — not AI. Review and edit before saving.'
    });
  } catch (err) {
    console.error("CommBook draft generation error:", err);
    res.status(500).json({ error: "Failed to generate a draft. Please write the entry manually." });
  }
});

// POST Submit Parent Review for Teacher
app.post('/api/reviews', authenticateToken, requireRole(['Parent']), async (req, res) => {
  const { teacherId, sessionId, rating, comment } = req.body;
  if (!teacherId || !rating) {
    return res.status(400).json({ error: "teacherId and rating (1-5) are required." });
  }

  if (!Number.isFinite(Number(rating)) || (comment !== undefined && (typeof comment !== 'string' || comment.length > 2000))) {
    return res.status(400).json({ error: "Please provide a rating from 1 to 5 and a comment of at most 2000 characters." });
  }
  const numRating = Math.min(5, Math.max(1, Number(rating)));
  const safeComment = comment ? sanitizeText(comment) : "";

  // A review exists ONLY for a real, completed, own lesson. The
  // sessionId used to be optional, so any parent account could post
  // unlimited reviews for any teacher without ever booking — the
  // public average was freely moveable.
  if (!sessionId) {
    return res.status(400).json({ error: "Reviews are tied to a completed lesson — please review from your lesson history." });
  }
  const reviewedSession = db.findOne('sessions', s => s.id === sessionId);
  if (!reviewedSession) {
    return res.status(404).json({ error: "Lesson not found." });
  }
  if (reviewedSession.parentId !== req.user.uid) {
    return res.status(403).json({ error: "Access denied. Not the parent on this booking." });
  }
  if (reviewedSession.teacherId !== teacherId) {
    return res.status(400).json({ error: "That lesson was with a different tutor." });
  }
  if (reviewedSession.status !== 'Completed') {
    return res.status(409).json({ error: "You can review this lesson once it is completed." });
  }
  const existing = db.findOne('reviews', r => r.sessionId === sessionId && r.parentId === req.user.uid);
  if (existing) {
    return res.status(409).json({ error: "You have already reviewed this lesson." });
  }

  const parentUser = db.findOne('users', u => u.uid === req.user.uid);
  const parentName = parentUser ? (parentUser.displayName || parentUser.email.split('@')[0]) : "Verified Parent";

  const newReview = await db.insert('reviews', {
    teacherId,
    sessionId: sessionId || null,
    parentId: req.user.uid,
    parentName,
    rating: numRating,
    comment: safeComment,
    date: new Date().toISOString()
  });

  // Recalculate the teacher's stored rating from ALL their real reviews
  // (either score field — see server/lib/reviews.js; the old inline math
  // read only `rating` and turned legacy reviews into NaN averages).
  const recomputed = await recomputeTeacherRating(db, teacherId);

  // Stamp the session so the parent's surfaces can show "Reviewed" and
  // stop offering the review step for this lesson.
  if (reviewedSession) {
    await db.update('sessions', reviewedSession.id, {
      reviewId: newReview.id,
      reviewedAt: new Date().toISOString()
    });
  }

  await createNotification(
    teacherId,
    "new_review",
    "New Parent Review Received",
    `${parentName} left you a ${numRating}-star rating!`
  );

  res.json({
    success: true,
    review: newReview,
    avgRating: recomputed ? recomputed.rating : numRating,
    totalReviews: recomputed ? recomputed.reviewsCount : 1
  });
});

// GET Fetch Reviews for Teacher (authentic reviews only, no fabricated data)
app.get('/api/teachers/:teacherId/reviews', async (req, res) => {
  const { teacherId } = req.params;
  // Same display gate as the profile: reviews of an incomplete or
  // admin-hidden teacher are not a public surface.
  const teacher = db.findOne('teachers', t => t.uid === teacherId || t.id === teacherId);
  if (!teacher || !isApprovedTeacher(teacher) || !isRegistrationComplete(teacher)
    || teacher.featured === false || teacher.hiddenByAdmin === true || isOwnerTestTeacher(teacher)) {
    return res.json({ success: true, reviews: [] });
  }
  const reviews = db.find('reviews', r => r.teacherId === teacherId)
    .map(r => ({
      // Allowlist, not denylist: only these fields are public.
      id: r.id,
      teacherId: r.teacherId,
      rating: r.rating ?? r.overallRating ?? null,
      comment: r.comment || '',
      reply: r.reply || null,
      parentName: r.parentName || 'Verified Parent',
      date: r.date || r.createdAt || null,
      createdAt: r.createdAt || r.date || null,
    }))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  res.json({ success: true, reviews });
});

// POST Generate AI Progress Report
app.post('/api/ai/progress-report', authenticateToken, aiRateLimiter, async (req, res) => {
  const { studentName, teacherNotes } = req.body;
  if (!studentName) {
    return res.status(400).json({ error: "studentName is required." });
  }

  // Ownership guard + scoping (F-06b, tightened Phase 6, 5 Dec 2026):
  // previously ANY authenticated account could pull ANY child's
  // grades by name, and the aggregation itself ran over EVERY record
  // carrying the name — a same-named stranger's grades fed the report
  // even when the caller legitimately taught a child of that name.
  // Now the target students are resolved first (the caller's own
  // children with this name; students linked to the caller as their
  // teacher through sessions; all of them for an Admin), and the
  // aggregation runs over those students' records only.
  const callerUid = req.user.uid;
  const nameLc = studentName.toLowerCase();
  const namedStudents = db.find('students', s => s.name?.toLowerCase() === nameLc);
  const targetStudents = req.user.role === 'Admin'
    ? namedStudents
    : namedStudents.filter((st) => st.parentUid === callerUid
      || db.findOne('sessions', (s) => s.teacherId === callerUid
        && (s.studentId === st.uid || (s.parentId === st.parentUid && String(s.studentName || '').toLowerCase() === nameLc))));
  if (req.user.role !== 'Admin' && targetStudents.length === 0) {
    return res.status(403).json({ error: "Access forbidden. Student is not associated with your account." });
  }
  const targetIds = new Set(targetStudents.map((s) => s.uid));
  const targetParentUids = new Set(targetStudents.map((s) => s.parentUid));
  const sessions = db.find('sessions', (s) => (s.studentId
    ? targetIds.has(s.studentId)
    : targetParentUids.has(s.parentId) && String(s.studentName || '').toLowerCase() === nameLc));
  const assignments = db.find('assignments', (a) => targetStudents.some((st) => assignmentBelongsToFamily(a, {
    parentUid: st.parentUid,
    studentIds: new Set([st.uid]),
    studentNamesLc: new Set([nameLc]),
    teacherIds: new Set(
      db.find('sessions', (s) => s.studentId === st.uid || (s.parentId === st.parentUid && String(s.studentName || '').toLowerCase() === nameLc))
        .map((s) => s.teacherId).filter(Boolean),
    ),
  })));

  const graded = assignments.filter(a => a.status === 'Graded');
  // Honest metric: the average exists ONLY when graded work exists. It
  // used to default to 85 with no graded assignments — an invented
  // figure that was fed to Gemini as the child's real average and
  // returned raw in the response JSON. Now it is null, the same
  // discipline as progressPassport.js (a missing average stays null).
  const avgGrade = graded.length > 0
    ? Math.round(graded.reduce((sum, g) => sum + (g.grade?.score || 0), 0) / graded.length)
    : null;

  const apiKey = process.env.GEMINI_API_KEY;
  let reportText = "";

  // Gemini is only asked to narrate when a real recorded average
  // exists. With no graded work there are no metrics to analyse, so
  // the endpoint answers with the honest data-only summary below —
  // the same state the no-key path has always produced.
  if (apiKey && avgGrade !== null) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent`;
      const payload = {
        contents: [{
          parts: [{
            text: `You are an AI Educational Specialist for EduVista Africa. Generate a detailed 4-point student progress report for parent review.
            Student Name: ${studentName}
            Average Grade: ${avgGrade}%
            Teacher Notes: ${teacherNotes || 'None provided.'}
            Graded Submissions: ${JSON.stringify(graded.map(g => ({ title: g.title, score: g.grade?.score })))}
            Provide concise sections for: 1. Academic Strengths, 2. Areas for Growth, 3. Attendance & Engagement, 4. Recommended Action Plan.`
          }]
        }]
      };

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      reportText = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
    } catch (e) {
      console.error("Gemini API progress report call error:", e);
    }
  }

  if (!reportText) {
    // Honest data-only summary from REAL records — no invented narrative.
    reportText = `### Academic Summary for ${studentName}\n\n` +
      `AI-generated narrative is currently unavailable, so this summary shows recorded data only.\n` +
      `**Recorded average assignment score**: ${graded.length > 0 ? avgGrade + '%' : 'No graded assignments recorded yet.'}\n` +
      `**Sessions on record**: ${sessions.length}.\n` +
      `**Teacher notes provided**: ${teacherNotes || 'None provided.'}`;
  }

  res.json({
    success: true,
    studentName,
    avgGrade,
    report: reportText,
    generatedAt: new Date().toISOString()
  });
});

// GET generate AI cognitive report
app.get('/api/parents/dashboard/:uid/ai-insight', authenticateToken, aiRateLimiter, requireOwnerOrAdmin, async (req, res) => {
  const { uid } = req.params;
  const { studentName } = req.query;

  if (!studentName) {
    return res.status(400).json({ error: "studentName query param is required" });
  }

  const student = db.findOne('students', s => s.parentUid === uid && s.name.toLowerCase() === studentName.toLowerCase());
  if (!student) {
    return res.status(403).json({ error: "Access forbidden. Student not associated with this parent profile." });
  }

  // Ownership-scoped aggregation (Phase 6, 5 Dec 2026): this
  // student's records only — a same-named stranger's sessions and
  // grades never feed the insight.
  const insightNameLc = studentName.toLowerCase();
  const sessions = db.find('sessions', s => (s.studentId
    ? s.studentId === student.uid
    : s.parentId === uid && s.studentName.toLowerCase() === insightNameLc));
  const assignments = db.find('assignments', a => assignmentBelongsToFamily(a, {
    parentUid: uid,
    studentIds: new Set([student.uid]),
    studentNamesLc: new Set([insightNameLc]),
    teacherIds: new Set(sessions.map(s => s.teacherId).filter(Boolean)),
  }));

  const graded = assignments.filter(a => a.status === 'Graded');
  const pending = assignments.filter(a => a.status !== 'Graded');
  const completedSessions = sessions.filter(s => s.status === 'Completed');

  // Honest metrics: each figure exists ONLY when its underlying
  // records exist. They used to default to 80 (average) and 95
  // (attendance) — invented figures the Gemini path fed into the
  // prompt as the child's real metrics and returned raw in the JSON.
  // Now both are null when there is no data, the same discipline as
  // parentDigest.js (a null attendance rate when no lesson reached an
  // outcome) and progressPassport.js (a null average with no scores).
  const avgGrade = graded.length > 0
    ? Math.round(graded.reduce((sum, g) => sum + (g.grade?.score || 0), 0) / graded.length)
    : null;

  const attendanceRate = sessions.length > 0
    ? Math.round((completedSessions.length / sessions.length) * 100)
    : null;

  // The honest response: real recorded metrics (null where none
  // exist) and a plain statement that no AI narrative is available.
  // The no-key path has always returned this shape; the Gemini path
  // returns it too when there is no recorded data at all to analyse.
  const honestInsightPayload = () => ({
    insight: null,
    unavailable: true,
    message: `AI insight is unavailable right now. Recorded data for ${studentName}: average score ${graded.length > 0 ? avgGrade + '/100' : 'not yet available (no graded assignments)'}, attendance ${sessions.length > 0 ? attendanceRate + '%' : 'not yet available (no sessions recorded)'}, ${completedSessions.length} completed session(s).`,
    timestamp: new Date().toISOString(),
    level: graded.length > 0 ? (avgGrade >= 90 ? "EXCEPTIONAL" : "HIGH COMPREHENSION") : "INSUFFICIENT DATA",
    avgGrade: graded.length > 0 ? avgGrade : null,
    attendanceRate: sessions.length > 0 ? attendanceRate : null
  });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    // No fabricated per-child narratives: return the real recorded metrics
    // and say plainly that AI narrative is unavailable.
    return res.json(honestInsightPayload());
  }

  if (avgGrade === null && attendanceRate === null) {
    // Nothing real to analyse: never ask Gemini to narrate invented
    // metrics — answer with the same honest state as the no-key path.
    return res.json(honestInsightPayload());
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent`;
    const payload = {
      contents: [{
        parts: [{
          text: `You are an expert pedagogical AI educational analyst. Analyze this student's learning analytics and write a concise, encouraging, and highly specific 3-line diagnostic weekly digest for their parent. Focus on concrete statistics and soft/hard skills.
          
          Student Name: ${studentName}
          Subject Metrics: Average assessment score of ${avgGrade !== null ? `${avgGrade}/100` : 'not yet available (no graded assignments)'}, Attendance rate of ${attendanceRate !== null ? `${attendanceRate}%` : 'not yet available (no sessions recorded)'}.
          Graded Assignments: ${JSON.stringify(graded.map(g => ({ title: g.title, score: g.grade?.score, feedback: g.grade?.feedback })))}
          Pending Assignments: ${JSON.stringify(pending.map(p => p.title))}
          Completed Sessions: ${completedSessions.length}`
        }]
      }]
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await response.json();
    const insightText = data.candidates?.[0]?.content?.parts?.[0]?.text || "Failed to parse cognitive metrics.";
    
    res.json({
      insight: insightText.trim(),
      timestamp: new Date().toISOString(),
      // With no graded work there is no comprehension level to claim —
      // the no-key path calls this INSUFFICIENT DATA, and so does this
      // path now (it used to fall through to "HIGH COMPREHENSION").
      level: avgGrade === null ? "INSUFFICIENT DATA" : (avgGrade >= 90 ? "EXCEPTIONAL" : "HIGH COMPREHENSION"),
      avgGrade,
      attendanceRate
    });
  } catch (err) {
    console.error("Gemini dashboard insight error:", err);
    res.status(500).json({ error: "Failed to generate AI weekly insight." });
  }
});

// App initialization status check
app.get('/api/status', (req, res) => {
  res.json({ status: "healthy", version: "2.0.0", message: "EduVista API Server Active." });
});

// Global API 404 handler (ensures JSON is always returned instead of HTML)
app.use((req, res, next) => {
  if (req.url.startsWith('/api') || req.url.startsWith('/auth')) {
    return res.status(404).json({ error: `API route not found: ${req.method} ${req.url}` });
  }
  next();
});

// Database offline fallback error handler (AI Studio requirement)
app.use((err, req, res, next) => {
  if (err.name === 'MongooseError' || err.name === 'MongoNetworkError' || (err.message && err.message.includes('buffering timed out'))) {
    console.warn('[AI Studio] Database offline — returning fallback response');
    if (req.method === 'GET') {
      return res.json(req.path.endsWith('s') || req.path.endsWith('s/') ? [] : {});
    }
    return res.status(503).json({ error: 'Service temporarily unavailable (database offline)' });
  }
  next(err);
});

// Global API error handler (prevents Express HTML crash pages)
app.use((err, req, res, next) => {
  console.error("Global API Error caught:", err);
  // Money-guard refusals (5 Dec 2026) carry their own safe, deliberate
  // message ("no money has moved — retry") and a 503: surface both
  // verbatim instead of the generic 5xx text, so a blocked money
  // operation never masquerades as a crash or, worse, a success.
  if (isMoneyGuardError(err)) {
    return res.status(503).json({ error: err.safeMessage, code: err.code });
  }
  // Verbose-error hygiene (F-13): internal error details are logged
  // server-side only. Client-facing 5xx responses get a generic
  // message; deliberate 4xx errors keep their (safe, intentional) text.
  const status = err.status || 500;
  res.status(status).json({ error: status >= 500 ? "An unexpected server error occurred." : (err.message || "Request failed.") });
});

// Start Server conditionally (only when run directly as standalone script)
const isDirectRun = Boolean(process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]);
if (isDirectRun && (process.env.NODE_ENV !== 'production' || !process.env.VERCEL)) {
  ensureDb().then(() => {
    // Run automated 24h escrow release check on startup
    runAutomatedEscrowReleaseCron().catch(e => console.error("[ESCROW CRON] Initial run error:", e));

    // Recurring automated escrow release worker (every 10 minutes).
    // The group-lesson cutoff settlement rides the same interval (on
    // Vercel the daily cron handler piggybacks it instead).
    setInterval(() => {
      runAutomatedEscrowReleaseCron().catch(e => console.error("[ESCROW CRON] Recurring run error:", e));
      runGroupClassCutoffSweep().catch(e => console.error("[GROUP CLASS] Recurring cutoff sweep error:", e));
    }, 10 * 60 * 1000);

    // Auto top-up reconcile sweeper (5 Dec 2026): boot run + recurring
    // sweep on the escrow pattern (default every 5 minutes,
    // TOPUP_SWEEP_INTERVAL_MS overrides). On Vercel this block does
    // not run — the daily cron handler piggybacks the same sweep, and
    // the browser return path is the primary automatic credit there.
    const runTopupSweepSafely = (source) => {
      runTopupReconcileSweep()
        .then(async (summary) => {
          try {
            await recordTopupSweepRun(db, { source, status: summary.guardRefused ? 'refused' : 'ok', summary });
          } catch (recordErr) {
            console.error("[TOPUP SWEEP] Run-record failed (sweep result unaffected):", recordErr);
          }
        })
        .catch(e => console.error("[TOPUP SWEEP] Run error:", e));
    };
    runTopupSweepSafely('boot');
    setInterval(() => runTopupSweepSafely('interval'), Number(process.env.TOPUP_SWEEP_INTERVAL_MS) || 5 * 60 * 1000);

    // Class-link nudge sweep (Option 1, 6 Dec 2026): boot run +
    // recurring sweep on the top-up pattern (default every 5 minutes,
    // CLASS_LINK_NUDGE_INTERVAL_MS overrides) — the 5-minute grain is
    // what lands the nudge ~1 hour before a lesson whose booking has
    // no usable class link. On Vercel this block does not run — the
    // daily cron handler piggybacks the same sweep as a backstop.
    const runClassLinkNudgeSafely = (source) => {
      maybeRunClassLinkNudgeSweep({ db })
        .then((summary) => {
          if (summary.sent > 0) console.log(`[CLASS LINK NUDGE] ${source}: nudged ${summary.sent} teacher(s) (${summary.eligible} due).`);
        })
        .catch(e => console.error("[CLASS LINK NUDGE] Run error:", e));
    };
    runClassLinkNudgeSafely('boot');
    setInterval(() => runClassLinkNudgeSafely('interval'), Number(process.env.CLASS_LINK_NUDGE_INTERVAL_MS) || 5 * 60 * 1000);

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`EduVista Africa Backend Server running on http://0.0.0.0:${PORT}`);
    });
  }).catch(err => {
    console.error("Database initialization failed, starting server with fallback...", err);
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`EduVista Africa Backend Server running on http://0.0.0.0:${PORT} (failed init fallback)`);
    });
  });
}

export { ensureDb, runAutomatedEscrowReleaseCron, runTopupReconcileSweep, enforceOwnerAdminRoles, runGroupClassCutoffSweep, settleGroupClassCutoff };
export default app;
