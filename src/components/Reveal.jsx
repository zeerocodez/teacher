import { useEffect, useRef, useState } from 'react';

/**
 * Reveal-on-scroll wrapper (homepage premium polish, 4 Dec 2026):
 * content fades/rises gently the first time it enters the viewport
 * (IntersectionObserver, once — it never hides again). CSS-first:
 * the motion itself lives in index.css (.reveal / .is-visible), and
 * users who prefer reduced motion — or browsers without
 * IntersectionObserver — get the content immediately, with no
 * animation and no risk of content stuck invisible.
 */
export default function Reveal({ children, className = '', delay = 0 }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (
      typeof IntersectionObserver === 'undefined' ||
      (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    ) {
      setVisible(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            io.disconnect();
          }
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -48px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`reveal ${visible ? 'is-visible' : ''} ${className}`}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  );
}
