// ── Share card composition (share kit) ────────────────────────────────────
// Pure composition logic for the teacher's "Your public page" card and the
// downloadable 1080×1080 PNG share card. Everything printed on either card
// comes from the teacher's REAL record — name, subjects, location, the
// public grade from getTeacherGrade(), and the canonical profile URL.
// NEVER ratings, review counts, student counts or prices: the platform's
// review history is real or absent, and an invented number on a teacher's
// own marketing card would be a fabricated claim with their name on it.

import { getTeacherGrade } from './teacherGrade.js';
import { getInitials, isRealTeacherAvatar } from './avatar.js';
import { teacherProfileUrl, teacherReferralUrl, normalizeUsername } from './teacherUsername.js';

// A photo can be drawn onto the canvas only when it is a real hosted image
// (http/https). data:/blob: values and generated monograms are not photos.
export function realPhotoSrc(teacher) {
  const t = teacher || {};
  const candidate = [t.avatar, t.photoURL, t.photo].find(
    v => typeof v === 'string' && /^https?:\/\//i.test(v.trim()) && isRealTeacherAvatar(v)
  );
  return candidate ? candidate.trim() : null;
}

export function buildShareCardModel(teacher) {
  const t = teacher || {};
  const name = String(t.name || '').trim();
  const subjects = (Array.isArray(t.subjects) ? t.subjects : [])
    .map(s => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 3);
  const { label: gradeLabel, colour: gradeColour } = getTeacherGrade(t);
  const photoSrc = realPhotoSrc(t);
  return {
    name,
    firstName: name.split(/\s+/).filter(Boolean)[0] || 'Tutor',
    initials: getInitials(name || 'Tutor'),
    subjects,
    subjectsText: subjects.join(' · '),
    location: String(t.location || '').trim(),
    gradeLabel,
    gradeColour,
    username: normalizeUsername(t.username || ''),
    url: teacherProfileUrl(t.username || ''),
    referralUrl: teacherReferralUrl(t.username || ''),
    photoSrc,
    hasRealPhoto: Boolean(photoSrc),
  };
}

// The prefilled share message for WhatsApp / X. Real data only: first
// name, first subject, the canonical link.
export function buildShareMessage(teacher) {
  const m = buildShareCardModel(teacher);
  const subject = m.subjects[0];
  const intro = subject
    ? `Hi, I'm ${m.firstName}, a ${subject} tutor on EduVista Africa.`
    : `Hi, I'm ${m.firstName}, a tutor on EduVista Africa.`;
  return `${intro} See my profile and book a lesson with me: ${m.url}`;
}

// Parent-facing referral share (Modesayo feedback, 28 Dec 2026): what a
// parent sends onwards from a tutor's public profile is the EduVistar
// referral link (?ref=<username>) — never the tutor's own social
// profiles, so contact stays on the platform.
export function buildProfileReferralMessage(teacher) {
  const m = buildShareCardModel(teacher);
  const who = m.name || 'this tutor';
  return `Take a look at ${who} on EduVistar — you can see their profile and book lessons here: ${m.referralUrl}`;
}

export function profileReferralWhatsappUrl(teacher) {
  return `https://wa.me/?text=${encodeURIComponent(buildProfileReferralMessage(teacher))}`;
}

export function whatsappShareUrl(teacher) {
  return `https://wa.me/?text=${encodeURIComponent(buildShareMessage(teacher))}`;
}

export function facebookShareUrl(teacher) {
  const m = buildShareCardModel(teacher);
  return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(m.url)}`;
}

export function xShareUrl(teacher) {
  const m = buildShareCardModel(teacher);
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(buildShareMessage(teacher))}&url=${encodeURIComponent(m.url)}`;
}

// ── Canvas rendering of the downloadable card ─────────────────────────────
// Drawn manually (no rasterizer in the dependency tree): brand panel,
// cover-cropped photo or initials monogram, name, subjects, location,
// grade pill and the canonical URL. Kept in this module so the drawing
// code and the composition model can never drift apart.

const CARD_BRAND = {
  moss: '#1C2B22',
  mossLight: '#263A2E',
  clay: '#C85A32',
  claySoft: '#E39A72',
  cream: '#FBF8F3',
};
const GRADE_PILL = {
  gold: { bg: '#C9A227', fg: '#1C2B22' },
  emerald: { bg: '#12805C', fg: '#FFFFFF' },
  neutral: { bg: '#5A6B60', fg: '#FFFFFF' },
};

function fitLine(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else { lines.push(line); line = word; }
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    lines[maxLines - 1] = fitLine(ctx, lines[maxLines - 1], maxWidth);
  }
  return lines;
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCoverPhoto(ctx, img, cx, cy, r) {
  const scale = Math.max((r * 2) / img.width, (r * 2) / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
}

// Draws the 1080×1080 share card. `photo` is an HTMLImageElement or null
// (null → initials monogram, the honest fallback when the teacher has no
// real photo).
export function drawShareCard(ctx, model, photo) {
  const W = 1080;
  ctx.fillStyle = CARD_BRAND.moss;
  ctx.fillRect(0, 0, W, W);
  ctx.strokeStyle = CARD_BRAND.clay;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, W - 56, W - 56);
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Brand line
  ctx.fillStyle = CARD_BRAND.cream;
  ctx.font = "700 34px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  try { ctx.letterSpacing = '10px'; } catch { /* older canvas: no letterspacing */ }
  ctx.fillText('EDUVISTA AFRICA', W / 2, 104);
  try { ctx.letterSpacing = '0px'; } catch { /* noop */ }
  ctx.fillStyle = CARD_BRAND.clay;
  ctx.fillRect(W / 2 - 60, 128, 120, 5);

  // Photo or monogram
  const cx = W / 2;
  const cy = 336;
  const r = 168;
  if (photo) {
    drawCoverPhoto(ctx, photo, cx, cy, r);
  } else {
    ctx.fillStyle = CARD_BRAND.mossLight;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = CARD_BRAND.cream;
    ctx.font = "700 128px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx.textBaseline = 'middle';
    ctx.fillText(model.initials, cx, cy + 6);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.strokeStyle = CARD_BRAND.clay;
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
  ctx.stroke();

  // Name (up to two lines)
  let cursor = 596;
  ctx.fillStyle = CARD_BRAND.cream;
  ctx.font = "800 64px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const nameLines = wrapLines(ctx, model.name, 920, 2);
  for (const line of nameLines) {
    ctx.fillText(line, cx, cursor);
    cursor += 74;
  }

  // Subjects
  if (model.subjectsText) {
    ctx.fillStyle = CARD_BRAND.claySoft;
    ctx.font = "600 38px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx.fillText(fitLine(ctx, model.subjectsText, 920), cx, cursor + 6);
    cursor += 52;
  }

  // Location
  if (model.location) {
    ctx.fillStyle = 'rgba(251,248,243,0.72)';
    ctx.font = "500 32px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx.fillText(fitLine(ctx, model.location, 920), cx, cursor + 4);
    cursor += 48;
  }

  // Grade pill
  const pill = GRADE_PILL[model.gradeColour] || GRADE_PILL.neutral;
  ctx.font = "700 33px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const pillText = model.gradeLabel;
  const pillW = Math.min(ctx.measureText(pillText).width + 64, 940);
  const pillY = cursor + 14;
  ctx.fillStyle = pill.bg;
  roundRectPath(ctx, cx - pillW / 2, pillY, pillW, 62, 31);
  ctx.fill();
  ctx.fillStyle = pill.fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, cx, pillY + 33);
  ctx.textBaseline = 'alphabetic';

  // Booking line + URL pill (fixed bottom block)
  ctx.fillStyle = 'rgba(251,248,243,0.78)';
  ctx.font = "500 31px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  ctx.fillText('Book 1-on-1 lessons with me', cx, 946);
  const displayUrl = model.url.replace(/^https?:\/\//, '');
  ctx.font = "700 41px ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
  const urlW = Math.min(ctx.measureText(displayUrl).width + 72, 980);
  ctx.fillStyle = CARD_BRAND.cream;
  roundRectPath(ctx, cx - urlW / 2, 968, urlW, 74, 20);
  ctx.fill();
  ctx.fillStyle = CARD_BRAND.moss;
  ctx.textBaseline = 'middle';
  ctx.fillText(displayUrl, cx, 1006);
  ctx.textBaseline = 'alphabetic';
}

