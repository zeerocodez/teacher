// Social / professional profiles: at least ONE active profile is required,
// on ANY platform (Emmanuel, 15 Dec 2026: "let them choose any social media
// handle"). A full URL, a scheme-less domain, or a plain handle all count.
export const SOCIAL_NETWORKS = [
  { key: 'linkedin', label: 'LinkedIn', hosts: ['linkedin.com'] },
  { key: 'instagram', label: 'Instagram', hosts: ['instagram.com'] },
  { key: 'x', label: 'X (Twitter)', hosts: ['x.com', 'twitter.com'] },
  { key: 'facebook', label: 'Facebook', hosts: ['facebook.com', 'fb.com'] },
  { key: 'tiktok', label: 'TikTok', hosts: ['tiktok.com'] },
  { key: 'youtube', label: 'YouTube', hosts: ['youtube.com', 'youtu.be'] },
  { key: 'other', label: 'Other platform', hosts: [] },
];

// Canonicalise a user-typed social URL. Teachers routinely type
// "www.linkedin.com/in/name" or "linkedin.com/in/name" without the
// scheme; both mean the same profile as the full https:// URL, so the
// scheme is added rather than rejecting the input. The host and path
// are preserved exactly as typed — nothing is invented or stripped.
// A value that already carries ANY scheme is returned untouched so the
// validator below still rejects non-http(s) schemes exactly as before.
// Blank input normalises to ''.
// Stored links from the old entity-encoding era arrive as
// https:&#x2F;&#x2F;www.linkedin.com&#x2F;in&#x2F;name — decode
// numeric/named entities (repeatedly, for double-encoded values) so
// display and href are the real URL.
export function decodeSocialEntities(value) {
  if (typeof value !== 'string') return value;
  let out = value;
  for (let i = 0; i < 3; i++) {
    const next = out
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
    if (next === out) break;
    out = next;
  }
  return out;
}
export function normalizeSocialUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = decodeSocialEntities(url).trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  // Domain-like input (facebook.com/name, www.x.com/a, fb.com/a) is a link.
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(\/|$)/.test(trimmed)) return `https://${trimmed}`;
  // Anything else is a handle / free text ("@ada", "Snapchat: ada") — kept as typed.
  return trimmed;
}

// Normalise every present value in a { linkedin, instagram, … } map.
export function normalizeSocialLinks(links) {
  const out = {};
  for (const [key, value] of Object.entries(links || {})) {
    out[key] = typeof value === 'string' ? normalizeSocialUrl(value) : value;
  }
  return out;
}

export function validateSocialUrl(networkKey, url) {
  if (!url || typeof url !== 'string' || !url.trim()) return { valid: false, error: 'URL is empty.' };
  const trimmed = url.trim();
  if (trimmed.length < 2) return { valid: false, error: 'That handle is too short.' };
  if (/[<>]/.test(trimmed)) return { valid: false, error: 'That does not look like a handle or profile link.' };
  // Script-bearing / non-web schemes are never a social profile.
  if (/^(javascript|data|blob|vbscript|file|ftp):/i.test(trimmed)) {
    return { valid: false, error: 'Paste a profile link or handle, e.g. facebook.com/yourname or @yourname.' };
  }
  // If it carries a scheme it must be http(s) and parse.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    let parsed;
    try { parsed = new URL(trimmed); } catch { return { valid: false, error: 'That does not look like a valid web address.' }; }
    if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname.includes('.')) {
      return { valid: false, error: 'That does not look like a valid profile link.' };
    }
  }
  // Any platform, any handle: no host whitelist (15 Dec 2026).
  return { valid: true };
}

// Safe href for display: links link out; plain handles render as text (null).
export function socialLinkHref(value) {
  if (!value || typeof value !== 'string') return null;
  const normalized = normalizeSocialUrl(value);
  return /^https?:\/\//i.test(normalized) ? normalized : null;
}

// Normalise whatever the form/record holds into { linkedin, instagram, x, facebook, tiktok, youtube }
// and sync the legacy `linkedin` field for back-compat.
export function normaliseSocialLinks(record) {
  const links = {};
  const src = (record && typeof record.socialLinks === 'object' && record.socialLinks) || {};
  for (const [key, v] of Object.entries(src)) {
    if (typeof v === 'string' && v.trim()) links[key] = normalizeSocialUrl(v);
  }
  if (!links.linkedin && typeof record?.linkedin === 'string' && record.linkedin.trim()) {
    links.linkedin = normalizeSocialUrl(record.linkedin);
  }
  return links;
}

// The ONE public "View online presence" destination for a tutor
// profile (Modesayo, 28 Dec 2026): the first real http(s) profile
// link in network order. Plain handles have no page to lead to, so
// they yield null and the button is hidden rather than dead.
export function onlinePresenceUrl(record) {
  const links = normaliseSocialLinks(record);
  for (const { key } of SOCIAL_NETWORKS) {
    const href = socialLinkHref(links[key]);
    if (href) return href;
  }
  for (const value of Object.values(links)) {
    const href = socialLinkHref(value);
    if (href) return href;
  }
  return null;
}

export function hasAtLeastOneSocialLink(record) {
  return Object.keys(normaliseSocialLinks(record)).length > 0;
}

export function validateSocialLinks(links) {
  const entries = Object.entries(links || {}).filter(([, v]) => v && String(v).trim());
  if (entries.length === 0) return { valid: false, error: 'Add at least one social media handle or profile link — any platform counts.' };
  for (const [key, url] of entries) {
    const r = validateSocialUrl(key, url);
    if (!r.valid) return { valid: false, error: `${key}: ${r.error}` };
  }
  return { valid: true };
}
