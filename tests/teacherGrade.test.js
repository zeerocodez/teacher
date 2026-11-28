import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTeacherGrade } from '../src/utils/teacherGrade.js';

const baseVerified = {
  name: 'Adaeze Okonkwo',
  bio: 'Experienced mathematics teacher with a passion for WAEC excellence.',
  subjects: ['Mathematics'],
  rate: 500000,
  verified: true,
  status: 'verified',
  govIdUrl: 'https://cdn.example.com/id.pdf',
  degreeUrl: 'https://cdn.example.com/degree.pdf',
  cvUrl: 'https://cdn.example.com/cv.pdf',
  videoUrl: 'https://cdn.example.com/intro.mp4',
  videoStandardMet: true,
  avatar: 'https://res.cloudinary.com/example/photo.jpg',
  photoStandardMet: true,
};

test('Grade B: fully vetted teacher without Academy/background/experience extras', () => {
  const g = getTeacherGrade(baseVerified);
  assert.equal(g.grade, 'Grade B');
  assert.equal(g.verified, true);
  assert.equal(g.nextGrade, 'Grade A');
  assert.ok(g.missingForNext.some(m => m.key === 'academy'));
});

test('Grade A: vetted + Academy + background + 5y experience', () => {
  const g = getTeacherGrade({ ...baseVerified, badges: ['badge-ai-cert'], backgroundCheckVerified: true, yearsExperience: 7 });
  assert.equal(g.grade, 'Grade A');
  assert.equal(g.nextGrade, null);
});

test('Grade A via rating path: 4.9 from 12 real reviews', () => {
  const g = getTeacherGrade({ ...baseVerified, badges: ['academy-certified'], backgroundCheckVerified: true, rating: 4.9, reviewsCount: 12 });
  assert.equal(g.grade, 'Grade A');
});

test('Freemium: pending teacher is never labelled verified', () => {
  const g = getTeacherGrade({ name: 'New Teacher', status: 'pending_approval', verified: false });
  assert.equal(g.grade, 'Freemium');
  assert.equal(g.verified, false);
  assert.ok(g.missingForNext.length >= 3);
});

test('Freemium: blob: document URLs do not count as verified documents', () => {
  const g = getTeacherGrade({ ...baseVerified, govIdUrl: 'blob:http://localhost/abc', degreeUrl: 'blob:x', cvUrl: 'data:application/pdf;base64,xx' });
  assert.equal(g.grade, 'Freemium');
});

test('Admin tier override wins for display, criteria still computed honestly', () => {
  const g = getTeacherGrade({ ...baseVerified, tier: 'Grade A' });
  assert.equal(g.grade, 'Grade A');
  assert.equal(g.adminOverride, true);
  assert.equal(g.derivedGrade, 'Grade B');
  // Academy criterion is still shown as unmet — the WHY is never hidden.
  assert.equal(g.criteria.find(c => c.key === 'academy').met, false);
});

test('No fabricated rating: teacher with no reviews cannot meet the rating criterion', () => {
  const g = getTeacherGrade({ ...baseVerified, rating: 5.0, reviewsCount: 0 });
  assert.equal(g.criteria.find(c => c.key === 'rating').met, false);
});

// Regression (28 Nov 2026, live data): a fully vetted teacher as she exists
// in the PRODUCTION public record — admin-approved, Trust Shield identity
// verified, documents held in admin records (no document URLs on the public
// record), NO intro video, subscription-plan tier 'Freemium'. She must grade
// Grade B: approval IS the document check on this platform, the plan tier is
// not a grade, and the intro video gates Grade A, not Grade B.
const modesayoShape = {
  name: 'Modesayo Okeniyi',
  bio: 'I am a Literature Educator, Creative Writing Coach, and Book Authoring Instructor passionate about developing critical thinkers.',
  subjects: ['Literature-in-English', 'Creative Writing and Book authoring', 'Career Guidance'],
  rate: 600000,
  verified: true,
  status: 'verified',
  videoUrl: '',
  avatar: 'https://res.cloudinary.com/example/modesayo.png',
  badges: ['badge-verified'],
  tier: 'Freemium',
  trustShield: { identityVerified: true, credentialsVerified: false, homeLessonCleared: true, interviewPassed: false },
  rating: 5,
  reviewsCount: 0,
};

test('Grade B: production-shaped fully vetted teacher (no doc URLs, no video, plan tier Freemium)', () => {
  const g = getTeacherGrade(modesayoShape);
  assert.equal(g.grade, 'Grade B');
  assert.equal(g.verified, true);
  assert.equal(g.adminOverride, false);
  // Her path to Grade A is shown honestly: academy, video, experience/rating.
  assert.ok(g.missingForNext.some(m => m.key === 'academy'));
  assert.ok(g.missingForNext.some(m => m.key === 'video'));
});

test('Plan tier values never override the derived grade', () => {
  assert.equal(getTeacherGrade({ ...modesayoShape, tier: 'Premium' }).grade, 'Grade B');
  assert.equal(getTeacherGrade({ name: 'New Teacher', status: 'pending_approval', verified: false, tier: 'Freemium' }).grade, 'Freemium');
});

test('Unapproved teacher with only a Trust Shield identity flag stays Freemium', () => {
  const g = getTeacherGrade({ ...modesayoShape, verified: false, status: 'pending_approval' });
  assert.equal(g.grade, 'Freemium');
  assert.equal(g.criteria.find(c => c.key === 'status').met, false);
});
