// Media standards shown BEFORE upload and enforced on selection.
export const VIDEO_STANDARD = {
  minSeconds: 45,
  maxSeconds: 75,
  checklist: [
    'About 1 minute long (45–75 seconds).',
    'You, actually teaching — explain one real concept on camera.',
    'A clean, beautiful background (tidy room or plain wall, nothing distracting).',
    'Good light on your face and clear audio (quiet space, speak up).',
    'Landscape (sideways) framing, camera steady at eye level.',
  ],
};
export const PHOTO_STANDARD = {
  minWidth: 800,
  minHeight: 800,
  maxBytes: 10 * 1024 * 1024,
  checklist: [
    'A clear headshot of you alone, face fully visible.',
    'Good, even light — no dark or blurry photos.',
    'A plain, tidy background.',
    'At least 800 × 800 pixels, JPG / PNG / WebP.',
  ],
};

export function checkVideoDuration(seconds) {
  if (!Number.isFinite(seconds)) return { ok: false, message: 'Could not read the video length. Please choose a video of about 1 minute.' };
  if (seconds < VIDEO_STANDARD.minSeconds) return { ok: false, message: `This video is ${Math.round(seconds)}s — too short. Your intro video should be about 1 minute (45–75 seconds).` };
  if (seconds > VIDEO_STANDARD.maxSeconds) return { ok: false, message: `This video is ${Math.round(seconds)}s — too long. Please trim it to about 1 minute (45–75 seconds).` };
  return { ok: true, message: `Video length ${Math.round(seconds)}s — within the 45–75 second standard.` };
}

export function checkPhotoDimensions(width, height) {
  if (!width || !height) return { ok: false, message: 'Could not read the photo size. Please choose a clear JPG, PNG or WebP headshot.' };
  if (width < PHOTO_STANDARD.minWidth || height < PHOTO_STANDARD.minHeight) {
    return { ok: false, message: `This photo is ${width}×${height}px — below the 800×800 minimum. Please use a higher-quality photo so parents see you clearly.` };
  }
  return { ok: true, message: `Photo ${width}×${height}px — meets the quality standard.` };
}

// Read a selected video file's duration via metadata (browser only).
export function probeVideoDuration(file) {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.onloadedmetadata = () => { const d = v.duration; URL.revokeObjectURL(url); resolve(d); };
      v.onerror = () => { URL.revokeObjectURL(url); resolve(NaN); };
      v.src = url;
    } catch { resolve(NaN); }
  });
}
export function probeImageDimensions(file) {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { const d = { width: img.naturalWidth, height: img.naturalHeight }; URL.revokeObjectURL(url); resolve(d); };
      img.onerror = () => { URL.revokeObjectURL(url); resolve({ width: 0, height: 0 }); };
      img.src = url;
    } catch { resolve({ width: 0, height: 0 }); }
  });
}
