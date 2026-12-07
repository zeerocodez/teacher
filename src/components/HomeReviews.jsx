import { useState, useEffect } from 'react';
import { Star } from 'lucide-react';

/**
 * Homepage parent reviews (italki-pattern redesign, 4 Dec 2026) —
 * DATA-DRIVEN ONLY. Reviews are aggregated from the real review
 * records carried on the live teacher pool (GET /api/teachers — the
 * same records the teacher profiles render). A review renders only
 * when a real parent actually wrote one: it must carry comment text.
 * Scores render only when the record carries a real rating — never
 * a default. When the platform has no written reviews yet, this
 * section renders NOTHING: no placeholders, no invented names, no
 * borrowed testimonials.
 *
 * — UPDATED 7 Dec 2026 (reference-concept homepage redesign): the
 * section now needs at least TWO real written reviews before it
 * renders at all. A single review is one family's anecdote, not a
 * testimonials section; the reference concept's wall of invented
 * "parent voices" is exactly what this component exists to refuse.
 * The lone review still shows on its teacher's own profile, where
 * it belongs — it simply doesn't headline the homepage yet.
 */
export default function HomeReviews() {
  const [reviews, setReviews] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/teachers');
        if (!res.ok) return;
        const data = await res.json();
        if (!Array.isArray(data) || cancelled) return;
        const collected = [];
        for (const teacher of data) {
          const list = Array.isArray(teacher.reviews) ? teacher.reviews : [];
          for (const r of list) {
            const text = typeof r?.comment === 'string' ? r.comment.trim() : '';
            if (!text) continue;
            collected.push({
              parent: r.parentName || 'Parent',
              text,
              score: (r.rating != null && Number.isFinite(Number(r.rating))) ? Number(r.rating) : null,
              teacherName: teacher.name || 'EduVistar tutor',
              subject: Array.isArray(teacher.subjects) && teacher.subjects.length > 0 ? teacher.subjects[0] : null,
            });
          }
        }
        if (!cancelled) setReviews(collected.slice(0, 6));
      } catch (err) {
        // A reviews fetch failure hides the section — it never
        // substitutes placeholder praise.
        console.warn('HomeReviews fetch failed:', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (reviews.length < 2) return null;

  return (
    <section className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-white border-b border-brand-moss/10">
      <div className="max-w-6xl mx-auto">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">PARENT REVIEWS</span>
          <h2 className="font-heading font-bold text-3xl sm:text-4xl text-brand-moss tracking-tight">
            What parents say after real lessons
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {reviews.map((review, idx) => (
            <figure key={idx} className="bg-brand-cream/40 border border-brand-moss/10 rounded-[2rem] p-7 flex flex-col shadow-sm">
              {review.score != null && (
                <div className="flex items-center gap-1.5 text-amber-700 mb-4">
                  <Star className="w-4 h-4 fill-current" />
                  <span className="font-heading font-bold text-sm">{review.score.toFixed(1)}</span>
                </div>
              )}
              <blockquote className="font-sans text-sm text-brand-charcoal/85 leading-relaxed flex-1">
                “{review.text}”
              </blockquote>
              <figcaption className="mt-5 pt-4 border-t border-brand-moss/10">
                <span className="font-heading font-bold text-sm text-brand-moss block">{review.parent}</span>
                <span className="font-sans text-xs text-brand-charcoal/55 block mt-0.5">
                  Lessons with {review.teacherName}{review.subject ? ` · ${review.subject}` : ''}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
