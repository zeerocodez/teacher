import { useState, useEffect } from 'react';
import { ShieldCheck, Clock, ChevronRight } from 'lucide-react';
import { fetchVerificationStatus, verifyCtaMode, scrollToVerificationCard } from '../utils/verificationStatus';

// ── "Verify your identity" pointer (Dojah) ─────────────────────────────────
// Sits at the top of the teacher dashboard, directly under the vetting
// banner, so a teacher who has just landed on the dashboard after sign-up
// cannot miss the identity check: the full IdentityVerificationCard lives
// further down the page (below the grade checklist), which made it easy
// to overlook. Clicking scrolls the card into view — no route change.
//
// Like the card, this pointer renders NOTHING while the feature is off
// server-side, once the teacher is verified, or while a check sits in
// manual review (the card tells those teachers no action is needed).
//
// Copy discipline: the benefit stated here is the one the card and the
// grade checklist already state — a pass meets the Government ID grade
// criterion automatically, with no document upload. Nothing new is
// promised.

export default function VerifyIdentityCta() {
  const [mode, setMode] = useState('hidden'); // 'hidden' until the status loads

  useEffect(() => {
    let cancelled = false;
    fetchVerificationStatus()
      .then((result) => { if (!cancelled) setMode(verifyCtaMode(result)); })
      .catch(() => { if (!cancelled) setMode('hidden'); });
    return () => { cancelled = true; };
  }, []);

  if (mode === 'hidden') return null;

  if (mode === 'status') {
    return (
      <div className="bg-sky-50/90 border border-sky-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-100 flex items-center justify-center shrink-0 mt-0.5">
            <Clock className="w-5 h-5 text-sky-700" />
          </div>
          <div>
            <span className="font-heading font-bold text-sm text-sky-950">Identity Check In Progress</span>
            <p className="font-sans text-xs text-sky-900/80 mt-1 leading-relaxed max-w-2xl">
              Your identity verification is still processing, or a step is still outstanding. Open the identity
              card to finish any outstanding step or see the latest status.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => scrollToVerificationCard()}
          className="inline-flex items-center gap-1.5 py-2.5 px-4 max-sm:min-h-[44px] bg-white border border-sky-300 text-sky-900 rounded-xl font-heading font-bold text-xs uppercase tracking-wider shrink-0 transition-all hover:bg-sky-100 shadow-xs"
        >
          View Identity Check <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="bg-white border border-concept-deep/15 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-concept-green/5 border border-concept-deep/10 flex items-center justify-center shrink-0 mt-0.5">
          <ShieldCheck className="w-5 h-5 text-concept-green" />
        </div>
        <div>
          <span className="font-heading font-bold text-sm text-concept-deep">Verify Your Identity</span>
          <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed max-w-2xl">
            Confirm your government identity once — a National Identification Number (NIN) check plus a live
            selfie. When it passes, your <strong>Government ID</strong> grade criterion is met automatically, with
            no document upload needed. Your NIN and selfie are used only for the check and are never stored.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => scrollToVerificationCard()}
        className="inline-flex items-center gap-1.5 py-2.5 px-4 max-sm:min-h-[44px] bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider shrink-0 transition-all shadow-xs"
      >
        Verify Your Identity <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
