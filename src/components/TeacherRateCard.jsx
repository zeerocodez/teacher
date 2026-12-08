import { useMemo, useState } from 'react';
import { MessageCircle, ImageDown, Camera, ShieldCheck } from 'lucide-react';
import { buildRateCardModel, rateCardWhatsappShareUrl, drawRateCard } from '../utils/teacherRateCard';

// ── "Your Rate Card" (share kit sibling) ──────────────────────────────────
// A downloadable 1080×1920 portrait rate card for WhatsApp Status and
// Instagram Stories, drawn on a <canvas> from the teacher's REAL record —
// their photo, subjects, stored hourly rate, grade and the trust signals
// they have actually earned (see src/utils/teacherRateCard.js for the
// honesty rules). The preview below is a DOM mirror of the same model the
// canvas renders, so what the teacher sees is what parents get.

function loadPhoto(src) {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function canvasToBlob(canvas) {
  return new Promise(resolve => {
    try {
      canvas.toBlob(b => resolve(b || null), 'image/png');
    } catch {
      resolve(null); // tainted canvas (non-CORS photo) — caller retries
    }
  });
}

const BADGE_CLASSES = {
  gold: 'bg-[#C9A227] text-[#231A02] border border-[#C9A227]',
  emerald: 'bg-[#065F46]/95 text-emerald-50 border border-emerald-200/70',
  neutral: 'bg-gray-900/90 text-gray-200 border border-gray-700',
};

function RateCardPreview({ model }) {
  return (
    <div className="w-[248px] shrink-0 rounded-2xl overflow-hidden shadow-lg shadow-concept-green/20 border border-concept-deep/10 bg-white font-sans select-none">
      {/* Photo hero */}
      <div className="relative h-[162px] bg-gradient-to-b from-emerald-600 via-emerald-800 to-[#04382A]">
        {model.hasRealPhoto && (
          <img
            src={model.photoSrc}
            alt={model.name}
            className="absolute inset-0 w-full h-full object-cover object-top"
            style={{ objectPosition: 'center 22%' }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-[#032018]/45 via-transparent to-[#032018]/90" />
        {!model.hasRealPhoto && (
          <div className="absolute left-1/2 top-[64px] -translate-x-1/2 -translate-y-1/2 w-[68px] h-[68px] rounded-full bg-white/15 border border-emerald-200/60 flex items-center justify-center">
            <span className="text-white font-heading font-extrabold text-2xl">{model.initials}</span>
          </div>
        )}
        <div className="absolute top-2.5 left-3 flex items-baseline gap-1.5">
          <span className="text-white font-heading font-extrabold text-[13px] drop-shadow">EduVistar</span>
          <span className="text-emerald-200 font-bold text-[7px] tracking-[0.18em] drop-shadow">RATE CARD</span>
        </div>
        <div className="absolute left-3 right-3 bottom-2.5">
          <p className="text-white font-heading font-extrabold text-[17px] leading-tight drop-shadow line-clamp-2">{model.name}</p>
          <span className={`inline-block mt-1 px-2 py-[3px] rounded-full text-[7.5px] font-bold tracking-wide ${BADGE_CLASSES[model.badgeKind] || BADGE_CLASSES.neutral}`}>
            {model.badgeText}
          </span>
        </div>
      </div>

      <div className="px-3.5 pt-3 pb-0">
        <p className="text-[10.5px] leading-snug text-[#1D3A32] font-semibold line-clamp-2">{model.hook}</p>
        {model.subjects.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {model.subjects.map(s => (
              <span key={s} className="bg-emerald-50 border border-emerald-100 text-emerald-800 text-[8.5px] font-semibold px-2 py-[3px] rounded-full">{s}</span>
            ))}
          </div>
        )}
        {model.metaLine && <p className="mt-2 text-[8px] font-bold tracking-[0.14em] text-[#5B7268]">{model.metaLine}</p>}

        {/* Why parents choose */}
        <div className="mt-2.5 bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2.5">
          <p className="text-[7.5px] font-extrabold tracking-[0.16em] text-emerald-700">{model.whyTitle}</p>
          <ul className="mt-1.5 space-y-1">
            {model.whyPoints.map(point => (
              <li key={point} className="text-[9.5px] text-[#1D3A32] leading-tight flex gap-1.5">
                <span className="text-emerald-600 font-extrabold">✓</span>
                <span className="truncate">{point}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Rate panel */}
        <div className="mt-2.5 bg-amber-50 border border-amber-500 rounded-xl px-3 py-2.5 text-center">
          <p className="text-[7.5px] font-extrabold tracking-[0.22em] text-amber-800">MY RATE</p>
          <p className="text-[#0F2E27] mt-0.5">
            <span className="font-heading font-extrabold text-[21px]">{model.rateText}</span>
            <span className="text-[10px] text-[#5B7268] font-semibold"> per hour</span>
          </p>
          <p className="text-[8.5px] text-[#5B7268] leading-snug">{model.sessionLine} · {model.escrowLine}</p>
        </div>
      </div>

      {/* CTA band */}
      <div className="mt-3 bg-[#064E3B] px-3 py-2.5 text-center">
        <p className="text-emerald-200 text-[7px] font-extrabold tracking-[0.24em]">BOOK ME ON EDUVISTAR</p>
        <p className="text-white font-heading font-extrabold text-[11px] mt-0.5 truncate">{model.displayUrl}</p>
      </div>
    </div>
  );
}

export default function TeacherRateCard({ teacher }) {
  const model = useMemo(() => buildRateCardModel(teacher), [teacher]);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  if (!teacher) return null;

  const shareBtn = 'inline-flex items-center gap-1.5 py-2 px-3.5 rounded-xl text-[11px] font-bold transition-all';

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d');
      const photo = model.hasRealPhoto ? await loadPhoto(model.photoSrc) : null;
      drawRateCard(ctx, model, photo);
      let blob = await canvasToBlob(canvas);
      if (!blob && photo) {
        // The photo loaded without CORS approval and tainted the canvas:
        // redraw with the monogram hero and export that rather than failing.
        drawRateCard(ctx, model, null);
        blob = await canvasToBlob(canvas);
      }
      if (!blob) throw new Error('export failed');
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `eduvistar-${model.username}-rate-card.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(href), 4000);
    } catch {
      setDownloadError('The card image could not be generated in this browser — the WhatsApp share button still works.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
      <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-2">YOUR RATE CARD</span>
      <h3 className="font-heading font-bold text-2xl text-concept-deep mb-1">Your Rate Card, Ready to Share</h3>
      <p className="font-sans text-xs text-concept-ink/70 mb-5">
        A portrait card sized for WhatsApp Status and Instagram Stories — your photo, subjects, hourly rate and the trust checks you have earned, all pointing parents to your EduVistar page to book.
      </p>

      {!model.ready ? (
        <div className="bg-concept-mist/40 border border-concept-deep/10 rounded-2xl px-5 py-4">
          <p className="font-sans text-xs text-concept-ink/80 font-semibold mb-1.5">Almost there — your rate card needs:</p>
          <ul className="font-sans text-xs text-concept-ink/70 space-y-1 list-disc list-inside">
            {model.missing.includes('username') && <li>A public username — it becomes the booking link printed on your card. Set it in the Profile Builder below.</li>}
            {model.missing.includes('rate') && <li>Your hourly rate — the price printed on your card. Set it in the Profile Builder below.</li>}
          </ul>
          <p className="font-sans text-[11px] text-concept-ink/50 mt-2">Add {model.missing.length > 1 ? 'those' : 'that'} and your card generates itself here automatically.</p>
        </div>
      ) : (
        <div className="flex flex-col md:flex-row gap-6 md:items-start">
          <RateCardPreview model={model} />
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-3">
              <ShieldCheck size={15} className="text-emerald-700 shrink-0 mt-[1px]" />
              <p className="font-sans text-[11px] text-emerald-900/80 leading-relaxed">
                Every line on this card comes from your real profile — your rate, your subjects, and only the verification checks you have actually passed. Update your profile and the card updates with it.
              </p>
            </div>
            {!model.hasRealPhoto && (
              <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mt-3">
                <Camera size={15} className="text-amber-700 shrink-0 mt-[1px]" />
                <p className="font-sans text-[11px] text-amber-900/80 leading-relaxed">
                  Cards with a real photo convert better — add yours in the Profile Builder below and it appears on this card automatically.
                </p>
              </div>
            )}
            <div className="flex flex-wrap gap-2 mt-4">
              <button type="button" onClick={handleDownload} disabled={downloading} className={`${shareBtn} bg-concept-green text-white hover:opacity-90 disabled:opacity-60`}>
                <ImageDown size={13} /> {downloading ? 'Preparing…' : 'Download Rate Card (PNG)'}
              </button>
              <a href={rateCardWhatsappShareUrl(teacher)} target="_blank" rel="noreferrer" className={`${shareBtn} bg-[#12805C] text-white hover:opacity-90`}>
                <MessageCircle size={13} /> Share on WhatsApp
              </a>
            </div>
            {downloadError && <p className="font-sans text-[11px] text-red-600 mt-2">{downloadError}</p>}
            <p className="font-sans text-[11px] text-concept-ink/50 mt-3">
              Tip: post the PNG to your WhatsApp Status — parents tap through to {model.displayUrl} and book you there. Payment stays protected by EduVistar escrow.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
