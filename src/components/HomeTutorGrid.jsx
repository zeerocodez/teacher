import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, ArrowRight, BookOpen } from 'lucide-react';
import { TeacherCard } from './TutorDirectory';
import HomePhoto from './HomePhoto';
import TrustShieldModal from './TrustShieldModal';
import { formatIndicativeEquivalent } from '../utils/fxEquivalents';
import { HOME_LEVELS } from '../utils/homeLevels';
import { ALL_SUBJECTS } from '../utils/subjectCatalogue';

/**
 * Homepage tutor grid (italki-pattern redesign, Emmanuel 4 Dec 2026):
 * the marketplace IS the homepage. One live grid of real tutors with
 * three slim chip rows (subject · level · price) and the shared
 * TeacherCard, so a card here is identical to a card in the full
 * directory.
 *
 * Pagination (4 Dec 2026 follow-up, Emmanuel: "What if we have 1000
 * tutors?"): the grid no longer downloads the whole pool. It pages
 * through GET /api/teachers' server-paginated directory mode — the
 * same mode the standalone directory uses — 12 records at a time,
 * with subject / level / price applied on the server BEFORE slicing,
 * so the counts and the pages always reflect the filtered set. The
 * first page loads with the section; "Show more tutors" appends the
 * next page until the filtered set is exhausted. Subject chips come
 * from the canonical catalogue (the directory's own convention in
 * this mode): a subject nobody teaches yet filters to the honest
 * empty state, which routes into Request a Tutor.
 *
 * Honesty rules carried over from the surfaces this replaces:
 *  - only real records render — the gate is the directory's own
 *    (a name, at least one subject, a real rate on record);
 *  - an unrated tutor stays unrated (TeacherCard shows "No reviews
 *    yet", never a default score);
 *  - the indicative £/$ equivalent derives from the RAW rate only;
 *  - an empty filter result says so plainly and routes into the
 *    Request a Tutor demand-capture flow — never filler tutors;
 *  - the count line reads the server's filtered total, never the
 *    size of the downloaded pages.
 */

const PAGE_SIZE = 12;

const PRICE_TIERS = [
  { id: 'All', label: 'Any price' },
  { id: 'under_3500', label: 'Under ₦3,500/hr' },
  { id: '3500_5000', label: '₦3,500 – ₦5,000/hr' },
  { id: 'above_5000', label: 'Above ₦5,000/hr' },
];

// Price tiers map onto the endpoint's minor-unit range params — the
// exact mapping TutorDirectory applies (rate is stored in kobo, and
// the tier edges match the labels: under ₦3,500 means rate ≤ ₦3,500).
function applyPriceParams(tier, params) {
  if (tier === 'under_3500') params.set('rateMax', '350000');
  else if (tier === '3500_5000') { params.set('rateMin', '350001'); params.set('rateMax', '500000'); }
  else if (tier === 'above_5000') params.set('rateMin', '500001');
}

// Subject chips: the canonical catalogue plus the server's 'Others'
// bucket — the same options the directory offers in paginated mode.
const SUBJECT_OPTIONS = ['All', ...ALL_SUBJECTS, 'Others'];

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
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('All');
  const [levelFilter, setLevelFilter] = useState('All');
  const [priceFilter, setPriceFilter] = useState('All');
  const [trustModalTutor, setTrustModalTutor] = useState(null);

  // Only the newest request may write to the grid: a filter change
  // racing a slow "show more" response must never resurrect the old
  // filter's records.
  const requestSeqRef = useRef(0);
  const lastAttemptRef = useRef({ page: 1, append: false });

  const loadPage = useCallback(async (pageNum, { append = false } = {}) => {
    const seq = ++requestSeqRef.current;
    lastAttemptRef.current = { page: pageNum, append };
    if (append) setLoadingMore(true); else setLoading(true);
    setFetchError('');
    try {
      const params = new URLSearchParams();
      params.set('page', String(pageNum));
      params.set('pageSize', String(PAGE_SIZE));
      if (subjectFilter !== 'All') params.set('subject', subjectFilter);
      if (levelFilter !== 'All') params.set('level', levelFilter);
      applyPriceParams(priceFilter, params);
      const res = await fetch(`/api/teachers?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to load tutors from database');
      const data = await res.json();
      if (seq !== requestSeqRef.current) return;
      const records = (Array.isArray(data?.teachers) ? data.teachers : [])
        .filter(t =>
          t.name && t.name.trim().length >= 3 &&
          Array.isArray(t.subjects) && t.subjects.length > 0 &&
          Number(t.rate) > 0
        )
        .map(t => ({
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
        }));
      setTotal(Number.isFinite(Number(data?.total)) ? Number(data.total) : 0);
      setPage(pageNum);
      setTutors(prev => {
        if (!append) return records;
        const seen = new Set(prev.map(t => t.id));
        return [...prev, ...records.filter(t => !seen.has(t.id))];
      });
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      console.warn('HomeTutorGrid fetch failed:', err);
      if (!append) {
        setTutors([]);
        setTotal(0);
      }
      setFetchError('Unable to load the tutor list right now. Please retry shortly.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [subjectFilter, levelFilter, priceFilter]);

  // Any filter change (including the hero-search seed, which only sets
  // the filters) restarts at page 1: loadPage's identity tracks the
  // filter state, so this effect fires exactly once per filter set.
  useEffect(() => {
    loadPage(1);
  }, [loadPage]);

  const retryLast = useCallback(() => {
    const { page: p, append } = lastAttemptRef.current;
    loadPage(p, { append });
  }, [loadPage]);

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

  const hasMore = tutors.length < total;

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
          {!loading && total > 0 && (
            <p className="font-sans text-xs text-brand-charcoal/60 mt-3">
              Showing <b className="text-brand-moss font-bold">{tutors.length}</b> of <b className="text-brand-moss font-bold">{total}</b> {total === 1 ? 'tutor' : 'tutors'}
            </p>
          )}
        </div>

        {/* Filter chips: subject · level · price */}
        <div className="space-y-4 mb-10">
          <div>
            <span className="font-heading font-bold text-[11px] uppercase tracking-wider text-brand-moss block mb-2">Subject</span>
            <div className="flex overflow-x-auto lg:flex-wrap gap-2 pb-1 scrollbar-none -mx-1 px-1">
              {SUBJECT_OPTIONS.map(subj => (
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
            <button type="button" onClick={retryLast} className="font-bold underline ml-3 cursor-pointer min-h-[44px] px-2">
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
        ) : tutors.length === 0 ? (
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
            {tutors.map((tutor) => (
              // Premium polish (4 Dec 2026): the lift lives on this
              // wrapper, not on the shared TeacherCard, so the full
              // directory's cards keep their exact behaviour. CSS
              // gates the motion to hover-capable desktops.
              <div key={tutor.id || tutor.uid} className="tutor-card-lift">
                <TeacherCard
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
              </div>
            ))}
          </div>
        )}

        <p className="font-sans text-[11px] text-brand-charcoal/50 text-center mt-6">
          Rates are charged in ₦. Where a £ / $ figure appears beside a rate, it is an approximate equivalent, for guidance only.
        </p>

        {/* Full directory + concierge paths */}
        <div className="mt-12 flex flex-col items-center gap-8">
          {!loading && hasMore && (
            <button
              type="button"
              onClick={() => loadPage(page + 1, { append: true })}
              disabled={loadingMore}
              className="btn-magnetic group min-h-[52px] font-sans font-bold text-xs uppercase tracking-wider bg-white border border-brand-moss/25 text-brand-moss px-8 py-4 rounded-full shadow-sm inline-flex items-center justify-center gap-2 hover:bg-brand-moss/5 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
            >
              <span>{loadingMore ? 'Loading tutors…' : 'Show more tutors'}</span>
            </button>
          )}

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

          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 sm:p-8 max-w-2xl w-full shadow-sm flex flex-col sm:flex-row items-center gap-6 text-center sm:text-left">
            {/* Licensed scene (CREDITS.md): the moment the card is
                about — a lesson landing well. Atmosphere only; the
                advisors' promise in the text is the platform's own. */}
            <HomePhoto
              base="concierge-high-five"
              widths={[480, 800]}
              sizes="(max-width: 640px) 100vw, 224px"
              alt="A young pupil high-fiving her home tutor over an open notebook"
              className="relative block w-full sm:w-56 shrink-0 overflow-hidden rounded-[1.5rem] aspect-[4/3]"
              imgClassName="absolute inset-0 h-full w-full object-cover"
            />
            <div>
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
