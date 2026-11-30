import React from 'react';
import { INTRO_VIDEO_SCRIPT } from '../utils/mediaStandards';

// "What to say" guidance for the ~1-minute intro video — rendered alongside
// the VIDEO_STANDARD technical checklist wherever the video standard is
// shown (signup wizard, onboarding wizard, teacher dashboard), so every
// teacher records the same parent-facing structure Emmanuel specified.
export default function IntroVideoScript({ compact = false }) {
  const textSize = compact ? 'text-[10px]' : 'text-[11px]';
  return (
    <div className={textSize}>
      <strong className="text-brand-moss">What to say — your 1-minute script:</strong>
      <p className="mt-1 text-brand-charcoal/70">{INTRO_VIDEO_SCRIPT.promise}</p>
      <ol className="list-decimal pl-4 mt-1.5 space-y-1.5">
        {INTRO_VIDEO_SCRIPT.steps.map((step) => (
          <li key={step.title}>
            <strong className="text-brand-moss">{step.title}.</strong>{' '}
            <span className="text-brand-charcoal/75">{step.detail}</span>{' '}
            <span className="italic text-brand-charcoal/55">{step.example}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
