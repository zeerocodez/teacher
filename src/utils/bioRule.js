// ── EduVistar teacher bio (About) rule — ONE canonical implementation ──────
// Used by TeacherOnboarding, TeacherDashboard, Marketplace and the server
// onboard endpoint so a teacher can never "complete" onboarding with a bio
// the rest of the platform treats as missing.
//
// The minimum matches the Marketplace visibility threshold: a profile whose
// bio is shorter than this is not listed, so accepting a shorter bio at
// onboarding would create onboarded-but-invisible teachers.

export const MIN_BIO_CHARS = 25;

export function bioLength(bio) {
  return typeof bio === 'string' ? bio.trim().length : 0;
}

export function isBioValid(bio) {
  return bioLength(bio) >= MIN_BIO_CHARS;
}

export function bioErrorMessage(bio) {
  const len = bioLength(bio);
  if (len === 0) {
    return `Please write your About / bio — parents read it before booking. It must be at least ${MIN_BIO_CHARS} characters.`;
  }
  return `Your bio is ${len} of the minimum ${MIN_BIO_CHARS} characters — parents read it before booking, and shorter bios are not listed in the marketplace.`;
}
