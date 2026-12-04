/**
 * Homepage photography (premium polish, 4 Dec 2026): a responsive
 * <picture> for the licensed Pexels scenes in public/images/home
 * (credits + licence in public/images/home/CREDITS.md). WebP first
 * with a JPEG fallback, two widths per scene, native lazy-loading
 * for everything below the fold — only the hero passes `eager`.
 * These are atmosphere, never people the platform claims as its
 * own: the real tutors are the live grid with their own photos.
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
  return (
    <picture className={className}>
      <source type="image/webp" srcSet={srcSetFor('webp')} sizes={sizes} />
      <img
        src={`/images/home/${base}-${largest}.jpg`}
        srcSet={srcSetFor('jpg')}
        sizes={sizes}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
        decoding="async"
        className={imgClassName}
      />
    </picture>
  );
}
