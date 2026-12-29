// EduVistar Mentors Connect (25 Dec 2026): shared constants and pure
// validation used by BOTH the React surface and the Express routes, so
// the form a family fills and the gate the server enforces can never
// drift apart. Original EduVistar copy; structure follows the brief in
// workspace/eduvistar/mentorship/EDUVISTAR_MENTORS_CONNECT_BRIEF_2026-12-25.md.

import {
  TUTOR_QUESTIONS, MIN_TUTOR_QUESTION_ANSWER_CHARS,
  MAX_TUTOR_QUESTION_ANSWER_CHARS, validateIntroVideoUpload,
} from './teacherApplication.js';
import { VIDEO_STANDARD } from './mediaStandards.js';
import { normaliseSocialLinks, normalizeSocialUrl, validateSocialLinks } from './socialLinks.js';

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

// Pricing (Modesayo round 3, 28 Dec 2026): $30 = 3 sessions/month,
// $60 = 5/month (Growth was $50), $90 = 9/month.
export const MENTOR_PLANS = [
  { id: 'starter', name: 'Starter', sessionsPerMonth: 3, priceNgn: 15000, priceUsd: 30,
    features: ['3 × 60-minute one-on-one sessions monthly', 'Written goals plan + progress tracker', 'Parent/guardian session summary'] },
  { id: 'growth', name: 'Growth', sessionsPerMonth: 5, priceNgn: 25000, priceUsd: 60, featured: true,
    features: ['5 × 60-minute one-on-one sessions monthly', 'Written goals plan + progress tracker', 'Parent/guardian session summaries', 'Priority mentor matching'] },
  { id: 'intensive', name: 'Intensive', sessionsPerMonth: 9, priceNgn: 45000, priceUsd: 90,
    features: ['9 × 60-minute one-on-one sessions monthly', 'Written goals plan + progress tracker', 'Parent/guardian session summaries', 'Exam/application season support'] },
];

export const MENTEE_MIN_AGE = 15;
export const MENTEE_MAX_AGE = 19;
// Mentors must be at least 25 (28 Dec 2026): enforced here, so the
// form and the server route share the one rule.
export const MENTOR_MIN_AGE = 25;
export const MENTOR_MAX_AGE = 100;

// Four interview questions, reused verbatim from the teacher
// application (TUTOR_QUESTIONS in teacherApplication.js: the first
// four of its five staged questions), with the teacher answer floor.
export const MENTOR_INTERVIEW_QUESTIONS = TUTOR_QUESTIONS.slice(0, 4);
export const MIN_MENTOR_INTERVIEW_ANSWER_CHARS = MIN_TUTOR_QUESTION_ANSWER_CHARS;

// 1-minute intro video: the platform's existing video standard
// (mediaStandards VIDEO_STANDARD: 45–75 seconds is accepted).
export const MENTOR_INTRO_VIDEO_MIN_SECONDS = VIDEO_STANDARD.minSeconds;
export const MENTOR_INTRO_VIDEO_MAX_SECONDS = VIDEO_STANDARD.maxSeconds;

// Weekly availability calendar: same day/slot shape as the teacher
// onboarding "Weekly Booking Hours Calendar" (on-the-hour and
// half-hour starts, 9:00 AM–6:30 PM).
export const MENTOR_AVAILABILITY_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MENTOR_AVAILABILITY_SLOTS = ['9:00 AM', '9:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM', '12:00 PM', '12:30 PM', '1:00 PM', '1:30 PM', '2:00 PM', '2:30 PM', '3:00 PM', '3:30 PM', '4:00 PM', '4:30 PM', '5:00 PM', '5:30 PM', '6:00 PM', '6:30 PM'];

// Keep only known days/slots, de-duplicated, in canonical order.
export function sanitizeAvailabilityCalendar(input) {
  const src = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {};
  const out = {};
  for (const day of MENTOR_AVAILABILITY_DAYS) {
    const slots = Array.isArray(src[day]) ? src[day] : [];
    const kept = MENTOR_AVAILABILITY_SLOTS.filter(slot => slots.includes(slot));
    if (kept.length) out[day] = kept;
  }
  return out;
}
export function availabilityCalendarSummary(calendar) {
  const clean = sanitizeAvailabilityCalendar(calendar);
  return MENTOR_AVAILABILITY_DAYS
    .filter(day => clean[day]?.length)
    .map(day => `${day} ${clean[day].join(', ')}`)
    .join(' · ');
}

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
    if (!isEmail(value.guardianEmail)) errors.guardianEmail = 'A valid parent/guardian email is required: consent and session summaries go there.';
    if (!value.guardianPhone) errors.guardianPhone = 'Parent/guardian phone / WhatsApp is required.';
    if (!value.guardianConsent) errors.guardianConsent = 'Parent/guardian consent is required before an under-18 mentee can be matched or booked.';
  }
  if (!value.safeguardingAck) errors.safeguardingAck = 'Please confirm you understand sessions happen only on scheduled EduVistar links, with no private messaging.';
  return { errors, value, ok: Object.keys(errors).length === 0 };
}

const SOCIAL_KEYS = ['linkedin', 'instagram', 'x', 'facebook', 'tiktok', 'youtube', 'other'];
// Hosted-media URLs only: an https URL or one of our own upload paths.
// blob:/data: exist only in the uploader's browser and can never be
// vetted or displayed, so they are refused at capture.
const isHostedMediaUrl = (v) => /^https:\/\/[^\s]+$/i.test(v || '') || /^\/(uploads|mentors)\/[^\s]+$/.test(v || '');
const isWebUrl = (v) => {
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.hostname.includes('.'); }
  catch { return false; }
};

export function validateMentorApplication(input = {}) {
  const errors = {};
  // ONE track only (28 Dec 2026). Accept the new single trackId or a
  // legacy trackIds array; more than one distinct track is an error,
  // never silently trimmed. value.trackIds stays as [trackId] so the
  // directory filter, public view and admin records keep working.
  const requestedTracks = [...new Set([
    ...(typeof input.trackId === 'string' && input.trackId.trim() ? [canonicalTrackId(input.trackId.trim())] : []),
    ...(Array.isArray(input.trackIds) ? input.trackIds.map(id => canonicalTrackId(String(id).trim())) : []),
  ].filter(Boolean))];
  const trackId = requestedTracks.length === 1 ? requestedTracks[0] : '';
  // Social / LinkedIn: at least one active profile, any platform
  // (shared socialLinks rule); the legacy linkedin field stays synced.
  const socialLinks = Object.fromEntries(
    Object.entries(normaliseSocialLinks(input)).filter(([k]) => SOCIAL_KEYS.includes(k)));
  const availabilityCalendar = sanitizeAvailabilityCalendar(
    input.availabilityCalendar ?? (typeof input.availability === 'object' ? input.availability : null));
  const interviewAnswers = {};
  for (const { key } of MENTOR_INTERVIEW_QUESTIONS) {
    const raw = input.interviewAnswers && typeof input.interviewAnswers === 'object'
      ? input.interviewAnswers[key] : '';
    interviewAnswers[key] = clean(raw, MAX_TUTOR_QUESTION_ANSWER_CHARS);
  }
  const introVideoUrl = clean(input.introVideoUrl || input.introVideoUploadUrl, 1000);
  const introVideoDurationSeconds = Number(
    input.introVideoDurationSeconds ?? input.introVideoUploadDurationSeconds);
  const value = {
    firstName: clean(input.firstName, 80),
    lastName: clean(input.lastName, 80),
    email: clean(input.email, 160).toLowerCase(),
    phone: clean(input.phone, 40),
    age: Number(input.age),
    photoUrl: clean(input.photoUrl, 1000),
    country: clean(input.country, 80) || 'Nigeria',
    city: clean(input.city, 80),
    headline: clean(input.headline, 160),
    profession: clean(input.profession, 160),
    organisation: clean(input.organisation, 160),
    yearsExperience: Number(input.yearsExperience),
    trackId,
    trackIds: trackId ? [trackId] : [],
    expertise: clean(input.expertise, 1000),
    bio: clean(input.bio, 3000),
    qualifications: clean(input.qualifications, 1000),
    portfolioUrl: normalizeSocialUrl(clean(input.portfolioUrl || input.portfolioLink, 500)),
    portfolioWorks: clean(input.portfolioWorks, 2000),
    socialLinks,
    linkedin: socialLinks.linkedin || '',
    languages: clean(input.languages, 200),
    availabilityCalendar,
    // Derived summary keeps the legacy string field (admin display,
    // older records) truthful to the calendar actually picked.
    availability: availabilityCalendarSummary(availabilityCalendar),
    timezone: clean(input.timezone, 80) || 'Africa/Lagos',
    bankName: clean(input.bankName, 120),
    accountNumber: clean(input.accountNumber, 40).replace(/[\s-]/g, ''),
    interviewAnswers,
    introVideoUrl,
    introVideoDurationSeconds: Number.isFinite(introVideoDurationSeconds)
      ? Math.round(introVideoDurationSeconds * 10) / 10 : null,
    maxMentees: Number(input.maxMentees) || 3,
    referenceName: clean(input.referenceName, 120),
    referenceContact: clean(input.referenceContact, 200),
    references: (Array.isArray(input.references) ? input.references : [])
      .slice(0, 5)
      .map(r => ({ name: clean(r?.name, 120), relationship: clean(r?.relationship, 120), contact: clean(r?.contact, 200) }))
      .filter(r => r.name || r.relationship || r.contact),
    identityDocumentType: clean(input.identityDocumentType, 60),
    identityDocumentRef: clean(input.identityDocumentRef, 80),
    cvUrl: clean(input.cvUrl, 1000),
    cvFileName: clean(input.cvFileName, 200),
    codeOfConductAck: input.codeOfConductAck === true,
    safeguardingAck: input.safeguardingAck === true,
  };
  if (!value.firstName) errors.firstName = 'First name is required.';
  if (!value.lastName) errors.lastName = 'Last name is required.';
  if (!isEmail(value.email)) errors.email = 'A valid email address is required.';
  if (!value.phone) errors.phone = 'Phone / WhatsApp number is required.';
  if (!Number.isInteger(value.age) || value.age < MENTOR_MIN_AGE || value.age > MENTOR_MAX_AGE) {
    errors.age = `Mentors must be at least ${MENTOR_MIN_AGE} years old. Please enter your age.`;
  }
  if (!isHostedMediaUrl(value.photoUrl)) {
    errors.photoUrl = 'Upload a clear profile picture: it is shown on your mentor profile.';
  }
  if (!value.headline) errors.headline = 'A short professional headline is required (shown on your mentor profile).';
  if (!value.profession) errors.profession = 'Your profession is required.';
  if (!Number.isFinite(value.yearsExperience) || value.yearsExperience < 2) errors.yearsExperience = 'Mentors need at least 2 years of professional experience.';
  if (requestedTracks.length === 0) errors.trackIds = 'Choose your mentorship track: one track only.';
  else if (requestedTracks.length > 1) errors.trackIds = 'Choose only ONE mentorship track.';
  else if (!trackById(trackId)) errors.trackIds = 'Choose your mentorship track: one track only.';
  if (value.bio.length < 120) errors.bio = 'Your bio needs a little more detail (at least 120 characters): families read this before choosing.';
  if (!value.portfolioUrl && !value.portfolioWorks) {
    errors.portfolioUrl = 'Add a portfolio link, or describe your works, so families can see what you have done.';
  } else if (value.portfolioUrl && !isWebUrl(value.portfolioUrl)) {
    errors.portfolioUrl = 'That portfolio link does not look like a valid web address.';
  }
  const socialCheck = validateSocialLinks(socialLinks);
  if (!socialCheck.valid) errors.socialLinks = 'Add at least one social media or LinkedIn profile link: any platform counts.';
  if (!value.availability) {
    errors.availabilityCalendar = 'Pick at least one day and time on the weekly availability calendar.';
  }
  if (!value.bankName) errors.bankName = 'Your bank name is required for mentor payouts.';
  if (!/^\d{6,20}$/.test(value.accountNumber)) {
    errors.accountNumber = 'Enter your bank account number (digits only).';
  }
  for (const { key } of MENTOR_INTERVIEW_QUESTIONS) {
    if (interviewAnswers[key].length < MIN_MENTOR_INTERVIEW_ANSWER_CHARS) {
      errors[`interviewAnswers.${key}`] = `Please answer in at least ${MIN_MENTOR_INTERVIEW_ANSWER_CHARS} characters.`;
    }
  }
  if (Object.keys(errors).some(k => k.startsWith('interviewAnswers.'))) {
    errors.interviewAnswers = 'Please answer all four interview questions.';
  }
  // 1-minute intro video upload: a playable uploaded file (the shared
  // teacher capture test) whose measured length sits in the platform
  // 45–75s standard. A link page or an unmeasured file never passes.
  const videoCheck = validateIntroVideoUpload(introVideoUrl, introVideoDurationSeconds);
  if (!introVideoUrl) {
    errors.introVideoUrl = 'Upload your 1-minute intro video.';
  } else if (!videoCheck.ok) {
    errors.introVideoUrl = 'Upload the intro video file itself (MP4, WebM or MOV): a link to a video page cannot be accepted.';
  } else if (introVideoDurationSeconds < MENTOR_INTRO_VIDEO_MIN_SECONDS
      || introVideoDurationSeconds > MENTOR_INTRO_VIDEO_MAX_SECONDS) {
    errors.introVideoUrl = `Your intro video should be about 1 minute (${MENTOR_INTRO_VIDEO_MIN_SECONDS}–${MENTOR_INTRO_VIDEO_MAX_SECONDS} seconds). This one is ${Math.round(introVideoDurationSeconds)} seconds.`;
  }
  // DNG wording/order (29 Dec 2026): References (minimum 2 required).
  // Legacy single referee fields stay synced from reference 1.
  if (value.references.length >= 1 && !value.referenceName) {
    value.referenceName = value.references[0].name;
    value.referenceContact = value.references[0].contact;
  }
  const completeRefs = value.references.filter(r => r.name && r.relationship && r.contact);
  if (completeRefs.length < 2) errors.references = 'Add at least two references: name, relationship and email or phone contact for each.';
  if (!value.referenceName || !value.referenceContact) errors.referenceName = 'A referee name and contact are required for vetting.';
  if (!['National ID / Passport', 'International Passport', "Driver's Licence"].includes(value.identityDocumentType)) {
    errors.identityDocumentType = 'Choose your identity document type.';
  }
  if (!value.identityDocumentRef) errors.identityDocumentRef = 'Enter your identity document reference number.';
  // C.V. upload (Emmanuel, 29 Dec 2026: "They should upload their
  // C.V mbok"): hosted/protected document URL only, never blob:/data:.
  if (!isHostedMediaUrl(value.cvUrl) || !/\.(pdf|docx?)(\?|$)/i.test(value.cvUrl)) {
    errors.cvUrl = 'Upload your C.V. (PDF or DOC/DOCX, up to 5MB).';
  }
  if (!value.codeOfConductAck) errors.codeOfConductAck = 'Please agree to the mentor code of conduct.';
  if (!value.safeguardingAck) errors.safeguardingAck = 'Please confirm the safeguarding rules: scheduled links only, guardian notified, no private contact with minors.';
  if (value.maxMentees < 1 || value.maxMentees > 20) value.maxMentees = 3;
  return { errors, value, ok: Object.keys(errors).length === 0 };
}

// Public mentor view: never leaks contact details or vetting internals.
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
    trackId: canonicalTrackId(m.trackId || (m.trackIds || [])[0] || ''),
    trackIds: [...new Set((m.trackIds || []).map(canonicalTrackId))],
    expertise: m.expertise || '',
    bio: m.bio || '',
    languages: m.languages || '',
    // Weekly calendar is booking information; age, bank/account,
    // social links, portfolio, interview answers and the intro video
    // stay admin-only and are never in this view.
    availabilityCalendar: sanitizeAvailabilityCalendar(m.availabilityCalendar),
    timezone: m.timezone || '',
    photoUrl: m.photoUrl || '',
    featured: m.featured === true,
  };
}

export const MENTOR_STATUSES = ['pending', 'approved', 'rejected', 'suspended'];
export const MENTEE_STATUSES = ['registered', 'consent_pending', 'matched', 'active', 'paused', 'completed'];
export const BOOKING_STATUSES = ['pending_confirmation', 'confirmed', 'completed', 'cancelled', 'no_show'];
export const MENTOR_RECOMMENDATION_STATUSES = ['new', 'contacted', 'invited', 'declined', 'closed', 'converted'];

// Mentor recommendation / nomination (Modesayo, 29 Dec 2026): a third
// party may recommend a mentor, but recommendation is only an
// introduction. The nominee must personally complete the full mentor
// application and every vetting/safeguarding check; no bypass.
// Exact recommender declaration supplied by Emmanuel, 29 Dec 2026.
// Shown verbatim as a required checkbox and stored with the record so
// admin can audit precisely what the recommender confirmed.
export const MENTOR_RECOMMENDATION_DECLARATION = "I hereby confirm that the information provided in this recommendation is true, accurate and complete to the best of my knowledge. I understand that submitting this recommendation does not guarantee the candidate's acceptance into Mentors Connect. I acknowledge that all recommended individuals are subject to independent review, verification, screening and final approval by the Mentors Connect team before admission. I also consent to being contacted for further clarification or verification of the information provided.";

export function validateMentorRecommendation(input = {}) {
  const errors = {};
  const value = {
    recommenderName: clean(input.recommenderName, 120),
    recommenderEmail: clean(input.recommenderEmail, 160).toLowerCase(),
    recommenderPhone: clean(input.recommenderPhone, 40),
    recommenderRelationship: clean(input.recommenderRelationship, 160),
    recommenderOrganisation: clean(input.recommenderOrganisation, 160),
    nomineeName: clean(input.nomineeName, 120),
    nomineeEmail: clean(input.nomineeEmail, 160).toLowerCase(),
    nomineePhone: clean(input.nomineePhone, 40),
    nomineeProfession: clean(input.nomineeProfession, 160),
    nomineeOrganisation: clean(input.nomineeOrganisation, 160),
    trackId: canonicalTrackId(clean(input.trackId, 60)),
    yearsExperience: Number(input.yearsExperience),
    whyRecommend: clean(input.whyRecommend, 2000),
    profileLink: normalizeSocialUrl(clean(input.profileLink, 500)),
    nomineeConsent: input.nomineeConsent === true,
    declarationConsent: input.declarationConsent === true,
    declarationText: input.declarationConsent === true ? MENTOR_RECOMMENDATION_DECLARATION : '',
    safeguardingAck: input.safeguardingAck === true,
  };
  if (!value.recommenderName) errors.recommenderName = 'Your full name is required.';
  if (!isEmail(value.recommenderEmail)) errors.recommenderEmail = 'A valid email address is required.';
  if (!value.recommenderPhone) errors.recommenderPhone = 'Your phone / WhatsApp number is required.';
  if (!value.recommenderRelationship) errors.recommenderRelationship = 'Tell us how you know the person you are recommending.';
  if (!value.nomineeName) errors.nomineeName = 'The mentor nominee name is required.';
  if (!isEmail(value.nomineeEmail)) errors.nomineeEmail = 'A valid nominee email address is required so EduVistar can invite them.';
  if (value.nomineeEmail && value.nomineeEmail === value.recommenderEmail) errors.nomineeEmail = 'Recommend someone else, or use Apply as Mentor for yourself.';
  if (!value.nomineeProfession) errors.nomineeProfession = 'The nominee profession is required.';
  if (!trackById(value.trackId)) errors.trackId = 'Choose the mentorship pathway you are recommending them for.';
  if (!Number.isFinite(value.yearsExperience) || value.yearsExperience < 2) errors.yearsExperience = 'Recommended mentors need at least 2 years of professional experience.';
  if (value.whyRecommend.length < 40) errors.whyRecommend = 'Tell us why you recommend them in at least 40 characters.';
  if (value.profileLink && !isWebUrl(value.profileLink)) errors.profileLink = 'That profile link does not look like a valid web address.';
  if (!value.nomineeConsent) errors.nomineeConsent = 'Confirm the nominee knows about this recommendation and agrees to be contacted by EduVistar.';
  if (!value.declarationConsent) errors.declarationConsent = 'Please confirm the declaration: the information is true, accurate and complete, acceptance is not guaranteed, the candidate is subject to independent review, verification, screening and final approval, and you consent to being contacted for clarification or verification.';
  if (!value.safeguardingAck) errors.safeguardingAck = 'Confirm you understand recommendation does not bypass application, ID, reference, interview or safeguarding vetting.';
  return { errors, value, ok: Object.keys(errors).length === 0 };
}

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
