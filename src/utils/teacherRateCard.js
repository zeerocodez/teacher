// ── Teacher rate card composition ─────────────────────────────────────────
// Pure composition logic + canvas renderer for the teacher's downloadable
// 1080×1920 portrait RATE CARD (WhatsApp Status / Instagram Stories), the
// sibling of the square share card in shareCard.js. Everything printed on
// the card comes from the teacher's REAL record:
//
//  - the rate is the record's stored `rate`, which every write path keeps
//    in MINOR units (kobo): the dashboard divides by 100 to display and
//    multiplies by 100 to save (TeacherDashboard), the admin editor writes
//    ₦ × 100 into both `rate` and `hourlyRate`, onboarding collects ₦ and
//    its builder converts to minor units, and bookings are priced from
//    `rate` as minor units (server/lib/security.js getTeacherRateMinor).
//    The card therefore prints rate / 100, formatted as ₦.
//  - the grade badge follows getTeacherGrade() semantics: Grade A/B carry
//    the grade wording; a teacher with no grade (application incomplete)
//    NEVER does.
//  - every "why parents choose" point is emitted ONLY when its signal is
//    actually true on the record (see buildWhyPoints). Nothing is invented:
//    no ratings, no review counts, no student counts, no free-trial or
//    discount claims — the platform sells escrow-protected booking, and
//    that (plus the Communication Book progress reports every teacher can
//    send) is the platform point on the card.

import { getTeacherGrade, hasAcademyCertification } from './teacherGrade.js';
import { isRegistrationComplete } from './teacherApplication.js';
import { getInitials } from './avatar.js';
import { realPhotoSrc } from './shareCard.js';
import { teacherProfileUrl, normalizeUsername } from './teacherUsername.js';
import { decodeBioEntities } from './bioText.js';

export const RATE_CARD_WIDTH = 1080;
export const RATE_CARD_HEIGHT = 1920;

// ── Lesson modes / city ───────────────────────────────────────────────────
// Mirrors the server's public-record default (buildPublicTeacherRecord):
// no explicit modes on the record means online lessons.
export function lessonModesOf(teacher) {
  const t = teacher || {};
  const modes = (Array.isArray(t.lessonModes) ? t.lessonModes : [])
    .map(m => String(m || '').trim().toLowerCase())
    .filter(m => m === 'online' || m === 'home');
  return modes.length > 0 ? modes : ['online'];
}

function cityOf(t) {
  if (Array.isArray(t.cities)) {
    const first = String(t.cities[0] || '').trim();
    if (first && first.toLowerCase() !== 'online') return first;
  }
  return String(t.location || '').split(',')[0].trim();
}

// ── Trust Shield ──────────────────────────────────────────────────────────
// The teacher's own dashboard payload is the RAW record — it carries no
// trustShield. The shield exists only on the public payload, where the
// server DERIVES it in buildPublicTeacherRecord (server/server.js). Under
// the 5 Dec 2026 model the derivation is registration completeness (the
// completed application IS the verification — no document checks exist
// to report) plus lesson modes for the home flag. The card derives it
// from the same facts with the same formulas, so the card can never
// claim more than the teacher's public profile already shows. A record
// that does carry a trustShield (public/slim payloads) is used as-is.
export function deriveTrustShield(teacher) {
  const t = teacher || {};
  const modes = lessonModesOf(t);
  const complete = isRegistrationComplete(t);
  return {
    identityVerified: complete,
    credentialsVerified: complete,
    homeLessonCleared: complete && modes.includes('home'),
    interviewPassed: complete,
  };
}

export function trustShieldOf(teacher) {
  const t = teacher || {};
  if (t.trustShield && typeof t.trustShield === 'object') {
    return {
      identityVerified: t.trustShield.identityVerified === true,
      credentialsVerified: t.trustShield.credentialsVerified === true,
      homeLessonCleared: t.trustShield.homeLessonCleared === true,
      interviewPassed: t.trustShield.interviewPassed === true,
    };
  }
  return deriveTrustShield(t);
}

// ── Rate ──────────────────────────────────────────────────────────────────
// `rate` is the canonical field (bookings price from it); `hourlyRate` is
// the admin editor's mirror of the same minor-unit value. Returns the
// whole-naira hourly rate, or null when the record has no usable rate.
export function rateNairaOf(teacher) {
  const t = teacher || {};
  const minor = Number(t.rate ?? t.hourlyRate);
  if (!Number.isFinite(minor) || minor <= 0) return null;
  return Math.round(minor / 100);
}

export function formatRateText(rateNaira) {
  if (!Number.isFinite(rateNaira) || rateNaira <= 0) return '';
  return `₦${rateNaira.toLocaleString('en-US')}`;
}

// ── "Why parents choose" points ───────────────────────────────────────────
// Emitted ONLY from signals true on the record, in this priority order,
// capped at 4. The final platform point is true for every teacher:
// the structured Lesson Report (Communication Book) is a platform
// feature, not a claim about the individual teacher. (7 Dec 2026,
// report-claim sweep: the point's wording describes the capability —
// reports live in the parent's dashboard, readable before sign-off —
// without promising one after every lesson: the report is written by
// the teacher and never gates escrow.)
const EXAM_ORDER = ['WAEC', 'NECO', 'JAMB', 'BECE', 'NABTEB', 'Common Entrance', 'IGCSE', 'Checkpoint', 'IB', 'SAT', 'IELTS', 'TOEFL'];

export function examSpecialisms(curricula, examBodies) {
  const text = [...(Array.isArray(curricula) ? curricula : []), ...(Array.isArray(examBodies) ? examBodies : [])]
    .join(' | ').toLowerCase();
  return EXAM_ORDER.filter(exam => text.includes(exam.toLowerCase()));
}

function joinExams(exams) {
  if (exams.length <= 2) return exams.join(' & ');
  return `${exams.slice(0, -1).join(', ')} & ${exams[exams.length - 1]}`;
}

export const PLATFORM_WHY_POINT = 'Lesson reports in your dashboard';

// Unique strengths (27 Dec 2026, Emmanuel): the panel answers "what
// makes THIS tutor unique", built only from their own record — exam
// specialisms, experience, qualification, levels, subjects, languages,
// home-lesson reach, real completed lessons. The generic vetting
// points (same on every profile) are gone; vetting is a small badge.
export function buildWhyPoints(teacher) {
  const t = teacher || {};
  const shield = trustShieldOf(t);
  const points = [];
  const exams = examSpecialisms(t.curricula, t.examBodies);
  if (exams.length > 0) points.push(`${joinExams(exams)} exam-prep specialist`);
  const years = Number(t.yearsExperience);
  if (Number.isFinite(years) && years >= 1) {
    points.push(`${Math.floor(years)} year${years >= 2 ? 's' : ''} of teaching experience`);
  }
  const qualification = String(t.qualification || '').trim();
  const institution = String(t.qualificationInstitution || '').trim();
  if (qualification) points.push(institution ? `${qualification} — ${institution}` : qualification);
  const levels = (Array.isArray(t.gradeLevels) ? t.gradeLevels : [])
    .map(s => String(s || '').trim()).filter(Boolean).slice(0, 3);
  if (levels.length > 0) points.push(`Teaches ${joinExams(levels)}`);
  const subjects = (Array.isArray(t.subjects) ? t.subjects : [])
    .map(s => String(s || '').trim()).filter(Boolean).slice(0, 2);
  if (subjects.length > 0 && exams.length === 0) points.push(`Specialises in ${joinExams(subjects)}`);
  const languages = (Array.isArray(t.languages) ? t.languages : [])
    .map(s => String(s || '').trim()).filter(Boolean);
  if (languages.length > 1) points.push(`Teaches in ${joinExams(languages.slice(0, 3))}`);
  if (shield.homeLessonCleared) {
    const area = String((Array.isArray(t.neighborhoods) ? t.neighborhoods[0] : '') || cityOf(t) || '').trim();
    points.push(area ? `Home lessons in ${area}` : 'Offers home lessons');
  }
  const completed = Number(t.completedSessionsCount);
  if (Number.isFinite(completed) && completed > 0) {
    points.push(`${completed} lesson${completed === 1 ? '' : 's'} completed on EduVistar`);
  }
  if (hasAcademyCertification(t)) points.push('EduVistar Academy Certified');
  return [...new Set(points)].slice(0, 4);
}

// ── Hook line ─────────────────────────────────────────────────────────────
// The first sentence of the teacher's own bio (entity-decoded, capped).
// Fallback is a plain factual line built from their first subject — never
// invented praise.
const HOOK_MAX_CHARS = 118;

export function buildHookLine(teacher) {
  const t = teacher || {};
  const bio = decodeBioEntities(String(t.bio || '')).replace(/\s+/g, ' ').trim();
  if (bio) {
    const sentence = (bio.match(/^[^.!?]+[.!?]/) || [bio])[0].trim();
    if (sentence.length <= HOOK_MAX_CHARS) return sentence;
    const cut = sentence.slice(0, HOOK_MAX_CHARS - 1);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }
  const firstName = String(t.name || '').trim().split(/\s+/).filter(Boolean)[0] || 'me';
  const subject = (Array.isArray(t.subjects) ? t.subjects : []).map(s => String(s || '').trim()).filter(Boolean)[0];
  return subject
    ? `Book a 1-on-1 ${subject} lesson with ${firstName} on EduVistar.`
    : `Book a 1-on-1 lesson with ${firstName} on EduVistar.`;
}

// ── Grade badge ───────────────────────────────────────────────────────────
// Wording mirrors the approved card design and getTeacherGrade labels.
// A teacher with no grade (application incomplete) gets NO grade wording
// anywhere — the pill simply names the platform.
function badgeFor(grade) {
  if (grade === 'Grade A') return { text: '✓ ACADEMY CERTIFIED · GRADE A', kind: 'gold' };
  if (grade === 'Grade B') return { text: '✓ VERIFIED TEACHER · GRADE B', kind: 'emerald' };
  return { text: 'EDUVISTAR TUTOR', kind: 'neutral' };
}

// ── The card model ────────────────────────────────────────────────────────
export function buildRateCardModel(teacher) {
  const t = teacher || {};
  const name = String(t.name || '').trim();
  const firstName = name.split(/\s+/).filter(Boolean)[0] || 'Tutor';
  const subjects = (Array.isArray(t.subjects) ? t.subjects : [])
    .map(s => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 3);
  const username = normalizeUsername(t.username || '');
  const rateNaira = rateNairaOf(t);
  const { grade, colour: gradeColour } = getTeacherGrade(t);
  const badge = badgeFor(grade);
  const modes = lessonModesOf(t);
  const city = cityOf(t);
  const modesText = modes.includes('home') && modes.includes('online')
    ? 'ONLINE & HOME LESSONS'
    : modes.includes('home') ? 'HOME LESSONS' : 'ONLINE LESSONS';
  const photoSrc = realPhotoSrc(t);

  const missing = [];
  if (!username) missing.push('username');
  if (rateNaira === null) missing.push('rate');

  return {
    ready: missing.length === 0,
    missing,
    name,
    firstName,
    initials: getInitials(name || 'Tutor'),
    subjects,
    username,
    url: teacherProfileUrl(t.username || ''),
    displayUrl: username ? `eduvistar.com/teacher/${username}` : '',
    city,
    modes,
    metaLine: [city ? city.toUpperCase() : '', modesText].filter(Boolean).join(' · '),
    hook: buildHookLine(t),
    grade,
    gradeColour,
    badgeText: badge.text,
    badgeKind: badge.kind,
    rateNaira,
    rateText: formatRateText(rateNaira),
    whyTitle: `WHAT MAKES ${firstName.toUpperCase()} UNIQUE`,
    whyPoints: buildWhyPoints(t),
    vetted: trustShieldOf(t).identityVerified,
    sessionLine: '1-hour sessions',
    escrowLine: 'payment held in escrow until your lesson is done',
    photoSrc,
    hasRealPhoto: Boolean(photoSrc),
  };
}

// The prefilled WhatsApp share message for the rate card: real data only —
// first name, first subject, the teacher's own stored rate, canonical link.
export function buildRateCardMessage(teacher) {
  const m = buildRateCardModel(teacher);
  const subject = m.subjects[0];
  const intro = subject
    ? `Hi, I'm ${m.firstName}, a ${subject} tutor on EduVista Africa.`
    : `Hi, I'm ${m.firstName}, a tutor on EduVista Africa.`;
  const rateBit = m.rateText ? ` My rate is ${m.rateText} per hour.` : '';
  return `${intro}${rateBit} See my profile and book a lesson with me: ${m.url}`;
}

export function rateCardWhatsappShareUrl(teacher) {
  return `https://wa.me/?text=${encodeURIComponent(buildRateCardMessage(teacher))}`;
}

// ── Canvas rendering of the downloadable portrait card ────────────────────
// Drawn manually (no rasterizer in the dependency tree), following the
// share card's renderer structure: photo hero with an emerald gradient
// overlay (or an elegant monogram hero when the teacher has no real
// photo), name + grade pill on the hero, then hook, subject chips, meta
// line, the why-parents-choose panel, the gold rate panel, and the
// booking CTA band fixed to the bottom.

const RC = {
  emeraldDeep: '#064E3B',
  emerald: '#065F46',
  emeraldBright: '#059669',
  mint: '#A7F3D0',
  mintSoft: '#ECFDF5',
  mintBorder: '#D1FAE5',
  ink: '#0F2E27',
  body: '#1D3A32',
  muted: '#5B7268',
  goldPanel: '#FFFBEB',
  goldBorder: '#F59E0B',
  goldLabel: '#92400E',
  white: '#FFFFFF',
};
const BADGE_FILL = {
  gold: { bg: '#C9A227', fg: '#231A02' },
  emerald: { bg: 'rgba(6,95,70,0.94)', fg: '#ECFDF5', stroke: 'rgba(167,243,208,0.7)' },
  neutral: { bg: 'rgba(17,24,39,0.88)', fg: '#E5E7EB' },
};
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

function setTracking(ctx, px) {
  try { ctx.letterSpacing = `${px}px`; } catch { /* older canvas: no letterSpacing */ }
}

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

function drawCoverRect(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  // Slight upward bias so faces sit well in the hero (portraits are
  // usually framed head-at-top).
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) * 0.22, dw, dh);
  ctx.restore();
}

// Draws the 1080×1920 rate card. `photo` is an HTMLImageElement or null
// (null → monogram hero, the honest fallback when the teacher has no real
// photo or the photo could not be drawn).
export function drawRateCard(ctx, model, photo) {
  const W = RATE_CARD_WIDTH;
  const H = RATE_CARD_HEIGHT;
  const MARGIN = 64;
  const CONTENT_W = W - MARGIN * 2;
  const HERO_H = 700;
  const FOOTER_H = 168;
  const FOOTER_Y = H - FOOTER_H;

  ctx.fillStyle = RC.white;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  // ── Hero ──
  if (photo) {
    drawCoverRect(ctx, photo, 0, 0, W, HERO_H);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, HERO_H);
    grad.addColorStop(0, RC.emeraldBright);
    grad.addColorStop(0.55, RC.emerald);
    grad.addColorStop(1, '#04382A');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, HERO_H);
    // Monogram medallion
    const cx = W / 2;
    const cy = 300;
    const r = 148;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(167,243,208,0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = RC.white;
    ctx.font = `800 118px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(model.initials, cx, cy + 6);
    ctx.textBaseline = 'alphabetic';
  }
  // Legibility gradient over the hero (both photo and monogram variants)
  const shade = ctx.createLinearGradient(0, 0, 0, HERO_H);
  shade.addColorStop(0, 'rgba(3,32,24,0.44)');
  shade.addColorStop(0.34, 'rgba(3,32,24,0)');
  shade.addColorStop(0.58, 'rgba(3,32,24,0.10)');
  shade.addColorStop(1, 'rgba(3,32,24,0.88)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, HERO_H);

  // Brand line, top-left
  ctx.textAlign = 'left';
  ctx.fillStyle = RC.white;
  ctx.font = `800 50px ${FONT}`;
  ctx.fillText('EduVistar', MARGIN, 76);
  const brandW = ctx.measureText('EduVistar').width;
  ctx.fillStyle = RC.mint;
  ctx.font = `700 25px ${FONT}`;
  setTracking(ctx, 5);
  ctx.fillText('RATE CARD', MARGIN + brandW + 26, 76);
  setTracking(ctx, 0);

  // Name + grade pill at the hero's foot
  const pillH = 58;
  const pillY = HERO_H - 42 - pillH;
  ctx.fillStyle = RC.white;
  ctx.font = `800 72px ${FONT}`;
  const nameLines = wrapLines(ctx, model.name || 'EduVistar Tutor', CONTENT_W, 2);
  const nameBottom = pillY - 22;
  nameLines.forEach((line, i) => {
    ctx.fillText(line, MARGIN, nameBottom - (nameLines.length - 1 - i) * 84);
  });
  const badge = BADGE_FILL[model.badgeKind] || BADGE_FILL.neutral;
  ctx.font = `700 28px ${FONT}`;
  const badgeW = Math.min(ctx.measureText(model.badgeText).width + 54, CONTENT_W);
  ctx.fillStyle = badge.bg;
  roundRectPath(ctx, MARGIN, pillY, badgeW, pillH, pillH / 2);
  ctx.fill();
  if (badge.stroke) {
    ctx.strokeStyle = badge.stroke;
    ctx.lineWidth = 2;
    roundRectPath(ctx, MARGIN, pillY, badgeW, pillH, pillH / 2);
    ctx.stroke();
  }
  ctx.fillStyle = badge.fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(fitLine(ctx, model.badgeText, badgeW - 40), MARGIN + 27, pillY + pillH / 2 + 1);
  ctx.textBaseline = 'alphabetic';

  // ── Body ──
  let cursor = HERO_H + 48;

  // Hook
  ctx.fillStyle = RC.body;
  ctx.font = `600 38px ${FONT}`;
  const hookLines = wrapLines(ctx, model.hook, CONTENT_W, 2);
  for (const line of hookLines) {
    ctx.fillText(line, MARGIN, cursor);
    cursor += 50;
  }
  cursor += 12;

  // Subject chips (flow layout, wraps to a second row if needed)
  if (model.subjects.length > 0) {
    ctx.font = `600 30px ${FONT}`;
    let chipX = MARGIN;
    let chipY = cursor;
    for (const subject of model.subjects) {
      const w = ctx.measureText(subject).width + 52;
      if (chipX > MARGIN && chipX + w > MARGIN + CONTENT_W) {
        chipX = MARGIN;
        chipY += 54 + 12;
      }
      ctx.fillStyle = RC.mintSoft;
      roundRectPath(ctx, chipX, chipY, w, 54, 27);
      ctx.fill();
      ctx.strokeStyle = RC.mintBorder;
      ctx.lineWidth = 2;
      roundRectPath(ctx, chipX, chipY, w, 54, 27);
      ctx.stroke();
      ctx.fillStyle = RC.emerald;
      ctx.textBaseline = 'middle';
      ctx.fillText(subject, chipX + 26, chipY + 29);
      ctx.textBaseline = 'alphabetic';
      chipX += w + 14;
    }
    cursor = chipY + 54 + 22;
  }

  // Meta line
  if (model.metaLine) {
    ctx.fillStyle = RC.muted;
    ctx.font = `700 27px ${FONT}`;
    setTracking(ctx, 3);
    ctx.fillText(fitLine(ctx, model.metaLine, CONTENT_W), MARGIN, cursor);
    setTracking(ctx, 0);
    cursor += 48;
  }

  // Why-parents-choose panel
  if (model.whyPoints.length > 0) {
    const pad = 32;
    const titleH = 32;
    const pointH = 44;
    const pointGap = 10;
    const panelH = pad * 2 + titleH + 12 + model.whyPoints.length * pointH + (model.whyPoints.length - 1) * pointGap;
    ctx.fillStyle = RC.mintSoft;
    roundRectPath(ctx, MARGIN, cursor, CONTENT_W, panelH, 28);
    ctx.fill();
    ctx.strokeStyle = RC.mintBorder;
    ctx.lineWidth = 2;
    roundRectPath(ctx, MARGIN, cursor, CONTENT_W, panelH, 28);
    ctx.stroke();
    ctx.fillStyle = '#047857';
    ctx.font = `800 26px ${FONT}`;
    setTracking(ctx, 4);
    ctx.fillText(fitLine(ctx, model.whyTitle, CONTENT_W - pad * 2), MARGIN + pad, cursor + pad + 24);
    setTracking(ctx, 0);
    let pointY = cursor + pad + titleH + 12;
    for (const point of model.whyPoints) {
      ctx.fillStyle = RC.emeraldBright;
      ctx.font = `800 32px ${FONT}`;
      ctx.fillText('✓', MARGIN + pad, pointY + 30);
      ctx.fillStyle = RC.body;
      ctx.font = `500 33px ${FONT}`;
      ctx.fillText(fitLine(ctx, point, CONTENT_W - pad * 2 - 46), MARGIN + pad + 46, pointY + 30);
      pointY += pointH + pointGap;
    }
    cursor += panelH + 26;
  }

  // Gold rate panel
  {
    ctx.font = `400 29px ${FONT}`;
    const subLines = wrapLines(ctx, `${model.sessionLine} · ${model.escrowLine}`, CONTENT_W - 72, 2);
    const panelH = 186 + (subLines.length - 1) * 38 + 34;
    ctx.fillStyle = RC.goldPanel;
    roundRectPath(ctx, MARGIN, cursor, CONTENT_W, panelH, 28);
    ctx.fill();
    ctx.strokeStyle = RC.goldBorder;
    ctx.lineWidth = 3;
    roundRectPath(ctx, MARGIN, cursor, CONTENT_W, panelH, 28);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = RC.goldLabel;
    ctx.font = `800 26px ${FONT}`;
    setTracking(ctx, 6);
    ctx.fillText('MY RATE', W / 2, cursor + 52);
    setTracking(ctx, 0);
    // Rate line: big price + "per hour", centred as one unit
    ctx.font = `800 88px ${FONT}`;
    const priceW = ctx.measureText(model.rateText).width;
    ctx.font = `600 36px ${FONT}`;
    const perW = ctx.measureText(' per hour').width;
    const startX = W / 2 - (priceW + perW) / 2;
    ctx.textAlign = 'left';
    ctx.fillStyle = RC.ink;
    ctx.font = `800 88px ${FONT}`;
    ctx.fillText(model.rateText, startX, cursor + 140);
    ctx.fillStyle = RC.muted;
    ctx.font = `600 36px ${FONT}`;
    ctx.fillText(' per hour', startX + priceW, cursor + 140);
    ctx.textAlign = 'center';
    ctx.fillStyle = RC.muted;
    ctx.font = `400 29px ${FONT}`;
    let subY = cursor + 186;
    for (const line of subLines) {
      ctx.fillText(line, W / 2, subY);
      subY += 38;
    }
    ctx.textAlign = 'left';
    // (cursor ends here — the footer band is fixed to the card's foot.)
  }

  // ── Footer CTA band (fixed) ──
  ctx.fillStyle = RC.emeraldDeep;
  ctx.fillRect(0, FOOTER_Y, W, FOOTER_H);
  ctx.textAlign = 'center';
  ctx.fillStyle = RC.mint;
  ctx.font = `800 26px ${FONT}`;
  setTracking(ctx, 6);
  ctx.fillText('BOOK ME ON EDUVISTAR', W / 2, FOOTER_Y + 60);
  setTracking(ctx, 0);
  ctx.fillStyle = RC.white;
  ctx.font = `800 42px ${FONT}`;
  ctx.fillText(fitLine(ctx, model.displayUrl, CONTENT_W), W / 2, FOOTER_Y + 122);
  ctx.textAlign = 'left';
}
