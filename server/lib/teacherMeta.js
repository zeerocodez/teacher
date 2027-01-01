// ── Per-teacher SEO meta injection ──────────────────────────────────────────
// Teacher profile pages (/teacher/:username) are served by the SPA, whose
// single static index.html carries the HOMEPAGE title, description,
// canonical and OG tags for every route. Link previews and non-rendering
// crawlers therefore saw homepage metadata — and a homepage canonical —
// for every tutor. This helper builds factual per-teacher head metadata
// from the teacher's public record and rewrites ONLY the head tags of the
// served HTML. The inline JSON-LD block is never touched: its exact bytes
// are allow-listed by SHA-256 in the CSP (server/server.js), and the
// hardening test recomputes that hash from index.html.
//
// Facts only: name, subjects and city, composed by the shared
// src/utils/teacherSeo.js helper (the profile page itself uses the same
// helper for document.title, so the browser tab and the injected head
// can never drift apart again). The teacher's grade is NOT part of the
// title or description: a stored grade snapshot baked into a title
// overstated a teacher's current standing in live search results, so the
// grade lives only on the profile, computed from live data. No ratings,
// review counts or prices are ever injected — a default-looking rating
// on an unreviewed teacher would be a fabricated claim in search results.

import { getTeacherGrade } from '../../src/utils/teacherGrade.js';
import { buildTeacherSeoTitle, buildTeacherSeoDescription } from '../../src/utils/teacherSeo.js';

export const SITE_ORIGIN = 'https://eduvistar.com';
// Branded 1200x630 link-preview card (12 Dec 2026): true logo (black
// disc, sky-blue S-curve) on deep blue. New filename on purpose — the
// old og-image.jpg carried the retired green/terracotta recolour and
// preview caches key on URL, so reusing the name would keep serving it.
export const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/assets/og-card.jpg`;
export const DEFAULT_OG_IMAGE_ALT = 'EduVistar Africa — exceptional private tutors, live online';

export function escapeHtmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtmlAttr(value) {
  return escapeHtmlText(value).replace(/"/g, '&quot;');
}

// A teacher photo counts for og:image only when it is a real hosted URL —
// never a data:/blob: placeholder and never an Unsplash stock image.
export function isRealHostedPhoto(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (!/^https:\/\//i.test(v)) return false;
  if (/unsplash|ui-avatars|placeholder|placehold/i.test(v)) return false;
  return true;
}

export function buildTeacherMeta(teacher) {
  const t = teacher || {};
  const name = String(t.name || '').trim();
  const username = String(t.username || '').replace(/^@/, '').toLowerCase().trim();
  // Kept in the returned object for other consumers; no longer composed
  // into the title/description (see the header note).
  const { label: gradeLabel } = getTeacherGrade(t);

  const url = `${SITE_ORIGIN}/teacher/${username}`;
  const title = buildTeacherSeoTitle(t);
  const description = buildTeacherSeoDescription(t);

  const photo = [t.avatar, t.photoURL, t.photo].find(isRealHostedPhoto) || null;

  return {
    name, username, url, title, description, gradeLabel, type: 'profile',
    image: photo || DEFAULT_OG_IMAGE,
    imageAlt: photo ? `${name} — private tutor on EduVistar` : DEFAULT_OG_IMAGE_ALT
  };
}

// Replace the content of the first <title>…</title>.
function replaceTitle(html, title) {
  return html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtmlText(title)}</title>`);
}

// Replace (or drop) a single meta/link tag identified by its attribute
// needle, e.g. 'property="og:title"'. `makeTag` returns the replacement
// tag string, or null to remove the tag.
function replaceTag(html, needle, makeTag) {
  const re = new RegExp(`<[^>]*${needle}[^>]*>`);
  const m = html.match(re);
  if (!m) return html;
  const replacement = makeTag(m[0]);
  return replacement === null ? html.replace(re, '') : html.replace(re, replacement);
}

function setMetaContent(html, needle, content) {
  return replaceTag(html, needle, tag => {
    if (/content="[^"]*"/.test(tag)) {
      return tag.replace(/content="[^"]*"/, `content="${escapeHtmlAttr(content)}"`);
    }
    return tag.replace(/\/?>$/, ` content="${escapeHtmlAttr(content)}" />`);
  });
}

// Tutor directory (/tutors) preview meta — same card, directory copy.
export function buildDirectoryMeta() {
  return {
    url: `${SITE_ORIGIN}/tutors`,
    title: 'Find a Private Tutor | EduVistar',
    description: 'Browse private tutors for 1-on-1 live online lessons — home lessons where offered. Pay per lesson; the fee is released only after the lesson happens.',
    type: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT
  };
}

export function buildMentorsMeta() {
  return {
    url: `${SITE_ORIGIN}/mentors`,
    title: 'Mentors Connect — Youth Mentorship Ages 15-19 | EduVistar',
    description: 'Monthly one-on-one online mentorship for young people aged 15-19 with vetted EduVistar mentors across six tracks. Guardian consent and safeguarding built in.',
    type: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT
  };
}

// Phase A landing pages (1 Jan 2027): diaspora packs and the JAMB/WAEC
// 2027 exam cohort. Copy states only the offer on the page itself:
// prices, trial first, report after every lesson, no result promise.
export function buildDiasporaMeta() {
  return {
    url: `${SITE_ORIGIN}/diaspora`,
    title: 'Nigerian Tutor for Diaspora Families in the UK, US and Canada | EduVistar',
    description: 'Live online lessons with a curated Nigerian tutor for your child. Trial lesson first, then 4 lessons for $120 or 8 lessons for $220, with a WhatsApp report to you after every lesson.',
    type: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT
  };
}

export function buildExamCohortMeta() {
  return {
    url: `${SITE_ORIGIN}/exam-cohort`,
    title: 'JAMB and WAEC 2027 Cohort: WhatsApp Classes and CBT Practice | EduVistar',
    description: 'One season of JAMB and WAEC 2027 preparation: WhatsApp classes, timed CBT practice and past question drills for ₦20,000 for the season. No pass promise, just steady structure and feedback.',
    type: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT
  };
}

export function injectPageMeta(html, meta) {
  let out = String(html);
  out = replaceTitle(out, meta.title);
  out = setMetaContent(out, 'name="description"', meta.description);
  out = replaceTag(out, 'rel="canonical"', () =>
    `<link rel="canonical" href="${escapeHtmlAttr(meta.url)}" />`);
  out = setMetaContent(out, 'property="og:type"', meta.type || 'website');
  out = setMetaContent(out, 'property="og:url"', meta.url);
  out = setMetaContent(out, 'property="og:title"', meta.title);
  out = setMetaContent(out, 'property="og:description"', meta.description);
  out = setMetaContent(out, 'property="og:image"', meta.image);
  out = setMetaContent(out, 'property="og:image:secure_url"', meta.image);
  out = setMetaContent(out, 'property="og:image:alt"', meta.imageAlt || DEFAULT_OG_IMAGE_ALT);
  // The homepage og:image dimension tags describe the default card only;
  // a teacher photo has different dimensions, so drop them when the image
  // is the teacher's own photo rather than state wrong dimensions.
  if (meta.image !== DEFAULT_OG_IMAGE) {
    out = replaceTag(out, 'property="og:image:width"', () => null);
    out = replaceTag(out, 'property="og:image:height"', () => null);
    out = replaceTag(out, 'property="og:image:type"', () => null);
  }
  out = setMetaContent(out, 'name="twitter:url"', meta.url);
  out = setMetaContent(out, 'name="twitter:title"', meta.title);
  out = setMetaContent(out, 'name="twitter:description"', meta.description);
  out = setMetaContent(out, 'name="twitter:image"', meta.image);
  out = setMetaContent(out, 'name="twitter:image:alt"', meta.imageAlt || DEFAULT_OG_IMAGE_ALT);
  return out;
}

export function injectTeacherMeta(html, meta) {
  return injectPageMeta(html, meta);
}
