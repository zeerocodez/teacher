// ── Public teacher directory: showcase rotation, filters, slim records ─────
// Pure helpers behind the two new GET /api/teachers modes (the legacy
// no-params mode is untouched and does not use this module):
//
//   ?showcase=1              → a deterministic daily rotation of up to 8
//                              SLIM card records for the homepage. The seed
//                              is ONLY the current Africa/Lagos date, so
//                              every server instance returns the same set
//                              all day with no shared state.
//   ?page=&pageSize=&…       → server-filtered, server-paginated directory
//                              returning { teachers: [slim], total, page,
//                              pageSize }.
//
// Filter semantics deliberately mirror the surfaces parents already use:
// subject/city/mode follow the existing /api/teachers + TutorDirectory
// behaviour, subject=Others mirrors Marketplace.jsx's 'Others' bucket, and
// the experience levels mirror the client's getTutorExperience levels
// (src/utils/tutorExperience.js).
import { applicationYearsExperience } from '../../src/utils/yearsExperience.js';
import { ALL_SUBJECTS } from '../../src/utils/subjectCatalogue.js';
import { matchesAvailability, parseAvailabilityParam } from '../../src/utils/availability.js';
import { matchesHomeLevel, matchesGradeLevel, declaredGradeLevels } from '../../src/utils/homeLevels.js';
import { effectiveRateUsdMinor } from './dualPricing.js';
import { matchesCountryFilter, matchesExamFilter, matchesCurriculumFilter, matchesLanguageOption, matchesSpecialNeedsFilter } from '../../src/utils/directoryTaxonomy.js';

// ── Seeded PRNG (mulberry32 over an FNV-1a string hash) ─────────────────────
export function hashSeedString(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Current calendar date in Africa/Lagos (UTC+1 year-round), YYYY-MM-DD.
export function lagosDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// ── Showcase selection ───────────────────────────────────────────────────────
// Grade weights: Grade A teachers surface most often, Grade B next —
// but every pooled teacher keeps a non-zero chance every day, so the
// whole pool cycles through over time. (5 Dec 2026: the pool holds
// only the two grades — an incomplete application is never pooled.)
export const GRADE_WEIGHTS = { 'Grade A': 3, 'Grade B': 2 };

// Weighted sampling WITHOUT replacement (Efraimidis–Spirakis: each record
// draws key = u^(1/weight) from the seeded PRNG; the top `count` keys win).
// The pool is first sorted by a stable id so every instance consumes the
// PRNG sequence against the same ordering — same date + same pool ⇒ same
// showcase, on any instance, all day.
export function selectShowcaseTeachers(pool, { dateString, count = 8, gradeOf } = {}) {
  const records = Array.isArray(pool) ? [...pool] : [];
  records.sort((a, b) =>
    String(a?.uid || a?.id || a?.username || '').localeCompare(String(b?.uid || b?.id || b?.username || '')));
  if (records.length <= count) return records;
  const rng = mulberry32(hashSeedString(`eduvistar-showcase:${dateString}`));
  const keyed = records.map((record) => {
    const grade = gradeOf ? gradeOf(record) : 'Grade B';
    const weight = GRADE_WEIGHTS[grade] ?? 1;
    const u = Math.max(rng(), Number.EPSILON);
    return { record, key: Math.pow(u, 1 / weight) };
  });
  keyed.sort((a, b) => b.key - a.key);
  return keyed.slice(0, count).map((k) => k.record);
}

// ── Filters ──────────────────────────────────────────────────────────────────
// The standard-subjects list behind Marketplace.jsx's 'Others' bucket
// (src/components/Marketplace.jsx, standardSubjects). A teacher matches
// subject=Others when ANY of their subjects sits outside this list (or is
// literally 'Others') — the same rule the Marketplace applies.
//
// The legacy short forms below ('English', 'Literature', 'Data Science',
// 'French', 'Spanish') predate the canonical catalogue and stay for
// backwards compatibility with stored teacher data. 'Coding & Robotics'
// joined them on 8 Dec 2026: the catalogue split the combined entry
// into 'Coding & Programming' and 'Robotics', and this legacy entry —
// already present here — is now what keeps stored records carrying the
// combined value standard (never 'Others'). Since the 2 Dec 2026
// subject expansion, the canonical catalogue (src/utils/subjectCatalogue.js)
// is appended so every offered subject — Languages, Music, Tech & Skills,
// Exams & Certifications, Digital AI & Sales included — is "standard":
// a teacher offering only catalogue subjects never falls into 'Others',
// and each catalogue subject is individually filterable instead.
const LEGACY_STANDARD_SUBJECTS = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'English Phonics',
  'English',
  'Literature',
  'Economics',
  'Government',
  'Coding & Robotics',
  'Data Science',
  'French',
  'Spanish',
];

export const STANDARD_SUBJECTS = [
  ...LEGACY_STANDARD_SUBJECTS,
  ...ALL_SUBJECTS.filter((s) => !LEGACY_STANDARD_SUBJECTS.includes(s)),
];

export function matchesSubjectFilter(teacher, subject) {
  if (!subject) return true;
  const subjects = Array.isArray(teacher?.subjects) ? teacher.subjects : [];
  if (subject === 'Others') {
    return subjects.some((s) => !STANDARD_SUBJECTS.includes(s) || s === 'Others');
  }
  return subjects.some((s) => String(s).toLowerCase() === String(subject).toLowerCase());
}

// Exam-body filter (7 Dec 2026, subject taxonomy expansion): exam bodies
// are a SEPARATE axis from subjects — the bodies a teacher declares
// preparation for (record field `examBodies`, sanitised server-side to
// the canonical EXAM_BODIES values from src/utils/teacherApplication.js
// at save time). Matching is exact per body, case-insensitive like the
// subject matcher; a value outside EXAM_BODIES names no known body and
// matches nobody, and a teacher with no declared bodies matches no
// exam-body filter — the honest empty state, never an error.
export function matchesExamBodyFilter(teacher, examBody) {
  // Modesayo (30 Dec 2026): the Find Tutors Curriculum / Exam select
  // carries every board in the 54-country examination directory, not
  // only the 13 canonical application bodies. Matching lives in
  // src/utils/directoryTaxonomy.js (declared examBodies first, then
  // the tutor's own curricula/subjects words); an unknown body still
  // matches nobody unless a record actually states it.
  return matchesExamFilter(teacher, examBody);
}

// ── Photo filter (8 Dec 2026, Emmanuel: "Remove any teacher card from
// the home page without a photo") ─────────────────────────────────────
// The homepage grid (HomeTutorGrid) asks for photoOnly=1: only teachers
// whose record carries a REAL uploaded photo. The test is the card's
// own — TeacherCard decides photo vs initials fallback with
// isRealTeacherAvatar(tutor.avatar) (src/utils/avatar.js) — applied
// here to the RAW pool record, before buildPublicTeacherRecord
// substitutes the brand monogram for a missing photo. The two outcomes
// correspond exactly: a raw avatar passing this test is served
// unchanged and the card renders the photo; one failing it is served
// as the monogram data URI and the card renders initials — precisely
// the records this filter removes. The rejected-pattern list mirrors
// REJECTED_PATTERNS in src/utils/avatar.js and REJECTED_AVATAR_PATTERNS
// in server/server.js; the three copies must stay in step. Opt-in
// only: the standalone directory never sends photoOnly and keeps
// listing every pooled teacher, initials fallback included.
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
  'yfk97qh8g7ekbaaif9od',
];

export function hasRealTeacherPhoto(teacher) {
  const avatar = teacher?.avatar;
  if (!avatar || typeof avatar !== 'string') return false;
  const clean = avatar.trim().toLowerCase();
  if (!clean) return false;
  for (const pattern of REJECTED_AVATAR_PATTERNS) {
    if (clean.includes(pattern)) return false;
  }
  return true;
}

// Lesson-mode semantics of the existing GET /api/teachers endpoint.
export function matchesModeFilter(teacher, mode) {
  if (mode === 'home') {
    return Array.isArray(teacher.lessonModes) && teacher.lessonModes.includes('home');
  }
  if (mode === 'online') {
    return Array.isArray(teacher.lessonModes)
      ? teacher.lessonModes.includes('online')
      : teacher.online !== false;
  }
  return true;
}

// City semantics: the directory's Location Hub keys keep the exact matching
// the client applies today (neighbourhood-driven for the Lagos hubs); any
// other value falls back to the existing endpoint's substring semantics
// across cities / neighbourhoods / location.
export function matchesCityFilter(teacher, city) {
  if (!city || city === 'All') return true;
  const cities = Array.isArray(teacher.cities) ? teacher.cities.map((c) => String(c).toLowerCase()) : [];
  const hoods = Array.isArray(teacher.neighborhoods) ? teacher.neighborhoods.map((n) => String(n).toLowerCase()) : [];
  const loc = String(teacher.location || '').toLowerCase();
  switch (city) {
    case 'Lagos_Island':
      return hoods.some((h) => h.includes('lekki') || h.includes('ikoyi') || h.includes('victoria') || h.includes('ajah')) || loc.includes('island') || cities.includes('lagos');
    case 'Lagos_Mainland':
      return hoods.some((h) => h.includes('ikeja') || h.includes('gbagada') || h.includes('maryland') || h.includes('surulere') || h.includes('yaba')) || loc.includes('mainland') || cities.includes('lagos');
    case 'Abuja':
      return cities.includes('abuja') || hoods.some((h) => h.includes('wuse') || h.includes('maitama') || h.includes('gwarinpa')) || loc.includes('abuja');
    case 'PortHarcourt':
      return cities.includes('port harcourt') || hoods.some((h) => h.includes('gra') || h.includes('peter odili')) || loc.includes('port harcourt') || loc.includes('rivers');
    case 'Online':
      return teacher.online !== false || cities.includes('online');
    default: {
      const q = String(city).toLowerCase();
      return cities.some((c) => c.includes(q)) || hoods.some((n) => n.includes(q)) || loc.includes(q);
    }
  }
}

// Experience LEVEL derivation — mirrors getTutorExperience in
// src/utils/tutorExperience.js (PR #53) so a level means the same thing
// whether the client or the server applies it. The level may only come
// from what the teacher actually stated: the canonical numeric value
// (the shared rule in src/utils/yearsExperience, reading yearsExperience,
// then the legacy experienceYears / experience fields), a stated
// experience string, or a duration stated in their own bio. It is NEVER
// inferred from grade, tier or verification status: when nothing can be
// derived this returns null, and the teacher matches NO experience
// filter bucket — the client's rule exactly.
export function experienceLevelOf(tutor) {
  if (!tutor) return null;

  const yrs = applicationYearsExperience(tutor);
  if (yrs !== null && yrs >= 1) {
    if (yrs >= 5) return 'senior';
    if (yrs >= 3) return 'intermediate';
    return 'foundation';
  }

  if (tutor.experience) {
    const expStr = String(tutor.experience).toLowerCase();
    if (expStr.includes('5+') || expStr.includes('senior') || expStr.includes('master') || expStr.includes('10+')) return 'senior';
    if (expStr.includes('3') || expStr.includes('4') || expStr.includes('mid')) return 'intermediate';
    if (expStr.includes('1') || expStr.includes('2') || expStr.includes('junior')) return 'foundation';
  }

  if (tutor.bio) {
    const match = String(tutor.bio).match(/(\d+)\+?\s*years?/i);
    if (match) {
      const bioYrs = parseInt(match[1], 10);
      if (bioYrs >= 5) return 'senior';
      if (bioYrs >= 3) return 'intermediate';
      if (bioYrs >= 1) return 'foundation';
    }
  }

  // Nothing derivable: no level. The teacher matches no experience
  // filter bucket and weighs 0 in the "Most Experienced" sort.
  return null;
}

// Stage/category pills — mirrors TutorDirectory's stage filter terms.
export function matchesStageFilter(teacher, stage) {
  if (!stage || stage === 'All') return true;
  const curricula = Array.isArray(teacher.curricula) ? teacher.curricula
    : (Array.isArray(teacher.curriculums) ? teacher.curriculums : []);
  const subjects = Array.isArray(teacher.subjects) ? teacher.subjects : [];
  const examBodies = Array.isArray(teacher.examBodies) ? teacher.examBodies : [];
  const terms = [...curricula, ...subjects, ...examBodies].map((x) => String(x).toLowerCase());
  // Declaration precedence (12 Dec 2026 audit, mirrors matchesHomeLevel):
  // a per-class declaration (gradeLevels) decides the Primary pill —
  // Joshua Praise Oginni declared Grade Levels 2–12 while his curricula
  // name boards, not stages, so the term scan alone returned 0.
  const declared = declaredGradeLevels(teacher);
  if (stage === 'Primary') {
    if (declared) return declared.some((id) => id !== 'early' && parseInt(id, 10) <= 6);
    return terms.some((x) => x.includes('primary') || x.includes('eyfs') || x.includes('common entrance') || x.includes('numeracy') || x.includes('phonics'));
  }
  if (stage === 'WAEC_JAMB') return terms.some((x) => x.includes('waec') || x.includes('jamb') || x.includes('neco') || x.includes('high school') || x.includes('igcse'));
  if (stage === 'Phonics') return terms.some((x) => x.includes('phonics') || x.includes('reading') || x.includes('literacy') || x.includes('diction'));
  if (stage === 'STEM') return terms.some((x) => x.includes('physics') || x.includes('chemistry') || x.includes('biology') || x.includes('science') || x.includes('coding') || x.includes('robotics') || x.includes('mathematics'));
  if (stage === 'Commercial') return terms.some((x) => x.includes('economics') || x.includes('commerce') || x.includes('business') || x.includes('accounting') || x.includes('government'));
  return true;
}

// Free-text search — mirrors TutorDirectory's search across name, username,
// bio, location, subjects and curricula.
export function matchesSearchQuery(teacher, q) {
  if (!q || !String(q).trim()) return true;
  const needle = String(q).toLowerCase().trim();
  const subjects = Array.isArray(teacher.subjects) ? teacher.subjects : [];
  const curricula = Array.isArray(teacher.curricula) ? teacher.curricula
    : (Array.isArray(teacher.curriculums) ? teacher.curriculums : []);
  return String(teacher.name || '').toLowerCase().includes(needle)
    || String(teacher.username || '').toLowerCase().includes(needle)
    || String(teacher.bio || '').toLowerCase().includes(needle)
    || String(teacher.location || '').toLowerCase().includes(needle)
    || subjects.some((s) => String(s).toLowerCase().includes(needle))
    || curricula.some((c) => String(c).toLowerCase().includes(needle));
}

// Apply every directory filter to the (raw, gate-passed) pool. Runs BEFORE
// pagination, so `total` always reflects the filtered set. rateMin/rateMax
// are in minor units, matching how teacher `rate` is stored.
// Language semantics: exact (case-insensitive) membership in the
// teacher's own declared languages array — the field onboarding
// collects and every live record carries.
export function matchesLanguageFilter(teacher, language) {
  // Exact declared-language membership, with the taxonomy aliases
  // (Kiswahili = Swahili, Pidgin = Nigerian Pidgin) so the dropdown
  // name and the record's own spelling meet.
  return matchesLanguageOption(teacher, language);
}

export function filterDirectoryTeachers(pool, query = {}, { gradeOf, usdPerNgn } = {}) {
  let list = Array.isArray(pool) ? [...pool] : [];
  if (query.subject) list = list.filter((t) => matchesSubjectFilter(t, query.subject));
  if (query.examBody) list = list.filter((t) => matchesExamBodyFilter(t, query.examBody));
  // Find Tutors DNG bar (Modesayo, 30 Dec 2026): tutor country (all
  // 54 African countries + world), curriculum, and special-needs
  // support — each matched only on what the record itself states
  // (src/utils/directoryTaxonomy.js).
  if (query.country) list = list.filter((t) => matchesCountryFilter(t, query.country));
  if (query.curriculum) list = list.filter((t) => matchesCurriculumFilter(t, query.curriculum));
  if (query.specialNeeds === '1' || query.specialNeeds === 'true') list = list.filter((t) => matchesSpecialNeedsFilter(t));
  // Homepage photo-only selection (8 Dec 2026): runs with the other
  // filters, BEFORE pagination, so the homepage grid's total and pages
  // reflect the photo-carrying set exactly (see hasRealTeacherPhoto).
  if (query.photoOnly === '1' || query.photoOnly === 'true') list = list.filter((t) => hasRealTeacherPhoto(t));
  if (query.mode) list = list.filter((t) => matchesModeFilter(t, query.mode));
  if (query.city) list = list.filter((t) => matchesCityFilter(t, query.city));
  if (query.q) list = list.filter((t) => matchesSearchQuery(t, query.q));
  if (query.stage) list = list.filter((t) => matchesStageFilter(t, query.stage));
  // Homepage level buckets (4 Dec 2026 pagination follow-up): the hero
  // search and the homepage grid filter by the shared HOME_LEVELS
  // buckets (src/utils/homeLevels.js). Matching runs over curricula +
  // subjects with the same curriculums fallback the stage filter uses,
  // so a level means exactly the same thing server-side as it did when
  // the grid filtered in the browser.
  if (query.level) list = list.filter((t) => matchesHomeLevel({
    curricula: Array.isArray(t.curricula) ? t.curricula : (Array.isArray(t.curriculums) ? t.curriculums : []),
    subjects: Array.isArray(t.subjects) ? t.subjects : [],
    // The declaration + exam bodies are level evidence too (12 Dec
    // 2026 audit): without them a teacher who declared Grade Levels
    // 2–12 matched no Primary bucket.
    gradeLevels: Array.isArray(t.gradeLevels) ? t.gradeLevels : [],
    examBodies: Array.isArray(t.examBodies) ? t.examBodies : [],
  }, query.level));
  // Grade Level filter (4 Dec 2026, Emmanuel: "The children class"):
  // the homepage grid's class select — Early Years + Grade Level
  // 1–12. Coverage is the stage-band derivation in
  // src/utils/homeLevels.js (Primary ⇒ GL 1–6, JSS ⇒ GL 7–9,
  // SS ⇒ GL 10–12), read over the same curricula + subjects strings
  // (with the same curriculums fallback) as the level filter — UNLESS
  // the teacher declared their exact classes (the record's
  // gradeLevels field), in which case the declaration matches
  // exactly and the bands are not consulted. The precedence rule
  // itself lives in matchesGradeLevel; this call site only hands the
  // matcher the record's own fields.
  if (query.class) list = list.filter((t) => matchesGradeLevel({
    curricula: Array.isArray(t.curricula) ? t.curricula : (Array.isArray(t.curriculums) ? t.curriculums : []),
    subjects: Array.isArray(t.subjects) ? t.subjects : [],
    gradeLevels: Array.isArray(t.gradeLevels) ? t.gradeLevels : [],
  }, query.class));
  if (query.experience) list = list.filter((t) => experienceLevelOf(t) === query.experience);
  // Language filter (SabiTeach adoption, 9 Dec 2026): records carry a
  // real languages array (onboarding collects it; every live record
  // has one), matched case-insensitively against the teacher's own
  // declared languages — never inferred from name or location.
  if (query.language) list = list.filter((t) => matchesLanguageFilter(t, query.language));
  if (query.grade && gradeOf) list = list.filter((t) => gradeOf(t) === query.grade);
  // Availability facets (Phase 6): derived ONLY from the raw stored
  // weekly grid on the pool record — this filter runs before
  // buildPublicTeacherRecord maps records, so the display-default grid
  // that mapping substitutes for undeclared teachers never reaches the
  // matcher. A param naming no known facet parses to [] = no filter.
  const availabilitySelection = parseAvailabilityParam(query.availability);
  if (availabilitySelection.length > 0) list = list.filter((t) => matchesAvailability(t, availabilitySelection));
  // Dual pricing (4 Dec 2026): with rateCurrency=USD the range params
  // are USD cents and compare against each teacher's EFFECTIVE
  // international rate — their own USD rate when set, else their ₦ rate
  // converted at the platform FX (dualPricing.js). That is the price an
  // international parent would actually be charged, for every teacher,
  // so the filtered set stays truthful across mixed rate types. A
  // teacher with no usable rate at all never matches a USD range.
  // Live FX (4 Dec 2026): the conversion runs at the rate the FX
  // service resolved (the route passes it as `usdPerNgn`); absent one
  // it defaults to the platform constant inside dualPricing.js.
  const rateMin = parseInt(query.rateMin, 10);
  const rateMax = parseInt(query.rateMax, 10);
  if (String(query.rateCurrency || '').toUpperCase() === 'USD') {
    if (Number.isFinite(rateMin)) list = list.filter((t) => { const r = effectiveRateUsdMinor(t, usdPerNgn); return r !== null && r >= rateMin; });
    if (Number.isFinite(rateMax)) list = list.filter((t) => { const r = effectiveRateUsdMinor(t, usdPerNgn); return r !== null && r <= rateMax; });
  } else {
    if (Number.isFinite(rateMin)) list = list.filter((t) => Number(t.rate) >= rateMin);
    if (Number.isFinite(rateMax)) list = list.filter((t) => Number(t.rate) <= rateMax);
  }
  return list;
}

// ── Sorting (on mapped public records, which carry honest rating /
// reviewsCount telemetry) — mirrors TutorDirectory's sort orders. ───────────
const EXPERIENCE_WEIGHT = { senior: 3, intermediate: 2, foundation: 1 };

export function sortDirectoryTeachers(records, sort, { rateCurrency, usdPerNgn } = {}) {
  const list = Array.isArray(records) ? [...records] : [];
  // In USD mode the rate sorts order by the effective international
  // rate (own USD rate, else converted ₦ rate) — the same basis the
  // USD range filter uses, so sort and filter never disagree. The
  // conversion uses the FX service's resolved rate when supplied.
  const rateOf = String(rateCurrency || '').toUpperCase() === 'USD'
    ? (t) => effectiveRateUsdMinor(t, usdPerNgn) || 0
    : (t) => Number(t.rate) || 0;
  switch (sort) {
    case 'rate_asc':
      list.sort((a, b) => rateOf(a) - rateOf(b));
      break;
    case 'rate_desc':
      list.sort((a, b) => rateOf(b) - rateOf(a));
      break;
    case 'rating':
      list.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
      break;
    case 'experience':
      // Unknown experience (null level) weighs 0 — below every stated
      // level, exactly as the client's "Most Experienced" sort does.
      list.sort((a, b) => (EXPERIENCE_WEIGHT[experienceLevelOf(b)] || 0) - (EXPERIENCE_WEIGHT[experienceLevelOf(a)] || 0));
      break;
    case 'recommended':
    default:
      list.sort((a, b) => {
        const scoreA = (a.verified ? 100 : 0) + (Number(a.rating) || 0) * 10 + (Number(a.reviewsCount) || 0);
        const scoreB = (b.verified ? 100 : 0) + (Number(b.rating) || 0) * 10 + (Number(b.reviewsCount) || 0);
        return scoreB - scoreA;
      });
  }
  return list;
}

// ── Pagination ───────────────────────────────────────────────────────────────
export function parseDirectoryPagination(query = {}) {
  const pageRaw = parseInt(query.page, 10);
  const sizeRaw = parseInt(query.pageSize, 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const pageSize = Number.isFinite(sizeRaw) && sizeRaw > 0 ? Math.min(sizeRaw, 100) : 24;
  return { page, pageSize };
}

// ── Slim card records ────────────────────────────────────────────────────────
// Only the fields a teacher card renders, plus everything the canonical
// grade derivation (src/utils/teacherGrade.js) reads, so a slim record
// grades and renders identically to the full public record. The heavy
// fields — availability grid, neighbourhoods, linkedin — are excluded.
// `bio` is included on request: directory cards render a bio excerpt.
export const SLIM_TEACHER_FIELDS = [
  'id', 'uid', 'username', 'name',
  'subjects', 'curricula',
  // Declared classes + exam bodies (12 Dec 2026 audit): the client
  // stage filter reads the same declaration the server level filter
  // does, so a slim card record must carry both or the two disagree.
  'gradeLevels', 'examBodies',
  'languages',
  'cities', 'location', 'country',
  'rate', 'rateUsd', 'rating', 'reviewsCount', 'completedSessionsCount', 'studentsTaught',
  'avatar', 'photoURL', 'photo', 'photoStandardMet',
  'videoUrl', 'videoStandardMet', 'videoMeetsStandard',
  'lessonModes', 'online',
  'verified', 'status', 'tier',
  'badges', 'certifications',
  'trustShield', 'backgroundCheckVerified', 'backgroundVerified',
  'yearsExperience', 'experienceYears', 'experience',
  // The 5 Dec 2026 application model: the server-computed stage
  // booleans + completion flag (from buildPublicTeacherRecord) and the
  // YouTube intro link, so a slim record derives the same grade as the
  // full record (teacherApplication.js input contract). The 7 Dec
  // 2026 direct-upload pair rides along for the same reason: raw
  // derivation on a slim record must reach the same video verdict.
  'introVideoYoutubeUrl', 'introVideoUploadUrl', 'introVideoUploadDurationSeconds', 'applicationStages', 'registrationComplete',
  'applicationProgress', 'grade', 'academyCompleted',
];

export function toSlimTeacherRecord(record, { includeBio = false } = {}) {
  if (!record) return null;
  const slim = {};
  for (const field of SLIM_TEACHER_FIELDS) {
    if (record[field] !== undefined) slim[field] = record[field];
  }
  if (includeBio && record.bio !== undefined) slim.bio = record.bio;
  return slim;
}
