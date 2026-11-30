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
    xhr.send(formData);
  });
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
  if (viaCloudinary) return viaCloudinary;

  // Fallback: our own server upload (requires a signed-in session).
  const token = localStorage.getItem('eduvista_token');
  if (!token) {
    throw new Error('File upload is not available right now. Please paste a hosted file URL instead (e.g. a YouTube, Vimeo, Google Drive or Cloudinary link).');
  }
  const fileData = await fileToDataUrl(file);
  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    // 'raw' uploads are identity documents (gov ID / CV / degree): flag
    // them so the server stores them as protected, owner-only files.
    body: JSON.stringify({ fileData, fileName: file.name, fileType: file.type, purpose: purpose || (type === 'raw' ? 'document' : undefined) })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Upload failed. Please try again.');
  }
  return data.url;
}
export default uploadFileHosted;
