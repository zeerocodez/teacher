// Public mentor-application media uploads (29 Dec 2026 fix).
//
// ROOT CAUSE of "I am unable to upload my video on the mentors
// application": the form is public (no account yet), but it used the
// shared uploadFileHosted helper — Cloudinary env is not configured in
// the live bundle, so it fell back to POST /api/upload, which requires
// a signed-in session and refuses files over ~3.2MB (base64 through a
// Vercel function). Every public applicant's video (and photo) failed.
//
// FIX: browser uploads DIRECTLY to Vercel Blob with a short-lived
// client token minted here. The file never passes through our
// function, so phone videos (routinely 30–100MB for 1 minute) work.
// Token is tightly scoped: pathname shape, content types and max size
// per kind, 15-minute validity, rate-limited route. Stored private;
// served publicly only via /uploads/<pathname> streaming (intro video
// and profile photo are public-profile media, unlike the C.V.).
export const MENTOR_VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const MENTOR_PHOTO_MAX_BYTES = 2 * 1024 * 1024;

const KINDS = {
  video: {
    prefix: 'mentorvideo-',
    exts: ['.mp4', '.webm', '.mov', '.m4v'],
    contentTypes: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'],
    maximumSizeInBytes: MENTOR_VIDEO_MAX_BYTES,
  },
  photo: {
    prefix: 'mentorphoto-',
    exts: ['.jpg', '.jpeg', '.png', '.webp'],
    contentTypes: ['image/jpeg', 'image/png', 'image/webp'],
    maximumSizeInBytes: MENTOR_PHOTO_MAX_BYTES,
  },
};

// Validate a requested upload and return the client-token options, or
// throw with a clear applicant-facing message.
export function mentorMediaTokenOptions(pathname, clientPayload) {
  let kind;
  try { kind = JSON.parse(clientPayload || '{}').kind || ''; } catch { kind = ''; }
  const spec = KINDS[kind];
  if (!spec) throw new Error('Unknown upload type. Please refresh the page and try again.');
  const name = typeof pathname === 'string' ? pathname : '';
  const ext = ('.' + (name.split('.').pop() || '')).toLowerCase();
  const shape = new RegExp(`^${spec.prefix}\\d+-[a-z0-9]{6,}-[A-Za-z0-9._-]+$`);
  if (!shape.test(name) || name.includes('/') || name.includes('..') || !spec.exts.includes(ext)) {
    throw new Error(kind === 'video'
      ? 'Please choose a video file (MP4, WebM or MOV) for your intro video.'
      : 'Please choose a JPG or PNG photo.');
  }
  return {
    allowedContentTypes: spec.contentTypes,
    maximumSizeInBytes: spec.maximumSizeInBytes,
    addRandomSuffix: false,
    allowOverwrite: false,
    validUntil: Date.now() + 15 * 60 * 1000,
    tokenPayload: JSON.stringify({ kind }),
  };
}
