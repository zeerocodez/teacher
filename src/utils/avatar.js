/**
 * Authentic Educator Avatar & Media System.
 * - Displays authentic teacher uploaded photos (e.g. Cloudinary, Google profile photo).
 * - For teachers without uploaded photos, renders an authentic brand monogram avatar
 *   (EduVista brand-moss background #1C2B22 with crisp initials and terracotta ring).
 * - Completely prevents placeholder/stock photography (Unsplash models, Mixkit stock clips)
 *   to ensure absolute trustworthiness and transparency for parents.
 */

const REJECTED_PATTERNS = [
  'unsplash.com',
  'images.unsplash.com',
  'ui-avatars.com',
  'placeholder',
  'avatar-default',
  'v1792159',
  'ekb2uxzepcz2cyl79d99',
  'gr8kdtbut0mm0oyr87uh',
  'ywftcvfkiypy6nwlzuyl',
  'uhh3vabvc08i1ukgefdz',
  's8x3upcakgfaksbhnv38',
  'fmyjjovymarmn7almbg5',
  'aaqlqy5vbyaaectrkwe5',
  'v33k30ec1dykr8fvstwc',
  'evn2aha8ohnhzl1yllih',
  'leuhhovqy481gj7gnq9n',
  't7osrcncmeweybsguwqz',
  'lbjqorktmrzghfwlfdpp',
  'yfk97qh8g7ekbaaif9od'
];

/**
 * Returns initials from an educator's full name.
 * e.g. "Adenike Enoch-Salami" -> "AE", "Christian Nwode" -> "CN"
 */
export function getInitials(name = 'Tutor') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ED';
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Generates an SVG Data URI monogram in EduVista brand colors.
 */
export function getTeacherMonogram(name = 'Tutor') {
  const initials = getInitials(name);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
    <rect width="120" height="120" rx="60" fill="#1C2B22"/>
    <circle cx="60" cy="60" r="56" fill="none" stroke="#C85A32" stroke-width="2.5" opacity="0.4"/>
    <text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" fill="#FBF8F3" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-weight="700" font-size="42" letter-spacing="1">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Checks whether an avatar string is a real, authentic uploaded photo.
 */
export function isRealTeacherAvatar(avatar) {
  if (!avatar || typeof avatar !== 'string') return false;
  const clean = avatar.trim().toLowerCase();
  if (!clean) return false;
  for (const pattern of REJECTED_PATTERNS) {
    if (clean.includes(pattern.toLowerCase())) return false;
  }
  return true;
}

/**
 * Gets display avatar for a teacher:
 * Real uploaded picture if authentic, or clean brand monogram initials otherwise.
 */
export function getTeacherAvatar(avatar, name = 'Tutor') {
  if (isRealTeacherAvatar(avatar)) {
    return avatar.trim();
  }
  return getTeacherMonogram(name);
}

/**
 * Checks if a video introduction URL is genuine and not a demo/stock placeholder.
 */
export function isRealTeacherVideo(videoUrl) {
  if (!videoUrl || typeof videoUrl !== 'string') return false;
  const clean = videoUrl.trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  // blob:/data: URLs only exist in the uploader's own browser — never real.
  if (lower.startsWith('blob:') || lower.startsWith('data:')) return false;
  if (lower.includes('mixkit.co')) return false;
  if (lower.includes('cloudinary.com/demo')) return false;
  if (lower.includes('elephants.mp4') || lower.includes('dog.mp4')) return false;
  if (lower.includes('placeholder') || lower.includes('sample-video') || lower.includes('example.com')) return false;
  // Any real hosted video counts: YouTube / Vimeo pages, direct mp4/webm/mov
  // files (Cloudinary, our /uploads, any CDN), or hosted uploads.
  if (/youtube\.com|youtu\.be|vimeo\.com/.test(lower)) return true;
  if (/\.(mp4|webm|mov|m4v)(\?|#|$)/.test(lower)) return true;
  if (clean.startsWith('/uploads/')) return true;
  try {
    const u = new URL(clean);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch { return false; }
}

// Normalise a video URL into something playable: returns
// { kind: 'youtube'|'vimeo'|'file', src } or null.
export function getPlayableVideoSource(videoUrl) {
  if (!isRealTeacherVideo(videoUrl)) return null;
  const url = videoUrl.trim();
  let m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  if (m) return { kind: 'youtube', src: `https://www.youtube.com/embed/${m[1]}` };
  m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (m) return { kind: 'vimeo', src: `https://player.vimeo.com/video/${m[1]}` };
  return { kind: 'file', src: url };
}

// ── Capture-time intro-video validation (Vetting Adjustment, Phase 1) ──────
// getPlayableVideoSource() above is deliberately lenient when RENDERING a
// stored record: any non-YouTube/Vimeo URL is handed to a <video> tag.
// That leniency is exactly how file-hosting VIEW pages were stored as
// "videos" and then died in front of parents — a Google Drive / Dropbox /
// Loom share link is a web PAGE, not a video file, and a browser cannot
// play a page as video. At CAPTURE time the rule is stricter: a pasted
// link must positively resolve to something playable —
//   · a recognised YouTube or Vimeo URL (the player embeds it), or
//   · a direct media file (path ends .mp4 / .webm / .mov / .m4v), or
//   · one of our own /uploads/ paths, or a Cloudinary video delivery URL.
// Anything else is rejected in the form, with guidance, BEFORE it can be
// stored. This gates new pastes at the moment of capture only — records
// already stored are not re-judged or rewritten by it.
const MEDIA_FILE_PATH = /\.(mp4|webm|mov|m4v)$/i;

// Sharing services whose links are web pages rather than video files.
// Used ONLY to name the service in the guidance message — the playability
// test itself is the positive rules above, so an unlisted page host is
// rejected too (with the generic message).
const PAGE_LINK_SERVICES = [
  { pattern: /drive\.google\.com/, name: 'Google Drive' },
  { pattern: /dropbox\.com/, name: 'Dropbox' },
  { pattern: /onedrive\.live\.com|1drv\.ms|sharepoint\.com/, name: 'OneDrive' },
  { pattern: /loom\.com/, name: 'Loom' },
  { pattern: /wetransfer\.com/, name: 'WeTransfer' },
];

const INTRO_VIDEO_UPLOAD_GUIDANCE =
  'Upload the video file here instead, or paste a YouTube or Vimeo link.';

// Returns { ok: true, kind } for a link a parent's browser can play, or
// { ok: false, code, error } with plain, teacher-facing guidance.
export function validateIntroVideoUrl(videoUrl) {
  if (!videoUrl || typeof videoUrl !== 'string' || !videoUrl.trim()) {
    return { ok: false, code: 'empty', error: 'No video link provided yet.' };
  }
  const url = videoUrl.trim();
  if (!isRealTeacherVideo(url)) {
    return {
      ok: false,
      code: 'not-hosted',
      error: `That link cannot be used as an intro video. ${INTRO_VIDEO_UPLOAD_GUIDANCE}`,
    };
  }
  const playable = getPlayableVideoSource(url);
  if (playable && (playable.kind === 'youtube' || playable.kind === 'vimeo')) {
    return { ok: true, kind: playable.kind };
  }
  // kind 'file': the resolver assumed a direct file — require the URL to
  // positively identify as one before it may be stored.
  if (url.startsWith('/uploads/')) return { ok: true, kind: 'file' };
  let parsed = null;
  try { parsed = new URL(url); } catch { /* fall through with no host/path */ }
  const host = (parsed?.hostname || '').toLowerCase();
  const pathname = parsed ? parsed.pathname : url.split(/[?#]/)[0];
  // A Dropbox share link serves an HTML preview page unless it carries
  // raw=1 (Dropbox's render-the-file parameter) — even when the file name
  // ends in .mp4.
  if ((host === 'dropbox.com' || host === 'www.dropbox.com') && !/[?&]raw=1(?:&|#|$)/.test(url)) {
    return {
      ok: false,
      code: 'page-link',
      error: `That is a Dropbox page link, not a video file — it cannot play on your profile. ${INTRO_VIDEO_UPLOAD_GUIDANCE}`,
    };
  }
  if (MEDIA_FILE_PATH.test(pathname)) return { ok: true, kind: 'file' };
  // Cloudinary video delivery serves the asset itself even when the URL
  // carries no file extension.
  if (host === 'res.cloudinary.com' && pathname.includes('/video/')) {
    return { ok: true, kind: 'file' };
  }
  const service = PAGE_LINK_SERVICES.find(s => s.pattern.test(url.toLowerCase()));
  if (service) {
    return {
      ok: false,
      code: 'page-link',
      error: `That is a ${service.name} page link, not a video file — it cannot play on your profile. ${INTRO_VIDEO_UPLOAD_GUIDANCE}`,
    };
  }
  return {
    ok: false,
    code: 'not-a-file',
    error: `That link does not point directly to a video file, so parents would not be able to play it. Upload the video file here instead, or paste a YouTube, Vimeo or direct video-file link (ending in .mp4, .webm or .mov).`,
  };
}

// Boolean form of validateIntroVideoUrl — the ONE playability test the
// grade helper (teacherGrade.js) and the capture forms share.
export function isPlayableIntroVideoUrl(videoUrl) {
  return validateIntroVideoUrl(videoUrl).ok;
}

// The ONE intro-video URL every surface plays (Modesayo, 28 Dec 2026:
// a tutor submitted a Cloudinary upload, the application stage counted
// it, yet admin/profile showed no video). A record carries the video
// in up to three fields — the playable mirror `videoUrl`, the
// application's uploaded file `introVideoUploadUrl`, and its YouTube
// link `introVideoYoutubeUrl` — and the mirror is NOT always written:
// an upload saved by application autosave, or a profile save that
// blanked the mirror, leaves `videoUrl` empty while the submitted
// video sits in the application fields. Surfaces that read only
// `videoUrl` therefore hid a submitted, playable video. Resolve in
// mirror-first order so a record whose mirror already plays is
// unchanged, and fall back to the submitted application video —
// upload first, then the YouTube link — whenever the mirror is
// missing or unplayable. Returns '' when the record holds no
// playable intro video at all.
export function resolveIntroVideoUrl(teacher) {
  const t = teacher || {};
  for (const candidate of [t.videoUrl, t.introVideoUploadUrl, t.introVideoYoutubeUrl]) {
    if (typeof candidate === 'string' && candidate.trim() && isPlayableIntroVideoUrl(candidate)) {
      return candidate.trim();
    }
  }
  return '';
}

/**
 * Checks whether a stored cover image is the teacher's own uploaded media
 * (not a stock/placeholder URL seeded or pasted onto the record).
 */
export function isRealTeacherCover(coverImage) {
  if (!coverImage || typeof coverImage !== 'string') return false;
  const clean = coverImage.trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  // blob: URLs only exist in the uploader's own browser — never a real cover.
  if (lower.startsWith('blob:')) return false;
  for (const pattern of REJECTED_PATTERNS) {
    if (lower.includes(pattern.toLowerCase())) return false;
  }
  return true;
}

/**
 * Resolves what a teacher card cover should show, from the teacher's OWN
 * media only — never stock photography:
 *   1. their real intro video (direct file -> <video> first frame;
 *      YouTube -> the video's own thumbnail; Vimeo has no static
 *      thumbnail, so it falls through to the photo),
 *   2. their real uploaded photo/avatar,
 *   3. the branded gradient placeholder (kind: 'gradient').
 * Returns { kind: 'video' | 'video-thumbnail' | 'photo' | 'gradient', src? }.
 */
export function getTeacherCardCover(teacher) {
  const t = teacher || {};
  const playable = getPlayableVideoSource(resolveIntroVideoUrl(t));
  if (playable) {
    if (playable.kind === 'file') {
      // '#t=0.1' nudges browsers to paint the first frame as the cover.
      const src = playable.src.includes('#') ? playable.src : `${playable.src}#t=0.1`;
      return { kind: 'video', src };
    }
    if (playable.kind === 'youtube') {
      const m = playable.src.match(/embed\/([A-Za-z0-9_-]{6,})/);
      if (m) return { kind: 'video-thumbnail', src: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` };
    }
    // Vimeo: no own-media still available — fall through to photo/gradient.
  }
  const photo = [t.avatar, t.photoURL, t.photo].find(a => isRealTeacherAvatar(a));
  if (photo) return { kind: 'photo', src: photo.trim() };
  return { kind: 'gradient' };
}

/**
 * Image onError handler to cleanly fallback to brand monogram.
 */
export const handleAvatarError = (name = 'Tutor') => (e) => {
  if (e && e.currentTarget) {
    e.currentTarget.onerror = null;
    e.currentTarget.src = getTeacherMonogram(name);
  }
};
