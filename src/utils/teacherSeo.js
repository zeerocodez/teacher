// ── Teacher-page SEO copy (shared) ────────────────────────────────────────
// One source of truth for the <title> and meta description of a teacher
// profile page, used by BOTH the server head injection
// (server/lib/teacherMeta.js — what crawlers and link previews read) and
// the profile page itself (src/components/TeacherPublicProfile.jsx — the
// document.title / meta description a running browser shows). Before this
// helper existed the two paths composed different strings, and the client
// one carried the brand misspelled as "EduVista", no subject or city, and
// lengths that truncated in search results.
//
// Facts only: the teacher's name, subjects and city. The teacher's GRADE
// is deliberately absent from both strings: a title composed from a
// stored snapshot can carry a stale grade and overstate the teacher's
// current standing (observed live 1 Dec 2026 — a served title claiming
// "Grade B — Verified Professional" for a teacher whose current grade is
// Freemium — Provisional). The grade lives on the profile itself, where
// it is computed from live data by getTeacherGrade().
//
// Length discipline (the audit's budgets): titles fit 60 characters and
// descriptions 160, so search results show them whole. When a long name
// or subject list would overflow, the title drops the city first and the
// description drops to fewer subjects.

export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 160;

// The homepage <title> and meta description, mirrored here so client code
// that temporarily replaced them (the teacher profile page) can restore
// exactly what index.html serves. tests/teacherSeo.test.js pins the two
// copies together.
export const HOMEPAGE_TITLE = 'EduVistar | Private Tutors in Nigeria & Online Home Lessons';
export const HOMEPAGE_DESCRIPTION = 'Vetted private tutors in Nigeria for 1-on-1 online and home lessons. Public tutor grades, pay per lesson into escrow, and a written report after every lesson.';

// Trim and collapse internal whitespace — a stored name with a trailing
// or doubled space produced a visible double space in the old titles.
function cleanText(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function cleanSubjects(subjects) {
  return (Array.isArray(subjects) ? subjects : []).map(cleanText).filter(Boolean);
}

// "Lagos, Nigeria" → "Lagos"; a bare "Lagos" stays "Lagos".
export function seoCity(location) {
  const loc = cleanText(location);
  if (!loc) return '';
  return loc.split(',')[0].trim();
}

export function buildTeacherSeoTitle(teacher) {
  const t = teacher || {};
  const name = cleanText(t.name);
  const subject = cleanSubjects(t.subjects)[0] || '';
  const city = seoCity(t.location);
  const brand = ' | EduVistar';
  const candidates = [];
  if (subject && city) candidates.push(`${name} — ${subject} Tutor in ${city}${brand}`);
  if (subject) candidates.push(`${name} — ${subject} Tutor${brand}`);
  if (city) candidates.push(`${name} — Tutor in ${city}${brand}`);
  candidates.push(`${name}${brand}`);
  for (const candidate of candidates) {
    if (candidate.length <= SEO_TITLE_MAX) return candidate;
  }
  // An extremely long name on its own overflows: keep the brand suffix
  // and truncate the name to fit the budget.
  const room = SEO_TITLE_MAX - brand.length;
  return `${name.slice(0, room).trimEnd()}${brand}`;
}

export function buildTeacherSeoDescription(teacher) {
  const t = teacher || {};
  const name = cleanText(t.name);
  const subjects = cleanSubjects(t.subjects);
  const suffix = 'Book 1-on-1 online or home lessons with escrow-protected payment.';
  // Most specific first: three subjects, then two, then one — the first
  // composition inside the budget wins (long subject lists land on two).
  for (const n of [3, 2, 1]) {
    if (subjects.length >= n) {
      const text = `${name} teaches ${subjects.slice(0, n).join(', ')} on EduVistar. ${suffix}`;
      if (text.length <= SEO_DESCRIPTION_MAX) return text;
    }
  }
  return `${name} is a private tutor on EduVistar. ${suffix}`;
}
