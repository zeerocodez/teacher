// ── Teacher application completeness ────────────────────────────────────────
// What a finished teacher application contains, judged from the persisted
// teacher record: taught subjects, a bio meeting the shared minimum, the
// three vetting documents (government ID, degree, CV) as real hosted URLs,
// and an intro video. Used by the teacher dashboard to decide whether to
// offer its "Complete Your Application" entry into onboarding — the items
// listed here are exactly the ones onboarding still collects after
// sign-up, so the gaps named here are what finishing the application
// will actually ask for.
//
// Document and bio judgements are NOT re-implemented: they come from
// computeVettingPrechecks, the same honest checks the admin vetting
// panel uses.

import { computeVettingPrechecks } from './vettingPrechecks.js';

export function teacherApplicationGaps(teacher) {
  const t = teacher || {};
  const gaps = [];

  if (!Array.isArray(t.subjects) || t.subjects.length === 0) {
    gaps.push('Subjects');
  }

  const { documents, bio } = computeVettingPrechecks(t);
  if (!bio.meetsMinimum) {
    gaps.push('Bio');
  }
  for (const label of documents.missing) {
    gaps.push(label);
  }

  // Same real-URL rule as documents: a blob:/data: video URL is dead
  // outside the uploader's browser and never counts as provided.
  const video = typeof t.videoUrl === 'string' ? t.videoUrl.trim() : '';
  if (!video || video.startsWith('blob:') || video.startsWith('data:')) {
    gaps.push('Intro video');
  }

  return gaps;
}

export function isTeacherApplicationIncomplete(teacher) {
  return teacherApplicationGaps(teacher).length > 0;
}
