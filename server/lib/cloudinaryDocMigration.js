// ── Cloudinary → private Blob migration for vetting documents ─────────────
// Until the document-upload routing fix, teacher onboarding sent vetting
// documents (gov ID / degree / CV) straight to Cloudinary, so the teacher
// records' govIdUrl / degreeUrl / cvUrl fields hold public
// https://res.cloudinary.com/... URLs. PR #21 gave documents a private
// home (Vercel Blob, served only through the authenticated /uploads
// guard). This migration pulls the Cloudinary-hosted documents into that
// private store so a migrated document is indistinguishable from one
// uploaded natively today:
//
//   - the Blob pathname follows the native upload scheme exactly —
//     `doc-<uid>-<timestamp>-<cleanBaseName>` (see the /api/upload route),
//     so the guard's owner parsing and record lookup treat it identically;
//   - the bytes are stored with storeDocumentBlob (private, no random
//     suffix), and the record field is replaced with the returned Blob
//     URL — the same value a native Blob upload persists.
//
// The CLI runner (scripts/migrate-cloudinary-docs.js) is a thin shell over
// plan/execute/run here so the logic can be tested against in-memory
// fakes with no database, no network and no Blob store.
//
// Safety rules:
//   - planning changes nothing; only an explicit apply executes, and only
//     the changes the plan lists;
//   - a field is planned only when its value is a Cloudinary URL — Blob
//     URLs, local /uploads paths and anything else are skipped untouched
//     (which also makes the migration idempotent);
//   - a per-item failure (fetch or Blob write) NEVER aborts the run and
//     NEVER touches the record: the original Cloudinary URL stays in
//     place and the item is reported as failed;
//   - a record field is only ever written AFTER the Blob put succeeded;
//   - NOTHING is ever deleted from Cloudinary here. A successful apply
//     produces a deletion manifest (public_ids migrated) for a separate,
//     separately reviewed deletion step.

import { isBlobUrl } from './blobStorage.js';

export const DOCUMENT_FIELDS = ['govIdUrl', 'degreeUrl', 'cvUrl'];

// Mirrors the /api/upload route's 20MB ceiling — anything larger was
// never a legitimate upload through this platform.
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

const CLOUDINARY_PREFIX = 'https://res.cloudinary.com/';

// Extension → content type, mirroring the /api/upload route's ALLOWED map
// so a migrated document is stored with the same content type a native
// upload of the same file would carry.
const CONTENT_TYPES = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain',
};

export function isCloudinaryUrl(value) {
  return typeof value === 'string' && value.startsWith(CLOUDINARY_PREFIX);
}

// The Cloudinary public_id for a delivery URL:
//   /<cloud>/raw/upload/v1234/folder/name.pdf  →  "folder/name"
// Returns null when the URL does not parse or has no /upload/ segment.
export function cloudinaryPublicIdFromUrl(value) {
  if (!isCloudinaryUrl(value)) return null;
  let segments;
  try {
    segments = new URL(value).pathname.split('/').filter(Boolean).map(s => {
      try { return decodeURIComponent(s); } catch { return s; }
    });
  } catch {
    return null;
  }
  const uploadIdx = segments.indexOf('upload');
  if (uploadIdx === -1) return null;
  const rest = segments.slice(uploadIdx + 1);
  if (rest.length && /^v\d+$/.test(rest[0])) rest.shift();
  if (!rest.length) return null;
  const joined = rest.join('/');
  const lastDot = joined.lastIndexOf('.');
  const lastSlash = joined.lastIndexOf('/');
  return lastDot > lastSlash ? joined.slice(0, lastDot) : joined;
}

// The final path segment of a Cloudinary URL (the stored file name),
// or null when there is no usable segment.
export function cloudinaryFileNameFromUrl(value) {
  if (!isCloudinaryUrl(value)) return null;
  try {
    const segments = new URL(value).pathname.split('/').filter(Boolean);
    if (!segments.length) return null;
    const last = segments[segments.length - 1];
    try { return decodeURIComponent(last); } catch { return last; }
  } catch {
    return null;
  }
}

// Same sanitisation the /api/upload route applies to an uploaded name.
function cleanBaseName(name) {
  return String(name).replace(/[^a-zA-Z0-9._-]/g, '_');
}

function isUsableBaseName(name) {
  if (!name) return false;
  const cleaned = cleanBaseName(name);
  return cleaned.length > 0 && !/^[._]+$/.test(cleaned);
}

// The Blob pathname for a migrated document, in the native upload scheme
// `doc-<uid>-<timestamp>-<cleanBaseName>`. The file name comes from the
// Cloudinary URL's last segment; when that is unusable, a deterministic
// name from the teacher id + field is used instead.
export function deriveBlobPathname(teacher, field, sourceUrl, timestamp) {
  const owner = teacher.uid || teacher.id;
  const fileName = cloudinaryFileNameFromUrl(sourceUrl);
  const base = isUsableBaseName(fileName)
    ? cleanBaseName(fileName)
    : cleanBaseName(`${field}-${teacher.id || teacher.uid}`);
  return `doc-${owner}-${timestamp}-${base}`;
}

function contentTypeForUrl(sourceUrl) {
  const fileName = cloudinaryFileNameFromUrl(sourceUrl) || '';
  const dot = fileName.lastIndexOf('.');
  if (dot === -1) return undefined;
  return CONTENT_TYPES[fileName.slice(dot).toLowerCase()];
}

// Plan the migration over teacher records. Pure: reads records, changes
// nothing. `now` is the base timestamp for derived pathnames (each item
// gets now + its index so two documents of one teacher uploaded under
// the same original name can never collide on one pathname).
export function planCloudinaryDocMigration(teachers, { now = Date.now() } = {}) {
  const items = [];
  const skipped = [];

  for (const teacher of teachers || []) {
    const entry = { teacherId: teacher.id || teacher.uid, uid: teacher.uid, name: teacher.name || '' };
    for (const field of DOCUMENT_FIELDS) {
      const value = teacher[field];
      if (typeof value !== 'string' || value === '') continue; // nothing stored — not a skip, just absent
      if (isCloudinaryUrl(value)) {
        items.push({
          ...entry,
          field,
          sourceUrl: value,
          blobPathname: deriveBlobPathname(teacher, field, value, now + items.length),
          cloudinaryPublicId: cloudinaryPublicIdFromUrl(value),
          contentType: contentTypeForUrl(value),
        });
      } else if (isBlobUrl(value)) {
        skipped.push({ ...entry, field, reason: 'already in private Blob storage' });
      } else if (value.startsWith('/uploads/')) {
        skipped.push({ ...entry, field, reason: 'local uploads path — not a Cloudinary document' });
      } else {
        skipped.push({ ...entry, field, reason: 'unrecognized value — left untouched' });
      }
    }
  }

  return { items, skipped };
}

// Execute a plan. All side effects go through the injected deps:
//   fetchBytes(url)                    → { buffer, contentType? }
//   storeBlob(pathname, buffer, contentType) → blobUrl
//   updateRecord(teacherId, updates)   → persists the record field
// Per-item failures are collected, never thrown, and leave the record
// exactly as it was.
export async function executeCloudinaryDocMigration(plan, deps) {
  const migrated = [];
  const failed = [];

  for (const item of plan.items) {
    try {
      const fetched = await deps.fetchBytes(item.sourceUrl);
      const buffer = fetched && fetched.buffer;
      if (!buffer || buffer.length === 0) {
        throw new Error('fetched file is empty');
      }
      if (buffer.length > MAX_DOCUMENT_BYTES) {
        throw new Error(`fetched file is ${buffer.length} bytes — over the ${MAX_DOCUMENT_BYTES}-byte limit`);
      }
      const contentType = (fetched.contentType && fetched.contentType !== 'application/octet-stream')
        ? fetched.contentType
        : item.contentType;
      const blobUrl = await deps.storeBlob(item.blobPathname, buffer, contentType);
      if (!blobUrl) throw new Error('Blob store returned no URL');
      // Only now — the bytes are durably in the private store — point
      // the record at them.
      await deps.updateRecord(item.teacherId, { [item.field]: blobUrl });
      migrated.push({ ...item, blobUrl });
    } catch (err) {
      failed.push({ ...item, error: err && err.message ? err.message : String(err) });
    }
  }

  return { migrated, failed };
}

// The deletion manifest for one apply run: the Cloudinary assets that
// were successfully migrated and are therefore safe to delete from
// Cloudinary in a SEPARATE step. Nothing here deletes anything.
export function buildDeletionManifest(migrated, generatedAt = new Date()) {
  return {
    generatedAt: generatedAt instanceof Date ? generatedAt.toISOString() : String(generatedAt),
    note: 'Cloudinary assets whose bytes were migrated into the private Blob store and whose teacher records now point at the Blob URLs. Safe to delete from Cloudinary in a separate, reviewed step. This migration never deletes anything itself.',
    entries: migrated.map(m => ({
      teacherId: m.teacherId,
      field: m.field,
      cloudinaryPublicId: m.cloudinaryPublicId,
      sourceUrl: m.sourceUrl,
      blobUrl: m.blobUrl,
    })),
  };
}

// Plan + (optionally) execute in one call — the shape the CLI uses, and
// the seam the tests drive. A dry run calls NO dep at all. An apply with
// blobEnabled === false refuses before any dep is called.
export async function runCloudinaryDocMigration({ teachers, apply = false, blobEnabled = false, deps = {}, now } = {}) {
  const plan = planCloudinaryDocMigration(teachers, { now });

  if (!apply) {
    return { plan, refused: null, migrated: [], failed: [], manifest: null };
  }
  if (!blobEnabled) {
    return {
      plan,
      refused: 'BLOB_READ_WRITE_TOKEN is not set — refusing to apply. Add the token to this environment (see the store\'s .env.local view in Vercel) and re-run with --apply.',
      migrated: [],
      failed: [],
      manifest: null,
    };
  }

  const { migrated, failed } = await executeCloudinaryDocMigration(plan, deps);
  return { plan, refused: null, migrated, failed, manifest: buildDeletionManifest(migrated) };
}
