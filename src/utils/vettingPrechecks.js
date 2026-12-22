// ── EduVistar vetting pre-checks — computed for real, or not shown ──────────
// The admin vetting panel previously displayed a "Gemini bio Quality" score,
// an "ID Match Check" and a "Duplicate Acc." result read from record fields
// (geminiBioScore / idMatch / duplicateCheck) that NO code ever computed or
// wrote — a phantom automated vetting system.
//
// This module replaces it with checks that are genuinely computed, on the
// client, from data that exists: the application's own fields plus the
// account lists the admin dashboard already loads. Anything that cannot be
// computed honestly (e.g. whether a document's photo matches the applicant)
// is simply not part of the result — an admin still reviews documents by eye.

import { MIN_BIO_CHARS, bioLength } from './bioRule.js';
import { normalizeWhatsAppNumber } from './whatsappLink.js';

// A document counts as present only when it is a real hosted URL — the same
// rule the grade module uses (blob:/data: URLs are dead outside the
// uploader's browser and never count). This is THE shared presence rule:
// the pre-checks here, the grade module's hasUrl, and the admin vetting
// dossier all use it, so the three surfaces can never disagree about
// whether a document was uploaded.
export function hasRealDocUrl(v) {
  return typeof v === 'string' && v.trim().length > 0 && !v.startsWith('blob:') && !v.startsWith('data:');
}

const normText = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
// Same international normalisation as the wa.me hand-off links, so the
// same teacher stored once as 0803… and once as +234803… is still
// caught as a duplicate phone.
const normPhone = (v) => normalizeWhatsAppNumber(v);

export function computeVettingPrechecks(teacher, pool = []) {
  const t = teacher || {};

  // 1. Document presence, per the same fields the grade criteria inspect.
  const documents = {
    id: hasRealDocUrl(t.govIdUrl ?? t.govId),
    degree: hasRealDocUrl(t.degreeUrl ?? t.degree),
    cv: hasRealDocUrl(t.cvUrl),
  };
  documents.uploaded = [documents.id, documents.degree, documents.cv].filter(Boolean).length;
  documents.missing = [
    !documents.id && 'Government ID',
    !documents.degree && 'Degree / qualification',
    !documents.cv && 'CV',
  ].filter(Boolean);

  // 2. Bio against the shared About rule.
  const chars = bioLength(t.bio);
  const bio = { chars, minChars: MIN_BIO_CHARS, meetsMinimum: chars >= MIN_BIO_CHARS };

  // 3. Duplicate signals across the accounts the dashboard already loaded:
  //    same email, same phone/WhatsApp number, or same full name.
  const email = normText(t.email);
  const phone = normPhone(t.whatsapp || t.phone);
  const name = normText(t.name);
  const selfIds = new Set([t.uid, t.id].filter(v => v !== undefined && v !== null && v !== '').map(String));
  const duplicates = [];
  for (const other of Array.isArray(pool) ? pool : []) {
    if (!other || typeof other !== 'object') continue;
    const otherId = other.uid ?? other.id;
    if (otherId !== undefined && otherId !== null && otherId !== '' && selfIds.has(String(otherId))) continue;
    const label = other.name || other.displayName || other.email || 'another account';
    if (email && normText(other.email) === email) {
      duplicates.push({ type: 'email', detail: `Same email as ${label}` });
    }
    const otherPhone = normPhone(other.whatsapp || other.phone);
    if (phone && phone.length >= 7 && otherPhone === phone) {
      duplicates.push({ type: 'phone', detail: `Same phone / WhatsApp as ${label}` });
    }
    if (name && normText(other.name || other.displayName) === name) {
      duplicates.push({ type: 'name', detail: `Same name as ${label} — check manually` });
    }
  }

  return { documents, bio, duplicates };
}

export default computeVettingPrechecks;
