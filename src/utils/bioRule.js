// ── EduVistar teacher bio (About) rule — ONE canonical implementation ──────
// Used by TeacherOnboarding, TeacherDashboard, Marketplace and the server
// onboard endpoint so a teacher can never "complete" onboarding with a bio
// the rest of the platform treats as missing.
//
// The minimum matches the Marketplace visibility threshold: a profile whose
// bio is shorter than this is not listed, so accepting a shorter bio at
// onboarding would create onboarded-but-invisible teachers.

export const MIN_BIO_CHARS = 25;

// Maximum (Emmanuel, 4 Dec 2026 — corrected from 1,000 to 600 the same
// day): a real bio ran to thousands of characters and filled the
// intro-video modal and the profile as an unreadable wall. 600
// characters ≈ 100 words — room for qualifications, method and
// experience, not an essay. The cap is enforced on every SAVE (client
// counter + server 400); a bio already stored over the limit is never
// truncated or delisted — its owner is held to the cap the next time
// they edit and save their profile.
export const MAX_BIO_CHARS = 600;

export function bioLength(bio) {
  return typeof bio === 'string' ? bio.trim().length : 0;
}

export function isBioValid(bio) {
  return bioLength(bio) >= MIN_BIO_CHARS;
}

export function isBioWithinMax(bio) {
  return bioLength(bio) <= MAX_BIO_CHARS;
}

export function bioTooLongMessage(bio) {
  const len = bioLength(bio);
  const over = len - MAX_BIO_CHARS;
  return `Your bio is ${len} characters — the maximum is ${MAX_BIO_CHARS}. Please shorten it by ${over} character${over === 1 ? '' : 's'} before saving.`;
}

// Save-time verdict: null when the bio may be saved, otherwise the
// exact message to show (too short OR too long). Listing visibility
// keeps using isBioValid alone, so an existing over-limit bio stays
// listed until its owner next saves.
export function bioSaveError(bio) {
  if (!isBioValid(bio)) return bioErrorMessage(bio);
  if (!isBioWithinMax(bio)) return bioTooLongMessage(bio);
  if (isPlatformBioBoilerplate(bio)) return bioBoilerplateMessage();
  return null;
}

// ── Platform boilerplate is never a bio (5 Dec 2026) ──────────────────
// A live teacher's bio WAS the Classes helper sentence below, verbatim
// (141 characters): the profile forms print that guidance directly
// above the bio field, the sentence reached the field, and every save
// path carried it faithfully — nothing anywhere distinguished the
// teacher's own words from the platform's instructional copy, so the
// guidance was stored and published as the teacher's bio. These are
// the instructional strings the profile forms print around the bio
// field; a bio matching one (whitespace/case-normalised) is refused
// at every save — onboarding, dashboard profile save, admin edit,
// and the server endpoints behind them.
export const PLATFORM_BIO_BOILERPLATE = [
  "Optional — pick the exact classes you teach. Parents searching by a child's class find you by these; leave blank and your stages still apply.",
  `Shown to parents on your profile. Minimum ${MIN_BIO_CHARS} characters — shorter bios are not listed. Maximum ${MAX_BIO_CHARS} characters.`,
  `Parents read this on your public profile. Bios under ${MIN_BIO_CHARS} characters are not listed in the marketplace; the maximum is ${MAX_BIO_CHARS} characters.`,
];

const normalizeBioText = (v) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().toLowerCase();
const BOILERPLATE_NORMALIZED = new Set(PLATFORM_BIO_BOILERPLATE.map(normalizeBioText));

export function isPlatformBioBoilerplate(bio) {
  const n = normalizeBioText(bio);
  return n.length > 0 && BOILERPLATE_NORMALIZED.has(n);
}

export function bioBoilerplateMessage() {
  return "That text is the form's own guidance, not your bio — please write a few sentences about yourself, in your own words.";
}

export function bioErrorMessage(bio) {
  const len = bioLength(bio);
  if (len === 0) {
    return `Please write your About / bio — parents read it before booking. It must be at least ${MIN_BIO_CHARS} characters.`;
  }
  return `Your bio is ${len} of the minimum ${MIN_BIO_CHARS} characters — parents read it before booking, and shorter bios are not listed in the marketplace.`;
}
