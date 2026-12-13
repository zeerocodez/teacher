import { useState, useEffect } from 'react';

/**
 * Homepage stats band (design replacement, Emmanuel 8 Dec 2026 —
 * the reference concept's dark stats strip, re-skinned in the
 * child-friendly plum). REAL FIGURES ONLY: the tutor count and the
 * country list are computed from the same live teacher pool the
 * homepage reviews aggregate from (GET /api/teachers — the listed
 * directory records). Nothing is hard-coded: if the fetch fails or
 * the pool is empty the band renders nothing, and a stat whose
 * inputs are absent from the records is omitted rather than filled
 * in. The third cell is not a number at all — it states the escrow
 * mechanism in the trust trio's own terms (the fee is held, and
 * released only when the parent confirms the lesson), never a
 * percentage or a guarantee.
 */
export default function HomeStatsBand() {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/teachers');
        if (!res.ok) return;
        const data = await res.json();
        if (!Array.isArray(data) || cancelled) return;
        const countries = [...new Set(
          data
            .map(t => (typeof t?.country === 'string' ? t.country.trim() : ''))
            .filter(Boolean)
        )].sort();
        if (!cancelled) setStats({ tutorCount: data.length, countries });
      } catch (err) {
        // A stats fetch failure hides the band — it never
        // substitutes invented numbers.
        console.warn('HomeStatsBand fetch failed:', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (!stats || stats.tutorCount === 0) return null;

  const cells = [
    {
      value: String(stats.tutorCount),
      label: stats.tutorCount === 1 ? 'Tutor listed on EduVistar' : 'Tutors listed on EduVistar',
    },
    ...(stats.countries.length > 0 ? [{
      value: String(stats.countries.length),
      label: `Countries our tutors teach from — ${stats.countries.join(', ')}`,
    }] : []),
    {
      value: 'Escrow',
      label: 'On every lesson — released only when you confirm it happened',
    },
  ];

  return (
    <section className="bg-[#F5F9FB] text-[#1A1A1A] border-b border-black/5 px-6 md:px-16 lg:px-24 py-10">
      <div className={`max-w-6xl mx-auto grid grid-cols-1 ${cells.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-8 text-center`}>
        {cells.map((cell) => (
          <div key={cell.label}>
            <span className="font-heading font-extrabold text-4xl sm:text-5xl text-[#104760] block">{cell.value}</span>
            <span className="font-sans text-xs sm:text-sm text-brand-charcoal/65 block mt-2 leading-relaxed">{cell.label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
