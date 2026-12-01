// ── EduVistar directory experience label — ONE canonical derivation ──
// Used by TutorDirectory for the card label, the experience filter and
// the "Most Experienced" sort. The label may only ever come from what
// the teacher actually stated: the canonical numeric value (the shared
// rule in utils/yearsExperience, reading yearsExperience, then the
// legacy experienceYears / experience fields), a stated experience
// string, or a duration stated in their own bio.
//
// It is NEVER inferred from grade, tier or verification status. A
// previous version did exactly that — Grade B / verified teachers were
// labelled "3-5 Years Experience" and everyone else "1-2 Years
// Experience" — so every card on the homepage printed an invented
// credential for teachers whose records carry no experience value at
// all (the canonical field is populated by the admin backfill from
// teachers' own stated history, and until it runs most records have
// none). When nothing can be derived this returns null, and callers
// render NO experience label and match NO experience filter bucket.
import { applicationYearsExperience } from './yearsExperience.js';

export function getTutorExperience(tutor) {
  if (!tutor) return null;

  // Canonical numeric value the teacher stated, normalized by the one
  // shared rule (plain numbers, numeric strings and short stated forms
  // like "7 years" / "5+" all normalize to the number).
  const yrs = applicationYearsExperience(tutor);
  if (yrs !== null && yrs >= 1) {
    if (yrs >= 5) return { label: `${yrs}+ Years Experience`, level: 'senior', tier: 'Senior / Master' };
    if (yrs >= 3) return { label: `${yrs} Years Experience`, level: 'intermediate', tier: 'Senior Educator' };
    return { label: `${yrs} Year Experience`, level: 'foundation', tier: 'Foundation Tutor' };
  }

  // Stated experience strings that carry no single sane number (ranges
  // like "3-5 years", level words like "senior") keep the bucket labels
  // they have always had — the words are the teacher's own.
  if (tutor.experience) {
    const expStr = String(tutor.experience).toLowerCase();
    if (expStr.includes('5+') || expStr.includes('senior') || expStr.includes('master') || expStr.includes('10+')) {
      return { label: '5+ Years Experience', level: 'senior', tier: 'Senior / Master' };
    }
    if (expStr.includes('3') || expStr.includes('4') || expStr.includes('mid')) {
      return { label: '3-5 Years Experience', level: 'intermediate', tier: 'Senior Educator' };
    }
    if (expStr.includes('1') || expStr.includes('2') || expStr.includes('junior')) {
      return { label: '1-2 Years Experience', level: 'foundation', tier: 'Foundation Tutor' };
    }
  }

  // Scan biography for experience duration
  if (tutor.bio) {
    const match = tutor.bio.match(/(\d+)\+?\s*years?/i);
    if (match) {
      const bioYrs = parseInt(match[1], 10);
      if (bioYrs >= 5) return { label: `${bioYrs}+ Years Experience`, level: 'senior', tier: 'Senior / Master' };
      if (bioYrs >= 3) return { label: `${bioYrs} Years Experience`, level: 'intermediate', tier: 'Senior Educator' };
      if (bioYrs >= 1) return { label: `${bioYrs} Year Experience`, level: 'foundation', tier: 'Foundation Tutor' };
    }
  }

  // Nothing derivable: no label, no level, no tier. The card shows no
  // experience claim and the teacher matches no experience filter.
  return null;
}
