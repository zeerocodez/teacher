import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, ArrowRight, BookOpen } from 'lucide-react';
import { TeacherCard } from './TutorDirectory';
import TrustShieldModal from './TrustShieldModal';
import { formatIndicativeEquivalent } from '../utils/fxEquivalents';
import { HOME_LEVELS, matchesHomeLevel } from '../utils/homeLevels';

/**
 * Homepage tutor grid (italki-pattern redesign, Emmanuel 4 Dec 2026):
 * the marketplace IS the homepage. One live grid of real tutors,
 * fetched from GET /api/teachers — the same live pool the directory
 * and the parent dashboard draw from — with three slim chip rows
 * (subject · level · price) and the shared TeacherCard, so a card
 * here is identical to a card in the full directory.
 *
 * Honesty rules carried over from the surfaces this replaces:
 *  - only real records render — the gate is the directory's own
 *    (a name, at least one subject, a real rate on record);
 *  - an unrated tutor stays unrated (TeacherCard shows "No reviews
 *    yet", never a default score);
 *  - the indicative £/$ equivalent derives from the RAW rate only;
 *  - an empty filter result says so plainly and routes into the
 *    Request a Tutor demand-capture flow — never filler tutors.
 */

const PRICE_TIERS = [
  { id: 'All', label: 'Any price' },
  { id: 'under_3500', label: 'Under ₦3,500/hr' },
  { id: '3500_5000', label: '₦3,500 – ₦5,000/hr' },
  { id: 'above_5000', label: 'Above ₦5,000/hr' },
];

function matchesPrice(teacher, tier) {
  if (tier === 'All') return true;
  const naira = (Number(teacher.rate) || 0) / 100;
  if (tier === 'under_3500') return naira <= 3500;
  if (tier === '3500_5000') return naira > 3500 && naira <= 5000;
  if (tier === 'above_5000') return naira > 5000;
  return true;
}

export default function HomeTutorGrid({
  selectedCurrency = 'NGN',
  formatCurrency,
  convertMinor,
  onBookClick,
  onTeacherSelect,
  onWatchVideo,
  onRequestTutor,
  onViewAll,
  searchSeed = null,
}) {
  const [tutors, setTutors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('All');
  const [levelFilter, setLevelFilter] = useState('All');
  const [priceFilter, setPriceFilter] = useState('All');
  const [trustModalTutor, setTrustModalTutor] = useState(null);

  const fetchTutors = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const res = await fetch('/api/teachers');
      if (!res.ok) throw new Error('Failed to load tutors from database');
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error('Unexpected tutors response');
      const complete = data.filter(t =>
        t.name && t.name.trim().length >= 3 &&
        Array.isArray(t.subjects) && t.subjects.length > 0 &&
        Number(t.rate) > 0
      );
      setTutors(complete.map(t => ({
        ...t,
        id: t.uid || t.id,
        subjects: t.subjects || [],
        curricula: t.curricula || t.curriculums || [],
        rate: Number(t.rate),
        // Indicative £/$ equivalent from the RAW rate only — a tutor
        // with no real rate on record never reaches this grid, and a
        // rate is never invented for display.
        fxEquivalent: formatIndicativeEquivalent(Number(t.rate)),
        rating: (t.rating != null && Number.isFinite(Number(t.rating))) ? Number(t.rating) : null,
        reviewsCount: t.reviewsCount || 0,
      })));
    } catch (err) {
      console.warn('HomeTutorGrid fetch failed:', err);
      setTutors([]);
      setFetchError('Unable to load the tutor list right now. Please retry shortly.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTutors();
  }, [fetchTutors]);

  // Hero search / browse-chip seed: each seed identity applies exactly
  // once — the visitor lands on the grid with their subject and level
  // already filtering it.
  const lastSeedAtRef = useRef(null);
  useEffect(() => {
    if (!searchSeed || searchSeed.at === lastSeedAtRef.current) return;
    lastSeedAtRef.current = searchSeed.at;
    setSubjectFilter(typeof searchSeed.subject === 'string' && searchSeed.subject ? searchSeed.subject : 'All');
    setLevelFilter(typeof searchSeed.level === 'string' && searchSeed.level ? searchSeed.level : 'All');
  }, [searchSeed]);

  const subjectOptions = ['All', ...Array.from(new Set(tutors.flatMap(t => t.subjects || []))).sort()];

  const filtered = tutors.filter(t =>
    (subjectFilter === 'All' || (t.subjects || []).some(s => s.toLowerCase() === subjectFilter.toLowerCase())) &&
    matchesHomeLevel(t, levelFilter) &&
    matchesPrice(t, priceFilter)
  );

  const chipClass = (active) =>
    `min-h-[44px] px-4 rounded-full border font-sans text-xs font-semibold shrink-0 transition-all cursor-pointer flex items-center ${
      active
        ? 'bg-brand-moss border-brand-moss text-white shadow-sm'
        : 'bg-white border-brand-moss/15 text-brand-moss/80 hover:border-brand-moss/40'
    }`;

  return (
    <section className="py-16 sm:py-20 px-4 sm:px-8 md:px-16 lg:px-24 bg-brand-cream">
      <div className="max-w-7xl mx-auto">
        {/* Grid header */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">FIND A TUTOR</span>
          <h2 className="font-heading font-bold text-3xl sm:text-4xl text-brand-moss tracking-tight">
            Meet your tutors
          </h2>
          <p className="font-sans text-sm text-brand-charcoal/70 mt-3 leading-relaxed">
            Every tutor's grade and vetting checklist are public on their profile — check before you book. Rates are set by the tutors themselves and shown upfront.
          </p>
          {!loading && tutors.length > 0 && (
            <p className="font-sans text-xs text-brand-charcoal/60 mt-3">
              Showing <b className="text-brand-moss font-bold">{filtered.length}</b> of <b className="text-brand-moss font-bold">{tutors.length}</b> {tutors.length === 1 ? 'tutor' : 'tutors'}
            </p>
          )}
        </div>

        {/* Filter chips: subject · level · price */}
        <div className="space-y-4 mb-10">
          <div>
            <span className="font-heading font-bold text-[11px] uppercase tracking-wider text-brand-moss block mb-2">Subject</span>
            <div className="flex overflow-x-auto lg:flex-wrap gap-2 pb-1 scrollbar-none -mx-1 px-1">
              {subjectOptions.map(subj => (
                <button
                  key={subj}
                  type="button"
                  onClick={() => setSubjectFilter(subj)}
                  className={chipClass(subjectFilter === subj)}
                >
                  {subj === 'All' ? 'All subjects' : subj}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="flex-1">
              <span className="font-heading font-bold text-[11px] uppercase tracking-wider text-brand-moss block mb-2">Level</span>
              <div className="flex overflow-x-auto lg:flex-wrap gap-2 pb-1 scrollbar-none -mx-1 px-1">
                {HOME_LEVELS.map(lvl => (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setLevelFilter(lvl.id)}
                    className={chipClass(levelFilter === lvl.id)}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex-1">
              <span className="font-heading font-bold text-[11px] uppercase tracking-wider text-brand-moss block mb-2">Price</span>
              <div className="flex overflow-x-auto lg:flex-wrap gap-2 pb-1 scrollbar-none -mx-1 px-1">
                {PRICE_TIERS.map(tier => (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => setPriceFilter(tier.id)}
                    className={chipClass(priceFilter === tier.id)}
                  >
                    {tier.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Fetch error */}
        {fetchError && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-800 text-xs flex items-center justify-between max-w-xl mx-auto">
            <span>{fetchError}</span>
            <button type="button" onClick={fetchTutors} className="font-bold underline ml-3 cursor-pointer min-h-[44px] px-2">
              Retry
            </button>
          </div>
        )}

        {/* Cards */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-pulse">
            {[1, 2, 3, 4, 5, 6].map(n => (
              <div key={n} className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 bg-brand-moss/10 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 bg-brand-moss/10 rounded w-2/3" />
                    <div className="h-3 bg-brand-moss/10 rounded w-1/3" />
                  </div>
                </div>
                <div className="h-3 bg-brand-moss/10 rounded w-full" />
                <div className="h-3 bg-brand-moss/10 rounded w-4/5" />
                <div className="h-10 bg-brand-moss/10 rounded-xl w-full mt-4" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-10 md:p-14 text-center max-w-xl mx-auto shadow-sm">
            <div className="w-16 h-16 bg-brand-cream/50 rounded-full flex items-center justify-center mx-auto border border-brand-moss/5 mb-4">
              <Search className="w-8 h-8 text-brand-clay" />
            </div>
            <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">No tutor matches that yet</h3>
            <p className="font-sans text-sm text-brand-charcoal/70 mb-6 leading-relaxed">
              {subjectFilter !== 'All'
                ? `No tutor on the platform teaches ${subjectFilter} at this level and price right now. Request one — your request tells us exactly who to recruit next, and we will contact you when there is a match.`
                : 'No tutor matches those filters right now. Try widening the level or price — or request a tutor and tell us what you need.'}
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                type="button"
                onClick={() => { setSubjectFilter('All'); setLevelFilter('All'); setPriceFilter('All'); }}
                className="min-h-[48px] py-3 px-6 rounded-full border border-brand-moss/25 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider hover:bg-brand-moss/5 transition-all cursor-pointer"
              >
                Clear Filters
              </button>
              {onRequestTutor && (
                <button
                  type="button"
                  onClick={() => onRequestTutor(subjectFilter !== 'All' ? subjectFilter : undefined)}
                  className="min-h-[48px] py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
                >
                  {subjectFilter !== 'All' ? `Request a ${subjectFilter} Tutor` : 'Request a Tutor'}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-fade-up">
            {filtered.map((tutor) => (
              <TeacherCard
                key={tutor.id || tutor.uid}
                tutor={tutor}
                fxEquivalent={selectedCurrency === 'NGN' ? tutor.fxEquivalent : null}
                selectedCurrency={selectedCurrency}
                formatCurrency={formatCurrency}
                convertMinor={convertMinor}
                onBookClick={onBookClick}
                onTeacherSelect={onTeacherSelect}
                onWatchVideo={onWatchVideo}
                onTrustClick={setTrustModalTutor}
              />
            ))}
          </div>
        )}

        <p className="font-sans text-[11px] text-brand-charcoal/50 text-center mt-6">
          Rates are charged in ₦. Where a £ / $ figure appears beside a rate, it is an approximate equivalent, for guidance only.
        </p>

        {/* Full directory + concierge paths */}
        <div className="mt-12 flex flex-col items-center gap-8">
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="btn-magnetic group min-h-[52px] font-sans font-bold text-xs uppercase tracking-wider bg-brand-moss text-white px-8 py-4 rounded-full shadow-lg inline-flex items-center justify-center gap-2 hover:bg-brand-moss/90 cursor-pointer"
            >
              <span>View All Tutors</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </button>
          )}

          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 sm:p-8 max-w-2xl w-full text-center shadow-sm">
            <h3 className="font-heading font-bold text-lg text-brand-moss mb-2">Not sure who to pick?</h3>
            <p className="font-sans text-sm text-brand-charcoal/70 leading-relaxed mb-5">
              Tell us what your child needs — subject, level, home or online — and our education advisors will review your request and contact you with matches.
            </p>
            <button
              type="button"
              onClick={() => onRequestTutor && onRequestTutor()}
              className="btn-magnetic min-h-[52px] font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white hover:bg-brand-clay/90 px-8 py-4 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all shadow-lg shadow-brand-clay/25"
            >
              <BookOpen className="w-4 h-4" />
              <span>Request a Tutor</span>
            </button>
          </div>
        </div>
      </div>

      {trustModalTutor && (
        <TrustShieldModal
          isOpen={!!trustModalTutor}
          onClose={() => setTrustModalTutor(null)}
          tutor={trustModalTutor}
        />
      )}
    </section>
  );
}
