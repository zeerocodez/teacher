// Teacher sign-up, post-registration phases: file uploads + attachment.
//
// Why this exists: the sign-up wizard collects the teacher's files BEFORE
// the account exists, but document uploads (gov ID / CV / degree) must go
// through the authenticated POST /api/upload — uploadFileHosted throws
// when there is no session token, by design (documents never go to
// Cloudinary). Uploading at file-selection time therefore always failed
// for new teachers: the throw killed the submit, no account was created,
// and the documents stayed "Missing" forever.
//
// The wizard now holds the selected File objects and, once registration
// has created the account, runTeacherSignup() drives the remaining
// phases in order:
//   1. register the account (injected by the caller — the modal's own
//      Firebase + /auth/register flow, unchanged);
//   2. store the freshly issued session token (the same localStorage key
//      the login flow uses) so uploadFileHosted can authenticate;
//   3. upload every held file through uploadFileHosted — documents via
//      the authenticated server upload, media via Cloudinary as before;
//   4. attach the returned URLs to the teacher record via
//      POST /api/teachers/profile (the same save onboarding uses).
//
// Individual file failures never throw out of the upload/attach phases:
// they are reported per field so the caller can leave the (already
// signed-in) teacher in a recoverable state — retry from the wizard, or
// finish later from the dashboard, where the doc-reminder system keeps
// nudging for missing documents. A retry reuses uploadedUrls /
// attachedKeys so nothing already done is repeated.
import { uploadFileHosted } from './upload.js';

// Step-4 sign-up files, in upload order. `key` matches the teacher-record
// field the hosted URL is saved to; `type` is the uploadFileHosted type.
export const SIGNUP_UPLOAD_FIELDS = [
  { key: 'avatar', label: 'Profile picture', type: 'image' },
  { key: 'videoUrl', label: 'Intro video', type: 'video' },
  { key: 'cvUrl', label: 'CV / Resume', type: 'raw' },
  { key: 'govIdUrl', label: 'Government ID', type: 'raw' },
  { key: 'degreeUrl', label: 'Degree / Qualifications', type: 'raw' },
];

export function signupFieldLabel(key) {
  const field = SIGNUP_UPLOAD_FIELDS.find(f => f.key === key);
  return field ? field.label : key;
}

// Default attach step: save the hosted URLs onto the teacher record the
// registration just created. Authenticated with the new session token;
// the endpoint's owner check binds it to that same account.
async function attachSignupUrls({ uid, token, urls }) {
  const res = await fetch('/api/teachers/profile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    },
    body: JSON.stringify({ uid, ...urls })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Your files uploaded but could not be saved to your application. Please try again.');
  }
  return data;
}

// Phases 3+4 for an already-registered teacher: upload what is still
// held, then attach every obtained-but-unsaved URL in one profile save.
// Returns { urls, attachedKeys, failed } and never throws for an
// individual file — `failed` entries are { key, label, stage, error }
// with stage 'upload' or 'attach'.
export async function finishSignupUploads({
  uid,
  token,
  files = {},
  uploadedUrls = {},
  attachedKeys = [],
  upload = uploadFileHosted,
  attach = attachSignupUrls,
  onProgress,
} = {}) {
  const urls = { ...uploadedUrls };
  const failed = [];

  for (const field of SIGNUP_UPLOAD_FIELDS) {
    if (urls[field.key]) continue;
    const file = files[field.key];
    if (!file) continue;
    try {
      urls[field.key] = await upload(file, {
        type: field.type,
        ...(onProgress ? { onProgress: (pct) => onProgress(field.key, pct) } : {}),
      });
    } catch (err) {
      failed.push({ key: field.key, label: field.label, stage: 'upload', error: err?.message || 'Upload failed. Please try again.' });
    }
  }

  const attached = new Set(attachedKeys);
  const toAttach = {};
  for (const field of SIGNUP_UPLOAD_FIELDS) {
    if (urls[field.key] && !attached.has(field.key)) toAttach[field.key] = urls[field.key];
  }
  if (Object.keys(toAttach).length > 0) {
    try {
      await attach({ uid, token, urls: toAttach });
      for (const key of Object.keys(toAttach)) attached.add(key);
    } catch (err) {
      for (const key of Object.keys(toAttach)) {
        failed.push({ key, label: signupFieldLabel(key), stage: 'attach', error: err?.message || 'Could not save the uploaded file to your application.' });
      }
    }
  }

  return { urls, attachedKeys: [...attached], failed };
}

// Full teacher sign-up sequence. registerAccount() performs the caller's
// account creation and must resolve to { uid, token, ... }; a rejection
// (or a session without a token) aborts before anything is stored or
// uploaded. On success the token is stored FIRST — that ordering is the
// fix: it is what lets the document uploads authenticate.
export async function runTeacherSignup({
  registerAccount,
  files = {},
  uploadedUrls = {},
  attachedKeys = [],
  upload = uploadFileHosted,
  attach = attachSignupUrls,
  storeToken = (token) => { try { localStorage.setItem('eduvista_token', token); } catch { /* storage unavailable — uploads will surface the failure */ } },
  onProgress,
} = {}) {
  const session = await registerAccount();
  if (!session || !session.token || !session.uid) {
    throw new Error('Registration did not return a session. Please try again.');
  }
  storeToken(session.token);
  const { urls, attachedKeys: nowAttached, failed } = await finishSignupUploads({
    uid: session.uid,
    token: session.token,
    files,
    uploadedUrls,
    attachedKeys,
    upload,
    attach,
    onProgress,
  });
  return { session, urls, attachedKeys: nowAttached, failed };
}

export default runTeacherSignup;
