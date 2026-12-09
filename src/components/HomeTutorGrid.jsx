import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, ArrowRight, BookOpen, CheckCircle2 } from 'lucide-react';
import { TeacherCard } from './TutorDirectory';
import HomePhoto from './HomePhoto';

import { formatIndicativeEquivalent } from '../utils/fxEquivalents';
import { useFxRates } from '../utils/useFxRates';
import { HOME_LEVELS, GRADE_LEVEL_OPTIONS } from '../utils/homeLevels';
import { SUBJECT_GROUPS } from '../utils/subjectCatalogue';
import { isRealTeacherAvatar } from '../utils/avatar';

/**
 * Homepage tutor grid (italki-pattern redesign, Emmanuel 4 Dec 2026):
 * the marketplace IS the homepage. One live grid of real tutors with
 * one calm filter row (Subject · Level · Grade Level · Price
 * selects) and the shared TeacherCard, so a card here is identical
 * to a card in the full directory. The Grade Level select is the
 * CHILD's class (Emmanuel, 4 Dec 2026: "No not teachers grades. The
 * children class.") — Early Years + Grade Level 1–12, matched
 * server-side by the stage-band derivation in utils/homeLevels.js:
 * a tutor covers every Grade Level inside a stage band their record
 * declares (Primary ⇒ 1–6, JSS ⇒ 7–9, SS ⇒ 10–12); the record does
 * not narrow within a band and the grid never pretends it does.
 *
 * Pagination (4 Dec 2026 follow-up, Emmanuel: "What if we have 1000
 * tutors?"): the grid no longer downloads the whole pool. It pages
 * through GET /api/teachers' server-paginated directory mode — the
 * same mode the standalone directory uses — 12 records at a time,
 * with subject / level / grade level / price applied on the server
 * BEFORE slicing,
 * so the counts and the pages always reflect the filtered set. The
 * first page loads with the section; "Show more tutors" appends the
 * next page until the filtered set is exhausted. The Subject select
 * is grouped from the canonical catalogue (the directory's own
 * convention in this mode): a subject nobody teaches yet filters to
 * the honest empty state, which routes into Request a Tutor.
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
 *  - PHOTO-ONLY (Emmanuel, 8 Dec 2026: "Remove any teacher card
 *    from the home page without a photo"): this grid shows only
 *    teachers with a real uploaded photo. The selection runs
 *    server-side (photoOnly=1 — filterDirectoryTeachers applies the
 *    card's own avatar test to the raw record before pagination, so
 *    totals and pages stay exact) and is restated on the served
 *    records below (hasServedPhoto), so no initials/monogram card
 *    can render here even against a stale response. The standalone
 *    directory is untouched: it still lists every teacher, with the
 *    initials fallback where no photo exists.
 */

const PAGE_SIZE = 12;

// Photo-only selection on the SERVED record (8 Dec 2026): the server
// substitutes the generated brand monogram — a data: URI — for the
// avatar of a teacher with no real uploaded photo, and that monogram
// is what a card would otherwise render as the "photo". A served
// record therefore carries a real photo only when its avatar is a
// hosted URL passing the card's own test (isRealTeacherAvatar, the
// predicate TeacherCard applies to this very field). The server's
// photoOnly filter already removed the rest before pagination; this
// restatement keeps the rule at the surface itself.
const hasServedPhoto = (t) => {
  const a = typeof t?.avatar === 'string' ? t.avatar.trim() : '';
  return a !== '' && !a.toLowerCase().startsWith('data:') && isRealTeacherAvatar(a);
};

const PRICE_TIERS = [
  { id: 'All', label: 'Any price' },
  { id: 'under_3500', label: 'Under ₦3,500/hr' },
  { id: '3500_5000', label: '₦3,500 – ₦5,000/hr' },
  { id: 'above_5000', label: 'Above ₦5,000/hr' },
];

// Dual pricing (4 Dec 2026): international viewers filter in USD.
// The bands are the market bands international parents think in
// (global platforms average $17–$25/hr); the server compares each
// teacher's effective international rate — their own USD rate when
// set, else their ₦ rate converted at the platform FX.
const PRICE_TIERS_USD = [
  { id: 'All', label: 'Any price' },
  { id: 'under_15', label: 'Under $15/hr' },
  { id: '15_30', label: '$15 – $30/hr' },
  { id: 'above_30', label: 'Above $30/hr' },
];

// Price tiers map onto the endpoint's minor-unit range params — the
// exact mapping TutorDirectory applies (rate is stored in kobo, and
// the tier edges match the labels: under ₦3,500 means rate ≤ ₦3,500;
// under $15 means effective USD rate ≤ 1500 cents).
function applyPriceParams(tier, params, usdMode = false) {
  if (usdMode) {
    if (tier === 'under_15') { params.set('rateCurrency', 'USD'); params.set('rateMax', '1500'); }
    else if (tier === '15_30') { params.set('rateCurrency', 'USD'); params.set('rateMin', '1501'); params.set('rateMax', '3000'); }
    else if (tier === 'above_30') { params.set('rateCurrency', 'USD'); params.set('rateMin', '3001'); }
    return;
  }
  if (tier === 'under_3500') params.set('rateMax', '350000');
  else if (tier === '3500_5000') { params.set('rateMin', '350001'); params.set('rateMax', '500000'); }
  else if (tier === 'above_5000') params.set('rateMin', '500001');
}

// Subject options: the canonical catalogue's groups plus the
// server's 'Others' bucket — the same options the directory offers
// in paginated mode, rendered as a grouped select in the toolbar.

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
  // Dual pricing: international viewers get USD price bands and USD
  // headline rates on the cards (TeacherCard handles the headline).
  viewerInternational = false,
}) {
  const [tutors, setTutors] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('All');
  const [levelFilter, setLevelFilter] = useState('All');
  const [classFilter, setClassFilter] = useState('All');
  const [priceFilter, setPriceFilter] = useState('All');
  // The tier set follows the viewer's audience; a stored tier from the
  // other set reads as "Any price" rather than a mismatched band.
  const priceTiers = viewerInternational ? PRICE_TIERS_USD : PRICE_TIERS;
  const effectivePriceTier = priceTiers.some(t => t.id === priceFilter) ? priceFilter : 'All';

  // Live FX: the cards' indicative equivalents re-derive from the
  // server's resolved rates when they land (the fetch-time value on
  // each record is the constant fallback, so nothing waits on this).
  const fx = useFxRates();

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
      // Homepage-only selection (8 Dec 2026): teachers with a real
      // uploaded photo only — see the header note. The directory
      // page never sends this and is unchanged.
      params.set('photoOnly', '1');
      if (subjectFilter !== 'All') params.set('subject', subjectFilter);
      if (levelFilter !== 'All') params.set('level', levelFilter);
      if (classFilter !== 'All') params.set('class', classFilter);
      applyPriceParams(effectivePriceTier, params, viewerInternational);
      const res = await fetch(`/api/teachers?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to load tutors from database');
      const data = await res.json();
      if (seq !== requestSeqRef.current) return;
      const records = (Array.isArray(data?.teachers) ? data.teachers : [])
        .filter(t =>
          t.name && t.name.trim().length >= 3 &&
          Array.isArray(t.subjects) && t.subjects.length > 0 &&
          Number(t.rate) > 0 &&
          hasServedPhoto(t)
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
      // Top Rated, folded into the featured row (SabiTeach adoption,
      // 9 Dec 2026): with no filters active, teachers with REAL
      // reviews lead the row — rating first, then review count —
      // ahead of unrated teachers, whose relative order is
      // untouched. A separate "Top Rated" section was considered
      // and rejected for now: at ship time only one publicly
      // displayed teacher has any reviews, so the section would
      // hold a single card. When more teachers carry reviews this
      // ordering already surfaces them; revisit the section then.
      if (subjectFilter === 'All' && levelFilter === 'All' && classFilter === 'All') {
        const rated = records.filter(t => t.rating != null && t.reviewsCount > 0);
        if (rated.length > 0) {
          const ratedIds = new Set(rated.map(t => t.id));
          rated.sort((a, b) => (b.rating - a.rating) || (b.reviewsCount - a.reviewsCount));
          const unrated = records.filter(t => !ratedIds.has(t.id));
          records.length = 0;
          records.push(...rated, ...unrated);
        }
      }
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
  }, [subjectFilter, levelFilter, classFilter, effectivePriceTier, viewerInternational]);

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
  // once — the visitor lands on the grid with their subject, level and
  // grade level already filtering it. (Grade level joined the seed in
  // the 7 Dec 2026 homepage redesign, when the hero bar gained the
  // field; the class filter itself has run server-side since 4 Dec.)
  const lastSeedAtRef = useRef(null);
  useEffect(() => {
    if (!searchSeed || searchSeed.at === lastSeedAtRef.current) return;
    lastSeedAtRef.current = searchSeed.at;
    setSubjectFilter(typeof searchSeed.subject === 'string' && searchSeed.subject ? searchSeed.subject : 'All');
    setLevelFilter(typeof searchSeed.level === 'string' && searchSeed.level ? searchSeed.level : 'All');
    setClassFilter(typeof searchSeed.class === 'string' && searchSeed.class ? searchSeed.class : 'All');
  }, [searchSeed]);

  const hasMore = tutors.length < total;

  return (
    <section className="py-16 sm:py-20 px-4 sm:px-8 md:px-16 lg:px-24 bg-kid-plum text-white">
      <div className="max-w-7xl mx-auto">
        {/* Grid header — design replacement (8 Dec 2026): the
            concept's dark featured-tutors panel chrome in the
            child-friendly plum. The heading stays the section's own
            ("Featured tutors" — the concept's headline for this
            panel named a demo section and stays off the page), and
            the checklist below compresses the trust trio's three
            facts into one line each — the trio itself, further down
            the page, keeps the full wording. Nothing here claims
            Academy completion for every tutor: listing is approval
            plus an honest grade label, exactly as the trio states. */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <span className="font-mono text-xs uppercase tracking-widest text-kid-gold font-bold block mb-3">FIND A TUTOR</span>
          <h2 className="font-heading font-bold text-3xl sm:text-4xl text-white tracking-tight">
            Featured tutors
          </h2>
          <p className="font-sans text-sm text-white/70 mt-3 leading-relaxed">
            Rates are set by the tutors themselves and shown upfront.
          </p>
          {/* Checklist alignment (Emmanuel, 8 Dec 2026: "The bullets
              are misaligned"): each item is a proper flex row — the
              tick sits in a fixed h-5 slot (the text-sm line height,
              so it centres on the FIRST line however the text wraps),
              the text is left-aligned, and the list lives in a
              centred max-width block, so the group sits centred while
              every row starts at the same x. On wider screens the
              rows spread into the centred trio, same slots. */}
          <ul className="mt-6 mx-auto w-full max-w-md flex flex-col gap-2.5 font-sans text-sm text-white/85 sm:max-w-none sm:flex-row sm:justify-center sm:gap-x-8">
            <li className="flex items-start gap-2.5 text-left">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
                <CheckCircle2 className="h-5 w-5 text-kid-gold" />
              </span>
              <span>Approved tutors only — every one completed the full application</span>
            </li>
            <li className="flex items-start gap-2.5 text-left">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
                <CheckCircle2 className="h-5 w-5 text-kid-gold" />
              </span>
              <span>Money held in escrow until you confirm the lesson</span>
            </li>
            <li className="flex items-start gap-2.5 text-left">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
                <CheckCircle2 className="h-5 w-5 text-kid-gold" />
              </span>
              <span>Your tutor can leave a written lesson report</span>
            </li>
          </ul>
          {!loading && total > 0 && (
            <p className="font-sans text-xs text-white/60 mt-4">
              Showing <b className="text-kid-sun font-bold">{tutors.length}</b> of <b className="text-kid-sun font-bold">{total}</b> {total === 1 ? 'tutor' : 'tutors'}
            </p>
          )}
        </div>

        {/* Filter toolbar — one calm row of selects (homepage prune,
            4 Dec 2026, Emmanuel: the subject list rendered as a wall
            of pills here AND again in a standalone Browse by Subject
            section — "repeats makes the place crowded"). The chip
            walls are gone: Subject is a grouped select over the
            canonical catalogue (SUBJECT_GROUPS — the taxonomy the
            removed request card used), Level, Grade Level and Price
            are compact selects, all in the hero search's bar
            language. Same state, same server params, same pagination
            — only the controls changed. No quick-pick chips: ranking
            subjects by tutor count would need the full pool
            downloaded, which the pagination build deliberately
            ended. The Grade Level select (added later the same day)
            is the child's class, in the same system: on phones the
            four selects stack as four ≥52px rows, never a sprawl. */}
        <div className="mb-10 max-w-3xl mx-auto bg-white border border-black/10 rounded-[1.5rem] sm:rounded-full p-2 flex flex-col sm:flex-row gap-2 shadow-sm text-left">
          <label className="flex-[2] flex flex-col justify-center px-4 py-1.5 min-h-[52px]">
            <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/50 font-bold">Subject</span>
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="bg-transparent font-sans font-semibold text-sm text-kid-violet outline-none cursor-pointer py-1 w-full"
              aria-label="Subject"
            >
              <option value="All">All subjects</option>
              {SUBJECT_GROUPS.map(group => (
                <optgroup key={group.id} label={group.label}>
                  {group.subjects.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </optgroup>
              ))}
              <option value="Others">Others</option>
            </select>
          </label>
          <label className="flex-1 flex flex-col justify-center px-4 py-1.5 min-h-[52px] border-t sm:border-t-0 sm:border-l border-black/10">
            <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/50 font-bold">Level</span>
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="bg-transparent font-sans font-semibold text-sm text-kid-violet outline-none cursor-pointer py-1 w-full"
              aria-label="Level"
            >
              {HOME_LEVELS.map(l => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </select>
          </label>
          <label className="flex-1 flex flex-col justify-center px-4 py-1.5 min-h-[52px] border-t sm:border-t-0 sm:border-l border-black/10">
            <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/50 font-bold">Grade Level</span>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="bg-transparent font-sans font-semibold text-sm text-kid-violet outline-none cursor-pointer py-1 w-full"
              aria-label="Grade Level"
            >
              {GRADE_LEVEL_OPTIONS.map(o => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className="flex-1 flex flex-col justify-center px-4 py-1.5 min-h-[52px] border-t sm:border-t-0 sm:border-l border-black/10">
            <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/50 font-bold">Price</span>
            <select
              value={effectivePriceTier}
              onChange={(e) => setPriceFilter(e.target.value)}
              className="bg-transparent font-sans font-semibold text-sm text-kid-violet outline-none cursor-pointer py-1 w-full"
              aria-label="Price"
            >
              {priceTiers.map(tier => (
                <option key={tier.id} value={tier.id}>{tier.label}</option>
              ))}
            </select>
          </label>
        </div>

        {/* Fetch error */}
        {fetchError && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs flex items-center justify-between max-w-xl mx-auto">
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
              <Search className="w-8 h-8 text-kid-violet" />
            </div>
            <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">No tutor matches that yet</h3>
            <p className="font-sans text-sm text-brand-charcoal/70 mb-6 leading-relaxed">
              {subjectFilter !== 'All'
                ? `No tutor on the platform teaches ${subjectFilter} at this level and price right now. Request one — your request tells us exactly who to recruit next, and we will contact you when there is a match.`
                : 'No tutor matches those filters right now. Try widening the grade level, level or price — or request a tutor and tell us what you need.'}
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                type="button"
                onClick={() => { setSubjectFilter('All'); setLevelFilter('All'); setClassFilter('All'); setPriceFilter('All'); }}
                className="min-h-[48px] py-3 px-6 rounded-full border border-kid-plum/30 text-kid-plum font-heading font-bold text-xs uppercase tracking-wider hover:bg-kid-plum/5 transition-all cursor-pointer"
              >
                Clear Filters
              </button>
              {onRequestTutor && (
                <button
                  type="button"
                  onClick={() => onRequestTutor(subjectFilter !== 'All' ? subjectFilter : undefined)}
                  className="min-h-[48px] py-3 px-6 rounded-full bg-kid-sun hover:bg-kid-gold text-kid-ink font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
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
              <div key={tutor.id || tutor.uid} className="tutor-card-lift h-full">
                <TeacherCard
                  tutor={tutor}
                  fxEquivalent={selectedCurrency === 'NGN' ? (fx ? formatIndicativeEquivalent(tutor.rate, fx.perNgn) : tutor.fxEquivalent) : null}
                  selectedCurrency={selectedCurrency}
                  formatCurrency={formatCurrency}
                  convertMinor={convertMinor}
                  onBookClick={onBookClick}
                  onTeacherSelect={onTeacherSelect}
                  onWatchVideo={onWatchVideo}
                  viewerInternational={viewerInternational}
                />
              </div>
            ))}
          </div>
        )}

        <p className="font-sans text-[11px] text-white/50 text-center mt-6">
          {viewerInternational
            ? 'Tutors set their own international rates in USD. Lessons are charged in ₦ from your wallet at the platform rate — the exact ₦ amount is shown before you book.'
            : 'Rates are charged in ₦. Where a £ / $ figure appears beside a rate, it is an approximate equivalent, for guidance only.'}
        </p>

        {/* Full directory + concierge paths */}
        <div className="mt-12 flex flex-col items-center gap-8">
          {!loading && hasMore && (
            <button
              type="button"
              onClick={() => loadPage(page + 1, { append: true })}
              disabled={loadingMore}
              className="btn-magnetic group min-h-[52px] font-sans font-bold text-xs uppercase tracking-wider bg-white/10 border border-white/30 text-white px-8 py-4 rounded-full shadow-sm inline-flex items-center justify-center gap-2 hover:bg-white/15 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
            >
              <span>{loadingMore ? 'Loading tutors…' : 'Show more tutors'}</span>
            </button>
          )}

          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="btn-magnetic group min-h-[52px] font-sans font-bold text-xs uppercase tracking-wider bg-kid-sky text-kid-ink px-8 py-4 rounded-full shadow-lg inline-flex items-center justify-center gap-2 hover:bg-white cursor-pointer"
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
              alt="A young pupil high-fiving his tutor over an open workbook"
              className="relative block w-full sm:w-56 shrink-0 overflow-hidden rounded-[1.5rem] aspect-[4/3]"
              imgClassName="absolute inset-0 h-full w-full object-cover"
            />
            <div>
              <h3 className="font-heading font-bold text-lg text-kid-ink mb-2">Not sure who to pick?</h3>
              <p className="font-sans text-sm text-brand-charcoal/70 leading-relaxed mb-5">
                Tell us what your child needs — subject, level, home or online — and our education advisors will review your request and contact you with matches.
              </p>
              <button
                type="button"
                onClick={() => onRequestTutor && onRequestTutor()}
                className="btn-magnetic min-h-[52px] font-sans font-bold text-xs uppercase tracking-wider bg-kid-violet text-white hover:bg-kid-violet-deep px-8 py-4 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all shadow-lg shadow-kid-violet/25"
              >
                <BookOpen className="w-4 h-4" />
                <span>Request a Tutor</span>
              </button>
            </div>
          </div>
        </div>

        {/* One request line (homepage prune, 4 Dec 2026): the
            removed Browse by Subject section carried a second chip
            wall — "New subjects you can request", 26 grouped pills.
            Anything the Subject select does not list is covered by
            this single line into the same request flow, where the
            subject is free-text; a subject with live tutors is
            found through the filter above, never presented as
            request-only on the same page. */}
        {onRequestTutor && (
          <p className="font-sans text-sm text-white/60 text-center mt-8">
            Don't see your subject?{' '}
            <button
              type="button"
              onClick={() => onRequestTutor()}
              className="font-semibold text-kid-sun underline underline-offset-2 cursor-pointer inline-flex items-center min-h-[44px] px-1"
            >
              Request it →
            </button>
          </p>
        )}
      </div>

      {/* No Trust Shield modal on parent surfaces (9 Dec 2026). */}
    </section>
  );
}
