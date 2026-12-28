// ── Teacher public username rules (share kit) ─────────────────────────────
// One source of truth for what a teacher's public username may be, shared
// by the dashboard form (live feedback) and the server (the actual gate).
// A username becomes the teacher's public URL — /teacher/<username> — the
// link they print on flyers and share on WhatsApp, so the rules keep it
// short, typeable and impossible to confuse with an email address or a
// platform page.
//
// Facts only, no side effects: validateUsername returns either the
// normalised username or ONE user-facing error string. The server returns
// that string verbatim and the dashboard shows it verbatim, so a teacher
// never sees two different explanations of the same rule.

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

// Canonical public origin for teacher profile links — the same origin the
// server's SEO meta uses (server/lib/teacherMeta.js SITE_ORIGIN) and the
// admin dashboard already prints in share messages.
export const TEACHER_SITE_ORIGIN = 'https://eduvistar.com';

export function teacherProfileUrl(username) {
  const clean = normalizeUsername(username);
  return clean ? `${TEACHER_SITE_ORIGIN}/teacher/${clean}` : '';
}

// Shareable referral link for a verified teacher's public profile
// (Modesayo feedback, 28 Dec 2026): the canonical profile URL carrying
// ?ref=<username>, so a parent sharing the tutor onwards shares an
// EduVistar link — never the tutor's private social profiles, which are
// no longer rendered or served on public surfaces. App.jsx already
// captures ?ref into localStorage (`eduvista_ref`) for registration
// attribution (`referredBy`, inert data only — no earnings programme).
export function teacherReferralUrl(username) {
  const clean = normalizeUsername(username);
  return clean ? `${teacherProfileUrl(clean)}?ref=${encodeURIComponent(clean)}` : '';
}

// Normalisation mirrors how the public routes already interpret the
// :username param: an optional leading "@", case-insensitive, trimmed.
export function normalizeUsername(raw) {
  return String(raw ?? '').trim().replace(/^@+/, '').toLowerCase().trim();
}

// Words a teacher may never claim: platform pages and surfaces, so a
// profile URL can never impersonate one (/teacher/admin, /teacher/api…).
export const RESERVED_USERNAMES = new Set([
  // Required platform words
  'admin', 'api', 'teacher', 'teachers', 'login', 'logout', 'register',
  'signup', 'support', 'help', 'eduvistar', 'official', 'staff', 'settings',
  'dashboard',
  // App surfaces and routes that exist today
  'about', 'academy', 'assets', 'b2b', 'blog', 'book', 'booking', 'bookings',
  'careers', 'classroom', 'closecraft', 'community', 'concierge', 'contact',
  'directory', 'discover', 'edu', 'eduvista', 'explore', 'faq', 'features',
  'forgot-password', 'home', 'index', 'jobs', 'leaderboard', 'lessons',
  'marketplace', 'messages', 'notifications', 'onboarding', 'parent',
  'parents', 'pricing', 'privacy', 'profile', 'profiles', 'public',
  'reset-password', 'reviews', 'schools', 'search', 'session', 'sessions',
  'sitemap', 'student', 'students', 'team', 'terms', 'tutor', 'tutors',
  'upload', 'uploads', 'user', 'users', 'verify', 'verify-email', 'wallet',
  // Impersonation / infrastructure bait
  'abuse', 'account', 'accounts', 'billing', 'legal', 'mail', 'me',
  'moderator', 'new', 'noreply', 'no-reply', 'postmaster', 'root',
  'security', 'system', 'verified', 'webmaster', 'www',
]);

export const USERNAME_ERRORS = {
  empty: 'Please enter a username.',
  email: "Your username can't be an email address. Pick a short public name instead.",
  length: `Usernames must be between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH} characters.`,
  start: 'Usernames must start with a letter.',
  charset: "Usernames can only use lowercase letters, numbers and single hyphens, and can't end with a hyphen.",
  reserved: 'That username is reserved. Please choose another.',
  taken: 'This username is already taken. Please choose another.',
};

const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Returns { ok: true, username } or { ok: false, error }.
export function validateUsername(raw) {
  const original = String(raw ?? '').trim();
  if (!original) return { ok: false, error: USERNAME_ERRORS.empty };

  // An email address in the field is the classic bad slug (it produced
  // /teacher/blessingakpansunday01gmailcom-style links). A single leading
  // "@" is a handle, not an email; any other "@" means an address.
  const withoutHandle = original.replace(/^@/, '');
  if (withoutHandle.includes('@') || EMAIL_LIKE.test(original)) {
    return { ok: false, error: USERNAME_ERRORS.email };
  }

  const username = normalizeUsername(original);
  if (username.length < USERNAME_MIN_LENGTH || username.length > USERNAME_MAX_LENGTH) {
    return { ok: false, error: USERNAME_ERRORS.length };
  }
  if (!/^[a-z]/.test(username)) {
    return { ok: false, error: USERNAME_ERRORS.start };
  }
  if (!/^[a-z0-9-]+$/.test(username) || username.includes('--') || username.endsWith('-')) {
    return { ok: false, error: USERNAME_ERRORS.charset };
  }
  if (RESERVED_USERNAMES.has(username)) {
    return { ok: false, error: USERNAME_ERRORS.reserved };
  }
  return { ok: true, username };
}
