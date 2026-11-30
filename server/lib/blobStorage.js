// Durable storage for teacher vetting documents (gov ID / CV / degree).
//
// PROBLEM: uploaded files live in the server's local uploads directory,
// which on Vercel is per-instance /tmp — a document 404s as soon as the
// instance that received it is recycled, which breaks admin vetting.
//
// DESIGN (env-gated, safe to deploy before the store exists):
//  - When BLOB_READ_WRITE_TOKEN is set, document uploads are stored in a
//    PRIVATE Vercel Blob store and the teacher record's vetting field
//    (govIdUrl / degreeUrl / cvUrl) holds the returned Blob URL — the same
//    field that holds the local `/uploads/...` path today.
//  - When the token is absent, behaviour is EXACTLY as before: files are
//    written to the local uploads directory and referenced by local path.
//  - Blob-stored documents are never served from their public URL. The
//    authenticated /uploads guard stays in the path: the client maps a
//    Blob URL back to /uploads/<fileName>, the guard authorises the
//    request (Admin or owning teacher), and only then does the server
//    fetch the bytes from Blob with the read-write token and stream them.
import { put, get } from '@vercel/blob';

export function isBlobStorageEnabled() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

// True for URLs handed out by Vercel Blob (public, private and legacy
// store hostnames all end in .blob.vercel-storage.com).
export function isBlobUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname.endsWith('.blob.vercel-storage.com');
  } catch {
    return false;
  }
}

// The final path segment of a Blob URL — for documents this is the same
// owner-bound safeName the file was uploaded under (doc-<uid>-<ts>-<name>).
export function blobFileNameFromUrl(value) {
  if (!isBlobUrl(value)) return null;
  try {
    const segments = new URL(value).pathname.split('/').filter(Boolean);
    if (!segments.length) return null;
    return decodeURIComponent(segments[segments.length - 1]);
  } catch {
    return null;
  }
}

// Test seam: unit tests inject an in-memory client so no network is used.
// Production code never calls this.
let clientOverride = null;
export function __setBlobClientForTests(client) {
  clientOverride = client;
}
function blobClient() {
  return clientOverride || { put, get };
}

// Store one document in the private Blob store under its safeName (kept
// exact — no random suffix — so the stored URL's final segment is the
// safeName the /uploads guard already reasons about).
// Returns the Blob URL to persist on the teacher record.
export async function storeDocumentBlob(safeName, buffer, contentType) {
  const result = await blobClient().put(safeName, buffer, {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: contentType || 'application/octet-stream',
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  return result.url;
}

// Fetch a private Blob document server-side (authorised by the token).
// Returns { stream, contentType, size } or null when it does not exist.
export async function fetchDocumentBlob(urlOrPathname) {
  const result = await blobClient().get(urlOrPathname, {
    access: 'private',
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  if (!result || result.statusCode !== 200 || !result.stream) return null;
  return {
    stream: result.stream,
    contentType: result.blob?.contentType || 'application/octet-stream',
    size: result.blob?.size ?? null,
  };
}
