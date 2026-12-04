import { useState, useEffect, useCallback } from 'react';
import { ShieldCheck, ArrowRight, RotateCcw } from 'lucide-react';
import { TeacherCard } from './TutorDirectory';
import TrustShieldModal from './TrustShieldModal';
import { formatIndicativeEquivalent } from '../utils/fxEquivalents';
import { useFxRates } from '../utils/useFxRates';

/**
 * Homepage tutor showcase — replaces the full directory on the landing
 * page. Fetches GET /api/teachers?showcase=1: up to 8 SLIM card records
 * in a deterministic daily rotation (same set all day, on every server
 * instance), so the homepage payload stays flat no matter how many
 * teachers the platform has. The full catalogue lives in the directory
 * view (TutorDirectory in server-paginated mode), reached via onViewAll.
 *
 * Copy stays honest about what this is: a rotating selection, never the
 * whole directory — the count line says "N of TOTAL" using the pool size
 * the server returns in X-Total-Count.
 */
export default function TutorShowcase({
  selectedCurrency = 'NGN',
  formatCurrency,
  convertMinor,
  onBookClick,
  onTeacherSelect,
  onWatchVideo,
  onViewAll
}) {
  const [tutors, setTutors] = useState([]);
  const [total, setTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [trustModalTutor, setTrustModalTutor] = useState(null);
  // Live FX: equivalents re-derive from the server's resolved rates
  // when they land, from the RAW rate only (rawRate below) — never
  // from the display default. Until then the fetch-time equivalent
  // (constant fallback) stands.
  const fx = useFxRates();

  const fetchShowcase = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const res = await fetch('/api/teachers?showcase=1');
      if (!res.ok) throw new Error('Failed to load tutors from database');
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error('Unexpected showcase response');
      const headerTotal = Number(res.headers.get('X-Total-Count'));
      setTotal(Number.isFinite(headerTotal) && headerTotal > 0 ? headerTotal : data.length);
      setTutors(data.map(t => ({
        ...t,
        id: t.uid || t.id,
        subjects: t.subjects || [],
        curricula: t.curricula || t.curriculums || [],
        rate: Number(t.rate) > 0 ? Number(t.rate) : 400000,
        // The RAW server rate, kept beside the display default so the
        // live-FX re-derivation at render time has the same honest
        // input the fetch-time equivalent was computed from.
        rawRate: Number(t.rate) > 0 ? Number(t.rate) : null,
        // Indicative £/$ equivalent for parents abroad (3 Dec 2026):
        // computed from the RAW server rate, before the display
        // default above — a teacher with no real rate on record gets
        // NO equivalent, never one derived from the default figure.
        fxEquivalent: Number(t.rate) > 0 ? formatIndicativeEquivalent(Number(t.rate)) : null,
        // Unrated stays unrated (null) — never defaulted to 5 stars.
        rating: (t.rating != null && Number.isFinite(Number(t.rating))) ? Number(t.rating) : null,
        reviewsCount: t.reviewsCount || 0
      })));
    } catch (err) {
      console.warn('TutorShowcase fetch failed:', err);
      setTutors([]);
      setTotal(null);
      setFetchError('Unable to load the tutor showcase right now. Please retry shortly.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchShowcase();
  }, [fetchShowcase]);

  return (
    <section id="directory" className="py-20 px-4 sm:px-8 md:px-16 lg:px-24 bg-brand-cream max-w-7xl mx-auto scroll-mt-24">

      {/* Showcase Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10 pb-6 border-b border-brand-moss/10">
        <div>
          <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-2">
            FEATURED EDUCATORS · TODAY'S ROTATION
          </span>
          <h2 className="font-heading font-extrabold text-3xl sm:text-4xl text-brand-moss tracking-tight">
            Meet Our Tutors — Grades in the Open
          </h2>
          <p className="font-sans text-xs sm:text-sm text-brand-charcoal/70 mt-1 max-w-xl leading-relaxed">
            A rotating selection of EduVistar educators for 1-on-1 online and home lessons — a new selection every day. Every card shows the tutor's grade; open a profile to see the vetting checklist behind it. Browse the full directory to search every tutor by subject, city and budget.
          </p>
          {total != null && tutors.length > 0 && (
            <p className="font-sans text-xs text-brand-charcoal/60 mt-2">
              Showing <b className="text-brand-moss font-bold">{tutors.length}</b> of <b className="text-brand-moss font-bold">{total}</b> {total === 1 ? 'tutor' : 'tutors'} — today's rotation
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={fetchShowcase}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-brand-moss/10 rounded-xl text-xs font-mono font-medium text-brand-moss hover:border-brand-clay/50 transition-colors shadow-xs cursor-pointer disabled:opacity-50"
            title="Refresh showcase"
          >
            <RotateCcw className={`w-3.5 h-3.5 text-brand-clay ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="btn-magnetic group font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-6 py-3 rounded-full shadow-lg shadow-brand-clay/20 inline-flex items-center justify-center gap-2 hover:bg-brand-clay/90 cursor-pointer"
            >
              <span>View All Tutors</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </button>
          )}
        </div>
      </div>

      {/* Fetch Warning Notice if any */}
      {fetchError && (
        <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-800 text-xs flex items-center justify-between">
          <span>{fetchError}</span>
          <button
            type="button"
            onClick={fetchShowcase}
            className="font-bold underline ml-3 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Showcase Cards */}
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
          <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">No Tutors to Show Yet</h3>
          <p className="font-sans text-xs text-brand-charcoal/70 mb-6 leading-relaxed">
            No tutors are available to showcase right now. Please check back shortly, or request a tutor and tell us what your child needs.
          </p>
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="btn-magnetic py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
            >
              Open the Tutor Directory
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-fade-up">
            {tutors.map((tutor) => (
              <TeacherCard
                key={tutor.id || tutor.uid}
                tutor={tutor}
                fxEquivalent={selectedCurrency === 'NGN' ? (fx && tutor.rawRate ? formatIndicativeEquivalent(tutor.rawRate, fx.perNgn) : tutor.fxEquivalent) : null}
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

          {/* View-all footer row */}
          {onViewAll && (
            <div className="mt-10 text-center">
              <button
                type="button"
                onClick={onViewAll}
                className="btn-magnetic group font-sans font-bold text-xs uppercase tracking-wider bg-brand-moss text-white px-8 py-4 rounded-full shadow-lg inline-flex items-center justify-center gap-2 hover:bg-brand-moss/90 cursor-pointer"
              >
                <span>View All Tutors{total != null ? ` (${total})` : ''}</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
              </button>
              <p className="font-sans text-xs text-brand-charcoal/60 mt-3">
                Search and filter the complete directory by subject, city, experience and budget.
              </p>
            </div>
          )}
        </>
      )}

      {/* Escrow Trust Assurance Footer Banner */}
      <div className="mt-14 bg-brand-moss text-brand-cream rounded-[2.5rem] p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6 shadow-md">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center shrink-0 text-brand-clay">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h4 className="font-heading font-bold text-base text-white">
              Escrow on every lesson
            </h4>
            <p className="font-sans text-xs text-brand-cream/80 mt-0.5 max-w-xl leading-relaxed">
              Lesson funds are held in escrow until the lesson completes. If a lesson doesn't happen, the fee is not released to the tutor.
            </p>
          </div>
        </div>

        <a
          href="#protocol"
          className="shrink-0 font-heading font-bold text-xs uppercase tracking-wider text-white border border-white/20 hover:border-white px-5 py-2.5 rounded-full transition-all"
        >
          How It Works →
        </a>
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
