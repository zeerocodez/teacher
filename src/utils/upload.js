// Shared hosted-upload helper.
// Returns a REAL hosted URL (Cloudinary or our own /api/upload) or throws.
// It NEVER returns blob: or data: URLs — those only exist in the uploader's
// browser and previously made admin vetting impossible (documents "uploaded"
// by teachers could not be opened by anyone else).

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function cloudinaryUpload(file, resourceType, onProgress) {
  const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;
  if (!cloudName || !uploadPreset || uploadPreset.includes('placeholder')) return null;
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`, true);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status === 200) {
        try {
          const response = JSON.parse(xhr.responseText);
          if (response.secure_url) return resolve(response.secure_url);
        } catch { /* fall through */ }
        reject(new Error('Upload service returned an unexpected response.'));
      } else {
        reject(new Error(`Upload failed (${xhr.status}). Please try again.`));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload. Please check your connection and try again.'));
    xhr.timeout = 90000;
    xhr.ontimeout = () => reject(new Error('The upload timed out — your connection may be slow. Please try again.'));
    xhr.send(formData);
  });
}

// The server fallback sends the file as base64 JSON through a Vercel
// function, whose request-body ceiling is ~4.5MB — base64 inflates by
// 4/3, so files above ~3.2MB can never arrive that way. Naming that
// honestly (instead of a generic "Upload failed") is part of the
// 21 Dec 2026 "photo not uploading" fix; profile photos are compressed
// before they reach here, so they always fit.
export const SERVER_UPLOAD_MAX_BYTES = Math.floor(3.2 * 1024 * 1024);

async function serverUpload(file, { type, purpose }) {
  const token = localStorage.getItem('eduvista_token');
  if (!token) {
    throw new Error('Your session has expired. Please sign in again, then upload the file.');
  }
  if (typeof file.size === 'number' && file.size > SERVER_UPLOAD_MAX_BYTES) {
    throw new Error(`That file is ${(file.size / (1024 * 1024)).toFixed(1)}MB — too large for direct upload here. Please use a smaller/compressed file${type === 'video' ? ', or paste a YouTube link instead' : ''}.`);
  }
  const fileData = await fileToDataUrl(file);
  let res;
  try {
    res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      // 'raw' uploads are identity documents (gov ID / CV / degree): flag
      // them so the server stores them as protected, owner-only files.
      body: JSON.stringify({ fileData, fileName: file.name, fileType: file.type, purpose: purpose || (type === 'raw' ? 'document' : undefined) }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(90000) : undefined,
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error('The upload timed out — your connection may be slow. Please try again on a stronger connection.', { cause: err });
    }
    throw new Error('Network error during upload. Please check your connection and try again.', { cause: err });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) {
    if (res.status === 413) throw new Error('That file is too large for direct upload here. Please use a smaller/compressed file.');
    // Only a true token rejection is expiry; ownership/role 403s must
    // show their real reason, not send the tutor to sign in again.
    if ((res.status === 403 && /invalid or expired token/i.test(data.error || ''))
      || (res.status === 401 && /access token required/i.test(data.error || ''))) {
      throw new Error('Your session has expired. Please sign in again, then upload the file.');
    }
    throw new Error(data.error || `Upload failed (${res.status}). Please try again.`);
  }
  return data.url;
}

export async function uploadFileHosted(file, { type = 'auto', purpose, onProgress } = {}) {
  if (!file) throw new Error('No file selected.');
  const resourceType = type === 'video' ? 'video' : (type === 'raw' ? 'raw' : 'auto');
  // Vetting documents (gov ID / CV / degree — 'raw' uploads, purpose
  // 'document') NEVER go to Cloudinary: they must pass through our own
  // /api/upload so the server can store them as protected, owner-only
  // files (private Blob storage). Cloudinary is for public media only.
  const isDocument = type === 'raw' || purpose === 'document';
  const viaCloudinary = isDocument ? null : cloudinaryUpload(file, resourceType, onProgress);
  if (viaCloudinary) {
    try {
      return await viaCloudinary;
    } catch (cloudErr) {
      // A Cloudinary refusal (preset limits, format, size, network)
      // must not strand the registrant when our own server can take
      // the file — fall back, and only surface an error if BOTH fail.
      try {
        return await serverUpload(file, { type, purpose });
      } catch (serverErr) {
        // Prefer the actionable server message (too large / session).
        throw serverErr && serverErr.message ? serverErr : cloudErr;
      }
    }
  }
  return serverUpload(file, { type, purpose });
}
export default uploadFileHosted;
