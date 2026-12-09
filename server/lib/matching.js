// ── Smart Tutor Matching (L4-2) — rules-based, NO LLM ──────────────────────
// Ranks teachers for a concierge tutor request at submission time.
//
// Why rules, not AI: every signal a matcher needs here is structured data
// (subjects, curricula, lesson modes, cities, rate, grade, rating). A
// deterministic scorer is explainable — every match carries the reasons it
// was ranked — and testable. An LLM would add cost and opacity, not signal.
//
// Grade semantics come from the ONE canonical module
// (src/utils/teacherGrade.js), imported directly — the same code the client
// uses, so a "Grade B" here is a "Grade B" everywhere.
//
// Eligibility (hard filters):
//   - The teacher must be admin-approved (verified flag or a verified /
//     active / approved status). Teachers still pending approval, rejected
//     or suspended are NEVER matched — they are not bookable.
//   - Approved teachers with NO grade yet (application incomplete under
//     the 5 Dec 2026 model) ARE included, but score zero on grade and
//     are flagged `provisional: true` so an admin sees the caveat.
//   - Subject: at least one requested subject must match (teacher subjects
//     or curricula), with synonym expansion for the concierge wizard's
//     coarse categories ("Sciences & STEM", "WAEC / JAMB Prep", …).
//   - Mode: the teacher must support the requested lesson mode.
//   - City: for home lessons, the teacher must serve the requested city.
//
// Scoring (max 100, components recorded per match for explainability):
//   subject coverage 25 · grade 25 · budget fit 15 · rating/reviews 10 ·
//   curriculum/stage fit 10 · location (area) 10 · availability 5

import { getTeacherGrade } from '../../src/utils/teacherGrade.js';
import { isPubliclyListable } from './relistCohort.js';

const norm = (v) => String(v ?? '').toLowerCase().trim();

// ── Subject synonym expansion ───────────────────────────────────────────────
// Keys are the concierge wizard's category labels (normalized); values are
// keywords looked for in teacher subject / curriculum strings. Generic
// subjects (e.g. "Physics" typed as a custom subject) fall through to
// token matching in subjectKeywords().
const SUBJECT_SYNONYMS = {
  'mathematics': ['mathematics', 'maths', 'math', 'quantitative'],
  'english language & phonics': ['english', 'phonics', 'literature', 'diction', 'reading', 'spelling', 'vocabulary', 'literacy'],
  'english language': ['english', 'literature', 'phonics'],
  'sciences & stem': ['science', 'physics', 'chemistry', 'biology', 'stem', 'integrated science'],
  'sciences': ['science', 'physics', 'chemistry', 'biology'],
  'coding & robotics': ['coding', 'robotics', 'computer', 'ict', 'programming'],
  'common entrance prep': ['mathematics', 'english', 'quantitative', 'verbal', 'common entrance'],
  'waec / jamb prep': ['waec', 'jamb', 'mathematics', 'english', 'physics', 'chemistry', 'biology', 'economics', 'government', 'literature', 'commerce', 'accounting'],
  'waec': ['waec'],
  'jamb': ['jamb'],
  'cambridge igcse': ['igcse', 'cambridge'],
  'igcse': ['igcse', 'cambridge'],
};

const STOPWORDS = new Set(['and', 'the', 'for', 'prep', '&', 'a', 'of']);

export function subjectKeywords(requestedSubject) {
  const key = norm(requestedSubject);
  if (SUBJECT_SYNONYMS[key]) return SUBJECT_SYNONYMS[key];
  // Generic subject: its own meaningful tokens + the full string.
  const tokens = key.split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !STOPWORDS.has(t));
  return [...new Set([key, ...tokens])];
}

// Does one requested subject match this teacher? Returns the matched
// teacher-subject strings and whether a curriculum carried the match.
export function matchSubject(requestedSubject, teacher) {
  const keywords = subjectKeywords(requestedSubject);
  const tSubjects = Array.isArray(teacher.subjects) ? teacher.subjects : [];
  const tCurricula = Array.isArray(teacher.curricula) ? teacher.curricula : [];
  const viaSubjects = tSubjects.filter(s => keywords.some(k => norm(s).includes(k)));
  const viaCurriculum = tCurricula.some(c => keywords.some(k => norm(c).includes(k)));
  return { matched: viaSubjects.length > 0 || viaCurriculum, viaSubjects, viaCurriculum };
}

// ── Eligibility ─────────────────────────────────────────────────────────────
const APPROVED_STATUSES = new Set(['verified', 'active', 'approved']);
export function isTeacherApproved(teacher) {
  if (!teacher) return false;
  return teacher.verified === true || APPROVED_STATUSES.has(norm(teacher.status));
}

// ── Mode ────────────────────────────────────────────────────────────────────
// Request lessonMode arrives as prose ("Home Tutoring (In-Person)",
// "Online Tutoring (Global)", "Home or Online"). Returns the set of modes
// the request accepts; unknown prose accepts both (no filtering).
export function requestModes(lessonMode) {
  const m = norm(lessonMode);
  const modes = new Set();
  if (m.includes('home')) modes.add('home');
  if (m.includes('online')) modes.add('online');
  if (modes.size === 0) { modes.add('home'); modes.add('online'); }
  return modes;
}

export function teacherModes(teacher) {
  const raw = Array.isArray(teacher.lessonModes) ? teacher.lessonModes : [];
  const modes = new Set();
  for (const v of raw) {
    const m = norm(v);
    if (m.includes('home')) modes.add('home');
    if (m.includes('online')) modes.add('online');
  }
  if (teacher.online === true) modes.add('online');
  if (modes.size === 0) modes.add('online'); // mirrors the server default for public teacher payloads
  return modes;
}

// ── Location ────────────────────────────────────────────────────────────────
export function teacherCities(teacher) {
  if (Array.isArray(teacher.cities) && teacher.cities.length > 0) {
    return teacher.cities.map(norm).filter(Boolean);
  }
  if (teacher.location) return [norm(String(teacher.location).split(',')[0])].filter(Boolean);
  return [];
}

function teacherServesCity(teacher, cityNorm) {
  if (!cityNorm) return true;
  return teacherCities(teacher).some(c => c && c !== 'online' && (c === cityNorm || c.includes(cityNorm) || cityNorm.includes(c)));
}

function teacherAreaMatch(teacher, areaNorm) {
  if (!areaNorm) return false;
  const neighbourhoods = Array.isArray(teacher.neighborhoods) ? teacher.neighborhoods.map(norm) : [];
  if (neighbourhoods.some(n => n && (n === areaNorm || n.includes(areaNorm) || areaNorm.includes(n)))) return true;
  return norm(teacher.location).includes(areaNorm);
}

// ── Budget ──────────────────────────────────────────────────────────────────
// The wizard sends a tier ('starter' | 'standard' | 'intensive'); older /
// default records carry the band name ('Standard'). Bands are hourly-rate
// ceilings in ₦ (teacher `rate` is stored in minor units). 'intensive' /
// 'premium' buyers are not rate-capped — fit is neutral for everyone.
const BUDGET_BANDS = { starter: 5000, standard: 10000, intensive: Infinity, premium: Infinity };
export function parseBudgetCeiling(budget) {
  if (budget === null || budget === undefined || budget === '') return BUDGET_BANDS.standard;
  // A purely numeric budget (optionally with ₦ / commas) is an hourly ceiling.
  const numeric = String(budget).replace(/[₦,\s]/g, '');
  if (/^\d+(\.\d+)?$/.test(numeric)) {
    const n = Number(numeric);
    if (n > 0) return n;
  }
  const key = norm(budget);
  if (key in BUDGET_BANDS) return BUDGET_BANDS[key];
  return BUDGET_BANDS.standard;
}

// ── Curriculum / stage fit ──────────────────────────────────────────────────
const STAGE_KEYWORDS = [
  { test: /early years|eyfs|nursery|creche/i, keys: ['early years', 'eyfs', 'nursery'] },
  { test: /primary/i, keys: ['primary'] },
  { test: /middle school|junior secondary|jss/i, keys: ['middle school', 'junior'] },
  { test: /high school|senior secondary|sss/i, keys: ['high school', 'senior'] },
  { test: /secondary/i, keys: ['secondary', 'high school', 'middle school'] },
  { test: /waec/i, keys: ['waec'] },
  { test: /jamb|utme/i, keys: ['jamb', 'utme'] },
  { test: /igcse|cambridge/i, keys: ['igcse', 'cambridge'] },
  { test: /ib\b|ib diploma/i, keys: ['ib'] },
];

function stageFit(studentClass, teacher) {
  const sc = String(studentClass || '');
  const rule = STAGE_KEYWORDS.find(r => r.test.test(sc));
  if (!rule) return false;
  const tCurricula = (Array.isArray(teacher.curricula) ? teacher.curricula : []).map(norm);
  return tCurricula.some(c => rule.keys.some(k => c.includes(k)));
}

function hasAvailability(teacher) {
  const a = teacher.availability;
  if (!a || typeof a !== 'object') return false;
  return Object.values(a).some(slots => Array.isArray(slots) && slots.length > 0);
}

const GRADE_SCORE = { 'Grade A': 25, 'Grade B': 18 };
const GRADE_RANK = { 'Grade A': 3, 'Grade B': 2 };

// ── Main entry ──────────────────────────────────────────────────────────────
// request: a tutor_requests record (subjects[], lessonMode, locationCity,
// locationArea, studentClass, budget). teachers: the teachers collection.
// Returns up to `limit` ranked matches, best first. Pure — no I/O.
export function matchTutorsForRequest(request, teachers, { limit = 5 } = {}) {
  const req = request || {};
  const reqSubjects = (Array.isArray(req.subjects) ? req.subjects : [req.subjects]).filter(Boolean);
  const modes = requestModes(req.lessonMode);
  const needsHome = modes.has('home');
  const cityNorm = norm(req.locationCity);
  const areaNorm = norm(req.locationArea);
  const ceiling = parseBudgetCeiling(req.budget);

  const scored = [];
  for (const teacher of Array.isArray(teachers) ? teachers : []) {
    if (!isTeacherApproved(teacher)) continue;

    // Mode (hard filter): at least one shared mode.
    const tModes = teacherModes(teacher);
    const sharedModes = [...modes].filter(m => tModes.has(m));
    if (sharedModes.length === 0) continue;

    // City (hard filter): if the ONLY way this teacher can serve the
    // request is home lessons, they must serve the requested city.
    const homeIsOnlyPath = sharedModes.length === 1 && sharedModes[0] === 'home';
    if (homeIsOnlyPath && !teacherServesCity(teacher, cityNorm)) continue;

    // Subjects (hard filter when the request names any)
    const subjectResults = reqSubjects.map(s => ({ subject: s, ...matchSubject(s, teacher) }));
    const matchedSubjects = subjectResults.filter(r => r.matched);
    if (reqSubjects.length > 0 && matchedSubjects.length === 0) continue;

    const gradeInfo = getTeacherGrade(teacher);
    const grade = gradeInfo.grade;
    const provisional = grade === null;
    const rateMajor = Number(teacher.rate) > 0 ? Number(teacher.rate) / 100 : null;
    const rating = Number(teacher.rating);
    const reviewsCount = Number(teacher.reviewsCount ?? teacher.reviews?.length ?? 0);

    // ── Score ──
    const subjectScore = reqSubjects.length === 0
      ? 15
      : Math.round(25 * (matchedSubjects.length / reqSubjects.length));
    const gradeScore = GRADE_SCORE[grade] ?? 0;
    const curriculumScore = stageFit(req.studentClass, teacher) ? 10 : 0;
    let locationScore = 0;
    if (needsHome) {
      if (teacherAreaMatch(teacher, areaNorm)) locationScore = 10;
      else if (teacherServesCity(teacher, cityNorm)) locationScore = 5;
    }
    let budgetScore;
    if (!Number.isFinite(ceiling)) budgetScore = 10;
    else if (rateMajor === null) budgetScore = 7;
    else if (rateMajor <= ceiling) budgetScore = 15;
    else if (rateMajor <= ceiling * 1.25) budgetScore = 8;
    else budgetScore = 3;
    const ratingScore = Number.isFinite(rating) && rating > 0
      ? Math.round((Math.min(rating, 5) / 5) * 7 + (Math.min(reviewsCount, 20) / 20) * 3)
      : 0;
    const availabilityScore = hasAvailability(teacher) ? 5 : 0;
    const score = subjectScore + gradeScore + curriculumScore + locationScore + budgetScore + ratingScore + availabilityScore;

    // ── Reasons (only claims the data supports) ──
    const reasons = [];
    const taughtList = [...new Set(matchedSubjects.flatMap(r => r.viaSubjects))];
    if (taughtList.length > 0) reasons.push(`Teaches ${taughtList.slice(0, 3).join(', ')}`);
    else if (matchedSubjects.length > 0) reasons.push(`Curriculum fit for ${matchedSubjects.map(r => r.subject).slice(0, 2).join(', ')}`);
    reasons.push(gradeInfo.label);
    // The featuring claim must track the real gate (reversal, 9 Dec
    // 2026): public display follows the derived grade alone, so an
    // incomplete teacher — relisted cohort included — is NOT featured
    // publicly. isPubliclyListable carries the gate, so the wording
    // can never claim a listing the gate does not grant.
    if (provisional) reasons.push(isPubliclyListable(teacher)
      ? 'Application incomplete — listed publicly as Application Incomplete, review before assigning'
      : 'Application incomplete — not featured publicly, review before assigning');
    if (needsHome) {
      if (teacherAreaMatch(teacher, areaNorm)) reasons.push(`Based near ${req.locationArea}, ${req.locationCity}`);
      else if (teacherServesCity(teacher, cityNorm)) reasons.push(`Serves ${req.locationCity} home lessons`);
    }
    if (rateMajor !== null) {
      if (Number.isFinite(ceiling) && rateMajor <= ceiling) reasons.push(`₦${rateMajor.toLocaleString()}/hr — within budget`);
      else if (Number.isFinite(ceiling)) reasons.push(`₦${rateMajor.toLocaleString()}/hr — above the requested budget band`);
      else reasons.push(`₦${rateMajor.toLocaleString()}/hr`);
    }
    if (Number.isFinite(rating) && rating > 0 && reviewsCount > 0) {
      reasons.push(`Rated ${rating} from ${reviewsCount} parent review${reviewsCount === 1 ? '' : 's'}`);
    }
    if (availabilityScore > 0) reasons.push('Has weekly availability');

    scored.push({
      teacherId: teacher.uid || teacher.id,
      name: teacher.name || 'Tutor',
      username: teacher.username || '',
      grade,
      gradeLabel: gradeInfo.label,
      provisional,
      score,
      rate: rateMajor,
      rating: Number.isFinite(rating) && rating > 0 ? rating : null,
      reviewsCount,
      matchedSubjects: matchedSubjects.map(r => r.subject),
      reasons,
      _gradeRank: GRADE_RANK[grade] ?? 0,
    });
  }

  scored.sort((a, b) =>
    b.score - a.score ||
    b._gradeRank - a._gradeRank ||
    b.reviewsCount - a.reviewsCount ||
    (b.rating || 0) - (a.rating || 0)
  );

  return scored.slice(0, limit).map(({ _gradeRank, ...m }) => m);
}

export default matchTutorsForRequest;
