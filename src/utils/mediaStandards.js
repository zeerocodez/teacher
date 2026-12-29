// Media standards shown BEFORE upload and enforced on selection.
export const VIDEO_STANDARD = {
  minSeconds: 45,
  maxSeconds: 75,
  checklist: [
    '1 minute long (45–75 seconds is accepted).',
    'Introduce yourself first — your name, the subjects you teach, and who you teach — then teach one real concept to the camera, as if to a student. No real child needs to be on camera.',
    'A clean, beautiful background (tidy room or plain wall, nothing distracting).',
    'Good light on your face and clear audio (quiet space, speak up).',
    'Landscape (sideways) framing, camera at eye level — prop your phone or camera on a stable surface, so there is no shake. Parents watch this video before they book, so give it your best quality.',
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

// The application intro-video upload cap (7 Dec 2026): the direct
// upload alternative stores the file via the shared hosted-upload
// helper — Cloudinary, or the platform's own /api/upload, which
// itself refuses files over 20MB — so the form refuses a larger file
// up front instead of letting the upload fail midway.
export const INTRO_VIDEO_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

// ── Intro video script ──────────────────────────────────────────────────────
// WHAT TO SAY in the ~1-minute intro video (the VIDEO_STANDARD checklist
// above covers how it should look/sound). Shown wherever the video standard
// is shown, so every teacher records the same parent-facing structure.
// Wording follows teacherGrade.js conventions: vetting is the platform
// standard every teacher goes through — a teacher whose vetting is still
// incomplete is Provisional and is NEVER described as "verified", so the
// promise line below is phrased as the standard, not a personal claim.
export const INTRO_VIDEO_SCRIPT = {
  promise:
    'Every EduVistar teacher goes through vetting — identity, degree and CV checked by our admin team — and this video is part of that standard. It is how parents meet the real you before they book.',
  steps: [
    {
      title: 'Introduce yourself',
      detail: 'Your first name only (no surname), where you are from, and what you teach.',
      example: '"Hello, I\'m Adaeze from Lagos, and I teach Mathematics and Further Mathematics."',
    },
    {
      title: 'Show your experience',
      detail: 'Your years of experience, who you have worked with, your area(s) of expertise, and any relevant achievements.',
      example: '"I have taught for 8 years, prepared students for WAEC and JAMB, and my students consistently score A1 in Mathematics."',
    },
    {
      title: 'One unique thing about you',
      detail: 'Share one thing that makes your teaching different — your method, your story, or how you help students who are struggling.',
      example: '"I turn every topic into a real-life story first, so students understand before they memorise."',
    },
    {
      title: 'Close with an invitation',
      detail: 'Invite students and parents to book a trial lesson with you.',
      example: '"Book a trial lesson with me, and let\'s make a plan for your child\'s success."',
    },
  ],
};

// ── Profile photo confirmation ──────────────────────────────────────────────
// Before a chosen profile photo is uploaded, the teacher must confirm it is
// their best photo by ticking ALL three checks (pattern supplied by
// Emmanuel, copied from a competitor's photo editor). The confirmation is
// an ADDED step: the 800×800 / file-type validation still runs first, on
// the original file, exactly as before.
export const PHOTO_CONFIRM = {
  heading: 'Confirm that this is your best photo:',
  helper: "If you're unsure, re-upload a better photo.",
  checks: [
    'Do you look friendly and professional?',
    'Is your face visible and not cropped?',
    'Will this photo make clients hire you?',
  ],
};

export function emptyPhotoChecks() {
  return PHOTO_CONFIRM.checks.map(() => false);
}

// The Upload/Confirm button stays disabled until every check is ticked.
export function allPhotoChecksConfirmed(checks) {
  return (
    Array.isArray(checks) &&
    checks.length === PHOTO_CONFIRM.checks.length &&
    checks.every((c) => c === true)
  );
}

// How far the teacher may zoom the circular crop before the cropped result
// would fall below the 800×800 standard. Zooming crops a centred square of
// side min(w,h)/zoom, so the largest safe zoom keeps that side >= 800px.
export function photoZoomMax(width, height) {
  const minSide = Math.min(width || 0, height || 0);
  if (!minSide) return 1;
  return Math.max(1, Math.floor((minSide / PHOTO_STANDARD.minWidth) * 10) / 10);
}

// Apply the confirmed edit (centre square crop at `zoom`, rotation in
// 90° steps) and return the file to upload. The photo is ALWAYS
// re-encoded as a capped-size JPEG (21 Dec 2026 registrant feedback:
// "photo not uploading" — phone photos are routinely 4–12MB, and the
// fallback /api/upload sends base64 JSON through a Vercel function
// whose request-body ceiling is ~4.5MB, so the original file was
// refused before it ever reached our server). Capping the square at
// 1200px / quality 0.85 keeps a headshot crisp on every profile
// surface while landing well under 1MB. Re-encoding also converts
// HEIC/HEIF (decoded by Safari) to JPEG the server accepts.
// The result is re-checked against the photo standard by the caller
// before upload — the crop can never smuggle a sub-800px photo past
// the standard. Browser only (canvas).
export const PHOTO_UPLOAD_MAX_SIDE = 1200;
export function applyPhotoEdit(file, { zoom = 1, rotation = 0 } = {}) {
  const rot = ((rotation % 360) + 360) % 360;
  if (typeof document === 'undefined') {
    return Promise.resolve(file);
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const swap = rot === 90 || rot === 270;
        const W = swap ? img.naturalHeight : img.naturalWidth;
        const H = swap ? img.naturalWidth : img.naturalHeight;
        const cropSide = Math.max(1, Math.floor(Math.min(W, H) / Math.max(1, zoom)));
        const side = Math.min(cropSide, PHOTO_UPLOAD_MAX_SIDE);
        const canvas = document.createElement('canvas');
        canvas.width = side;
        canvas.height = side;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, side, side);
        const scale = (side * Math.max(1, zoom)) / Math.min(W, H);
        ctx.translate(side / 2, side / 2);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.drawImage(
          img,
          (-img.naturalWidth * scale) / 2,
          (-img.naturalHeight * scale) / 2,
          img.naturalWidth * scale,
          img.naturalHeight * scale
        );
        URL.revokeObjectURL(url);
        canvas.toBlob((blob) => {
          if (!blob) { reject(new Error('Could not prepare the edited photo.')); return; }
          const name = (file.name || 'profile-photo').replace(/\.[^.]+$/, '') + '.jpg';
          resolve(new File([blob], name, { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.85);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read the selected photo.')); };
    img.src = url;
  });
}

export function checkVideoDuration(seconds) {
  if (!Number.isFinite(seconds)) return { ok: false, message: 'This phone/browser could not read that video file (common with some MOV recordings). Please convert it to MP4, or record again in MP4, and upload that — about 1 minute long.' };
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
// Some phone recordings (WebM, some MOV) report duration=Infinity
// until seeked — seek far ahead and read the real duration from the
// timeupdate, instead of rejecting a good 1-minute video.
export function probeVideoDuration(file) {
  return new Promise((resolve) => {
    try {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      v.preload = 'metadata';
      let done = false;
      const finish = (d) => { if (!done) { done = true; URL.revokeObjectURL(url); resolve(d); } };
      v.onloadedmetadata = () => {
        if (Number.isFinite(v.duration)) { finish(v.duration); return; }
        v.ontimeupdate = () => { if (Number.isFinite(v.duration)) finish(v.duration); };
        try { v.currentTime = Number.MAX_SAFE_INTEGER; } catch { finish(NaN); }
        setTimeout(() => finish(Number.isFinite(v.duration) ? v.duration : NaN), 4000);
      };
      v.onerror = () => finish(NaN);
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
