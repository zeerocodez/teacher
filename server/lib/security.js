// Shared, dependency-free security / money helpers for EduVistar.
// Pure functions only — safe to import from routes and from unit tests.
import crypto from 'crypto';

// The teacher approval gate, shared by every booking path (the wallet
// booking route in server.js — which keeps its own identical local
// isApprovedTeacher — and the paid checkout/webhook flow in
// routes/payments.js). A teacher is bookable only when admin-approved:
// status verified/active (or the verified flag) and not pending,
// onboarding, rejected or needs-revision (F-15).
export function isApprovedTeacherRecord(t) {
  if (!t) return false;
  return (t.status === 'verified' || t.status === 'active' || t.verified === true) &&
    t.status !== 'pending_approval' &&
    t.status !== 'onboarding' &&
    t.status !== 'rejected' &&
    t.status !== 'needs_revision' &&
    t.status !== 'suspended';
}

export function generateArrivalPin() {
  // 4-digit PIN from a CSPRNG (1000–9999, never a constant fallback).
  return String(crypto.randomInt(1000, 10000));
}

export function getTeacherRateMinor(teacher) {
  const rate = Number(teacher?.rate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(rate);
}

// Server-side pricing: the client NEVER sets the price. Price comes from
// the teacher record (minor units, e.g. kobo) multiplied by slot count.
export function computeBookingTotal(teacher, slots) {
  const rate = getTeacherRateMinor(teacher);
  if (rate === null) return null;
  if (!Array.isArray(slots) || slots.length === 0) return null;
  return { costPerSession: rate, totalCost: rate * slots.length };
}

// HTML-escape a value for interpolation into server-rendered HTML.
// Stored values are kept raw (the React UI escapes at render), so any
// hand-built HTML response MUST escape every user/teacher-controlled
// string or it becomes a stored-XSS vector (F-08b).
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch { return false; }
}

export function hashApiKey(key) {
  return crypto.createHash('sha256').update(String(key || '')).digest('hex');
}

// A stored B2B key may be legacy plaintext or a sha256 hash (prefix `sha256:`).
export function apiKeyMatches(presented, stored) {
  if (!presented || !stored) return false;
  if (typeof stored === 'string' && stored.startsWith('sha256:')) {
    return timingSafeEqualStr(hashApiKey(presented), stored.slice('sha256:'.length));
  }
  // Legacy plaintext rows: compare hashes so the compare is timing-safe
  // and constant-length. Operators should rotate to sha256:-prefixed hashes.
  return timingSafeEqualStr(hashApiKey(presented), hashApiKey(stored));
}

export function verifyStripeSignature(rawBody, signatureHeader, webhookSecret, toleranceSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!signatureHeader || !webhookSecret) return false;
  try {
    const parts = String(signatureHeader).split(',');
    const tPart = parts.find(p => p.startsWith('t='));
    const v1Part = parts.find(p => p.startsWith('v1='));
    if (!tPart || !v1Part) return false;
    const timestamp = Number(tPart.substring(2));
    if (!Number.isFinite(timestamp)) return false;
    if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false; // replay protection
    const signature = v1Part.substring(3);
    const expected = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
    return timingSafeEqualStr(signature, expected);
  } catch { return false; }
}

// Document / media URLs must be real hosted URLs. blob: and data: URLs only
// exist in the uploader's browser and must never be persisted.
export function isPersistableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const u = url.trim();
  if (!u) return false;
  if (u.startsWith('blob:') || u.startsWith('data:')) return false;
  if (u.startsWith('/uploads/')) return true;
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch { return false; }
}

export function assertPersistableUrls(body, fields) {
  for (const f of fields) {
    const v = body?.[f];
    if (v && !isPersistableUrl(v)) return f;
  }
  return null;
}

export function parsePagination(query, defaultLimit = 50, maxLimit = 200) {
  const limitRaw = parseInt(query?.limit, 10);
  const offsetRaw = parseInt(query?.offset, 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, maxLimit) : defaultLimit;
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
  return { limit, offset };
}

export function paginate(items, { limit, offset }) {
  return { total: items.length, limit, offset, items: items.slice(offset, offset + limit) };
}

// Per-key async mutex (per-wallet serialisation inside one process).
const locks = new Map();
export async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const current = new Promise(r => { release = r; });
  locks.set(key, prev.then(() => current));
  await prev;
  try { return await fn(); } finally {
    release();
    if (locks.get(key)) { /* keep chain; map entry replaced on next call */ }
  }
}

// ---------------------------------------------------------------------------
// Booking slot integrity — shared by EVERY booking creation path (wallet
// booking in server.js, paid checkout + webhook fulfilment in
// routes/payments.js) so the rules can never drift between paths.
//
// Rules (Emmanuel, 1 Dec 2026):
//  - A teacher's time is a sequence of 60-minute slots. Every booking is
//    exactly SESSION_DURATION_MINUTES long.
//  - Once a slot is filled it cannot be booked again: a new booking whose
//    [start, start+60min) interval overlaps an ACTIVE booking for the same
//    teacher is a conflict. Back-to-back slots (10:00–11:00, 11:00–12:00)
//    do NOT conflict.
//  - A booking stops blocking its slot only in a terminal-inactive status
//    (cancelled, rejected/declined, refunded, expired, or a teacher
//    no-show — the lesson will never happen and its hold was refunded in
//    full). Every other status — including statuses this module does not
//    know — fails closed and keeps blocking, so a future status can
//    never silently free a paid slot.
// ---------------------------------------------------------------------------
export const SESSION_DURATION_MINUTES = 60;

export const INACTIVE_BOOKING_STATUSES = new Set(['Cancelled', 'Rejected', 'Refunded', 'Expired', 'No Show']);

export function isActiveBookingStatus(status) {
  return !INACTIVE_BOOKING_STATUSES.has(status);
}

// "9:00 AM" / "12:30 PM" / "14:00" -> minutes after midnight, or null.
export function parseSlotTimeToMinutes(time) {
  if (typeof time !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(time.trim());
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (minutes > 59) return null;
  const meridiem = m[3] ? m[3].toUpperCase() : null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (meridiem === 'PM' ? 12 : 0);
  } else if (hours > 23) {
    return null;
  }
  return hours * 60 + minutes;
}

const DISPLAY_DAY_MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

// The display day's UTC-midnight timestamp, parsed from the label's own
// components ("Sat, Dec 5, 2026" / "Saturday, December 5, 2026"), or null
// when the label carries no full calendar date. Never Date.parse: its
// reading of the label depends on the runtime's timezone (a Lagos-zone
// runtime reads "Sat, Dec 5, 2026" as Dec 4 23:00 UTC, a day early).
// Kept in step with the identical helper in src/utils/lessonTime.js.
export function parseDisplayDayMs(day) {
  if (typeof day !== 'string') return null;
  const m = /([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})/.exec(day);
  if (!m) return null;
  const month = DISPLAY_DAY_MONTHS[m[1].slice(0, 3).toLowerCase()];
  if (month === undefined) return null;
  const d = Number(m[2]);
  if (d < 1 || d > 31) return null;
  return Date.UTC(Number(m[3]), month, d);
}

// ── The platform timezone anchor (changed 4 Dec 2026, Emmanuel's
// decision — fix BOTH sides, client and server) ──────────────────────
// A slot's day + time is a WALL time in the platform zone,
// Africa/Lagos: "Sat, Dec 5, 2026, 11:00 AM" is the instant 11:00 in
// Lagos (10:00 UTC). The previous rule read the same strings on a
// zone-naive UTC anchor, so every Lagos lesson sat an hour later
// inside the platform than the time the parent and teacher actually
// agreed — the countdown overstated the wait by ~1h and every server
// gate (lesson end, overlap, reminders, the no-show grace) keyed off
// the shifted instant. Wall times are converted with the Intl-based
// offset computation below — the same algorithm src/utils/timezone.js
// uses for Google Calendar invites, so invites and gates agree —
// never by assuming the runtime's own zone.
export const PLATFORM_TIME_ZONE = 'Africa/Lagos';

// Offset (ms) of `timeZone`'s wall clock from UTC at an instant,
// computed from Intl parts. Kept in step with the identical helper in
// src/utils/lessonTime.js (and the one in src/utils/timezone.js).
function zoneOffsetMs(timeZone, utcMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(utcMs));
    const v = {};
    for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
    const asUtc = Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute, v.second);
    return asUtc - Math.floor(utcMs / 1000) * 1000;
  } catch {
    return 0;
  }
}

// The UTC instant (ms) of a wall-clock time read in `timeZone`.
// Two-pass, so the offset in force at the answer decides (a DST edge —
// Lagos has none, but the algorithm stays honest). Kept in step with
// the identical helper in src/utils/lessonTime.js.
function wallTimeToUtcMs(year, month, day, hours, minutes, timeZone = PLATFORM_TIME_ZONE) {
  const guess = Date.UTC(year, month, day, hours, minutes);
  let utcMs = guess - zoneOffsetMs(timeZone, guess);
  utcMs = guess - zoneOffsetMs(timeZone, utcMs);
  return utcMs;
}

// The platform-zone midnight at or before an instant — the frame the
// day-based sweeps (lesson reminders) select in. Falls back to the
// UTC frame if the zone cannot be resolved, so a sweep never dies on
// a timezone lookup.
export function platformDayStartMs(instantMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: PLATFORM_TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric',
    }).formatToParts(new Date(instantMs));
    const v = {};
    for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
    if (v.year && v.month && v.day) return wallTimeToUtcMs(v.year, v.month - 1, v.day, 0, 0);
  } catch { /* fall through to the UTC frame */ }
  const d = new Date(instantMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

// The slot's picked calendar date as a UTC-midnight timestamp, or
// null — a DATE IDENTITY, not an instant on the timeline (readers
// that need the date itself, like the admin pulse's y/m/d match, use
// this; readers that need the instant use slotDayStartMs). The
// display day wins when it carries a full calendar date (changed 4
// Dec 2026 — it is the date the parent saw and picked, and old
// records exist whose dateString was shifted a day early by a
// toISOString conversion in the booking client); otherwise the ISO
// dateString ("2026-12-08") rules, exactly as before. Weekday-only
// labels ("Wednesday") place nothing, as before.
export function slotCalendarDayMs(slot) {
  if (!slot || typeof slot !== 'object') return null;
  const fromDay = parseDisplayDayMs(slot.day);
  if (fromDay !== null) return fromDay;
  if (typeof slot.dateString === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(slot.dateString.trim());
    if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return null;
}

// The instant the slot's calendar day begins on the platform
// timeline: midnight of the picked date in Africa/Lagos (23:00 UTC
// the previous day), or null when the slot carries no readable date.
export function slotDayStartMs(slot) {
  const cal = slotCalendarDayMs(slot);
  if (cal === null) return null;
  const d = new Date(cal);
  return wallTimeToUtcMs(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0);
}

// [startMs, endMs) for a slot, or null when the slot cannot be placed on a
// timeline (legacy records with unparseable day/time).
export function slotIntervalMs(slot) {
  const dayStart = slotDayStartMs(slot);
  const minutes = parseSlotTimeToMinutes(slot?.time);
  if (dayStart === null || minutes === null) return null;
  const duration = Number(slot.durationMinutes) > 0 ? Number(slot.durationMinutes) : SESSION_DURATION_MINUTES;
  const start = dayStart + minutes * 60000;
  return { start, end: start + duration * 60000 };
}

// ── Reschedule proposal integrity ────────────────────────────────────────
// A reschedule proposal made from the calendar picker carries a real
// calendar date (dateString) beside its display strings. The server —
// never the client — decides what may be proposed: the date must be a
// real calendar date, not in the past, and the time must be one the
// teacher actually publishes for that weekday in their stored grid
// (the legacy 'Tomorrow' key rules for tomorrow, exactly as the slot
// generator in src/utils/bookingSlots.js treats it). The stored
// proposal is rebuilt from the validated parts, so the display label
// can never disagree with the structured date. Free-text proposals
// without a dateString (the old client's shape) are not judged here —
// the endpoint keeps accepting them unchanged for cached old bundles.

const SLOT_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// The en-US display label for a YYYY-MM-DD calendar date ("Sat, Dec 5,
// 2026") — the same label bookingSlots.js stamps on generated slots.
// Null when the string is not a real calendar date.
export function slotDayLabel(dateString) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof dateString === 'string' ? dateString.trim() : '');
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

// Tomorrow's calendar date (YYYY-MM-DD) on the wall clock of
// `timezone` — the frame the 'Tomorrow' availability key is relative
// to. Falls back to the UTC frame when the zone name is unusable.
function zoneTomorrowString(now, timezone) {
  let parts = null;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric',
    });
    const found = {};
    for (const part of fmt.formatToParts(now)) {
      if (part.type !== 'literal') found[part.type] = Number(part.value);
    }
    if (found.year && found.month && found.day) parts = found;
  } catch { /* unusable zone name — fall through to UTC */ }
  if (!parts) {
    parts = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate() };
  }
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// Validate + normalize a structured reschedule proposal against the
// teacher's stored availability grid. Returns { slot } — the canonical
// { day, time, dateString, durationMinutes } to store — or { error }
// with a parent-readable message.
export function validateProposedSlot(teacher, proposedSlot, { now = new Date(), timezone = 'Africa/Lagos' } = {}) {
  if (!proposedSlot || typeof proposedSlot !== 'object') {
    return { error: 'Proposed day and time are required.' };
  }
  const dateString = typeof proposedSlot.dateString === 'string' ? proposedSlot.dateString.trim() : '';
  const label = slotDayLabel(dateString);
  if (!label) return { error: 'Please pick a real calendar date for the new time.' };
  const time = typeof proposedSlot.time === 'string' ? proposedSlot.time.trim() : '';
  if (!time || parseSlotTimeToMinutes(time) === null) {
    return { error: 'Please pick one of the tutor’s published times.' };
  }

  const [year, month, day] = dateString.split('-').map(Number);
  const dayStart = Date.UTC(year, month - 1, day);
  // Past-date guard with a day's slack: the platform timeline is
  // Lagos-anchored (see slotIntervalMs) while pickers work on the
  // teacher's wall clock, so a hard UTC-midnight cut would reject
  // legitimate same-day picks near midnight in served zones. A date a
  // full day or more behind UTC today is backdated in every zone the
  // platform serves.
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (dayStart < todayUtc - 86400000) {
    return { error: 'The proposed date is in the past. Please pick a future day.' };
  }

  const grid = teacher?.availability;
  if (!grid || typeof grid !== 'object' || Array.isArray(grid) || Object.keys(grid).length === 0) {
    return { error: 'This tutor has not published availability, so a new time cannot be verified. Please contact EduVistar support.' };
  }
  const keys = Object.keys(grid);
  const timesFor = (name) => {
    const key = keys.find((k) => k.toLowerCase() === name.toLowerCase());
    return key && Array.isArray(grid[key]) ? grid[key] : [];
  };
  let allowed = timesFor(SLOT_WEEKDAYS[new Date(dayStart).getUTCDay()]);
  if (dateString === zoneTomorrowString(now, timezone)) {
    allowed = [...allowed, ...timesFor('Tomorrow')];
  }
  if (!allowed.some((t) => typeof t === 'string' && t.trim() === time)) {
    return { error: `The tutor is not available at ${time} on ${label}. Please pick one of their published times.` };
  }
  return { slot: { day: label, time, dateString, durationMinutes: SESSION_DURATION_MINUTES } };
}

function legacySlotKey(slot) {
  if (!slot || typeof slot !== 'object') return null;
  const day = slot.dateString || slot.day;
  if (!day || !slot.time) return null;
  return `${String(day).trim().toLowerCase()}|${String(slot.time).trim().toUpperCase()}`;
}

// Do two slots occupy overlapping time? Interval overlap when both parse;
// otherwise the legacy identity check (same day + same time string) so old
// records still block their slot.
export function slotsOverlap(a, b) {
  const ia = slotIntervalMs(a);
  const ib = slotIntervalMs(b);
  if (ia && ib) return ia.start < ib.end && ib.start < ia.end;
  const ka = legacySlotKey(a);
  const kb = legacySlotKey(b);
  return ka !== null && ka === kb;
}

// A client may not smuggle in a non-60-minute lesson: any explicit duration
// (durationMinutes, duration in minutes, or an endTime) that does not equal
// exactly one hour is rejected. Absent duration fields are fine — the
// server stamps SESSION_DURATION_MINUTES itself.
export function slotDurationError(slot) {
  if (!slot || typeof slot !== 'object') return 'Invalid slot.';
  if (slot.durationMinutes != null && Number(slot.durationMinutes) !== SESSION_DURATION_MINUTES) {
    return `Every lesson is exactly ${SESSION_DURATION_MINUTES} minutes long.`;
  }
  if (slot.duration != null && Number(slot.duration) !== SESSION_DURATION_MINUTES) {
    return `Every lesson is exactly ${SESSION_DURATION_MINUTES} minutes long.`;
  }
  if (slot.endTime != null) {
    const start = parseSlotTimeToMinutes(slot.time);
    const end = parseSlotTimeToMinutes(slot.endTime);
    if (start === null || end === null || end - start !== SESSION_DURATION_MINUTES) {
      return `Every lesson is exactly ${SESSION_DURATION_MINUTES} minutes long.`;
    }
  }
  return null;
}

// First conflict between the requested slots and a teacher's existing
// sessions, or between the requested slots themselves (the same slot twice
// in one request). Returns { slot, session } for an existing-session
// conflict, { slot, duplicate: true } for an intra-request duplicate, or
// null when every requested slot is free.
export function findSlotConflict(existingSessions, teacherId, slots, excludeSessionId = null) {
  const actives = (existingSessions || []).filter(s =>
    s && s.teacherId === teacherId && s.id !== excludeSessionId && isActiveBookingStatus(s.status) && s.slot
  );
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    for (let j = 0; j < i; j++) {
      if (slotsOverlap(slots[j], slot)) return { slot, duplicate: true };
    }
    const hit = actives.find(s => slotsOverlap(s.slot, slot));
    if (hit) return { slot, session: hit };
  }
  return null;
}

// Idempotency registry (in-process; documented limit — see report).
const seenIdempotencyKeys = new Map();
export function claimIdempotencyKey(key, ttlMs = 10 * 60 * 1000) {
  if (!key) return true; // no key supplied — nothing to claim
  const now = Date.now();
  const seen = seenIdempotencyKeys.get(key);
  if (seen && now - seen < ttlMs) return false;
  seenIdempotencyKeys.set(key, now);
  return true;
}


// ── Request-body key hygiene ─────────────────────────────────────────────
// JSON bodies are stored (wholly or in nested fields) and later spread /
// merged into records. Keys that mutate prototypes or read as Mongo
// operators must never reach the store: `__proto__` / `constructor` /
// `prototype` (prototype pollution through later merges) and `$`-prefixed
// keys (NoSQL operator smuggling into replaceOne documents). Returns the
// offending key or null. Depth/count bounded so the check itself cannot
// be turned into a CPU sink by a deeply nested body.
export function findDangerousKey(value, depth = 0, budget = { n: 5000 }) {
  if (!value || typeof value !== 'object' || depth > 8 || budget.n-- <= 0) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findDangerousKey(item, depth + 1, budget);
      if (hit) return hit;
    }
    return null;
  }
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' || key.startsWith('$')) return key;
    const hit = findDangerousKey(value[key], depth + 1, budget);
    if (hit) return hit;
  }
  return null;
}

// ── Upload content sniffing ──────────────────────────────────────────────
// Extension + declared MIME are client claims; the bytes must agree.
// Returns true only when the buffer's magic bytes match the extension
// for every format /api/upload accepts (txt: no NUL bytes — binary
// payloads dressed as text are refused).
export function uploadMagicOk(ext, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
  const head = (n) => buffer.subarray(0, n);
  switch (ext) {
    case '.pdf': return head(4).toString('latin1') === '%PDF';
    case '.png': return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    case '.jpg':
    case '.jpeg': return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case '.webp': return head(4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP';
    case '.gif': return ['GIF87a', 'GIF89a'].includes(head(6).toString('latin1'));
    case '.mp4':
    case '.mov': return buffer.length >= 12 && buffer.subarray(4, 8).toString('latin1') === 'ftyp';
    case '.webm': return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    case '.docx': return buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
    case '.doc': return buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
    case '.txt': return !buffer.includes(0);
    default: return false;
  }
}

// ── Per-resource serialisation middleware ────────────────────────────────
// Wraps a whole route handler in withLock(key) — for handlers whose
// check-then-act sequence spans several awaits (e.g. admin payout
// approval: read status → fire transfer → write status), where two
// concurrent calls must not both pass the check. The lock releases when
// the response finishes or the connection closes.
export function lockMiddleware(keyFn) {
  return (req, res, next) => {
    const key = keyFn(req);
    if (!key) return next();
    withLock(key, () => new Promise((resolve) => {
      let settled = false;
      const done = () => { if (!settled) { settled = true; resolve(); } };
      res.once('finish', done);
      res.once('close', done);
      next();
    })).catch(next);
  };
}
