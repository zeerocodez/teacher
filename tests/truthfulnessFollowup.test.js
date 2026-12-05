// Truthfulness follow-up regression tests.
// Covers the three residual contradictions found on a live Provisional
// teacher's profile after L2:
//   1. the header "VERIFIED" badge pill rendered from the raw badges array,
//      bypassing the grade — now downgraded to a neutral PROVISIONAL pill
//      whenever getTrustDisplay says the teacher is not verified;
//   2. the blanket "Provisional — Credentials Pending" sublabel — now
//      derived from the actual unmet Grade-B criteria groups;
//   3. Marketplace blanket claims ("Every educator is identity-verified…",
//      "SHOWING N VERIFIED EDUCATORS") — now accurate public-grading copy,
//      with per-teacher verified wording gated on that teacher's own grade.
//
// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
// The sublabel is now the incomplete-application label: it names the
// single outstanding application stage, or counts the outstanding
// stages, and verified wording is "Application Verified".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const { getTeacherGrade, getTrustDisplay, getProvisionalSublabel } = await import('../src/utils/teacherGrade.js');

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- incomplete-application sublabel: stage derivation (unit) ----------
const miss = (...labels) => labels.map(label => ({ key: `stage:${label}`, label, met: false }));

test('sublabel: a single unmet stage names that stage', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.equal(getProvisionalSublabel(miss('Your qualifications')), 'Application Incomplete — Your qualifications outstanding');
  assert.equal(getProvisionalSublabel(miss('Personal information')), 'Application Incomplete — Personal information outstanding');
});

test('sublabel: photo-only gap names the personal-information stage (which holds the photo)', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.equal(getProvisionalSublabel(miss('Personal information')), 'Application Incomplete — Personal information outstanding');
});

test('sublabel: profile-only gap names the profile stage', () => {
  assert.equal(getProvisionalSublabel(miss('Tutoring profile')), 'Application Incomplete — Tutoring profile outstanding');
});

test('sublabel: a single outstanding stage is named, whatever it is', () => {
  assert.equal(getProvisionalSublabel(miss('Intro video (YouTube)')), 'Application Incomplete — Intro video (YouTube) outstanding');
});

test('sublabel: two or more unmet stages stay honestly generic with the count', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.equal(getProvisionalSublabel(miss('Personal information', 'Tutoring profile')), 'Application Incomplete — 2 stages outstanding');
  assert.equal(getProvisionalSublabel(miss('Personal information', 'Interview answer', 'Intro video (YouTube)')), 'Application Incomplete — 3 stages outstanding');
  assert.equal(getProvisionalSublabel([]), 'Application Incomplete');
  assert.equal(getProvisionalSublabel(undefined), 'Application Incomplete');
});

test('sublabel: met criteria do not count as gaps', () => {
  assert.equal(
    getProvisionalSublabel([{ key: 'stage:Personal information', label: 'Personal information', met: false }, { key: 'stage:Tutoring profile', label: 'Tutoring profile', met: true }]),
    'Application Incomplete — Personal information outstanding'
  );
});

// ---------- incomplete-application sublabel: end-to-end via getTrustDisplay ----------
const LONG_ANSWER = 'When a student joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';
const completeBase = {
  name: 'Test Teacher',
  bio: 'Experienced mathematics teacher with a decade of classroom results.',
  subjects: ['Mathematics'],
  rate: 500000,
  status: 'verified',
  avatar: 'https://res.cloudinary.com/example/teacher.png',
  whatsapp: '+2348000000000',
  languages: ['English'],
  location: 'Lagos, Nigeria',
  cities: ['Lagos'],
  lessonModes: ['online'],
  yearsExperience: 6,
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER,
  examBodies: ['WAEC'],
  curricula: ['Nigerian (NERDC)'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

test('sublabel e2e: a fully vetted teacher keeps the verified wording', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  assert.equal(getTeacherGrade(completeBase).grade, 'Grade B');
  const t = getTrustDisplay(completeBase);
  assert.equal(t.credentialsLabel, 'Application Verified');
  assert.equal(t.provisionalSublabel, null);
});

test('sublabel e2e: profile incomplete — the live contradiction case', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // The ONLY gap is the too-short bio, which fails the Tutoring profile
  // stage. The sublabel must name that stage, not claim credentials
  // are pending (documents are not part of the model at all).
  const t = getTrustDisplay({ ...completeBase, bio: 'Short' });
  assert.equal(t.grade, null);
  assert.equal(t.credentialsLabel, 'Application Incomplete — Tutoring profile outstanding');
});

test('sublabel e2e: photo below standard names the personal-information stage', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const t = getTrustDisplay({ ...completeBase, avatar: 'https://images.unsplash.com/photo-1544717305-2782549b5136', photoStandardMet: false });
  assert.equal(t.grade, null);
  assert.equal(t.credentialsLabel, 'Application Incomplete — Personal information outstanding');
});

test('sublabel e2e: junk document values are ignored — documents are not grade inputs', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const t = getTrustDisplay({
    ...completeBase,
    govIdUrl: 'blob:https://app.local/1',
    degreeUrl: 'blob:https://app.local/2',
    cvUrl: 'blob:https://app.local/3',
  });
  assert.equal(t.grade, 'Grade B');
  assert.equal(t.credentialsLabel, 'Application Verified');
});

test('sublabel e2e: approval status is not a grade criterion — a complete application grades Grade B', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // Admin approval gates FEATURING in the public pool, separately;
  // the grade itself is derived only from application + Academy.
  const t = getTrustDisplay({
    ...completeBase,
    status: 'pending',
    govIdUrl: 'https://files.example.com/id.pdf',
    degreeUrl: 'https://files.example.com/degree.pdf',
    cvUrl: 'https://files.example.com/cv.pdf',
  });
  assert.equal(t.grade, 'Grade B');
  assert.equal(t.credentialsLabel, 'Application Verified');
  assert.equal(getTeacherGrade({ ...completeBase, status: 'pending' }).criteria.find(c => c.key === 'status'), undefined);
});

test('sublabel e2e: a brand-new teacher with several gaps stays generic', () => {
  const t = getTrustDisplay({ name: 'New Teacher', status: 'pending' });
  assert.equal(t.grade, null);
  assert.match(t.credentialsLabel, /^Application Incomplete — \d+ stages outstanding$/);
  assert.ok(!/Vetted|Verified/.test(t.credentialsLabel));
});

// ---------- profile: VERIFIED pill must be grade-gated (source scan) ----------
test('profile: badge pills derive from the grade, never straight from the raw record', () => {
  const profile = readSrc('src/components/TeacherPublicProfile.jsx');
  assert.ok(profile.includes('displayBadges'), 'profile must render the grade-derived displayBadges list');
  assert.ok(
    /badge === 'badge-verified' && !trust\.verified \? 'badge-provisional'/.test(profile),
    "a stale 'badge-verified' must be downgraded to 'badge-provisional' when the grade is not verified"
  );
  assert.ok(profile.includes("badge === 'badge-provisional'"), 'a neutral provisional pill style must exist');
  assert.equal(
    (profile.match(/displayBadges\.map/g) || []).length,
    2,
    'both badge render sites (header pills + trophy cabinet) must use displayBadges'
  );
  assert.ok(
    !profile.includes('{(teacher.badges'),
    'badges must not be rendered straight from the raw record anywhere'
  );
});

// ---------- marketplace: no blanket verified claims (source scan) ----------
test('marketplace: no blanket verified claims about all educators remain', () => {
  const mkt = readSrc('src/components/Marketplace.jsx');
  const forbidden = [
    'VERIFIED EDUCATORS',
    'Every educator is identity-verified',
    'Find Your Perfect Verified Instructor',
    'verified parent achievements',
    ">Verified Educator<",
    "|| 'Verified Educator'",
    "|| 'Verified Tutor'",
  ];
  for (const s of forbidden) {
    assert.ok(!mkt.includes(s), `Marketplace still contains blanket/false claim: ${s}`);
  }
  assert.ok(
    mkt.includes('SHOWING {filteredTeachers.length} EDUCATORS'),
    'counter must count educators, not "verified educators"'
  );
  assert.ok(mkt.includes('publicly graded'), 'subheading must describe the public grading system');
  assert.ok(mkt.includes('getTrustDisplay'), 'per-teacher trust wording must derive from the grade module');
  assert.ok(
    mkt.includes("badge === 'badge-verified' && trust.verified"),
    "the VERIFIED pill must be gated on that teacher's own grade"
  );
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two
  // grades, application-based) — see VERIFICATION_PROCESS_SPEC.md. The
  // platform no longer runs background checks or document reviews, so
  // the DOCUMENTS REVIEWED pill must not render at all.
  assert.ok(
    !mkt.includes('DOCUMENTS REVIEWED'),
    'the DOCUMENTS REVIEWED pill must be gone — no document review exists under the new model'
  );
});
