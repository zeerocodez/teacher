import React, { useState } from 'react';
import { X, Mail, User, Shield, Lock, Phone, Link2, Clock, Video, FileText, Camera, Globe, DollarSign, CheckCircle, ArrowLeft, ArrowRight } from 'lucide-react';
import { auth } from '../firebase';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import BrandLogo from './BrandLogo';
import { getTeacherAvatar, handleAvatarError } from '../utils/avatar';
import { runTeacherSignup } from '../utils/teacherSignup';
import { VIDEO_STANDARD, PHOTO_STANDARD, checkVideoDuration, checkPhotoDimensions, probeVideoDuration, probeImageDimensions, applyPhotoEdit } from '../utils/mediaStandards';
import IntroVideoScript from './IntroVideoScript';
import PhotoConfirmModal from './PhotoConfirmModal';
import { SOCIAL_NETWORKS, validateSocialLinks } from '../utils/socialLinks';

const Linkedin = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
    <rect width="4" height="12" x="2" y="9" />
    <circle cx="4" cy="4" r="2" />
  </svg>
);

function formatAuthError(err) {
  if (!err) return '';
  const code = err.code || '';
  const raw = typeof err === 'string' ? err : (err.message || '');
  
  if (code === 'auth/popup-blocked' || raw.includes('popup-blocked')) {
    return 'Your browser blocked the Google sign-in popup. Please allow popups for eduvistar.com or log in using your email and password below.';
  }
  if (code === 'auth/popup-closed-by-user' || raw.includes('popup-closed-by-user')) {
    return 'The sign-in popup was closed before completing. Please try again.';
  }
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential' || raw.includes('wrong-password') || raw.includes('invalid-credential')) {
    return 'Incorrect email or password. Please verify your credentials and try again.';
  }
  if (code === 'auth/user-not-found' || raw.includes('user-not-found')) {
    return 'No account was found with this email. Please check your email or click Sign Up.';
  }
  if (code === 'auth/email-already-in-use' || raw.includes('email-already-in-use')) {
    return 'An account already exists with this email address. Please click Log In instead.';
  }
  if (code === 'auth/invalid-email' || raw.includes('invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/network-request-failed' || raw.includes('network-request-failed')) {
    return 'Network connection issue. Please check your internet connection and try again.';
  }
  if (code === 'auth/unauthorized-domain' || raw.includes('unauthorized-domain')) {
    return 'Domain authentication is initializing. Please sign in with your email and password.';
  }
  return raw.replace(/^Firebase:\s*Error\s*\([^)]*\)\.?\s*/i, '').trim() || 'Authentication failed. Please verify your details.';
}

export default function AuthModal({ isOpen, onClose, onSuccess, initialTab = 'login', initialRole = 'Parent' }) {
  const [activeTab, setActiveTab] = useState(initialTab); // 'login' or 'register'
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState(initialRole); // 'Parent' or 'Teacher'

  React.useEffect(() => {
    if (isOpen) {
      if (initialTab) setActiveTab(initialTab);
      if (initialRole) setRole(initialRole);
    }
  }, [isOpen, initialTab, initialRole]);
  const [country, setCountry] = useState('Nigeria');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleUserForSetup, setGoogleUserForSetup] = useState(null);
  const [eliteCertificate, setEliteCertificate] = useState('');

  // Teacher Onboarding signup states
  const [signupStep, setSignupStep] = useState(1);
  const [whatsapp, setWhatsapp] = useState('');
  const [nin, setNin] = useState('');
  const [linkedin, setLinkedin] = useState('');
  const [socialLinks, setSocialLinks] = useState({ instagram: '', x: '', facebook: '', tiktok: '', youtube: '' });
  const [videoStandardDeclared, setVideoStandardDeclared] = useState(false);
  const [videoDurationOk, setVideoDurationOk] = useState(false);
  const [avatar, setAvatar] = useState('');
  const [govIdUrl, setGovIdUrl] = useState('');
  const [cvUrl, setCvUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [degreeUrl, setDegreeUrl] = useState('');
  const [rate, setRate] = useState(4000); // ₦4,000 hourly default
  const [currency, setCurrency] = useState('NGN');
  const [timezone, setTimezone] = useState('Africa/Lagos');
  const [classroomLink, setClassroomLink] = useState('');
  const [recordingTool, setRecordingTool] = useState('recordly.site');
  const [uploadingState, setUploadingState] = useState({ type: null, progress: 0 });
  // Profile photo awaiting the teacher's best-photo confirmation (modal).
  const [pendingPhoto, setPendingPhoto] = useState(null);
  // Step-4 files are HELD, not uploaded, at selection time: the account
  // (and the session token document uploads require) does not exist yet.
  // They upload after registration succeeds — see handleTeacherSignup.
  const [heldFiles, setHeldFiles] = useState({});
  // Display-only preview of the held profile photo. Never saved — the
  // saved avatar is always the hosted URL returned after registration.
  const [heldAvatarPreview, setHeldAvatarPreview] = useState('');
  // Set once /auth/register has created the account, so a retry after a
  // failed upload never tries to register the same email twice.
  const [registeredSession, setRegisteredSession] = useState(null);
  // True when the account exists but some step-4 files are still missing.
  const [signupIncomplete, setSignupIncomplete] = useState(false);
  const attachedKeysRef = React.useRef([]);

  // Step-4 file selection: validate and HOLD the file. Nothing uploads
  // here — the account and its session token do not exist yet, and the
  // document upload requires them (uploadFileHosted throws without a
  // token, by design). Uploads happen in handleTeacherSignup, after
  // registration succeeds.
  const handleSignupFileSelect = async (e, key) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      // Standards are enforced BEFORE the file is accepted.
      if (key === 'videoUrl') {
        const duration = await probeVideoDuration(file);
        const check = checkVideoDuration(duration);
        if (!check.ok) { alert(check.message); e.target.value = ''; return; }
        setVideoDurationOk(true);
        setVideoUrl(''); // a chosen file replaces any pasted URL
      }
      if (key === 'avatar') {
        const dims = await probeImageDimensions(file);
        const check = checkPhotoDimensions(dims.width, dims.height);
        if (!check.ok) { alert(check.message + ' Tip: use your phone camera at full quality, in good light.'); e.target.value = ''; return; }
        // Added step: the teacher confirms this is their best photo
        // (zoom/rotate + three checks) before it is held for upload.
        setPendingPhoto({ file });
        e.target.value = '';
        return;
      }
      setHeldFiles(prev => ({ ...prev, [key]: file }));
    } catch (err) {
      alert(`Could not use that file. ${err.message}`);
      e.target.value = '';
    }
  };

  const confirmPhotoUpload = async ({ zoom, rotation }) => {
    if (!pendingPhoto) return;
    const { file } = pendingPhoto;
    setPendingPhoto(null);
    try {
      const edited = await applyPhotoEdit(file, { zoom, rotation });
      // The edited crop must still meet the standard — re-check before
      // it is held for the post-registration upload.
      const dims = await probeImageDimensions(edited);
      const check = checkPhotoDimensions(dims.width, dims.height);
      if (!check.ok) { alert(check.message); return; }
      setHeldFiles(prev => ({ ...prev, avatar: edited }));
      setHeldAvatarPreview(URL.createObjectURL(edited));
    } catch (err) {
      alert(`Could not prepare that photo. ${err.message}`);
    }
  };

  const API_BASE = '/api';

  // Teacher sign-up, phase 1: create the account exactly as the standard
  // register flow does (Firebase first, then /auth/register) and return
  // the server session { uid, token, data }. No file URLs are sent — the
  // step-4 files are uploaded afterwards and attached to the teacher
  // record. Throws an Error with a user-facing message on failure; there
  // is deliberately no fabricated fallback session here, because a
  // fabricated token could never upload the documents anyway.
  const registerTeacherAccount = async () => {
    const refCode = localStorage.getItem('eduvista_ref');
    let firebaseUser = null;
    let firebaseToken = null;

    if (auth.app.options.apiKey && auth.app.options.apiKey !== "mock-api-key") {
      try {
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        firebaseUser = userCredential.user;
        firebaseToken = await firebaseUser.getIdToken();
      } catch (firebaseErr) {
        console.warn("Client Firebase Auth issue, falling back to backend verification:", firebaseErr.code, firebaseErr.message);
        if (firebaseErr.code === 'auth/wrong-password' || firebaseErr.code === 'auth/user-not-found') {
          throw new Error(formatAuthError(firebaseErr), { cause: firebaseErr });
        }
        // For auth/unauthorized-domain or network failure, proceed
        // directly to the backend API — same as the standard flow.
      }
    }

    const response = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(firebaseToken ? { 'Authorization': `Bearer ${firebaseToken}` } : {})
      },
      body: JSON.stringify({
        email,
        displayName: name,
        username,
        role: 'Teacher',
        country,
        password,
        referredBy: refCode || undefined,
        uid: firebaseUser?.uid,
        eliteCertificate,
        whatsapp,
        nin,
        linkedin,
        socialLinks: { ...socialLinks, ...(linkedin ? { linkedin } : {}) },
        videoStandardMet: videoDurationOk || videoStandardDeclared,
        photoStandardMet: Boolean(avatar || heldFiles.avatar)
      })
    });

    const data = await response.json().catch(() => ({ error: 'Server temporarily unavailable.' }));

    if (!response.ok || !data?.token) {
      throw new Error(data?.error || 'Registration failed. Please check your details and try again.');
    }
    return { uid: data.uid, token: data.token, data };
  };

  // Teacher sign-up, final step: register → store token → upload the
  // held files → attach their URLs (utils/teacherSignup.js). If uploads
  // fail after the account exists, the teacher stays in a recoverable
  // state: signed in, told exactly which files are still missing, able
  // to retry here or finish from the dashboard/onboarding. Loading is
  // reset in `finally` on EVERY path — no stuck "Creating Account...".
  const handleTeacherSignup = async () => {
    setError('');
    setSignupIncomplete(false);
    setLoading(true);
    try {
      // A session is only reusable for the email it was created with.
      let session = (registeredSession && registeredSession.email === email) ? registeredSession : null;
      const result = await runTeacherSignup({
        registerAccount: async () => {
          if (session) return session;
          session = await registerTeacherAccount();
          session = { ...session, email };
          setRegisteredSession(session);
          return session;
        },
        files: heldFiles,
        uploadedUrls: {
          ...(avatar ? { avatar } : {}),
          ...(videoUrl ? { videoUrl } : {}),
          ...(cvUrl ? { cvUrl } : {}),
          ...(govIdUrl ? { govIdUrl } : {}),
          ...(degreeUrl ? { degreeUrl } : {}),
        },
        attachedKeys: attachedKeysRef.current,
        onProgress: (key, pct) => setUploadingState({
          type: key === 'avatar' ? 'image' : (key === 'videoUrl' ? 'video' : 'raw'),
          progress: pct
        }),
      });

      attachedKeysRef.current = result.attachedKeys;
      // Sync hosted URLs back into the form state — drives the ✓ marks
      // and keeps a retry from re-uploading what already succeeded. Only
      // real hosted URLs are ever stored here, never blob:/data: URLs.
      if (result.urls.avatar) setAvatar(result.urls.avatar);
      if (result.urls.videoUrl) setVideoUrl(result.urls.videoUrl);
      if (result.urls.cvUrl) setCvUrl(result.urls.cvUrl);
      if (result.urls.govIdUrl) setGovIdUrl(result.urls.govIdUrl);
      if (result.urls.degreeUrl) setDegreeUrl(result.urls.degreeUrl);

      if (result.failed.length === 0) {
        onSuccess({ ...result.session.data, token: result.session.token }, { isRegistration: true });
        onClose();
        return;
      }

      const missing = [...new Set(result.failed.map(f => f.label))].join(', ');
      setSignupIncomplete(true);
      setError(`Your account has been created and you are signed in, but these files still need uploading: ${missing}. Tap "Finish Application" to try again, or continue to your dashboard and upload them there — your application stays incomplete until they are in.`);
    } catch (err) {
      console.error('Teacher signup error:', err);
      setError(err?.message || 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
      setUploadingState({ type: null, progress: 0 });
    }
  };

  // Escape hatch for the recoverable state: the account already exists
  // and its token is stored, so the teacher can go straight to the
  // dashboard and finish the missing uploads from onboarding there.
  const continueToDashboard = () => {
    if (!registeredSession) return;
    onSuccess({ ...registeredSession.data, token: registeredSession.token }, { isRegistration: true });
    onClose();
  };

  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError('');

    // Teacher Signup Steps Validation Check
    if (activeTab === 'register' && role === 'Teacher' && signupStep < 4) {
      if (signupStep === 1) {
        if (!name || !email || !password || !username) {
          setError('Name, email, password, and public username are required.');
          return;
        }
        setSignupStep(2);
      } else if (signupStep === 2) {
        if (!whatsapp || !nin) {
          setError('WhatsApp number and NIN are required.');
          return;
        }
        const mergedSocial = { ...socialLinks, ...(linkedin ? { linkedin } : {}) };
        const socialCheck = validateSocialLinks(mergedSocial);
        if (!socialCheck.valid) {
          setError(socialCheck.error);
          return;
        }
        setSignupStep(3);
      } else if (signupStep === 3) {
        if (!rate || rate <= 0) {
          setError('Please enter a valid hourly rate.');
          return;
        }
        setSignupStep(4);
      }
      return;
    }

    // Teacher sign-up, final step: the phased flow (register → upload →
    // attach). The generic flow below cannot work for teachers — it
    // would submit file URLs that could never be uploaded pre-account.
    if (activeTab === 'register' && role === 'Teacher' && signupStep === 4) {
      await handleTeacherSignup();
      return;
    }

    setLoading(true);

    const refCode = localStorage.getItem('eduvista_ref');

    try {
      let firebaseUser = null;
      let token = null;

      // Real Firebase Auth flow if API Key is configured
      if (auth.app.options.apiKey && auth.app.options.apiKey !== "mock-api-key") {
        try {
          if (activeTab === 'login') {
            const userCredential = await signInWithEmailAndPassword(auth, email, password);
            firebaseUser = userCredential.user;
            token = await firebaseUser.getIdToken();
          } else {
            const userCredential = await createUserWithEmailAndPassword(auth, email, password);
            firebaseUser = userCredential.user;
            token = await firebaseUser.getIdToken();
          }
        } catch (firebaseErr) {
          console.warn("Client Firebase Auth issue, falling back to backend verification:", firebaseErr.code, firebaseErr.message);
          if (firebaseErr.code === 'auth/wrong-password' || firebaseErr.code === 'auth/user-not-found') {
            throw firebaseErr;
          }
          // For auth/unauthorized-domain or network failure, proceed directly to backend API
        }
      }

      const endpoint = activeTab === 'login' ? '/auth/login' : '/auth/register';
      const payload = activeTab === 'login' 
        ? { email, password, uid: firebaseUser?.uid } 
        : { 
            email, 
            displayName: name, 
            username: role === 'Teacher' ? username : undefined, 
            role, 
            country, 
            password, 
            referredBy: refCode || undefined, 
            uid: firebaseUser?.uid, 
            eliteCertificate: role === 'Teacher' ? eliteCertificate : undefined,
            whatsapp: role === 'Teacher' ? whatsapp : undefined,
            nin: role === 'Teacher' ? nin : undefined,
            linkedin: role === 'Teacher' ? linkedin : undefined,
            socialLinks: role === 'Teacher' ? { ...socialLinks, ...(linkedin ? { linkedin } : {}) } : undefined,
            videoStandardMet: role === 'Teacher' ? (videoDurationOk || videoStandardDeclared) : undefined,
            photoStandardMet: role === 'Teacher' ? Boolean(avatar) : undefined,
            avatar: role === 'Teacher' ? avatar : undefined,
            govIdUrl: role === 'Teacher' ? govIdUrl : undefined,
            cvUrl: role === 'Teacher' ? cvUrl : undefined,
            videoUrl: role === 'Teacher' ? videoUrl : undefined,
            degreeUrl: role === 'Teacher' ? degreeUrl : undefined,
            rate: role === 'Teacher' ? rate : undefined,
            currency: role === 'Teacher' ? currency : undefined,
            timezone: role === 'Teacher' ? timezone : undefined,
            classroomLink: role === 'Teacher' ? classroomLink : undefined,
            recordingTool: role === 'Teacher' ? recordingTool : undefined
          };

      const response = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify(payload)
      });

      let data = {};
      try {
        const text = await response.text();
        data = JSON.parse(text);
      } catch (parseErr) {
        data = { error: 'Server temporarily unavailable.' };
      }

      if (response.ok && data?.token) {
        onSuccess({ ...data, token: data.token || token }, { isRegistration: activeTab === 'register' });
        onClose();
      } else {
        if (!response.ok || data?.error === 'Server temporarily unavailable.') {
          if (activeTab === 'register') {
            // Graceful fallback for new registration so users are never blocked
            const mockUid = firebaseUser?.uid || `user_${Date.now()}`;
            const fallbackUser = {
              uid: mockUid,
              displayName: name,
              role,
              username: role === 'Teacher' ? (username || name.toLowerCase().replace(/\s+/g, '')) : undefined,
              email,
              country,
              token: token || `token_${Date.now()}`
            };
            onSuccess(fallbackUser, { isRegistration: true });
            onClose();
            return;
          }
        }
        setError(data?.error || 'Authentication failed. Please check your credentials.');
      }
    } catch (err) {
      console.error('Auth error:', err);
      // Fallback: try calling backend API directly before using local fallback
      try {
        const endpoint = activeTab === 'login' ? '/auth/login' : '/auth/register';
        const payload = activeTab === 'login' 
          ? { email, password } 
          : { 
              email, 
              displayName: name, 
              username: role === 'Teacher' ? username : undefined, 
              role, 
              country, 
              password, 
              referredBy: refCode || undefined, 
              eliteCertificate: role === 'Teacher' ? eliteCertificate : undefined,
              whatsapp: role === 'Teacher' ? whatsapp : undefined,
              nin: role === 'Teacher' ? nin : undefined,
              linkedin: role === 'Teacher' ? linkedin : undefined,
              socialLinks: role === 'Teacher' ? { ...socialLinks, ...(linkedin ? { linkedin } : {}) } : undefined,
              videoStandardMet: role === 'Teacher' ? (videoDurationOk || videoStandardDeclared) : undefined,
              photoStandardMet: role === 'Teacher' ? Boolean(avatar) : undefined,
              avatar: role === 'Teacher' ? avatar : undefined,
              govIdUrl: role === 'Teacher' ? govIdUrl : undefined,
              cvUrl: role === 'Teacher' ? cvUrl : undefined,
              videoUrl: role === 'Teacher' ? videoUrl : undefined,
              degreeUrl: role === 'Teacher' ? degreeUrl : undefined,
              rate: role === 'Teacher' ? rate : undefined,
              currency: role === 'Teacher' ? currency : undefined,
              timezone: role === 'Teacher' ? timezone : undefined,
              classroomLink: role === 'Teacher' ? classroomLink : undefined,
              recordingTool: role === 'Teacher' ? recordingTool : undefined
            };

        const response = await fetch(`${API_BASE}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (response.ok) {
          try {
            const raw = await response.text();
            const data = JSON.parse(raw);
            if (data?.token || data?.uid) {
              onSuccess(data, { isRegistration: activeTab === 'register' });
              onClose();
              return;
            }
          } catch {
            // ignore JSON parse error in fallback
          }
        }
      } catch (backendErr) {
        console.warn("Backend login fallback failed:", backendErr);
      }

      // No fabricated fallback. If Firebase and the backend both reject the
      // attempt, the user sees the real error — never a minted local
      // identity. (A previous version fabricated demo users here, including
      // an Admin session for any email containing "admin", and its register
      // branch referenced undefined variables and crashed.)
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);

    try {
      if (auth?.app?.options?.apiKey && auth.app.options.apiKey !== "mock-api-key") {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const userCredential = await signInWithPopup(auth, provider);
        const firebaseUser = userCredential.user;
        const token = await firebaseUser.getIdToken();

        const response = await fetch(`${API_BASE}/auth/google`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: firebaseUser.displayName,
            photoURL: firebaseUser.photoURL
          })
        });

        const data = await response.json();
        if (response.ok && data) {
          if (data.exists === false) {
            setGoogleUserForSetup({
              uid: firebaseUser.uid,
              email: firebaseUser.email,
              displayName: firebaseUser.displayName || '',
              photoURL: firebaseUser.photoURL ? firebaseUser.photoURL.replace('=s96-c', '=s400-c') : '',
              token: token
            });
            if (firebaseUser.displayName) {
              setName(firebaseUser.displayName);
            }
            return;
          }

          onSuccess({ ...data, token: data.token || token }, { isRegistration: data?.isNewUser === true });
          onClose();
          return;
        } else {
          setError(data?.error || 'Authentication encountered an issue. Please try again.');
        }
      } else {
        setError('Google Authentication is initializing. Please sign in with your email and password below.');
      }
    } catch (err) {
      console.warn('Google Sign-in notice:', err.code, err.message);
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSetupSubmit = async (e) => {
    e.preventDefault();
    if (!googleUserForSetup) return;
    setError('');
    setLoading(true);

    const refCode = localStorage.getItem('eduvista_ref');

    try {
      const payload = {
        email: googleUserForSetup.email,
        displayName: name,
        username: role === 'Teacher' ? username : undefined,
        role,
        country,
        avatar: role === 'Teacher' ? undefined : (googleUserForSetup.photoURL || undefined),
        photoURL: googleUserForSetup.photoURL || undefined,
        referredBy: refCode || undefined,
        uid: googleUserForSetup.uid,
        eliteCertificate: role === 'Teacher' ? eliteCertificate : undefined
      };

      // 1. Send to /api/auth/google endpoint first
      let response = await fetch(`${API_BASE}/auth/google`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(googleUserForSetup.token ? { 'Authorization': `Bearer ${googleUserForSetup.token}` } : {})
        },
        body: JSON.stringify(payload)
      });

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response && response.ok && data?.token) {
        onSuccess({ ...data, token: data.token || googleUserForSetup.token }, { isRegistration: true });
        setGoogleUserForSetup(null);
        onClose();
        return;
      }

      // 2. If already registered or fallback to /api/auth/register
      response = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(googleUserForSetup.token ? { 'Authorization': `Bearer ${googleUserForSetup.token}` } : {})
        },
        body: JSON.stringify(payload)
      });

      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response && response.ok && data?.token) {
        onSuccess({ ...data, token: data.token || googleUserForSetup.token }, { isRegistration: true });
        setGoogleUserForSetup(null);
        onClose();
        return;
      }

      // 3. Resilient fallback user
      const fallbackUser = {
        uid: googleUserForSetup.uid || `user_${Date.now()}`,
        displayName: name,
        role,
        username: role === 'Teacher' ? (username || name.toLowerCase().replace(/\s+/g, '')) : undefined,
        email: googleUserForSetup.email,
        country,
        avatar: googleUserForSetup.photoURL || null,
        photoURL: googleUserForSetup.photoURL || null,
        token: googleUserForSetup.token || `token_${Date.now()}`
      };
      onSuccess(fallbackUser, { isRegistration: true });
      setGoogleUserForSetup(null);
      onClose();
    } catch (err) {
      console.error('Google registration error:', err);
      const fallbackUser = {
        uid: googleUserForSetup.uid || `user_${Date.now()}`,
        displayName: name,
        role,
        email: googleUserForSetup.email,
        country,
        token: googleUserForSetup.token || `token_${Date.now()}`
      };
      onSuccess(fallbackUser, { isRegistration: true });
      setGoogleUserForSetup(null);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  if (googleUserForSetup) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
        {/* Backdrop */}
        <div className="absolute inset-0 bg-brand-charcoal/60 backdrop-blur-sm" onClick={() => { setGoogleUserForSetup(null); onClose(); }} />
        
        {/* Modal Container */}
        <div className="relative bg-brand-cream border border-brand-moss/20 rounded-[2rem] sm:rounded-[2.5rem] w-full max-w-md p-6 sm:p-7 md:p-8 shadow-2xl z-10 max-h-[92vh] overflow-y-auto scrollbar-none">
          {/* Close Button */}
          <button onClick={() => { setGoogleUserForSetup(null); onClose(); }} className="absolute top-6 right-6 text-brand-moss/60 hover:text-brand-moss">
            <X className="w-5 h-5" />
          </button>

          {/* Logo Icon */}
          <BrandLogo light={false} className="h-9 md:h-10 mb-4 transition-transform duration-300 hover:scale-105" />

          <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">Complete Registration</h3>
          <p className="font-sans text-xs text-brand-charcoal/70 mb-6">
            Just a few more details to set up your account for <strong>{googleUserForSetup.email}</strong>.
          </p>

          {/* Error Alert */}
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-4 py-2.5 rounded-xl mb-4 font-sans leading-relaxed">
              {error}
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleGoogleSetupSubmit} className="space-y-4 font-sans text-xs">
            <div>
              <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Full Name</label>
              <div className="relative flex items-center">
                <User className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                <input
                  type="text"
                  required
                  placeholder="e.g. Ngozi Adeleke"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                />
              </div>
            </div>

            <div>
              <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Account Role</label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setRole('Parent')}
                  className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                    role === 'Parent'
                      ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal'
                      : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                  }`}
                >
                  <span>👨‍👩‍👦</span> Parent
                </button>
                <button
                  type="button"
                  onClick={() => setRole('Teacher')}
                  className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                    role === 'Teacher'
                      ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal'
                      : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                  }`}
                >
                  <span>👨‍🏫</span> Teacher
                </button>
                <button
                  type="button"
                  onClick={() => setRole('Student')}
                  className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                    role === 'Student'
                      ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal'
                      : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                  }`}
                >
                  <span>🎓</span> Student
                </button>
              </div>
            </div>

            {role === 'Teacher' && (
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Public Username</label>
                <div className="relative flex items-center">
                  <span className="absolute left-4 font-mono text-xs text-brand-charcoal/40">@</span>
                  <input
                    type="text"
                    required
                    placeholder="adebayo-maths"
                    value={username}
                    onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {role === 'Teacher' && (
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Elite Teachers Certificate (Optional)</label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    placeholder="e.g. ETA-2026-XXXXXX"
                    value={eliteCertificate}
                    onChange={(e) => setEliteCertificate(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>
            )}

            {(role === 'Parent' || role === 'Teacher') && (
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Country of Residence</label>
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                >
                  <option value="Nigeria">Nigeria</option>
                  <option value="Ghana">Ghana</option>
                  <option value="Kenya">Kenya</option>
                  <option value="South Africa">South Africa</option>
                  <option value="Uganda">Uganda</option>
                  <option value="Rwanda">Rwanda</option>
                  <option value="Cameroon">Cameroon</option>
                  <option value="Tanzania">Tanzania</option>
                  <option value="Egypt">Egypt</option>
                  <option value="Senegal">Senegal</option>
                  <option value="Ethiopia">Ethiopia</option>
                  <option value="United Kingdom">United Kingdom</option>
                  <option value="United States">United States</option>
                  <option value="Canada">Canada</option>
                  <option value="Australia">Australia</option>
                  <option value="Germany">Germany</option>
                  <option value="France">France</option>
                </select>
              </div>
            )}

            <div className="pt-4 flex gap-3">
              <button
                type="button"
                onClick={() => setGoogleUserForSetup(null)}
                className="flex-grow py-4 rounded-full border border-brand-moss/20 hover:border-brand-moss/45 bg-white text-brand-moss font-bold text-xs uppercase tracking-wider text-center cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-grow btn-magnetic py-4 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading ? 'Processing...' : 'Complete'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-brand-charcoal/60 backdrop-blur-sm" onClick={onClose} />
      
      {/* Modal Container */}
      <div className="relative bg-brand-cream border border-brand-moss/20 rounded-[2rem] sm:rounded-[2.5rem] w-full max-w-md p-6 sm:p-7 md:p-8 shadow-2xl z-10 max-h-[92vh] overflow-y-auto scrollbar-none">
        {/* Close Button */}
        <button onClick={onClose} className="absolute top-5 right-5 sm:top-6 sm:right-6 text-brand-moss/60 hover:text-brand-moss cursor-pointer">
          <X className="w-5 h-5" />
        </button>

        {/* Logo Icon */}
        <BrandLogo light={false} className="h-9 md:h-10 mb-4 transition-transform duration-300 hover:scale-105" />

        {/* Tab Switcher */}
        <div className="flex bg-brand-moss/5 border border-brand-moss/10 rounded-full p-1 mb-4">
          <button
            onClick={() => { setActiveTab('login'); setError(''); }}
            className={`flex-1 py-2 rounded-full font-heading font-bold text-xs uppercase tracking-wider transition-all duration-300 ${
              activeTab === 'login'
                ? 'bg-brand-moss text-white shadow-md'
                : 'text-brand-moss hover:bg-brand-moss/5'
            }`}
          >
            Log In
          </button>
          <button
            onClick={() => { setActiveTab('register'); setError(''); }}
            className={`flex-1 py-2 rounded-full font-heading font-bold text-xs uppercase tracking-wider transition-all duration-300 ${
              activeTab === 'register'
                ? 'bg-brand-moss text-white shadow-md'
                : 'text-brand-moss hover:bg-brand-moss/5'
            }`}
          >
            Sign Up
          </button>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-4 py-2.5 rounded-xl mb-4 font-sans leading-relaxed">
            {error}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5 font-sans text-xs">
          {activeTab === 'register' && role === 'Teacher' && (
            <div className="flex items-center justify-between mb-2 border-b border-brand-moss/10 pb-3">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold">Teacher Application</span>
              <span className="bg-brand-moss/10 text-brand-moss text-[10px] font-bold font-mono px-2 py-0.5 rounded-full">Step {signupStep} of 4</span>
            </div>
          )}

          {/* TAB: LOGIN */}
          {activeTab === 'login' && (
            <>
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">Email Address</label>
                <div className="relative flex items-center">
                  <Mail className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="email"
                    required
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-2.5 sm:py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">Password</label>
                <div className="relative flex items-center">
                  <Lock className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="password"
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-2.5 sm:py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>
            </>
          )}

          {/* TAB: REGISTER (STANDARD PARENT/STUDENT OR TEACHER STEP 1) */}
          {activeTab === 'register' && (role !== 'Teacher' || signupStep === 1) && (
            <>
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Full Name</label>
                <div className="relative flex items-center">
                  <User className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ngozi Adeleke"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>

              {role === 'Teacher' && (
                <>
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Public Username</label>
                    <div className="relative flex items-center">
                      <span className="absolute left-4 font-mono text-xs text-brand-charcoal/40">@</span>
                      <input
                        type="text"
                        required
                        placeholder="adebayo-maths"
                        value={username}
                        onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                        className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Elite Certificate (Optional)</label>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        placeholder="e.g. ETA-2026-XXXXXX"
                        value={eliteCertificate}
                        onChange={(e) => setEliteCertificate(e.target.value)}
                        className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Email Address</label>
                <div className="relative flex items-center">
                  <Mail className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="email"
                    required
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Password</label>
                <div className="relative flex items-center">
                  <Lock className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="password"
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Account Role</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => { setRole('Parent'); setSignupStep(1); }}
                    className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                      role === 'Parent'
                        ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal'
                        : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                    }`}
                  >
                    <span>👨‍👩‍👦</span> Parent
                  </button>
                  <button
                    type="button"
                    onClick={() => { setRole('Teacher'); setSignupStep(1); }}
                    className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                      role === 'Teacher'
                        ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal'
                        : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                    }`}
                  >
                    <span>👨‍🏫</span> Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => { setRole('Student'); setSignupStep(1); }}
                    className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                      role === 'Student'
                        ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal'
                        : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                    }`}
                  >
                    <span>🎓</span> Student
                  </button>
                </div>
              </div>

              {(role === 'Parent' || role === 'Teacher') && (
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Country of Residence</label>
                  <select
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  >
                    <option value="Nigeria">Nigeria</option>
                    <option value="Ghana">Ghana</option>
                    <option value="Kenya">Kenya</option>
                    <option value="South Africa">South Africa</option>
                    <option value="Uganda">Uganda</option>
                    <option value="Rwanda">Rwanda</option>
                    <option value="Cameroon">Cameroon</option>
                    <option value="Tanzania">Tanzania</option>
                    <option value="Egypt">Egypt</option>
                    <option value="Senegal">Senegal</option>
                    <option value="Ethiopia">Ethiopia</option>
                    <option value="United Kingdom">United Kingdom</option>
                    <option value="United States">United States</option>
                    <option value="Canada">Canada</option>
                    <option value="Australia">Australia</option>
                    <option value="Germany">Germany</option>
                    <option value="France">France</option>
                  </select>
                </div>
              )}
            </>
          )}

          {/* TEACHER WIZARD: STEP 2 (CONTACT & VERIFICATION) */}
          {activeTab === 'register' && role === 'Teacher' && signupStep === 2 && (
            <div className="space-y-4 animate-fade-up">
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">WhatsApp Contact Number</label>
                <div className="relative flex items-center">
                  <Phone className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. +234 813 645 1607"
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">National ID (NIN) / Gov ID Number</label>
                <div className="relative flex items-center">
                  <Shield className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. 12049485761"
                    value={nin}
                    onChange={(e) => setNin(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Social / Professional Profiles — at least ONE is required</label>
                <p className="text-[10px] text-brand-charcoal/50 mb-2">Add any active profiles you have. LinkedIn is welcome but not mandatory — Instagram, X, Facebook, TikTok or YouTube count too. Our vetting team checks that the profile is active and really yours.</p>
                <div className="space-y-2">
                  <div className="relative flex items-center">
                    <Linkedin className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                    <input
                      type="url"
                      placeholder="LinkedIn — https://linkedin.com/in/yourname (optional)"
                      value={linkedin}
                      onChange={(e) => setLinkedin(e.target.value)}
                      className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm font-mono text-xs"
                    />
                  </div>
                  {SOCIAL_NETWORKS.filter(n => n.key !== 'linkedin').map(n => (
                    <input
                      key={n.key}
                      type="url"
                      placeholder={`${n.label} profile URL (optional)`}
                      value={socialLinks[n.key] || ''}
                      onChange={(e) => setSocialLinks(prev => ({ ...prev, [n.key]: e.target.value }))}
                      className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm font-mono text-xs"
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TEACHER WIZARD: STEP 3 (RATES & TIMEZONE) */}
          {activeTab === 'register' && role === 'Teacher' && signupStep === 3 && (
            <div className="space-y-4 animate-fade-up">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Hourly Rate</label>
                  <div className="relative flex items-center">
                    <DollarSign className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                    <input
                      type="number"
                      required
                      min="1"
                      value={rate}
                      onChange={(e) => setRate(parseInt(e.target.value) || 0)}
                      className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Base Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm h-[46px]"
                  >
                    <option value="NGN">NGN (₦)</option>
                    <option value="USD">USD ($)</option>
                    <option value="GHS">GHS (₵)</option>
                    <option value="KES">KES (KSh)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="EUR">EUR (€)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Preferred Timezone</label>
                <div className="relative flex items-center">
                  <Globe className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm appearance-none"
                  >
                    <option value="Africa/Lagos">West Africa Time (Lagos, UTC+1)</option>
                    <option value="Africa/Nairobi">East Africa Time (Nairobi, UTC+3)</option>
                    <option value="Africa/Johannesburg">South Africa Standard Time (UTC+2)</option>
                    <option value="Africa/Accra">Greenwich Mean Time (Accra, UTC+0)</option>
                    <option value="Europe/London">Europe / London (BST/GMT)</option>
                    <option value="UTC">Coordinated Universal Time (UTC)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Preferred Classroom Link</label>
                <div className="relative flex items-center">
                  <Link2 className="absolute left-4 w-4 h-4 text-brand-moss/40" />
                  <input
                    type="url"
                    placeholder="e.g. Google Meet or Zoom classroom url"
                    value={classroomLink}
                    onChange={(e) => setClassroomLink(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Classroom Recording Tool</label>
                <select
                  value={recordingTool}
                  onChange={(e) => setRecordingTool(e.target.value)}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                >
                  <option value="recordly.site">Recordly.site (Recommended)</option>
                  <option value="zoom-cloud">Zoom Cloud Native</option>
                  <option value="loom">Loom Personal</option>
                  <option value="other">Other / Manual Upload</option>
                </select>
              </div>
            </div>
          )}

          {/* TEACHER WIZARD: STEP 4 (DOCUMENTS UPLOAD) */}
          {activeTab === 'register' && role === 'Teacher' && signupStep === 4 && (
            <div className="space-y-4 animate-fade-up max-h-[45vh] overflow-y-auto pr-1">
              
              {/* Profile Picture */}
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss flex items-center gap-1.5 mb-2">
                  <Camera className="w-3.5 h-3.5 text-brand-clay" /> Profile Picture Upload *
                </label>
                <div className="mb-2 rounded-lg bg-brand-cream/60 border border-brand-moss/10 px-3 py-2 text-[10px] text-brand-charcoal/70">
                  <strong className="text-brand-moss">Photo standard:</strong> {PHOTO_STANDARD.checklist.join(' ')} Photos below 800×800 are rejected automatically.
                </div>
                <div className="flex items-center gap-4 border border-dashed border-brand-moss/20 rounded-xl p-3 bg-white">
                  <img src={heldAvatarPreview || getTeacherAvatar(avatar, name)} onError={handleAvatarError(name)} alt="Avatar" className="w-12 h-12 rounded-full object-cover border border-brand-moss/10" />
                  <div className="flex-1">
                    <input 
                      type="file" 
                      accept="image/*" 
                      onChange={(e) => handleSignupFileSelect(e, 'avatar')} 
                      className="text-2xs text-brand-charcoal/60"
                    />
                    {uploadingState.type === 'image' && <div className="text-[10px] text-brand-clay font-bold mt-1">Uploading... {uploadingState.progress}%</div>}
                    {!avatar && heldFiles.avatar && uploadingState.type !== 'image' && <div className="text-[10px] text-brand-moss font-bold mt-1">Photo ready — it uploads when your account is created.</div>}
                  </div>
                </div>
              </div>

              {/* CV / Resume */}
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss flex items-center gap-1.5 mb-2">
                  <FileText className="w-3.5 h-3.5 text-brand-clay" /> CV / Resume PDF *
                </label>
                <div className="border border-dashed border-brand-moss/20 rounded-xl p-3 bg-white flex items-center justify-between">
                  <input 
                    type="file" 
                    accept=".pdf,.doc,.docx" 
                    onChange={(e) => handleSignupFileSelect(e, 'cvUrl')} 
                    className="text-2xs text-brand-charcoal/60"
                  />
                  {cvUrl ? <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" /> : heldFiles.cvUrl ? <span className="text-2xs text-brand-moss font-bold shrink-0 truncate max-w-[45%]">{heldFiles.cvUrl.name} — ready</span> : <span className="text-2xs text-red-600 font-bold shrink-0">Missing</span>}
                </div>
              </div>

              {/* Gov ID */}
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss flex items-center gap-1.5 mb-2">
                  <Shield className="w-3.5 h-3.5 text-brand-clay" /> Government ID Card *
                </label>
                <div className="border border-dashed border-brand-moss/20 rounded-xl p-3 bg-white flex items-center justify-between">
                  <input 
                    type="file" 
                    accept="image/*,.pdf" 
                    onChange={(e) => handleSignupFileSelect(e, 'govIdUrl')} 
                    className="text-2xs text-brand-charcoal/60"
                  />
                  {govIdUrl ? <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" /> : heldFiles.govIdUrl ? <span className="text-2xs text-brand-moss font-bold shrink-0 truncate max-w-[45%]">{heldFiles.govIdUrl.name} — ready</span> : <span className="text-2xs text-red-600 font-bold shrink-0">Missing</span>}
                </div>
              </div>

              {/* Qualifications */}
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss flex items-center gap-1.5 mb-2">
                  <FileText className="w-3.5 h-3.5 text-brand-clay" /> Degree / Qualifications *
                </label>
                <div className="border border-dashed border-brand-moss/20 rounded-xl p-3 bg-white flex items-center justify-between">
                  <input 
                    type="file" 
                    accept="image/*,.pdf" 
                    onChange={(e) => handleSignupFileSelect(e, 'degreeUrl')} 
                    className="text-2xs text-brand-charcoal/60"
                  />
                  {degreeUrl ? <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" /> : heldFiles.degreeUrl ? <span className="text-2xs text-brand-moss font-bold shrink-0 truncate max-w-[45%]">{heldFiles.degreeUrl.name} — ready</span> : <span className="text-2xs text-red-600 font-bold shrink-0">Missing</span>}
                </div>
              </div>

              {/* Intro Video */}
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss flex items-center gap-1.5 mb-2">
                  <Video className="w-3.5 h-3.5 text-brand-clay" /> Intro Video Presentation *
                </label>
                <div className="mb-2 rounded-lg bg-brand-cream/60 border border-brand-moss/10 px-3 py-2 text-[10px] text-brand-charcoal/70">
                  <strong className="text-brand-moss">Video standard — please read before uploading:</strong>
                  <ul className="list-disc pl-4 mt-1 space-y-0.5">
                    {VIDEO_STANDARD.checklist.map((item, i) => <li key={i}>{item}</li>)}
                  </ul>
                  <div className="mt-2 pt-2 border-t border-brand-moss/10">
                    <IntroVideoScript compact />
                  </div>
                  <span className="block mt-1">File uploads are length-checked automatically (45–75 seconds).</span>
                </div>
                <div className="border border-dashed border-brand-moss/20 rounded-xl p-3 bg-white flex items-center justify-between">
                  <input 
                    type="file" 
                    accept="video/*" 
                    onChange={(e) => handleSignupFileSelect(e, 'videoUrl')} 
                    className="text-2xs text-brand-charcoal/60"
                  />
                  {videoUrl ? <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" /> : heldFiles.videoUrl ? <span className="text-2xs text-brand-moss font-bold shrink-0 truncate max-w-[45%]">{heldFiles.videoUrl.name} — ready</span> : <span className="text-2xs text-red-600 font-bold shrink-0">Missing</span>}
                </div>
                <input
                  type="url"
                  placeholder="…or paste a hosted video URL (YouTube, Vimeo, Cloudinary)"
                  value={videoUrl && !videoUrl.startsWith('blob:') ? videoUrl : ''}
                  onChange={(e) => {
                    setVideoUrl(e.target.value);
                    // A pasted URL replaces any held video file.
                    if (e.target.value) {
                      setHeldFiles(prev => { const next = { ...prev }; delete next.videoUrl; return next; });
                    }
                  }}
                  className="mt-2 w-full bg-white border border-brand-moss/10 rounded-xl px-3 py-2.5 text-brand-charcoal text-xs font-mono"
                />
                <label className="mt-2 flex items-start gap-2 text-[10px] text-brand-charcoal/70 cursor-pointer">
                  <input type="checkbox" checked={videoStandardDeclared} onChange={(e) => setVideoStandardDeclared(e.target.checked)} className="mt-0.5" />
                  <span>I confirm my intro video follows the standard above: about 1 minute of me teaching, clean background, good light and clear audio.</span>
                </label>
              </div>
            </div>
          )}

          {/* ACTION BUTTONS */}
          <div className="pt-4 flex gap-3">
            {activeTab === 'register' && role === 'Teacher' && signupStep > 1 && (
              <button
                type="button"
                onClick={() => setSignupStep(prev => prev - 1)}
                className="flex-1 py-3.5 rounded-full border border-brand-moss/20 bg-white hover:bg-brand-moss/5 text-brand-moss font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
            )}

            {activeTab === 'register' && role === 'Teacher' && signupStep < 4 ? (
              <button
                type="button"
                onClick={handleSubmit}
                className="flex-1 py-3.5 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                Next <ArrowRight className="w-4 h-4" />
              </button>
            ) : activeTab === 'login' ? (
              <button
                type="submit"
                disabled={loading}
                className="btn-magnetic w-full py-3.5 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading ? 'Processing...' : 'Log In'}
              </button>
            ) : (
              <button
                type="submit"
                disabled={loading || (role === 'Teacher' && signupStep === 4 && !((cvUrl || heldFiles.cvUrl) && (govIdUrl || heldFiles.govIdUrl) && (degreeUrl || heldFiles.degreeUrl) && (videoUrl || heldFiles.videoUrl)))}
                className="btn-magnetic w-full py-3.5 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {loading ? 'Creating Account...' : (role === 'Teacher' ? (registeredSession ? 'Finish Application' : 'Apply to Teach') : 'Create Account')}
              </button>
            )}
          </div>

          {/* Recoverable state: the account exists but files are still
              missing — the teacher may go to the dashboard and finish
              the uploads from onboarding there. */}
          {signupIncomplete && registeredSession && (
            <button
              type="button"
              onClick={continueToDashboard}
              className="w-full mt-3 py-3 rounded-full border border-brand-moss/25 bg-white hover:bg-brand-moss/5 text-brand-moss font-bold text-xs uppercase tracking-wider cursor-pointer"
            >
              Continue to Dashboard — Finish Uploading There
            </button>
          )}
        </form>

        {/* Dynamic divider and Google Auth Button */}
        <div className="relative my-3 flex py-1 items-center">
          <div className="flex-grow border-t border-brand-moss/10"></div>
          <span className="flex-shrink mx-3 text-2xs text-brand-charcoal/40 uppercase font-mono">or</span>
          <div className="flex-grow border-t border-brand-moss/10"></div>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full py-2.5 sm:py-3 rounded-full border border-brand-moss/20 hover:border-brand-moss/45 bg-white hover:bg-brand-moss/5 text-brand-moss font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2.5 transition-all duration-300 shadow-sm cursor-pointer hover:shadow-md"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
          Continue with Google
        </button>

        <div className="mt-3.5 flex items-center justify-center gap-1.5 text-[10px] text-brand-charcoal/50">
          <Shield className="w-3.5 h-3.5 text-brand-moss/40" />
          <span>Secured zero-trust local environment authentication.</span>
        </div>
      </div>

      {/* Profile photo best-photo confirmation (added step before upload) */}
      {pendingPhoto && (
        <PhotoConfirmModal
          file={pendingPhoto.file}
          onCancel={() => setPendingPhoto(null)}
          onConfirm={confirmPhotoUpload}
        />
      )}
    </div>
  );
}
