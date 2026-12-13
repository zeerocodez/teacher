import React from 'react';
import { goToSection } from '../utils/deepLink';

// Bird's-eye summary band (Emmanuel, 4 Dec 2026): a compact strip of
// stat/action cards at the top of a dashboard's landing view, computed
// by src/utils/dashboardSummary.js from data the dashboard already
// loads. Deliberately NOT a hero: one row on desktop, a 2-up grid on
// phone, small type, the dashboards' existing card styling. Every card
// is a button that taps through to the section or tab it summarises.
export default function BirdsEyeBand({ cards, onNavigate, ariaLabel = 'At a glance' }) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" role="group" aria-label={ariaLabel}>
      {cards.map(card => (
        <button
          key={card.id}
          type="button"
          onClick={() => onNavigate && onNavigate(card.target)}
          className={`bg-white border rounded-[1.5rem] p-4 shadow-sm text-left w-full cursor-pointer hover-lift transition-shadow ${
            card.highlight
              ? 'border-brand-clay/50 ring-2 ring-brand-clay/25'
              : 'border-brand-moss/10'
          }`}
        >
          <span className={`font-mono text-[9px] uppercase tracking-widest font-bold block ${
            card.highlight ? 'text-brand-clay' : 'text-brand-charcoal/50'
          }`}>
            {card.label}
          </span>
          <span className={`font-heading font-extrabold text-lg leading-tight block mt-1 ${
            card.highlight ? 'text-brand-clay' : 'text-brand-moss'
          }`}>
            {card.headline}
          </span>
          <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1 leading-snug">
            {card.detail}
          </span>
        </button>
      ))}
    </div>
  );
}

// Shared navigation behaviour for a band card: switch tab, or scroll to
// the anchored section (after the tab renders, when a tab is involved).
export function navigateBirdsEye(target, { setActiveTab } = {}) {
  if (!target) return;
  if (target.kind === 'tab') {
    // Land on the section that completes the action, not the tab top.
    const anchors = { earnings: 'teacher-payout-bank', billing: 'parent-wallet-topup' };
    goToSection({ setActiveTab, tab: target.tab, anchor: target.anchor || anchors[target.tab], focus: false });
    return;
  }
  if (target.kind === 'scroll') {
    goToSection({ anchor: target.anchor, focus: false });
  }
}
