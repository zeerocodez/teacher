/**
 * Find Tutors taxonomy (Modesayo Okeniyi, 30 Dec 2026: make the Find
 * Tutors page exactly like DNG — "All the countries are there, all the
 * exams are there, all the languages etc").
 *
 * One shared list for the client filter bar and the server directory
 * filter, so an option a parent can pick is an option the server can
 * match. Countries come from teacherCountries.js (all 54 African
 * countries first, then the rest of the world registration accepts).
 * Examinations cover every board named in the African & International
 * Examination Directory (/exam-prep) plus the canonical application
 * bodies. Languages carry the countries they are spoken in, shown in
 * the dropdown label, as directed.
 *
 * Matching is honest: a tutor matches a country / examination /
 * language / special-needs filter only when their own record says so
 * (declared fields first, then their own location / curriculum /
 * subject / bio words). An option nobody matches yet filters to the
 * honest empty state, which routes to Request a Tutor.
 */
import { TEACHER_COUNTRIES, AFRICAN_COUNTRIES, normalizeCountry } from './teacherCountries.js';
import { EXAM_BODIES } from './teacherApplication.js';

// ── Countries ─────────────────────────────────────────────────────────
// Nigeria first, then the other 53 African countries, then the rest
// of the world — TEACHER_COUNTRIES already carries that order.
export const AFRICAN_COUNTRY_OPTIONS = TEACHER_COUNTRIES.filter((c) => AFRICAN_COUNTRIES.has(c));
export const WORLD_COUNTRY_OPTIONS = TEACHER_COUNTRIES.filter((c) => !AFRICAN_COUNTRIES.has(c));

// Legacy Nigerian records may carry no country field but a Nigerian
// city in location/cities. Those cities are evidence of Nigeria —
// and only of Nigeria; no other country is inferred from a city.
const NIGERIAN_CITIES = [
  'lagos', 'abuja', 'port harcourt', 'ibadan', 'kano', 'benin city',
  'enugu', 'kaduna', 'jos', 'ilorin', 'abeokuta', 'akure', 'uyo',
  'calabar', 'owerri', 'awka', 'asaba', 'warri', 'maiduguri', 'zaria',
  'sokoto', 'bauchi', 'gombe', 'yola', 'minna', 'lafia', 'makurdi',
  'lokoja', 'ado ekiti', 'osogbo', 'ife', 'ekpoma', 'nsukka', 'aba',
  'onitsha', 'nnewi', 'sapele', 'ughelli', 'ikot ekpene', 'eket',
];

export function matchesCountryFilter(teacher, country) {
  if (!country || country === 'All') return true;
  const wanted = normalizeCountry(country) || String(country).trim();
  if (!wanted) return true;
  const declared = normalizeCountry(teacher?.country || '');
  if (declared) return declared === wanted;
  const places = [
    String(teacher?.location || ''),
    ...(Array.isArray(teacher?.cities) ? teacher.cities.map(String) : []),
  ].map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (places.some((p) => p === wanted.toLowerCase() || p.endsWith(`, ${wanted.toLowerCase()}`))) return true;
  if (wanted === 'Nigeria') {
    return places.some((p) => NIGERIAN_CITIES.some((city) => p === city || p.startsWith(`${city},`) || p.startsWith(`${city} `)));
  }
  return false;
}

// ── Examinations ──────────────────────────────────────────────────────
// Every board in the examination directory, grouped by region. The
// canonical application bodies (EXAM_BODIES) are merged in so a body
// a tutor declared in their application is always pickable.
export const EXAM_OPTION_GROUPS = [
  {
    label: 'West Africa examinations',
    exams: ['Common Entrance', 'BECE', 'WAEC', 'WASSCE', 'NECO', 'JAMB', 'NABTEB',
      'CEP', 'CEPE', 'CEE', 'CFEE', 'CEPD', 'NPSE', 'BEPC', 'BFEM', 'DEF',
      'Bac', 'BAC I', 'BAC II'],
  },
  {
    label: 'East Africa & Horn examinations',
    exams: ['KJSEA', 'KCSE', 'PLE', 'UCE', 'UACE', 'NECTA', 'FTNA', 'CSEE', 'ACSEE',
      'NESA', 'PSLCE', 'JCE', 'MSCE', 'PSAC', 'NCE', 'SC', 'HSC',
      'Grade 8 National Exam', 'Grade 12 National Exam', 'Primary Leaving',
      'Certificate of Secondary Education', 'ECZ Grade 12', 'ZIMSEC O Level', 'ZIMSEC A Level'],
  },
  {
    label: 'North Africa examinations',
    exams: ['BEM', 'Thanaweya Amma', 'Regional Exam', 'National Bac', 'Sudan School Certificate'],
  },
  {
    label: 'Central Africa examinations',
    exams: ['Probatoire', 'GCE O Level', 'GCE A Level', 'TENAFEP', 'EXETAT'],
  },
  {
    label: 'Southern Africa examinations',
    exams: ['PSLE', 'BGCSE', 'EPC', 'JC', 'EGCSE', 'LGCSE', 'NSSCO', 'NSSCAS', 'NSC', 'IEB'],
  },
  {
    label: 'International boards',
    exams: ['Cambridge Checkpoint', 'Cambridge IGCSE', 'IGCSE', 'Cambridge A Level',
      'Pearson Edexcel GCSE', 'Pearson Edexcel A Level', 'IB', 'IB PYP', 'IB MYP',
      'IB Diploma', 'SAT', 'IELTS', 'TOEFL', '11+'],
  },
];

export const ALL_EXAM_OPTIONS = (() => {
  const seen = new Set();
  const out = [];
  for (const group of EXAM_OPTION_GROUPS) {
    for (const exam of group.exams) {
      if (!seen.has(exam)) { seen.add(exam); out.push(exam); }
    }
  }
  for (const body of EXAM_BODIES) {
    if (!seen.has(body)) { seen.add(body); out.push(body); }
  }
  return out;
})();

const normTerm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Examination match: the tutor's declared exam bodies first, then
 * their own curricula / subjects words. Containment both ways so
 * "Cambridge IGCSE" matches a declared "IGCSE" and a declared
 * "Cambridge IGCSE" matches the "IGCSE" option — but a one/two-letter
 * board (SC, JC, IB) only matches exactly, never as a substring of
 * an unrelated word.
 */
export function matchesExamFilter(teacher, exam) {
  if (!exam || exam === 'All') return true;
  const wanted = normTerm(exam);
  if (!wanted) return true;
  const terms = [
    ...(Array.isArray(teacher?.examBodies) ? teacher.examBodies : []),
    ...(Array.isArray(teacher?.curricula) ? teacher.curricula : []),
    ...(Array.isArray(teacher?.curriculums) ? teacher.curriculums : []),
    ...(Array.isArray(teacher?.subjects) ? teacher.subjects : []),
  ].map(normTerm).filter(Boolean);
  return terms.some((term) => {
    if (term === wanted) return true;
    if (wanted.length <= 2 || term.length <= 2) return false;
    return term.includes(wanted) || wanted.includes(term);
  });
}

// ── Curricula ─────────────────────────────────────────────────────────
export function matchesCurriculumFilter(teacher, curriculum) {
  if (!curriculum || curriculum === 'All') return true;
  const wanted = normTerm(curriculum);
  const terms = [
    ...(Array.isArray(teacher?.curricula) ? teacher.curricula : []),
    ...(Array.isArray(teacher?.curriculums) ? teacher.curriculums : []),
  ].map(normTerm).filter(Boolean);
  return terms.some((term) => term === wanted || term.includes(wanted) || wanted.includes(term));
}

// ── Languages ─────────────────────────────────────────────────────────
// Teaching languages with the countries they are spoken in — the
// dropdown shows the countries beside each language (30 Dec 2026).
export const LANGUAGE_OPTIONS = [
  { name: 'English', countries: 'Nigeria, Ghana, Kenya, Uganda, Tanzania, South Africa, Zambia, Zimbabwe, Cameroon, Liberia, Sierra Leone, Gambia, Rwanda, Malawi, Botswana, Namibia, Lesotho, Eswatini, Mauritius, Seychelles, South Sudan' },
  { name: 'French', countries: 'Benin, Burkina Faso, Cameroon, Central African Republic, Chad, Comoros, Congo, Côte d’Ivoire, DR Congo, Djibouti, Equatorial Guinea, Gabon, Guinea, Madagascar, Mali, Mauritania, Niger, Rwanda, Senegal, Seychelles, Togo, Burundi' },
  { name: 'Arabic', countries: 'Algeria, Chad, Comoros, Djibouti, Egypt, Libya, Mauritania, Morocco, Somalia, Sudan, Tunisia' },
  { name: 'Portuguese', countries: 'Angola, Cabo Verde, Equatorial Guinea, Guinea-Bissau, Mozambique, São Tomé and Príncipe' },
  { name: 'Swahili', countries: 'Kenya, Tanzania, Uganda, Rwanda, DR Congo, Burundi, Mozambique, Somalia' },
  { name: 'Hausa', countries: 'Nigeria, Niger, Ghana, Cameroon, Chad' },
  { name: 'Yoruba', countries: 'Nigeria, Benin, Togo' },
  { name: 'Igbo', countries: 'Nigeria, Equatorial Guinea' },
  { name: 'Amharic', countries: 'Ethiopia, Eritrea' },
  { name: 'Zulu', countries: 'South Africa, Lesotho, Eswatini' },
  { name: 'Nigerian Pidgin', countries: 'Nigeria, Cameroon, Ghana' },
  { name: 'Spanish', countries: 'Equatorial Guinea, Western Sahara' },
  { name: 'German', countries: 'Namibia' },
  { name: 'Mandarin', countries: 'China, Mauritius' },
  { name: 'Italian', countries: 'Eritrea, Libya, Somalia' },
  { name: 'Twi', countries: 'Ghana' },
  { name: 'Ewe', countries: 'Ghana, Togo, Benin' },
  { name: 'Ga', countries: 'Ghana' },
  { name: 'Wolof', countries: 'Senegal, Gambia, Mauritania' },
  { name: 'Bambara', countries: 'Mali, Burkina Faso, Côte d’Ivoire, Guinea' },
  { name: 'Fulfulde', countries: 'Nigeria, Cameroon, Guinea, Mali, Niger, Senegal, Chad, Burkina Faso' },
  { name: 'Lingala', countries: 'DR Congo, Congo, Central African Republic, Angola' },
  { name: 'Kikongo', countries: 'DR Congo, Congo, Angola' },
  { name: 'Tshiluba', countries: 'DR Congo' },
  { name: 'Kinyarwanda', countries: 'Rwanda, Uganda, DR Congo, Burundi' },
  { name: 'Kirundi', countries: 'Burundi, Rwanda, Tanzania, DR Congo' },
  { name: 'Luganda', countries: 'Uganda' },
  { name: 'Somali', countries: 'Somalia, Djibouti, Ethiopia, Kenya' },
  { name: 'Oromo', countries: 'Ethiopia, Kenya, Somalia' },
  { name: 'Tigrinya', countries: 'Eritrea, Ethiopia' },
  { name: 'Shona', countries: 'Zimbabwe, Mozambique, Botswana' },
  { name: 'Ndebele', countries: 'Zimbabwe, South Africa, Botswana' },
  { name: 'Xhosa', countries: 'South Africa, Lesotho, Zimbabwe' },
  { name: 'Afrikaans', countries: 'South Africa, Namibia, Botswana' },
  { name: 'Sesotho', countries: 'Lesotho, South Africa' },
  { name: 'Setswana', countries: 'Botswana, South Africa, Namibia, Zimbabwe' },
  { name: 'Malagasy', countries: 'Madagascar, Comoros' },
  { name: 'Chewa', countries: 'Malawi, Zambia, Mozambique, Zimbabwe' },
  { name: 'Bemba', countries: 'Zambia, DR Congo, Tanzania' },
  { name: 'Krio', countries: 'Sierra Leone' },
  { name: 'Mooré', countries: 'Burkina Faso, Mali, Togo, Ghana' },
  { name: 'Tamajaq', countries: 'Mali, Niger, Algeria, Libya, Burkina Faso' },
];

const LANGUAGE_ALIASES = new Map([
  ['kiswahili', 'swahili'],
  ['pidgin', 'nigerian pidgin'],
  ['naija pidgin', 'nigerian pidgin'],
  ['chichewa', 'chewa'],
  ['nyanja', 'chewa'],
  ['isiZulu'.toLowerCase(), 'zulu'],
  ['isixhosa', 'xhosa'],
]);

export function canonicalLanguage(value) {
  const key = normTerm(value);
  return LANGUAGE_ALIASES.get(key) || key;
}

export function matchesLanguageOption(teacher, language) {
  if (!language || language === 'All') return true;
  const wanted = canonicalLanguage(language);
  const langs = Array.isArray(teacher?.languages) ? teacher.languages : (teacher?.languages ? [teacher.languages] : []);
  return langs.some((l) => canonicalLanguage(l) === wanted);
}

// ── Special needs support ─────────────────────────────────────────────
// No dedicated field exists yet, so the filter reads the tutor's own
// words (subjects, curricula, headline, bio) for special-needs
// support they themselves state. Nothing is inferred.
const SPECIAL_NEEDS_TERMS = [
  'special needs', 'special educational needs', 'sen support', 'sen tutor',
  'dyslexia', 'dyscalculia', 'dyspraxia', 'autism', 'autistic', 'adhd',
  'asperger', 'down syndrome', 'cerebral palsy', 'learning difficulties',
  'learning disability', 'inclusive education', 'speech therapy',
  'speech and language', 'hearing impairment', 'visual impairment',
  'gifted and talented',
];

export function matchesSpecialNeedsFilter(teacher) {
  const haystack = [
    ...(Array.isArray(teacher?.subjects) ? teacher.subjects : []),
    ...(Array.isArray(teacher?.curricula) ? teacher.curricula : []),
    teacher?.headline || '',
    teacher?.bio || '',
  ].join(' ').toLowerCase();
  return SPECIAL_NEEDS_TERMS.some((term) => haystack.includes(term));
}
