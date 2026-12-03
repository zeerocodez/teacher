// ── Review / rating honesty helpers (Phase 3) ─────────────────────────────
// One place decides what rating a teacher may be shown with. The rule is
// absolute: a rating exists only when real parent reviews exist. A
// teacher with no reviews has NO rating (null) — never a default 5.0,
// never a stored creation-time placeholder dressed up as parent opinion.
//
// Stored reviews carry their score under one of two field names, by
// writer: POST /api/reviews writes `rating`; the legacy session-end
// writer writes `overallRating`. Both are real parent scores. A review
// row with neither carries no score and must never be averaged in as a
// default — that was one of the quiet ways "5.0" fabricated itself.

// The real score a stored review carries, or null when it carries none.
export function reviewScoreOf(review) {
  if (!review || typeof review !== 'object') return null;
  const raw = review.rating ?? review.overallRating;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// The rating + count a public surface may show for a teacher, computed
// from their real review rows. Returns { rating: null, reviewsCount: 0 }
// when there is nothing real to stand behind.
//
// Fallback: when this instance holds no review rows for the teacher but
// the teacher record carries a stored aggregate (reviewsCount > 0 with a
// numeric average written by a review endpoint), the stored aggregate is
// real history and is used as-is. A stored rating with a zero count is
// NOT used — historically that was the creation-time 5.0 default, which
// is precisely the fabrication this helper exists to end.
export function honestTeacherRating(teacher, teacherReviews) {
  const rows = Array.isArray(teacherReviews) ? teacherReviews : [];
  if (rows.length > 0) {
    const scored = rows.map(reviewScoreOf).filter((s) => s !== null);
    return {
      rating: scored.length > 0
        ? Number((scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(1))
        : null,
      reviewsCount: rows.length,
    };
  }
  const storedCount = Number(teacher?.reviewsCount) || 0;
  if (storedCount > 0 && typeof teacher?.rating === 'number' && Number.isFinite(teacher.rating)) {
    return { rating: teacher.rating, reviewsCount: storedCount };
  }
  return { rating: null, reviewsCount: 0 };
}

// Recompute a teacher record's stored rating/count from the reviews
// collection after a review is written, using the same honesty rules.
// Returns the { rating, reviewsCount } written, or null when the teacher
// record does not exist.
export async function recomputeTeacherRating(db, teacherId) {
  const teacher = db.findOne('teachers', (t) => t.uid === teacherId || t.id === teacherId);
  if (!teacher) return null;
  const rows = db.find('reviews', (r) => r.teacherId === teacherId);
  const { rating, reviewsCount } = honestTeacherRating(teacher, rows);
  await db.update('teachers', teacher.id, { rating, reviewsCount });
  return { rating, reviewsCount };
}
