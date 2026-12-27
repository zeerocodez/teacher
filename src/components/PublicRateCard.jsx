import { useMemo } from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { buildRateCardModel } from '../utils/teacherRateCard';

// ── Public rate card ──────────────────────────────────────────────────────
// The teacher rate card as a native section of the PUBLIC profile page —
// the same composition the dashboard generator draws on its 1080×1920 PNG
// (see src/utils/teacherRateCard.js), rendered as HTML in the brand system
// (Poppins throughout, moss · clay · cream). Every string comes from
// buildRateCardModel(teacher), the shared data shaping the PNG uses:
//   - the rate is the record's stored `rate` in MINOR units (kobo),
//     formatted here through the profile page's own currency helpers so
//     the card and the booking panel always agree;
//   - NO grade/verified badge is rendered: grades stay on admin/teacher
//     surfaces only (9 Dec 2026 public-display gate);
//   - the "why parents choose" points are emitted by the model ONLY from
//     signals true on the record.
// Nothing else is claimed: no scores, no counts, no invented history.
// The dashboard canvas generator is untouched — the PNG remains the
// teacher's WhatsApp share artefact; this panel is the on-page sibling.

export default function PublicRateCard({ teacher, activeCurrency, formatCurrency, convertMinor, onBook }) {
  const model = useMemo(() => buildRateCardModel(teacher || {}), [teacher]);
  if (!teacher) return null;

  // `rate` (or its `hourlyRate` mirror) is stored in minor units; the model
  // has already validated it into whole naira. Display goes through the
  // page's currency helpers, exactly like the booking panel's rate header.
  const rateMinor = Number(teacher.rate ?? teacher.hourlyRate);
  const hasRate = model.rateNaira !== null && Number.isFinite(rateMinor) && rateMinor > 0;
  const rateText = hasRate
    ? formatCurrency(convertMinor(rateMinor, activeCurrency), activeCurrency)
    : null;

  return (
    <section
      data-testid="public-rate-card"
      aria-label={`Rate card for ${model.name}`}
      className="bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] shadow-lg overflow-hidden"
    >
      {/* Photo hero — split layout, never a wide banner crop: a portrait
          photo stretched across a wide banner cuts the forehead/chin off
          (Joshua praise-eng, 13 Dec 2026). Text sits left on the brand
          gradient; the photo gets its own portrait column on the right
          with object-top so the full face stays visible for every
          teacher. No grade/verified badge here — grades are admin/
          teacher surfaces only (9 Dec 2026 public-display gate). */}
      <div className="relative flex min-h-56 sm:min-h-64 bg-gradient-to-br from-concept-deep via-concept-green to-concept-green/80">
        <div className="relative flex-1 min-w-0 p-5 sm:p-6 flex flex-col justify-between gap-6">
          <div className="flex items-baseline gap-2">
            <span className="text-white font-heading font-extrabold text-lg drop-shadow">EduVistar</span>
            <span className="text-concept-gold font-mono font-bold text-[9px] tracking-[0.22em] drop-shadow">RATE CARD</span>
          </div>
          <p className="text-white font-heading font-bold text-2xl sm:text-3xl leading-tight drop-shadow line-clamp-3">{model.name}</p>
        </div>
        <div className="relative w-36 sm:w-52 shrink-0 overflow-hidden">
          {model.hasRealPhoto ? (
            <img
              src={model.photoSrc}
              alt={model.name}
              className="absolute inset-0 w-full h-full object-cover object-top"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center bg-white/10">
              <span className="w-20 h-20 rounded-full bg-white/15 border border-white/50 flex items-center justify-center text-white font-heading font-extrabold text-3xl">{model.initials}</span>
            </div>
          )}
        </div>
      </div>

      <div className="p-5 sm:p-6 space-y-4">
        {/* Hook — the teacher's own first bio sentence, or the model's
            plain factual fallback. */}
        <p className="font-sans font-semibold text-sm sm:text-base text-brand-charcoal leading-snug">{model.hook}</p>

        {/* Subjects + where/how they teach */}
        {model.subjects.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {model.subjects.map(s => (
              <span key={s} className="bg-concept-mist border border-black/5 text-brand-charcoal text-[11px] font-semibold px-3 py-1 rounded-full">{s}</span>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {model.metaLine && (
            <p className="font-mono text-[10px] font-bold tracking-[0.16em] text-brand-charcoal/50">{model.metaLine}</p>
          )}
          {model.vetted && (
            <span className="inline-flex items-center gap-1 bg-concept-mist border border-black/5 text-concept-green text-[10px] font-bold px-2 py-0.5 rounded-full">
              <ShieldCheck className="w-3 h-3" /> Vetted by EduVistar
            </span>
          )}
        </div>

        {/* Why parents choose — only signals true on the record */}
        {model.whyPoints.length > 0 && (
          <div className="bg-concept-mist border border-black/5 rounded-2xl p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-concept-green font-bold mb-2">{model.whyTitle}</p>
            <ul className="space-y-1.5">
              {model.whyPoints.map(point => (
                <li key={point} className="flex items-start gap-2 font-sans text-xs sm:text-[13px] text-brand-charcoal/85">
                  <CheckCircle2 className="w-4 h-4 text-concept-green shrink-0 mt-[1px]" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Rate band */}
        <div className="bg-concept-mist border border-black/5 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-brand-charcoal/55 font-bold block mb-0.5">My Rate</span>
            {hasRate ? (
              <div className="flex items-baseline gap-1">
                <span className="font-heading text-3xl font-extrabold text-concept-ink">{rateText}</span>
                <span className="font-mono text-[11px] text-brand-charcoal/55">/ hour</span>
              </div>
            ) : (
              <span className="font-heading text-2xl font-extrabold text-concept-ink">Rate on Inquiry</span>
            )}
          </div>
          <p className="font-sans text-[11px] text-brand-charcoal/60 leading-relaxed max-w-[230px]">
            {model.sessionLine} · {model.escrowLine}
          </p>
        </div>

        {/* Booking — the profile's primary action, kept primary here: it
            hands over to the booking panel (the parent's existing flow). */}
        <button
          type="button"
          onClick={onBook}
          className="w-full py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          Book Lesson Now
        </button>
      </div>
    </section>
  );
}
