import { useCallback, useEffect, useRef, useState } from 'react';
import { sliderGeometry } from '../utils/scrollSlider';

// ── ScrollSliderRow (Emmanuel, 5 Dec 2026) ────────────────────────────────
// A horizontally scrollable nav/tab row with a visible SLIDER under
// it — a slim track + thumb that tracks the row's scroll position —
// so a cut-off tab ("EDIT PROFILE & SUBJ…" with Earnings, Reputation
// and Academy hidden beyond the edge) can never again look like the
// end of the row. The slider:
//   - renders ONLY while the row overflows (a wrapped or fully
//     visible row shows nothing);
//   - is non-interactive (pointer-events-none, aria-hidden) — it is
//     an indicator, never a control, and it never covers a tap
//     target: the row's own ≥44px targets are untouched;
//   - needs no fade to accompany it: these rows sit on differing
//     backgrounds (page cream, white cards, tinted pill containers),
//     which a gradient cannot match — the slider reads on all of them.
export default function ScrollSliderRow({ children, className = '', rowClassName = '' }) {
  const rowRef = useRef(null);
  const [geo, setGeo] = useState({ visible: false, thumbWidthPct: 0, thumbLeftPct: 0 });

  const update = useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    setGeo(sliderGeometry({ scrollLeft: el.scrollLeft, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  }, []);

  useEffect(() => {
    update();
    const el = rowRef.current;
    if (!el) return undefined;
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update);
      ro.observe(el);
    }
    window.addEventListener('resize', update);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [update]);

  return (
    <div className={className}>
      <div ref={rowRef} onScroll={update} className={rowClassName}>
        {children}
      </div>
      {geo.visible && (
        <div aria-hidden="true" className="pointer-events-none relative h-[4px] mt-1.5 rounded-full bg-brand-moss/10 overflow-hidden">
          <div
            className="absolute top-0 h-full rounded-full bg-brand-clay/70 transition-[left] duration-100"
            style={{ width: `${geo.thumbWidthPct}%`, left: `${geo.thumbLeftPct}%` }}
          />
        </div>
      )}
    </div>
  );
}
