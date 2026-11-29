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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const { getTeacherGrade, getTrustDisplay, getProvisionalSublabel } = await import('../src/utils/teacherGrade.js');

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- provisional sublabel: group derivation (unit) ----------
const miss = (...keys) => keys.map(key => ({ key, met: false }));

test('sublabel: a single unmet credential names credentials', () => {
  assert.equal(getProvisionalSublabel(miss('degree')), 'Provisional — Credentials Pending');
  assert.equal(getProvisionalSublabel(miss('identity', 'cv')), 'Provisional — Credentials Pending');
});

test('sublabel: photo-only gap names the photo', () => {
  assert.equal(getProvisionalSublabel(miss('photo')), 'Provisional — Photo Pending');
});

test('sublabel: profile-only gap names the profile', () => {
  assert.equal(getProvisionalSublabel(miss('profile')), 'Provisional — Profile Incomplete');
});

test('sublabel: status-only gap names admin approval', () => {
  assert.equal(getProvisionalSublabel(miss('status')), 'Provisional — Awaiting Admin Approval');
});

test('sublabel: two or more unmet groups stay honestly generic', () => {
  assert.equal(getProvisionalSublabel(miss('photo', 'profile')), 'Provisional — Vetting Incomplete');
  assert.equal(getProvisionalSublabel(miss('identity', 'status')), 'Provisional — Vetting Incomplete');
  assert.equal(getProvisionalSublabel([]), 'Provisional — Vetting Incomplete');
  assert.equal(getProvisionalSublabel(undefined), 'Provisional — Vetting Incomplete');
});

test('sublabel: met criteria do not count as gaps', () => {
  assert.equal(
    getProvisionalSublabel([{ key: 'photo', met: false }, { key: 'profile', met: true }]),
    'Provisional — Photo Pending'
  );
});

// ---------- provisional sublabel: end-to-end via getTrustDisplay ----------
const completeBase = {
  name: 'Test Teacher',
  bio: 'Experienced mathematics teacher with a decade of classroom results.',
  subjects: ['Mathematics'],
  rate: 500000,
  status: 'verified',
  avatar: 'https://res.cloudinary.com/example/teacher.png',
};

test('sublabel e2e: a fully vetted teacher keeps the verified wording', () => {
  assert.equal(getTeacherGrade(completeBase).grade, 'Grade B');
  const t = getTrustDisplay(completeBase);
  assert.equal(t.credentialsLabel, 'Vetted Credentials');
  assert.equal(t.provisionalSublabel, null);
});

test('sublabel e2e: docs verified but profile incomplete — the live contradiction case', () => {
  // Status is verified, so ID / degree / CV tick as checked (admin approval);
  // the ONLY gap is the too-short bio. The sublabel must name the profile,
  // not claim credentials are pending.
  const t = getTrustDisplay({ ...completeBase, bio: 'Short' });
  assert.equal(t.grade, 'Freemium');
  assert.equal(t.credentialsLabel, 'Provisional — Profile Incomplete');
});

test('sublabel e2e: docs verified but photo below standard names the photo', () => {
  const t = getTrustDisplay({ ...completeBase, avatar: 'https://images.unsplash.com/photo-1544717305-2782549b5136' });
  assert.equal(t.grade, 'Freemium');
  assert.equal(t.credentialsLabel, 'Provisional — Photo Pending');
});

test('sublabel e2e: junk document values with admin approval names credentials', () => {
  const t = getTrustDisplay({
    ...completeBase,
    govIdUrl: 'blob:https://app.local/1',
    degreeUrl: 'blob:https://app.local/2',
    cvUrl: 'blob:https://app.local/3',
  });
  assert.equal(t.grade, 'Freemium');
  assert.equal(t.credentialsLabel, 'Provisional — Credentials Pending');
});

test('sublabel e2e: documents on file but approval outstanding names approval', () => {
  const t = getTrustDisplay({
    ...completeBase,
    status: 'pending',
    govIdUrl: 'https://files.example.com/id.pdf',
    degreeUrl: 'https://files.example.com/degree.pdf',
    cvUrl: 'https://files.example.com/cv.pdf',
  });
  assert.equal(t.grade, 'Freemium');
  assert.equal(t.credentialsLabel, 'Provisional — Awaiting Admin Approval');
});

test('sublabel e2e: a brand-new teacher with several gaps stays generic', () => {
  const t = getTrustDisplay({ name: 'New Teacher', status: 'pending' });
  assert.equal(t.grade, 'Freemium');
  assert.equal(t.credentialsLabel, 'Provisional — Vetting Incomplete');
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
  assert.ok(
    mkt.includes("badge === 'badge-bg-checked' && backgroundMet"),
    "the BACKGROUND CHECKED pill must be gated on that teacher's background criterion"
  );
});
