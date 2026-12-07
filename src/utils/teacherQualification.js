// ── Qualification line ────────────────────────────────────────────────────
// The teacher card's muted credential line, built ONLY from what the
// teacher's record actually states (qualification +
// qualificationInstitution, captured in the application). A record with
// no stated qualification yields an empty line — surfaces reserve the
// slot either way (uniform geometry) but never invent a credential.
// Stored values arrive in the teacher's own casing ("msc mathematics",
// "B.sc / Pgde"); the formatter normalises presentation only —
// capitalisation and standard degree abbreviations — never substance.
const DEGREE_TOKENS = {
  msc: 'MSc', bsc: 'BSc', phd: 'PhD', mba: 'MBA', ma: 'MA', ba: 'BA',
  bed: 'BEd', med: 'MEd', pgd: 'PGD', pgde: 'PGDE', hnd: 'HND', ond: 'OND',
  nce: 'NCE', btech: 'BTech', beng: 'BEng', meng: 'MEng', llb: 'LLB', mbbs: 'MBBS'
};
function formatQualificationPart(value) {
  if (!value || typeof value !== 'string') return '';
  return value.trim().split(/\s+/).map((word) => {
    const key = word.toLowerCase().replace(/[^a-z]/g, '');
    if (DEGREE_TOKENS[key] && /^[a-z.]+$/i.test(word)) return DEGREE_TOKENS[key];
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(' ');
}
export function getTeacherQualificationLine(tutor) {
  const t = tutor || {};
  return [formatQualificationPart(t.qualification), formatQualificationPart(t.qualificationInstitution)]
    .filter(Boolean)
    .join(' · ');
}
