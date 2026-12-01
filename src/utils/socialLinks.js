// Social / professional profiles: at least ONE active profile is required.
// LinkedIn is one option — Instagram, X, Facebook, TikTok and YouTube count too.
export const SOCIAL_NETWORKS = [
  { key: 'linkedin', label: 'LinkedIn', hosts: ['linkedin.com'] },
  { key: 'instagram', label: 'Instagram', hosts: ['instagram.com'] },
  { key: 'x', label: 'X (Twitter)', hosts: ['x.com', 'twitter.com'] },
  { key: 'facebook', label: 'Facebook', hosts: ['facebook.com', 'fb.com'] },
  { key: 'tiktok', label: 'TikTok', hosts: ['tiktok.com'] },
  { key: 'youtube', label: 'YouTube', hosts: ['youtube.com', 'youtu.be'] },
];

// Canonicalise a user-typed social URL. Teachers routinely type
// "www.linkedin.com/in/name" or "linkedin.com/in/name" without the
// scheme; both mean the same profile as the full https:// URL, so the
// scheme is added rather than rejecting the input. The host and path
// are preserved exactly as typed — nothing is invented or stripped.
// A value that already carries ANY scheme is returned untouched so the
// validator below still rejects non-http(s) schemes exactly as before.
// Blank input normalises to ''.
export function normalizeSocialUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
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
  let parsed;
  try { parsed = new URL(normalizeSocialUrl(url)); } catch { return { valid: false, error: 'That does not look like a valid web address.' }; }
  if (!/^https?:$/.test(parsed.protocol)) return { valid: false, error: 'URL must start with http:// or https://' };
  const net = SOCIAL_NETWORKS.find(n => n.key === networkKey);
  if (net && !net.hosts.some(h => parsed.hostname === h || parsed.hostname.endsWith('.' + h))) {
    return { valid: false, error: `That link does not look like a ${net.label} profile.` };
  }
  return { valid: true };
}

// Normalise whatever the form/record holds into { linkedin, instagram, x, facebook, tiktok, youtube }
// and sync the legacy `linkedin` field for back-compat.
export function normaliseSocialLinks(record) {
  const links = {};
  const src = (record && typeof record.socialLinks === 'object' && record.socialLinks) || {};
  for (const n of SOCIAL_NETWORKS) {
    const v = src[n.key] || (n.key === 'linkedin' ? record?.linkedin : '') || '';
    if (typeof v === 'string' && v.trim()) links[n.key] = v.trim();
  }
  return links;
}

export function hasAtLeastOneSocialLink(record) {
  return Object.keys(normaliseSocialLinks(record)).length > 0;
}

export function validateSocialLinks(links) {
  const entries = Object.entries(links || {}).filter(([, v]) => v && String(v).trim());
  if (entries.length === 0) return { valid: false, error: 'Add at least one active social or professional profile (LinkedIn, Instagram, X, Facebook, TikTok or YouTube).' };
  for (const [key, url] of entries) {
    const r = validateSocialUrl(key, url);
    if (!r.valid) return { valid: false, error: `${key}: ${r.error}` };
  }
  return { valid: true };
}
