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
  const videoOk = hasUrl(t.videoUrl) && isVideoStandardMet(t);
  const videoSubmitted = hasUrl(t.videoUrl);
  const photoOk = isPhotoStandardMet(t);
  const backgroundOk = t.backgroundCheckVerified === true || t.backgroundVerified === true;
  const profileComplete = Boolean(
    (t.name && String(t.name).trim().length >= 3) &&
    (t.bio && String(t.bio).trim().length >= 25) &&
    Array.isArray(t.subjects) && t.subjects.length > 0 &&
    Number(t.rate) > 0
  );

  const criteria = [
    { key: 'identity', label: 'Government ID verified by admin', met: Boolean(verifiedStatus && hasUrl(t.govIdUrl)), detail: hasUrl(t.govIdUrl) ? 'ID document on file and checked during vetting.' : 'Government ID not yet verified.' },
    { key: 'degree', label: 'Degree / qualification verified', met: Boolean(verifiedStatus && hasUrl(t.degreeUrl)), detail: hasUrl(t.degreeUrl) ? 'Degree certificate on file and checked during vetting.' : 'Degree certificate not yet verified.' },
    { key: 'cv', label: 'CV verified by admin', met: Boolean(verifiedStatus && hasUrl(t.cvUrl)), detail: hasUrl(t.cvUrl) ? 'CV on file and reviewed during vetting.' : 'CV not yet verified.' },
    { key: 'video', label: 'Intro video meets the EduVistar standard (~1 minute, teaching on camera, clean background, clear audio)', met: videoOk, detail: videoSubmitted ? (videoOk ? 'Intro video submitted to standard.' : 'Intro video submitted — standard not yet confirmed.') : 'No intro video submitted yet.' },
    { key: 'photo', label: 'High-quality profile photo (clear headshot, good light)', met: photoOk, detail: photoOk ? 'Profile photo meets the quality standard.' : 'A clear, high-quality headshot is still needed.' },
    { key: 'profile', label: 'Profile complete (bio, subjects, rate, availability)', met: profileComplete, detail: profileComplete ? 'Profile is complete.' : 'Profile is missing bio, subjects, rate or other essentials.' },
    { key: 'status', label: 'Admin-approved / verified status', met: verifiedStatus, detail: verifiedStatus ? 'Approved by the EduVistar vetting team.' : 'Awaiting admin approval.' },
    { key: 'academy', label: 'Elite Teachers Academy certified', met: academy, detail: academy ? 'Academy certification badge earned.' : 'Academy certification not yet earned (required for Grade A).' },
    { key: 'experience', label: '5+ years teaching experience', met: years >= 5, detail: years > 0 ? `${years} year${years === 1 ? '' : 's'} of experience on record.` : 'Experience not yet recorded.' },
    { key: 'rating', label: 'Rating 4.8+ from at least 10 parent reviews', met: Number.isFinite(rating) && rating >= 4.8 && reviewsCount >= 10, detail: reviewsCount > 0 ? `Current rating ${Number.isFinite(rating) ? rating : '—'} from ${reviewsCount} review${reviewsCount === 1 ? '' : 's'}.` : 'No parent reviews yet — this criterion cannot be met without real reviews.' },
    { key: 'background', label: 'Background check verified', met: backgroundOk, detail: backgroundOk ? 'Background check verified.' : 'Background check not yet verified (required for Grade A).' },
  ];
  const byKey = Object.fromEntries(criteria.map(c => [c.key, c.met]));

  const gradeBCriteria = ['identity', 'degree', 'cv', 'video', 'photo', 'profile', 'status'];
  const meetsB = gradeBCriteria.every(k => byKey[k]);
  const meetsA = meetsB && byKey.academy && byKey.background && (byKey.experience || byKey.rating);

  let derived = 'Freemium';
  if (meetsA) derived = 'Grade A';
  else if (meetsB) derived = 'Grade B';

  // An explicit admin-set tier wins as the displayed grade — but criteria are
  // still returned so the WHY is always visible, even when admin overrode it.
  const explicit = typeof t.tier === 'string' ? t.tier.trim() : '';
  const explicitGrade = /grade\s*a/i.test(explicit) ? 'Grade A' : /grade\s*b/i.test(explicit) ? 'Grade B' : /freemium|provisional/i.test(explicit) ? 'Freemium' : null;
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
    missingForNext = criteria.filter(c => ['academy', 'background'].includes(c.key) && !c.met);
    if (!byKey.experience && !byKey.rating) {
      missingForNext.push({ key: 'experienceOrRating', label: 'Either 5+ years experience OR a 4.8+ rating from 10+ reviews', met: false, detail: 'Grade A requires the experience criterion or the rating criterion.' });
    }
  }

  return { grade, label, colour, criteria, nextGrade, missingForNext, derivedGrade: derived, adminOverride, verified: grade !== 'Freemium' };
}

export const GRADE_EXPLAINER = [
  { grade: 'Grade A', label: 'Grade A — Elite Verified', text: 'Our highest trust level. Identity, degree, CV and background check all verified, intro video and photo to standard, Elite Teachers Academy certified, and either 5+ years of experience or a 4.8+ rating from at least 10 real parent reviews.' },
  { grade: 'Grade B', label: 'Grade B — Verified Professional', text: 'Fully vetted and approved to teach. Identity, degree and CV verified by our team, intro video and photo to standard, and a complete profile.' },
  { grade: 'Freemium', label: 'Freemium — Provisional', text: 'Registered but vetting is not complete. A Freemium teacher is NOT verified — documents, video or approval are still outstanding, which is why the missing items are listed openly.' },
];
export default getTeacherGrade;
