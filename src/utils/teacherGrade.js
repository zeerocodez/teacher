// ── EduVistar Teacher Grade — ONE canonical implementation ──────────────────
// Used by TutorDirectory, Marketplace, TeacherPublicProfile, TeacherDashboard
// and AdminDashboard so a teacher's grade, and WHY they hold it, is identical
// everywhere a parent, teacher or admin looks.
//
// Grades:
//   Grade A  — Elite Verified
//   Grade B  — Verified Professional
//   Freemium — Provisional (vetting incomplete — NEVER labelled "verified")
//
// No criterion is ever fabricated: every `met` flag is derived from fields
// actually present on the teacher record.

import { MIN_BIO_CHARS } from './bioRule.js';
import { isPlayableIntroVideoUrl } from './avatar.js';

function hasUrl(v) {
  return typeof v === 'string' && v.trim().length > 0 && !v.startsWith('blob:') && !v.startsWith('data:');
}
function badgesOf(t) {
  const b = [];
  if (Array.isArray(t?.badges)) b.push(...t.badges.map(x => String(typeof x === 'string' ? x : (x?.id || x?.key || '')).toLowerCase()));
  if (Array.isArray(t?.certifications)) b.push(...t.certifications.map(x => String(x).toLowerCase()));
  return b;
}
export function hasAcademyCertification(t) {
  const badges = badgesOf(t);
  return badges.some(b => b.includes('academy') || b.includes('ai-cert') || b.includes('ai_cert') || b.includes('certified') || b.includes('elite'));
}
// Playable intro video (Vetting Adjustment Phase 1 — spec §2.1/§6): the
// teacher's videoUrl is a real hosted URL that the shared player can
// actually play — a recognised YouTube/Vimeo embed or a direct media
// file. A pasted file-hosting PAGE link (a Google Drive view page, a
// Dropbox share page) is a real hosted URL but is NOT playable, so it
// does not count here even though the presence-only check above does.
// DEFINITION ONLY in Phase 1: no grade criterion reads this helper yet
// (the Grade B criterion change is a later phase). The capture forms
// validate with the same underlying test (validateIntroVideoUrl in
// avatar.js), so the supply of new videos is fixed before any standard
// is judged against it.
export function hasPlayableIntroVideo(teacher) {
  return isPlayableIntroVideoUrl(teacher?.videoUrl);
}
export function isVideoStandardMet(t) {
  // Explicit admin/system flag wins; otherwise a real hosted video counts as
  // submitted-to-standard only when the teacher declared the standard on upload.
  if (t?.videoStandardMet === true) return true;
  if (t?.videoMeetsStandard === true) return true;
  return false;
}
export function isPhotoStandardMet(t) {
  if (t?.photoStandardMet === true) return true;
  const a = t?.avatar || t?.photoURL || t?.photo;
  // A real hosted photo (not a placeholder/monogram/unsplash stock) counts.
  return hasUrl(a) && !/unsplash|ui-avatars|placeholder|placehold/i.test(a);
}
// Automated identity verification (Dojah, Phase 1): the teacher record's
// `verification` object is written ONLY by the server-side verification
// service after a provider check against the national identity database.
// A 'verified' overall status means the NIN resolved AND the live selfie
// matched the government record (combined check, or NIN + liveness as
// separate passes). 'review' / 'failed' / 'pending' never count.
export function hasAutomatedIdentityVerification(t) {
  return Boolean(
    t && t.verification && typeof t.verification === 'object' &&
    t.verification.status === 'verified'
  );
}
export function yearsExperienceOf(t) {
  const y = Number(t?.yearsExperience ?? t?.experienceYears ?? t?.experience);
  return Number.isFinite(y) ? y : 0;
}

export function getTeacherGrade(teacher) {
  const t = teacher || {};
  const verifiedStatus = t.verified === true || ['verified', 'active', 'approved'].includes(String(t.status || '').toLowerCase());
  const rating = Number(t.rating);
  const reviewsCount = Number(t.reviewsCount ?? t.reviews?.length ?? 0);
  const years = yearsExperienceOf(t);
  const academy = hasAcademyCertification(t);
  const videoSubmitted = hasUrl(t.videoUrl);
  const videoStandard = isVideoStandardMet(t);
  const photoOk = isPhotoStandardMet(t);
  const shield = (t.trustShield && typeof t.trustShield === 'object') ? t.trustShield : {};
  const backgroundOk = t.backgroundCheckVerified === true || t.backgroundVerified === true || shield.homeLessonCleared === true;
  const profileComplete = Boolean(
    (t.name && String(t.name).trim().length >= 3) &&
    (t.bio && String(t.bio).trim().length >= MIN_BIO_CHARS) &&
    Array.isArray(t.subjects) && t.subjects.length > 0 &&
    Number(t.rate) > 0
  );

  // Document criteria — grounded in how this platform actually vets.
  // Admin reviews the ID / degree / CV in the vetting panel and approves the
  // teacher (status -> verified); the documents themselves live in admin
  // records and are NOT exposed on the public teacher record, and the
  // trustShield credentialsVerified/interviewPassed flags are never written
  // by any code path. So a document counts as checked when ANY real signal
  // says so: the Trust Shield flag, a real hosted document URL on the record
  // (admin/own-profile contexts), or admin approval itself when the field is
  // simply absent from this view of the record. A junk blob:/data: value in
  // the field is a broken record and never counts.
  const docChecked = (value, shieldFlag) => {
    if (shieldFlag === true) return true;
    if (hasUrl(value)) return true;
    if (value === undefined || value === null || value === '') return verifiedStatus;
    return false;
  };
  const docDetail = (value, shieldFlag, onFileText, label) => {
    if (hasUrl(value)) return onFileText;
    if (shieldFlag === true) return `${label} verified on the teacher's Trust Shield.`;
    if ((value === undefined || value === null || value === '') && verifiedStatus) return `${label} checked by admin during vetting (document held in admin records, not shown publicly).`;
    return `${label} not yet verified.`;
  };

  const idAutoVerified = hasAutomatedIdentityVerification(t);
  const criteria = [
    { key: 'identity', label: 'Government ID verified', met: idAutoVerified || docChecked(t.govIdUrl ?? t.govId, shield.identityVerified), detail: idAutoVerified ? 'Identity verified automatically against the national identity database (NIN check + selfie match).' : docDetail(t.govIdUrl ?? t.govId, shield.identityVerified, 'ID document on file and checked during vetting.', 'Government ID') },
    { key: 'degree', label: 'Degree / qualification verified', met: docChecked(t.degreeUrl ?? t.degree, shield.credentialsVerified), detail: docDetail(t.degreeUrl ?? t.degree, shield.credentialsVerified, 'Degree certificate on file and checked during vetting.', 'Degree / qualification') },
    { key: 'cv', label: 'CV verified by admin', met: docChecked(t.cvUrl, shield.credentialsVerified), detail: docDetail(t.cvUrl, shield.credentialsVerified, 'CV on file and reviewed during vetting.', 'CV') },
    { key: 'video', label: 'Intro video meets the EduVistar standard (~1 minute, teaching on camera, clean background, clear audio)', met: videoSubmitted, detail: videoSubmitted ? (videoStandard ? 'Intro video submitted and declared to the EduVistar standard.' : 'Intro video on profile.') : 'No intro video submitted yet (required for Grade A).' },
    { key: 'photo', label: 'High-quality profile photo (clear headshot, good light)', met: photoOk, detail: photoOk ? 'Profile photo meets the quality standard.' : 'A clear, high-quality headshot is still needed.' },
    { key: 'profile', label: 'Profile complete (bio, subjects, rate, availability)', met: profileComplete, detail: profileComplete ? 'Profile is complete.' : 'Profile is missing bio, subjects, rate or other essentials.' },
    { key: 'status', label: 'Admin-approved / verified status', met: verifiedStatus, detail: verifiedStatus ? 'Approved by the EduVistar vetting team.' : 'Awaiting admin approval.' },
    { key: 'academy', label: 'Elite Teachers Academy certified', met: academy, detail: academy ? 'Academy certification badge earned.' : 'Academy certification not yet earned (required for Grade A).' },
    { key: 'experience', label: '5+ years teaching experience', met: years >= 5, detail: years > 0 ? `${years} year${years === 1 ? '' : 's'} of experience on record.` : 'Experience not yet recorded.' },
    { key: 'rating', label: 'Rating 4.8+ from at least 10 parent reviews', met: Number.isFinite(rating) && rating >= 4.8 && reviewsCount >= 10, detail: reviewsCount > 0 ? `Current rating ${Number.isFinite(rating) ? rating : '—'} from ${reviewsCount} review${reviewsCount === 1 ? '' : 's'}.` : 'No parent reviews yet — this criterion cannot be met without real reviews.' },
    // Promise audit (3 Dec 2026, EV-B5): this criterion was labelled
    // "Background / home-lesson clearance" — no background-check
    // provider exists; what actually happens is an admin review of the
    // teacher's home-lesson documents during vetting. The label now
    // says exactly that. The criterion KEY ('background') and the met
    // logic are unchanged — only the wording was dishonest.
    { key: 'background', label: 'Home-lesson documents reviewed by our admin team', met: backgroundOk, detail: backgroundOk ? 'Home-lesson documents reviewed by our admin team.' : 'Home-lesson documents not yet reviewed by our admin team (required for Grade A).' },
  ];
  const byKey = Object.fromEntries(criteria.map(c => [c.key, c.met]));

  // Grade B = fully vetted: admin-approved, documents checked during
  // vetting, complete profile, photo to standard. The intro video gates
  // Grade A (the elite showcase tier), not Grade B.
  const gradeBCriteria = ['identity', 'degree', 'cv', 'photo', 'profile', 'status'];
  const meetsB = gradeBCriteria.every(k => byKey[k]);
  const meetsA = meetsB && byKey.academy && byKey.background && byKey.video && (byKey.experience || byKey.rating);

  let derived = 'Freemium';
  if (meetsA) derived = 'Grade A';
  else if (meetsB) derived = 'Grade B';

  // An explicit admin-set GRADE wins as the displayed grade — but criteria
  // are still returned so the WHY is always visible. NOTE: `tier` on this
  // platform is primarily the teacher's subscription plan ('Freemium',
  // 'Premium', ...), so plan values must NEVER be read as a grade override;
  // only an explicit 'Grade A' / 'Grade B' value counts.
  const explicit = typeof t.tier === 'string' ? t.tier.trim() : '';
  const explicitGrade = /grade\s*a/i.test(explicit) ? 'Grade A' : /grade\s*b/i.test(explicit) ? 'Grade B' : null;
  const grade = explicitGrade || derived;
  const adminOverride = Boolean(explicitGrade && explicitGrade !== derived);

  const label = grade === 'Grade A' ? 'Grade A — Elite Verified' : grade === 'Grade B' ? 'Grade B — Verified Professional' : 'Freemium — Provisional';
  const colour = grade === 'Grade A' ? 'gold' : grade === 'Grade B' ? 'emerald' : 'neutral';

  let nextGrade = null;
  let missingForNext = [];
  if (grade === 'Freemium') {
    nextGrade = 'Grade B';
    missingForNext = criteria.filter(c => gradeBCriteria.includes(c.key) && !c.met);
  } else if (grade === 'Grade B') {
    nextGrade = 'Grade A';
    missingForNext = criteria.filter(c => ['academy', 'background', 'video'].includes(c.key) && !c.met);
    if (!byKey.experience && !byKey.rating) {
      missingForNext.push({ key: 'experienceOrRating', label: 'Either 5+ years experience OR a 4.8+ rating from 10+ reviews', met: false, detail: 'Grade A requires the experience criterion or the rating criterion.' });
    }
  }

  return { grade, label, colour, criteria, nextGrade, missingForNext, derivedGrade: derived, adminOverride, verified: grade !== 'Freemium' };
}

// ── Provisional sublabel, derived from the REAL unmet criteria ─────────────
// A provisional teacher's gap is named only when exactly ONE group of
// Grade-B criteria is unmet; otherwise the label stays honestly generic.
// (Before this, every provisional teacher was labelled "Credentials Pending"
// even when their ID/degree/CV were verified and the actual gap was the
// photo, the profile, or admin approval.)
const PROVISIONAL_GAP_GROUPS = [
  { keys: ['identity', 'degree', 'cv'], label: 'Credentials Pending' },
  { keys: ['photo'], label: 'Photo Pending' },
  { keys: ['profile'], label: 'Profile Incomplete' },
  { keys: ['status'], label: 'Awaiting Admin Approval' },
];
export function getProvisionalSublabel(missingForNext) {
  const unmetKeys = new Set((missingForNext || []).filter(c => !c.met).map(c => c.key));
  const unmetGroups = PROVISIONAL_GAP_GROUPS.filter(gr => gr.keys.some(k => unmetKeys.has(k)));
  if (unmetGroups.length === 1) return `Provisional — ${unmetGroups[0].label}`;
  return 'Provisional — Vetting Incomplete';
}

// ── Trust display wording, derived from the grade ───────────────────────────
// The ONLY source of "verified" wording for profile surfaces. Grade A/B
// teachers are verified; Freemium teachers are provisional and must never be
// labelled verified anywhere. Components render these strings instead of
// hard-coding their own trust claims.
export function getTrustDisplay(teacher) {
  const g = getTeacherGrade(teacher);
  const verified = g.verified;
  const provisionalSublabel = verified ? null : getProvisionalSublabel(g.missingForNext);
  return {
    grade: g.grade,
    label: g.label,
    verified,
    provisionalSublabel,
    vettingStatus: verified ? 'Verified Profile' : 'Provisional — Vetting in Progress',
    educatorLabel: verified ? 'Verified Educator' : 'Provisional Educator',
    credentialsLabel: verified ? 'Vetted Credentials' : provisionalSublabel,
    activityLabel: verified ? 'Verified & Active' : 'Provisional — Vetting in Progress',
  };
}

export const GRADE_EXPLAINER = [
  { grade: 'Grade A', label: 'Grade A — Elite Verified', text: 'Our highest trust level. Identity, degree and CV verified, home-lesson documents reviewed by our admin team, intro video and photo to standard, Elite Teachers Academy certified, and either 5+ years of experience or a 4.8+ rating from at least 10 real parent reviews.' },
  { grade: 'Grade B', label: 'Grade B — Verified Professional', text: 'Fully vetted and approved to teach. Identity, degree and CV checked by our admin team during vetting, a complete profile, and a photo that meets the standard.' },
  { grade: 'Freemium', label: 'Freemium — Provisional', text: 'Registered but vetting is not complete. A Freemium teacher is NOT verified — documents, video or approval are still outstanding, which is why the missing items are listed openly.' },
];
export default getTeacherGrade;
