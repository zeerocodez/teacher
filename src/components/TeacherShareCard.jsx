import { useMemo, useState } from 'react';
import { Copy, Check, MessageCircle, Share2, Send, ImageDown, Link2 } from 'lucide-react';
import { TeacherGradeBadge } from './TeacherGradeBadge';
import { getTeacherAvatar, handleAvatarError } from '../utils/avatar';
import { buildShareCardModel, whatsappShareUrl, facebookShareUrl, xShareUrl, drawShareCard } from '../utils/shareCard';

// ── "Your public page" card (share kit) ───────────────────────────────────
// Shows the teacher their canonical public link with one-tap copy/share,
// plus a downloadable 1080×1080 PNG share card (photo, name, subjects,
// grade, URL) drawn on a <canvas> — no rasterizer dependency. The card
// reads the SAME canonical username as the link, so after a rename the
// download regenerates with the new link automatically. Only real profile
// data is ever printed: no ratings, review counts, student counts or
// prices (see src/utils/shareCard.js).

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

export default function TeacherShareCard({ teacher }) {
  const model = useMemo(() => buildShareCardModel(teacher), [teacher]);
  const [copied, setCopied] = useState(false);
  const [referralCopied, setReferralCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  if (!teacher || !model.username || !model.url) return null;

  const aliases = Array.isArray(teacher.previousUsernames) ? teacher.previousUsernames.filter(Boolean) : [];

  const copyText = async (text, setDone) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* clipboard unavailable */ }
      document.body.removeChild(ta);
    }
    setDone(true);
    setTimeout(() => setDone(false), 2000);
  };

  const handleCopy = () => copyText(model.url, setCopied);
  const handleCopyReferral = () => copyText(model.referralUrl, setReferralCopied);

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d');
      const photo = model.hasRealPhoto ? await loadPhoto(model.photoSrc) : null;
      drawShareCard(ctx, model, photo);
      let blob = await canvasToBlob(canvas);
      if (!blob && photo) {
        // The photo loaded without CORS approval and tainted the canvas:
        // redraw with the monogram and export that rather than failing.
        drawShareCard(ctx, model, null);
        blob = await canvasToBlob(canvas);
      }
      if (!blob) throw new Error('export failed');
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `eduvistar-${model.username}-share-card.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(href), 4000);
    } catch {
      setDownloadError('The card image could not be generated in this browser — the copy and share buttons still work.');
    } finally {
      setDownloading(false);
    }
  };

  const shareBtn = 'inline-flex items-center gap-1.5 py-2 px-3.5 max-sm:min-h-[44px] rounded-xl text-[11px] font-bold transition-all';

  return (
    <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
      <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-2">YOUR PUBLIC PAGE</span>
      <h3 className="font-heading font-bold text-2xl text-concept-deep mb-1">Share Your Page, Get Booked</h3>
      <p className="font-sans text-xs text-concept-ink/70 mb-5">
        This is your personal EduVista page. Put it on your WhatsApp status, flyers and social profiles — parents land on your profile and book you directly.
      </p>

      <div className="flex flex-col md:flex-row gap-5 md:items-center">
        {/* Mini card preview */}
        <div className="flex items-center gap-4 bg-concept-deep rounded-3xl p-4 pr-6 shrink-0 md:max-w-sm">
          <img
            src={getTeacherAvatar(teacher.avatar, teacher.name)}
            alt={teacher.name}
            onError={handleAvatarError(teacher.name)}
            className="w-16 h-16 rounded-full object-cover object-top border-2 border-concept-gold shrink-0"
          />
          <div className="min-w-0">
            <p className="font-heading font-bold text-concept-mist text-sm truncate">{model.name}</p>
            {model.subjectsText && <p className="font-sans text-[11px] text-concept-gold truncate">{model.subjectsText}</p>}
            <div className="mt-1.5">
              <TeacherGradeBadge teacher={teacher} showWhy={false} size="sm" />
            </div>
          </div>
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-4 py-3">
            <Link2 size={14} className="text-concept-green shrink-0" />
            <span className="font-mono text-xs text-concept-ink truncate">{model.url}</span>
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" onClick={handleCopy} className={`${shareBtn} ${copied ? 'bg-emerald-600 text-white' : 'bg-concept-green text-white hover:bg-concept-deep/90'}`}>
              {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied!' : 'Copy Link'}
            </button>
            <a href={whatsappShareUrl(teacher)} target="_blank" rel="noreferrer" className={`${shareBtn} bg-[#12805C] text-white hover:opacity-90`}>
              <MessageCircle size={13} /> WhatsApp
            </a>
            <a href={facebookShareUrl(teacher)} target="_blank" rel="noreferrer" className={`${shareBtn} bg-white border border-concept-deep/15 text-concept-deep hover:bg-concept-mist/50`}>
              <Share2 size={13} /> Facebook
            </a>
            <a href={xShareUrl(teacher)} target="_blank" rel="noreferrer" className={`${shareBtn} bg-white border border-concept-deep/15 text-concept-deep hover:bg-concept-mist/50`}>
              <Send size={13} /> X
            </a>
            <button type="button" onClick={handleDownload} disabled={downloading} className={`${shareBtn} bg-concept-green text-white hover:opacity-90 disabled:opacity-60`}>
              <ImageDown size={13} /> {downloading ? 'Preparing…' : 'Download Card (PNG)'}
            </button>
          </div>
          {/* Referral link (Modesayo feedback, 28 Dec 2026): the same
              public page carrying ?ref=<username>, for sharing onwards
              so new parents are attributed to this teacher. Parents
              share this EduVistar link — never the tutor's private
              social profiles, which no longer show publicly. */}
          {model.referralUrl && (
            <div className="mt-4">
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-2">Your referral link</span>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-2 bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-4 py-3 flex-1 min-w-0">
                  <Link2 size={14} className="text-concept-green shrink-0" />
                  <span className="font-mono text-xs text-concept-ink truncate">{model.referralUrl}</span>
                </div>
                <button type="button" onClick={handleCopyReferral} className={`${shareBtn} justify-center max-sm:min-h-[44px] ${referralCopied ? 'bg-emerald-600 text-white' : 'bg-concept-green text-white hover:bg-concept-deep/90'}`}>
                  {referralCopied ? <Check size={13} /> : <Copy size={13} />} {referralCopied ? 'Copied!' : 'Copy Referral Link'}
                </button>
              </div>
            </div>
          )}
          {downloadError && <p className="font-sans text-[11px] text-red-600 mt-2">{downloadError}</p>}
          {aliases.length > 0 && (
            <p className="font-sans text-[11px] text-concept-ink/50 mt-2">
              Your old link{aliases.length > 1 ? 's' : ''} ({aliases.map(a => `eduvistar.com/teacher/${a}`).join(', ')}) still work{aliases.length > 1 ? '' : 's'} and redirect{aliases.length > 1 ? '' : 's'} here.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
