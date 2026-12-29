import React from 'react';

export default function BrandLogo({ light = false, className = '', iconOnly = false, compact = false }) {
  // `compact` (7 Dec 2026, logo-everywhere build): a smaller lockup —
  // tighter gaps and smaller stacked text — for the site header below
  // lg, where the full lockup plus the bar's sign-in/account cluster
  // and hamburger provably overflows small phones. Same emblem, same
  // colours; only the lockup's scale changes. Default rendering is
  // unchanged (AuthModal and the footer use it as before).
  return (
    <div className={`flex items-center ${compact ? 'gap-1.5 min-[430px]:gap-2.5' : 'gap-3.5'} ${className}`}>
      {/* Emblem Circle */}
      <svg 
        viewBox="0 0 200 200" 
        className="h-full w-auto aspect-square flex-shrink-0 hover:rotate-12 transition-transform duration-300"
        aria-hidden="true"
      >
        <circle 
          cx="100" 
          cy="100" 
          r="90" 
          fill="#000000" 
          stroke={light ? "rgba(255, 255, 255, 0.28)" : "rgba(0, 0, 0, 0.10)"} 
          strokeWidth="4" 
        />
        <path 
          d="M 45 100 C 45 60, 100 60, 100 100 C 100 140, 155 140, 155 100" 
          stroke="#33A8DC" 
          strokeWidth="14" 
          strokeLinecap="round" 
          fill="none" 
        />
        <circle cx="72.5" cy="46" r="14" fill="#33A8DC" />
        <circle cx="127.5" cy="104" r="14" fill="#33A8DC" />
      </svg>

      {!iconOnly && (
        <>
          {/* Vertical divider line with top and bottom serifs/ticks */}
          <svg 
            viewBox="0 0 12 60" 
            className={`h-full w-auto aspect-[12/60] flex-shrink-0 ${light ? 'text-white/70' : 'text-brand-charcoal/50'}`} 
            fill="none" 
            stroke="currentColor" 
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <path d="M 2 6 L 10 6" />
            <path d="M 6 6 L 6 54" />
            <path d="M 2 54 L 10 54" />
          </svg>

          {/* Text branding */}
          <div className="flex flex-col select-none leading-none justify-center">
            <span className={`font-heading font-black whitespace-nowrap ${compact ? 'text-[14px] min-[390px]:text-[15px] min-[430px]:text-[19px]' : 'text-lg md:text-xl lg:text-2xl'} tracking-tight uppercase ${light ? 'text-white' : 'text-brand-charcoal'}`}>
              EDUVISTAR
            </span>
            <span className={`font-heading font-bold whitespace-nowrap ${compact ? 'text-[9px] min-[430px]:text-[10px] tracking-[0.24em] mt-0.5' : 'text-[10px] md:text-[11px] lg:text-[12px] tracking-[0.28em] mt-1'} uppercase ${light ? 'text-brand-cream/80' : 'text-brand-charcoal/70'}`}>
              AFRICA
            </span>
          </div>
        </>
      )}
    </div>
  );
}
