// Teacher sign-up orchestration: register the account, then store the
// freshly issued session token.
//
// Product shape (Emmanuel, 1 Dec 2026): sign-up collects DATA, not
// files. Vetting documents (CV / government ID / degree) and the intro
// video are requested AFTER sign-up, inside TeacherOnboarding, where
// the post-auth upload path (uploadFileHosted with a real session
// token) already works. Sign-up therefore has no file phase at all —
// the held-file machinery that PR #35 added here existed only to work
// around uploads being attempted before the account existed, and it is
// retired with the step that needed it.
//
// What sign-up MUST do instead is save everything it asks. The register
// endpoint (POST /api/auth/register) creates the teacher record from
// the request body, so buildTeacherRegisterPayload() below is the
// single assembly point for that body: every field the wizard collects
// is in it, in the shape the endpoint persists. (An earlier version of
// the wizard collected rate / currency / timezone / classroom link /
// recording tool at step 3 and then never sent them — the record was
// created with server defaults and onboarding asked for them all over
// again.)
//
// Ordering discipline kept from PR #35: registration happens FIRST and
// the token is stored before the caller routes onward, and a failed or
// session-less registration aborts before anything is stored — there
// is deliberately no fabricated fallback session here.
import { normalizeUsername } from './teacherUsername.js';
import { normalizeSocialUrl, normalizeSocialLinks } from './socialLinks.js';
import { normalizeYearsExperience } from './yearsExperience.js';

// Assemble the POST /api/auth/register body for a teacher sign-up.
// `rate` is in MAJOR units (e.g. ₦4,000) — the register endpoint
// converts to minor units when it creates the record. No file URLs are
// ever part of sign-up: documents and the intro video are onboarding's
// job, and the endpoint rejects temporary blob:/data: URLs anyway.
// The NIN / Gov ID NUMBER is likewise NOT collected at sign-up
// (Emmanuel, 1 Dec 2026): it is identity material, collected after
// sign-up through the consent-based verification step — sign-up never
// sends a `nin` key.
export function buildTeacherRegisterPayload({
  email,
  name,
  username,
  country,
  password,
  referredBy,
  uid,
  eliteCertificate,
  whatsapp,
  linkedin,
  socialLinks,
  rate,
  yearsExperience,
  currency,
  timezone,
  classroomLink,
  recordingTool,
} = {}) {
  // Social URLs are stored canonical: a teacher who typed
  // "www.linkedin.com/in/name" or "linkedin.com/in/name" gets the full
  // https:// URL stored, exactly as if they had typed it in full.
  const normalizedLinkedin = linkedin ? normalizeSocialUrl(linkedin) : linkedin;
  const mergedSocial = { ...normalizeSocialLinks(socialLinks || {}), ...(normalizedLinkedin ? { linkedin: normalizedLinkedin } : {}) };
  return {
    email,
    displayName: name,
    username: username ? normalizeUsername(username) : username,
    role: 'Teacher',
    country,
    password,
    ...(referredBy ? { referredBy } : {}),
    ...(uid ? { uid } : {}),
    eliteCertificate,
    whatsapp,
    linkedin: normalizedLinkedin,
    socialLinks: mergedSocial,
    rate,
    // Years of experience is compulsory for teachers (Emmanuel, 4 Dec
    // 2026): carried in canonical numeric form; null when the wizard
    // has no sane value, which the register endpoint refuses.
    yearsExperience: normalizeYearsExperience(yearsExperience),
    currency,
    timezone,
    classroomLink,
    recordingTool,
  };
}

// Run the teacher sign-up sequence. registerAccount() performs the
// caller's account creation (Firebase + POST /api/auth/register) and
// must resolve to the server session { uid, token, data }; a rejection
// — or a session without a token — aborts before anything is stored.
// On success the freshly issued token is stored (the same localStorage
// key the login flow uses) and the session is returned for routing.
export async function runTeacherSignup({
  registerAccount,
  storeToken = (token) => { try { localStorage.setItem('eduvista_token', token); } catch { /* storage unavailable — the caller still routes with the in-memory session */ } },
} = {}) {
  const session = await registerAccount();
  if (!session || !session.token || !session.uid) {
    throw new Error('Registration did not return a session. Please try again.');
  }
  storeToken(session.token);
  return { session };
}

export default runTeacherSignup;
