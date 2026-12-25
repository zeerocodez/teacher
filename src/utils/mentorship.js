// EduVistar Mentors Connect (25 Dec 2026) — shared constants and pure
// validation used by BOTH the React surface and the Express routes, so
// the form a family fills and the gate the server enforces can never
// drift apart. Original EduVistar copy; structure follows the brief in
// workspace/eduvistar/mentorship/EDUVISTAR_MENTORS_CONNECT_BRIEF_2026-12-25.md.

// The six pathway names Emmanuel asked to match from DNG Hub (25 Dec 2026).
export const MENTOR_TRACKS = [
  { id: 'career', name: 'Career', blurb: 'Course, university and career decisions made with someone who has walked the road.' },
  { id: 'business', name: 'Business', blurb: 'Enterprise thinking, money sense and the confidence to build something real.' },
  { id: 'academic', name: 'Academic', blurb: 'Study systems, exam preparation and subject choices that keep future doors open.' },
  { id: 'life-skills', name: 'Life Skills', blurb: 'Discipline, friendships, confidence and wise choices in the teenage years.' },
  { id: 'boys', name: 'Boys', blurb: 'Character, responsibility and healthy ambition, guided by a vetted male mentor.' },
  { id: 'girls', name: 'Girls', blurb: 'Confidence, character and ambition, guided by a vetted female mentor.' },
];

// Records submitted under the first-day track IDs keep working and are
// normalised to the current pathway IDs on validation.
const LEGACY_TRACK_IDS = {
  'career-university': 'career',
  'tech-business': 'business',
  'academic-exam': 'academic',
  'faith-character': 'life-skills',
  'creative-media': 'life-skills',
  'study-abroad': 'academic',
};
export function canonicalTrackId(id) { return LEGACY_TRACK_IDS[id] || id; }

export const MENTOR_PLANS = [
  { id: 'starter', name: 'Starter', sessionsPerMonth: 1, priceNgn: 15000, priceUsd: 30,
    features: ['1 × 60-minute one-on-one session monthly', 'Written goals plan after every session', 'Parent/guardian session summary'] },
  { id: 'growth', name: 'Growth', sessionsPerMonth: 2, priceNgn: 25000, priceUsd: 50, featured: true,
    features: ['2 × 60-minute one-on-one sessions monthly', 'Written goals plan + progress tracker', 'Parent/guardian session summaries', 'Priority mentor matching'] },
  { id: 'intensive', name: 'Intensive', sessionsPerMonth: 4, priceNgn: 45000, priceUsd: 90,
    features: ['4 × 60-minute one-on-one sessions monthly', 'Written goals plan + progress tracker', 'Parent/guardian session summaries', 'Exam/application season support'] },
];

export const MENTEE_MIN_AGE = 15;
export const MENTEE_MAX_AGE = 19;

const clean = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v || '');

// Age from date of birth at a reference date (defaults today).
export function ageFromDob(dob, at = new Date()) {
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  let age = at.getFullYear() - d.getFullYear();
  const m = at.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < d.getDate())) age -= 1;
  return age;
}

export function planById(id) { return MENTOR_PLANS.find(p => p.id === id) || null; }
export function trackById(id) { return MENTOR_TRACKS.find(t => t.id === canonicalTrackId(id)) || null; }

// Mentee registration validation. Returns { errors: {field: msg}, value }.
// Under-18s MUST carry guardian details + explicit consent; 18–19 may
// register independently (guardian optional).
export function validateMenteeRegistration(input = {}) {
  const errors = {};
  const value = {
    firstName: clean(input.firstName, 80),
    lastName: clean(input.lastName, 80),
    email: clean(input.email, 160).toLowerCase(),
    phone: clean(input.phone, 40),
    dateOfBirth: clean(input.dateOfBirth, 20),
    gender: clean(input.gender, 30),
    country: clean(input.country, 80) || 'Nigeria',
    city: clean(input.city, 80),
    school: clean(input.school, 160),
    classLevel: clean(input.classLevel, 60),
    trackId: clean(input.trackId, 60),
    goals: clean(input.goals, 2000),
    interests: clean(input.interests, 1000),
    preferredMentorGender: clean(input.preferredMentorGender, 30) || 'No preference',
    availability: clean(input.availability, 300),
    planId: clean(input.planId, 40) || 'starter',
    guardianName: clean(input.guardianName, 120),
    guardianRelationship: clean(input.guardianRelationship, 60),
    guardianEmail: clean(input.guardianEmail, 160).toLowerCase(),
    guardianPhone: clean(input.guardianPhone, 40),
    guardianConsent: input.guardianConsent === true,
    safeguardingAck: input.safeguardingAck === true,
    howHeard: clean(input.howHeard, 120),
  };
  value.trackId = canonicalTrackId(value.trackId);
  if (!value.firstName) errors.firstName = 'First name is required.';
  if (!value.lastName) errors.lastName = 'Last name is required.';
  if (!isEmail(value.email)) errors.email = 'A valid email address is required.';
  if (!value.phone) errors.phone = 'Phone / WhatsApp number is required.';
  const age = ageFromDob(value.dateOfBirth);
  if (age === null) errors.dateOfBirth = 'Date of birth is required.';
  else if (age < MENTEE_MIN_AGE || age > MENTEE_MAX_AGE) {
    errors.dateOfBirth = `Mentors Connect is for young people aged ${MENTEE_MIN_AGE}–${MENTEE_MAX_AGE}. This date of birth gives age ${age}.`;
  }
  value.age = age;
  value.isMinor = age !== null && age < 18;
  if (!trackById(value.trackId)) errors.trackId = 'Choose a mentorship track.';
  if (value.goals.length < 20) errors.goals = 'Tell us your goals in a little more detail (at least 20 characters) so we can match you well.';
  if (!planById(value.planId)) errors.planId = 'Choose a subscription plan.';
  if (value.isMinor) {
    if (!value.guardianName) errors.guardianName = 'Parent/guardian name is required for under-18 mentees.';
    if (!value.guardianRelationship) errors.guardianRelationship = 'Relationship to the mentee is required.';
    if (!isEmail(value.guardianEmail)) errors.guardianEmail = 'A valid parent/guardian email is required — consent and session summaries go there.';
    if (!value.guardianPhone) errors.guardianPhone = 'Parent/guardian phone / WhatsApp is required.';
    if (!value.guardianConsent) errors.guardianConsent = 'Parent/guardian consent is required before an under-18 mentee can be matched or booked.';
  }
  if (!value.safeguardingAck) errors.safeguardingAck = 'Please confirm you understand sessions happen only on scheduled EduVistar links, with no private messaging.';
  return { errors, value, ok: Object.keys(errors).length === 0 };
}

export function validateMentorApplication(input = {}) {
  const errors = {};
  const value = {
    firstName: clean(input.firstName, 80),
    lastName: clean(input.lastName, 80),
    email: clean(input.email, 160).toLowerCase(),
    phone: clean(input.phone, 40),
    country: clean(input.country, 80) || 'Nigeria',
    city: clean(input.city, 80),
    headline: clean(input.headline, 160),
    profession: clean(input.profession, 160),
    organisation: clean(input.organisation, 160),
    yearsExperience: Number(input.yearsExperience),
    trackIds: Array.isArray(input.trackIds) ? [...new Set(input.trackIds.map(canonicalTrackId).filter(id => trackById(id)))] : [],
    expertise: clean(input.expertise, 1000),
    bio: clean(input.bio, 3000),
    qualifications: clean(input.qualifications, 1000),
    linkedin: clean(input.linkedin, 300),
    languages: clean(input.languages, 200),
    availability: clean(input.availability, 300),
    maxMentees: Number(input.maxMentees) || 3,
    referenceName: clean(input.referenceName, 120),
    referenceContact: clean(input.referenceContact, 200),
    codeOfConductAck: input.codeOfConductAck === true,
    safeguardingAck: input.safeguardingAck === true,
  };
  if (!value.firstName) errors.firstName = 'First name is required.';
  if (!value.lastName) errors.lastName = 'Last name is required.';
  if (!isEmail(value.email)) errors.email = 'A valid email address is required.';
  if (!value.phone) errors.phone = 'Phone / WhatsApp number is required.';
  if (!value.headline) errors.headline = 'A short professional headline is required (shown on your mentor profile).';
  if (!value.profession) errors.profession = 'Your profession is required.';
  if (!Number.isFinite(value.yearsExperience) || value.yearsExperience < 2) errors.yearsExperience = 'Mentors need at least 2 years of professional experience.';
  if (value.trackIds.length === 0) errors.trackIds = 'Choose at least one mentorship track.';
  if (value.bio.length < 120) errors.bio = 'Your bio needs a little more detail (at least 120 characters) — families read this before choosing.';
  if (!value.referenceName || !value.referenceContact) errors.referenceName = 'A referee name and contact are required for vetting.';
  if (!value.codeOfConductAck) errors.codeOfConductAck = 'Please agree to the mentor code of conduct.';
  if (!value.safeguardingAck) errors.safeguardingAck = 'Please confirm the safeguarding rules: scheduled links only, guardian notified, no private contact with minors.';
  if (value.maxMentees < 1 || value.maxMentees > 20) value.maxMentees = 3;
  return { errors, value, ok: Object.keys(errors).length === 0 };
}

// Public mentor view — never leaks contact details or vetting internals.
export function publicMentorView(m) {
  if (!m) return null;
  return {
    id: m.id,
    name: `${m.firstName || ''} ${m.lastName || ''}`.trim(),
    headline: m.headline || '',
    profession: m.profession || '',
    organisation: m.organisation || '',
    city: m.city || '',
    country: m.country || '',
    yearsExperience: m.yearsExperience || null,
    trackIds: [...new Set((m.trackIds || []).map(canonicalTrackId))],
    expertise: m.expertise || '',
    bio: m.bio || '',
    languages: m.languages || '',
    photoUrl: m.photoUrl || '',
    featured: m.featured === true,
  };
}

export const MENTOR_STATUSES = ['pending', 'approved', 'rejected', 'suspended'];
export const MENTEE_STATUSES = ['registered', 'consent_pending', 'matched', 'active', 'paused', 'completed'];
export const BOOKING_STATUSES = ['pending_confirmation', 'confirmed', 'completed', 'cancelled', 'no_show'];

// A booking may only be created when: mentee exists, minor consent is on
// file, mentor is approved, and the slot is in the future.
export function bookingEligibility({ mentee, mentor, startsAt, now = new Date() }) {
  if (!mentee) return { ok: false, error: 'Mentee registration not found. Register first, then book.' };
  if (mentee.isMinor && mentee.guardianConsent !== true) {
    return { ok: false, error: 'Parent/guardian consent must be on file before an under-18 mentee can book a session.' };
  }
  if (!mentor) return { ok: false, error: 'Mentor not found.' };
  if (mentor.status !== 'approved') return { ok: false, error: 'This mentor is not yet approved for sessions.' };
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) return { ok: false, error: 'Choose a valid session date and time.' };
  if (start.getTime() <= now.getTime()) return { ok: false, error: 'Session time must be in the future.' };
  return { ok: true };
}
