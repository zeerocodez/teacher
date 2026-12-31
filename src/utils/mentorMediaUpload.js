// Mentor-application media upload (public form, no account yet).
// Uploads DIRECTLY from the browser to Vercel Blob using a scoped
// client token from /api/mentorship/mentors/media-upload: the file
// never passes through our server function, so large phone videos
// work and no sign-in is needed. Returns the /uploads/<pathname>
// serving path (streamed from the private Blob store by the server).
import { upload } from '@vercel/blob/client';

export const MENTOR_VIDEO_MAX_BYTES = 100 * 1024 * 1024;

export async function uploadMentorMedia(file, kind, onProgress) {
  // Uploads are invite-bound: the personal invite from the application
  // link travels in the client payload so the server can verify it
  // before minting a Blob token. Admin editing sends its session.
  const params = new URLSearchParams(window.location.search);
  const invite = {
    recommendationId: params.get('recommendation') || '',
    inviteToken: params.get('invite') || '',
  };
  const adminToken = localStorage.getItem('eduvista_token');
  if (!file) throw new Error('No file selected.');
  const clean = (file.name || (kind === 'video' ? 'intro-video.mp4' : 'mentor-profile.jpg'))
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  const rand = Math.random().toString(36).slice(2, 10);
  const pathname = `mentor${kind}-${Date.now()}-${rand}-${clean}`;
  try {
    const result = await upload(pathname, file, {
      access: 'private',
      handleUploadUrl: '/api/mentorship/mentors/media-upload',
      clientPayload: JSON.stringify({ kind, ...invite }),
      headers: adminToken ? { Authorization: `Bearer ${adminToken}` } : undefined,
      contentType: file.type || undefined,
      multipart: kind === 'video' && file.size > 5 * 1024 * 1024,
      onUploadProgress: onProgress
        ? (e) => onProgress(Math.round(e.percentage || 0))
        : undefined,
    });
    return `/uploads/${result.pathname || pathname}`;
  } catch (err) {
    const msg = String(err?.message || '');
    if (/maximumSize|too large|exceeds/i.test(msg)) {
      throw new Error(kind === 'video'
        ? 'That video is over the 100MB limit. Please record at 720p or compress it, then try again.'
        : 'That photo is too large. Please choose a smaller photo.', { cause: err });
    }
    if (/content type|not allowed/i.test(msg)) {
      throw new Error(kind === 'video'
        ? 'That video format is not supported. Please upload MP4, WebM or MOV.'
        : 'That photo format is not supported. Please upload JPG or PNG.', { cause: err });
    }
    throw new Error('Upload did not finish: check your connection and try again. Your other answers on this form are safe.', { cause: err });
  }
}
