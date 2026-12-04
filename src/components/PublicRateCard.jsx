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
//   - the grade badge follows the model's wording — Grade A/B carry the
//     "verified" wording, a Freemium / Provisional teacher's badge NEVER
//     does (the PR #59 rule);
//   - the "why parents choose" points are emitted by the model ONLY from
//     signals true on the record.
// Nothing else is claimed: no scores, no counts, no invented history.
// The dashboard canvas generator is untouched — the PNG remains the
// teacher's WhatsApp share artefact; this panel is the on-page sibling.

const BADGE_CLASSES = {
  gold: 'bg-[#C9A227] text-[#231A02] border border-[#C9A227]',
  emerald: 'bg-brand-moss text-brand-cream border border-brand-moss',
  neutral: 'bg-brand-charcoal/90 text-brand-cream border border-brand-charcoal/60',
};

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
      className="bg-white border border-brand-moss/10 rounded-3xl sm:rounded-[2.5rem] shadow-lg overflow-hidden"
    >
      {/* Photo hero — the teacher's real photo, or the monogram treatment
          when the record has none (never a stock stand-in). */}
      <div className="relative h-44 sm:h-56 bg-gradient-to-br from-brand-moss via-brand-moss/90 to-brand-clay/70">
        {model.hasRealPhoto && (
          <img
            src={model.photoSrc}
            alt={model.name}
            className="absolute inset-0 w-full h-full object-cover"
            style={{ objectPosition: 'center 22%' }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-brand-charcoal/40 via-transparent to-brand-charcoal/70" />
        {!model.hasRealPhoto && (
          <div className="absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 w-20 h-20 rounded-full bg-white/15 border border-brand-cream/50 flex items-center justify-center">
            <span className="text-white font-heading font-extrabold text-3xl">{model.initials}</span>
          </div>
        )}
        <div className="absolute top-4 left-5 flex items-baseline gap-2">
          <span className="text-white font-heading font-extrabold text-lg drop-shadow">EduVistar</span>
          <span className="text-brand-clay-light font-mono font-bold text-[9px] tracking-[0.22em] drop-shadow">RATE CARD</span>
        </div>
        <div className="absolute left-5 right-5 bottom-4">
          <p className="text-white font-heading font-bold text-2xl sm:text-3xl leading-tight drop-shadow line-clamp-2">{model.name}</p>
          <span className={`inline-block mt-1.5 px-3 py-1 rounded-full font-mono text-[9px] font-bold tracking-wider ${BADGE_CLASSES[model.badgeKind] || BADGE_CLASSES.neutral}`}>
            {model.badgeText}
          </span>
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
              <span key={s} className="bg-brand-cream border border-brand-moss/10 text-brand-moss text-[11px] font-semibold px-3 py-1 rounded-full">{s}</span>
            ))}
          </div>
        )}
        {model.metaLine && (
          <p className="font-mono text-[10px] font-bold tracking-[0.16em] text-brand-charcoal/50">{model.metaLine}</p>
        )}

        {/* Why parents choose — only signals true on the record */}
        {model.whyPoints.length > 0 && (
          <div className="bg-brand-cream/60 border border-brand-moss/10 rounded-2xl p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-brand-clay font-bold mb-2">{model.whyTitle}</p>
            <ul className="space-y-1.5">
              {model.whyPoints.map(point => (
                <li key={point} className="flex items-start gap-2 font-sans text-xs sm:text-[13px] text-brand-charcoal/85">
                  <CheckCircle2 className="w-4 h-4 text-brand-clay shrink-0 mt-[1px]" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Rate band */}
        <div className="bg-brand-cream border border-brand-moss/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-brand-charcoal/55 font-bold block mb-0.5">My Rate</span>
            {hasRate ? (
              <div className="flex items-baseline gap-1">
                <span className="font-heading text-3xl font-extrabold text-brand-moss">{rateText}</span>
                <span className="font-mono text-[11px] text-brand-charcoal/55">/ hour</span>
              </div>
            ) : (
              <span className="font-heading text-2xl font-extrabold text-brand-moss">Rate on Inquiry</span>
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
          className="w-full py-3.5 rounded-2xl bg-brand-clay hover:bg-brand-clay/95 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          Book Lesson Now
        </button>
      </div>
    </section>
  );
}
