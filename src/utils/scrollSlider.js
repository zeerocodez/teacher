// ── Scroll-slider geometry (Emmanuel, 5 Dec 2026) ─────────────────────────
// Pure math behind ScrollSliderRow: given a horizontally scrollable
// row's metrics, where is the slider thumb and how wide is it?
//
//   - The slider exists only while the row actually overflows
//     (scrollWidth beyond clientWidth); a wrapped or fully-visible
//     row shows nothing.
//   - Thumb width = the visible fraction of the row (never below 8%
//     of the track, so it stays findable on very long rows).
//   - Thumb position tracks scrollLeft proportionally: at the start
//     it hugs the left edge; at scroll end its right edge reaches
//     the track's end — the "clears at the end of the row" state.
export function sliderGeometry({ scrollLeft = 0, scrollWidth = 0, clientWidth = 0 } = {}) {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  if (maxScroll <= 1 || clientWidth <= 0) {
    return { visible: false, canLeft: false, canRight: false, thumbWidthPct: 0, thumbLeftPct: 0 };
  }
  const thumbWidthPct = Math.min(100, Math.max(8, (clientWidth / scrollWidth) * 100));
  const ratio = Math.min(1, Math.max(0, scrollLeft / maxScroll));
  return {
    visible: true,
    canLeft: scrollLeft > 1,
    canRight: scrollLeft < maxScroll - 1,
    thumbWidthPct,
    thumbLeftPct: ratio * (100 - thumbWidthPct),
  };
}
