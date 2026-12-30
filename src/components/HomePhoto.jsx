/**
 * Homepage photography (premium polish, 4 Dec 2026): a responsive
 * <picture> for the licensed Pexels scenes in public/images/home
 * (credits + licence in public/images/home/CREDITS.md). WebP first
 * with a JPEG fallback, two widths per scene, native lazy-loading
 * for everything below the fold — only the hero passes `eager`.
 * These are atmosphere, never people the platform claims as its
 * own: the real tutors are the live grid with their own photos.
 *
 * Reliability (30 Dec 2026): the pupil-at-desk scene was placed
 * with widths [800, 1200] while only 480/800 files exist, so
 * browsers that picked the 1200w candidate got a 404 and showed
 * broken alt text — "not always opening". The placement now uses
 * the real widths, a test pins every placed width to a file on
 * disk, and onError below is the belt-and-braces: if a chosen
 * candidate ever fails, drop the WebP source and load the largest
 * local JPEG directly instead of leaving broken alt text.
 */
export default function HomePhoto({
  base,
  widths,
  alt,
  sizes,
  className = '',
  imgClassName = '',
  eager = false,
}) {
  const srcSetFor = (ext) => widths.map((w) => `/images/home/${base}-${w}.${ext} ${w}w`).join(', ');
  const largest = widths[widths.length - 1];
  const fallbackJpg = `/images/home/${base}-${largest}.jpg`;
  const handleError = (event) => {
    const img = event.currentTarget;
    if (img.dataset.fallbackApplied === '1') return;
    img.dataset.fallbackApplied = '1';
    img.parentElement?.querySelector('source')?.remove();
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    img.src = fallbackJpg;
  };
  return (
    <picture className={className}>
      <source type="image/webp" srcSet={srcSetFor('webp')} sizes={sizes} />
      <img
        src={fallbackJpg}
        srcSet={srcSetFor('jpg')}
        sizes={sizes}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
        decoding="async"
        onError={handleError}
        className={imgClassName}
      />
    </picture>
  );
}
