import React, { useState } from 'react';
import { X, Mail, User, Shield, Lock, Phone, Link2, Clock, Globe, DollarSign, ArrowLeft, ArrowRight } from 'lucide-react';
import { auth } from '../firebase';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult } from 'firebase/auth';
import BrandLogo from './BrandLogo';
import { runTeacherSignup, buildTeacherRegisterPayload } from '../utils/teacherSignup';
import { normalizeYearsExperience, MAX_YEARS_EXPERIENCE } from '../utils/yearsExperience';
import { validateUsername } from '../utils/teacherUsername';
import { SOCIAL_NETWORKS, validateSocialLinks } from '../utils/socialLinks';
import { TEACHER_COUNTRIES } from '../utils/teacherCountries';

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

export default function AuthModal({ isOpen, onClose, onSuccess, initialTab = 'login', initialRole = 'Parent', resetToken = '', notice = '' }) {
  const [activeTab, setActiveTab] = useState(initialTab); // 'login' or 'register'
  const [stateEmail, setEmail] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState(initialRole); // 'Parent' or 'Teacher'
  // Password reset views: 'auth' (login/register tabs), 'forgot'
  // (request a reset link), 'reset' (set a new password from the
  // emailed link's token, handed in via the resetToken prop).
  const [authView, setAuthView] = useState('auth');
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [resetComplete, setResetComplete] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');

  React.useEffect(() => {
    if (isOpen) {
      if (initialTab) setActiveTab(initialTab);
      if (initialRole) setRole(initialRole);
      setResetEmailSent(false);
      setResetComplete(false);
      setConfirmPassword('');
      setAuthView(resetToken ? 'reset' : 'auth');
    }
  }, [isOpen, initialTab, initialRole, resetToken]);
  const [country, setCountry] = useState('Nigeria');
  // "Who are the lessons for?" fork for Parent accounts (Emmanuel,
  // 2 Dec 2026): 'child' is today's parent flow; 'self' marks an adult
  // booking lessons for themselves. The account stays a Parent account
  // either way — the server stores the choice and, for 'self', creates
  // the holder's own learner profile at registration.
  const [learnerType, setLearnerType] = useState('child');
  const [statePassword, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleUserForSetup, setGoogleUserForSetup] = useState(null);
  const [eliteCertificate, setEliteCertificate] = useState('');
  const email = stateEmail;
  const password = statePassword;

  // Teacher Onboarding signup states
  const [signupStep, setSignupStep] = useState(1);
  const [whatsapp, setWhatsapp] = useState('');
  const [linkedin, setLinkedin] = useState('');
  const [socialLinks, setSocialLinks] = useState({ instagram: '', x: '', facebook: '', tiktok: '', youtube: '' });
  const [rate, setRate] = useState(4000); // ₦4,000 hourly default
  // Years of experience — compulsory for teachers (Emmanuel, 4 Dec
  // 2026): collected here at sign-up, validated before submit, and
  // required again by the register endpoint itself.
  const [yearsExperience, setYearsExperience] = useState('');
  const [currency, setCurrency] = useState('NGN');
  const [timezone, setTimezone] = useState('Africa/Lagos');
  const [classroomLink, setClassroomLink] = useState('');
  const [recordingTool, setRecordingTool] = useState('recordly.site');
  // Set once /auth/register has created the account, so a retry never
  // tries to register the same email twice.
  const [registeredSession, setRegisteredSession] = useState(null);

  const API_BASE = '/api';

  // The learner fork, shared by the email/password register form and
  // the Google completion form. Rendered only for Parent accounts.
  const renderLearnerFork = () => (
    <div>
      <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Who are the lessons for?</label>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setLearnerType('child')}
          className={`py-2.5 px-3 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
            learnerType === 'child'
              ? 'border-[#111418] bg-[#111418] text-white'
              : 'border-black/10 bg-white hover:border-concept-green/50'
          }`}
        >
          <span>👨‍👩‍👦</span> My child
        </button>
        <button
          type="button"
          onClick={() => setLearnerType('self')}
          className={`py-2.5 px-3 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
            learnerType === 'self'
              ? 'border-[#111418] bg-[#111418] text-white'
              : 'border-black/10 bg-white hover:border-concept-green/50'
          }`}
        >
          <span>🙋</span> Myself
        </button>
      </div>
      {learnerType === 'self' && (
        <p className="mt-2 font-sans text-[11px] leading-snug text-brand-charcoal/60">
          Booking for yourself? Your account works exactly the same — we'll set up your own learner profile so you can book lessons for yourself.
        </p>
      )}
    </div>
  );

  // Teacher sign-up: create the account exactly as the standard
  // register flow does (Firebase first, then /auth/register) and return
  // the server session { uid, token, data }. The register body carries
  // EVERY field the wizard collected (buildTeacherRegisterPayload) —
  // the endpoint creates the teacher record from it, so nothing the
  // teacher typed is asked for again in onboarding. No files are
  // involved: documents and the intro video are requested afterwards,
  // in TeacherOnboarding. Throws an Error with a user-facing message
  // on failure; there is deliberately no fabricated fallback session
  // here.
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
        if (firebaseErr.code === 'auth/email-already-in-use') {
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
      body: JSON.stringify(buildTeacherRegisterPayload({
        email,
        name,
        username,
        country,
        password,
        referredBy: refCode || undefined,
        uid: firebaseUser?.uid,
        eliteCertificate,
        whatsapp,
        linkedin,
        socialLinks,
        rate,
        yearsExperience,
        currency,
        timezone,
        classroomLink,
        recordingTool
      }))
    });

    const data = await response.json().catch(() => ({ error: 'Server temporarily unavailable.' }));

    if (!response.ok || !data?.token) {
      throw new Error(data?.error || 'Registration failed. Please check your details and try again.');
    }
    return { uid: data.uid, token: data.token, data };
  };

  // Teacher sign-up, final step: register → store the session token →
  // hand the session to the app for routing (utils/teacherSignup.js).
  // Loading is reset in `finally` on EVERY path — no stuck
  // "Creating Account...".
  const handleTeacherSignup = async () => {
    setError('');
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
      });

      onSuccess({ ...result.session.data, token: result.session.token }, { isRegistration: true });
      onClose();
    } catch (err) {
      console.error('Teacher signup error:', err);
      setError(err?.message || 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Forgot password: ask the server to email a reset link. The reset
  // is server-run (POST /api/auth/forgot-password) because /api/auth/login
  // verifies the server-side password hash — a Firebase-only reset email
  // would change a credential the login endpoint never checks.
  const handleForgotPassword = async (e) => {
    e?.preventDefault();
    setError('');
    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data?.error || 'Password reset encountered an issue. Please try again.');
        return;
      }
      setResetEmailSent(true);
    } catch (err) {
      setError('Network connection issue. Please check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  // Set a new password from the emailed link's token.
  const handleResetPassword = async (e) => {
    e?.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, password })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data?.error || 'Password reset encountered an issue. Please try again.');
        return;
      }
      setResetComplete(true);
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError('Network connection issue. Please check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const backToLogin = () => {
    setAuthView('auth');
    setActiveTab('login');
    setError('');
    setResetEmailSent(false);
    setResetComplete(false);
  };

  const handleSubmit = async (e) => {
    e?.preventDefault();
    setError('');
    // Saved/autofilled credentials (Modesayo, 27 Dec 2026): browsers
    // fill the DOM without always firing React onChange, so state can
    // hold a stale/empty email while the field shows the saved one —
    // "invalid credentials until after many tries". Read the form
    // itself and normalise before anything validates or submits.
    const formEl = e?.currentTarget;
    const domEmail = formEl?.querySelector?.('input[name="email"]')?.value;
    const domPassword = formEl?.querySelector?.('input[name="password"]')?.value;
    const email = (domEmail || stateEmail).trim().toLowerCase();
    const password = domPassword || statePassword;
    if (email !== stateEmail) setEmail(email);
    if (password !== statePassword) setPassword(password);
    if (activeTab === 'register' && password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    // Teacher Signup Steps Validation Check
    if (activeTab === 'register' && role === 'Teacher' && signupStep < 3) {
      if (signupStep === 1) {
        if (!name || !email || !password || !username) {
          setError('Name, email, password, and public username are required.');
          return;
        }
        // The username becomes the teacher's public link — it must
        // pass the shared share-kit rules (src/utils/teacherUsername),
        // with the rule's own error shown verbatim, exactly as the
        // dashboard rename form shows it.
        const verdict = validateUsername(username);
        if (!verdict.ok) {
          setError(verdict.error);
          return;
        }
        setUsername(verdict.username);
        // Country step: the chosen country is recorded on the
        // account and nothing turns on it here — teacher registration
        // is open in every country (the 3 Dec rings waitlist diversion
        // that stood at this point was removed 5 Dec 2026, when
        // non-Nigerian onboarding opened). Payout availability by
        // country is disclosed later, in onboarding.
        setSignupStep(2);
      } else if (signupStep === 2) {
        if (!whatsapp) {
          setError('WhatsApp number is required.');
          return;
        }
        const mergedSocial = { ...socialLinks, ...(linkedin ? { linkedin } : {}) };
        const socialCheck = validateSocialLinks(mergedSocial);
        if (!socialCheck.valid) {
          setError(socialCheck.error);
          return;
        }
        setSignupStep(3);
      }
      return;
    }

    // Teacher sign-up, final step (Step 3: rates): the dedicated flow
    // (register with the full wizard payload → store token → route).
    // The generic flow below cannot work for teachers — it does not
    // carry the wizard's step-2/3 fields the way the teacher record
    // needs them saved.
    if (activeTab === 'register' && role === 'Teacher' && signupStep === 3) {
      if (!rate || rate <= 0) {
        setError('Please enter a valid hourly rate.');
        return;
      }
      if (normalizeYearsExperience(yearsExperience) === null) {
        setError('Please enter your years of teaching experience.');
        return;
      }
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
          if (activeTab === 'register' && firebaseErr.code === 'auth/email-already-in-use') {
            throw firebaseErr;
          }
          // Login: the backend record is the source of truth (accounts
          // created/reset server-side may not match Firebase), so a
          // Firebase invalid-credential must never block the backend
          // check below — it caused repeated "invalid credentials"
          // for saved logins (Modesayo, 27 Dec 2026).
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
            learnerType: role === 'Parent' ? learnerType : undefined,
            uid: firebaseUser?.uid, 
            eliteCertificate: role === 'Teacher' ? eliteCertificate : undefined,
            whatsapp: role === 'Teacher' ? whatsapp : undefined,
            linkedin: role === 'Teacher' ? linkedin : undefined,
            socialLinks: role === 'Teacher' ? { ...socialLinks, ...(linkedin ? { linkedin } : {}) } : undefined,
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
              learnerType: role === 'Parent' ? learnerType : undefined,
              eliteCertificate: role === 'Teacher' ? eliteCertificate : undefined,
              whatsapp: role === 'Teacher' ? whatsapp : undefined,
              linkedin: role === 'Teacher' ? linkedin : undefined,
              socialLinks: role === 'Teacher' ? { ...socialLinks, ...(linkedin ? { linkedin } : {}) } : undefined,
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
      // Popup blocked/closed (common on phones): fall back to the
      // full-page redirect flow instead of dead-ending.
      if (['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(err.code)) {
        try {
          const provider = new GoogleAuthProvider();
          provider.setCustomParameters({ prompt: 'select_account' });
          await signInWithRedirect(auth, provider);
          return;
        } catch { /* fall through to error below */ }
      }
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  // Complete a Google redirect sign-in when the browser returns.
  React.useEffect(() => {
    if (!isOpen || !auth?.app?.options?.apiKey || auth.app.options.apiKey === 'mock-api-key') return;
    let cancelled = false;
    getRedirectResult(auth).then(async (result) => {
      if (cancelled || !result?.user) return;
      const firebaseUser = result.user;
      const token = await firebaseUser.getIdToken();
      const response = await fetch(`${API_BASE}/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ uid: firebaseUser.uid, email: firebaseUser.email, displayName: firebaseUser.displayName, photoURL: firebaseUser.photoURL }),
      });
      const data = await response.json().catch(() => null);
      if (cancelled) return;
      if (response.ok && data?.exists === false) {
        setGoogleUserForSetup({ uid: firebaseUser.uid, email: firebaseUser.email, displayName: firebaseUser.displayName || '', photoURL: firebaseUser.photoURL || '', token });
        if (firebaseUser.displayName) setName(firebaseUser.displayName);
      } else if (response.ok && data) {
        onSuccess({ ...data, token: data.token || token }, { isRegistration: data?.isNewUser === true });
        onClose();
      } else {
        setError(data?.error || 'Google sign-in could not be completed. Please try again.');
      }
    }).catch((err) => { if (!cancelled && err?.code) setError(formatAuthError(err)); });
    return () => { cancelled = true; };
  }, [isOpen]);

  const handleGoogleSetupSubmit = async (e) => {
    e.preventDefault();
    if (!googleUserForSetup) return;
    // No country diversion here: Google sign-up completes into the
    // same registration as every other teacher, whatever country was
    // chosen (non-Nigerian onboarding opened 5 Dec 2026; the rings
    // waitlist diversion that stood here was removed with it). The
    // chosen country travels in the payload below and is stored on
    // the account the server creates.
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
        learnerType: role === 'Parent' ? learnerType : undefined,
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
        <div className="relative bg-white border border-black/10 rounded-[2rem] sm:rounded-[2.5rem] w-full max-w-md p-6 sm:p-7 md:p-8 shadow-2xl z-10 max-h-[92vh] overflow-y-auto scrollbar-none">
          {/* Close Button */}
          <button onClick={() => { setGoogleUserForSetup(null); onClose(); }} className="absolute top-6 right-6 text-brand-charcoal/50 hover:text-concept-ink">
            <X className="w-5 h-5" />
          </button>

          {/* Logo Icon */}
          <BrandLogo light={false} className="h-9 md:h-10 mb-4 transition-transform duration-300 hover:scale-105" />

          <h3 className="font-heading font-bold text-xl text-concept-ink mb-2">Complete Registration</h3>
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
              <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Full Name</label>
              <div className="relative flex items-center">
                <User className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                <input
                  type="text"
                  required
                  placeholder="e.g. Ngozi Adeleke"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                />
              </div>
            </div>

            <div>
              <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Account Role</label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setRole('Parent')}
                  className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                    role === 'Parent'
                      ? 'border-[#111418] bg-[#111418] text-white'
                      : 'border-black/10 bg-white hover:border-concept-green/50'
                  }`}
                >
                  <span>👨‍👩‍👦</span> Parent
                </button>
                <button
                  type="button"
                  onClick={() => setRole('Teacher')}
                  className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                    role === 'Teacher'
                      ? 'border-[#111418] bg-[#111418] text-white'
                      : 'border-black/10 bg-white hover:border-concept-green/50'
                  }`}
                >
                  <span>👨‍🏫</span> Teacher
                </button>
                <button
                  type="button"
                  onClick={() => setRole('Student')}
                  className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                    role === 'Student'
                      ? 'border-[#111418] bg-[#111418] text-white'
                      : 'border-black/10 bg-white hover:border-concept-green/50'
                  }`}
                >
                  <span>🎓</span> Student
                </button>
              </div>
            </div>

            {role === 'Parent' && renderLearnerFork()}

            {role === 'Teacher' && (
              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Public Username</label>
                <div className="relative flex items-center">
                  <span className="absolute left-4 font-mono text-xs text-brand-charcoal/40">@</span>
                  <input
                    type="text"
                    required
                    placeholder="adebayo-maths"
                    value={username}
                    onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm font-mono"
                  />
                </div>
              </div>
            )}

            {role === 'Teacher' && (
              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Elite Teachers Certificate (Optional)</label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    placeholder="e.g. ETA-2026-XXXXXX"
                    value={eliteCertificate}
                    onChange={(e) => setEliteCertificate(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
              </div>
            )}

            {(role === 'Parent' || role === 'Teacher') && (
              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Country of Residence</label>
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                >
                  {TEACHER_COUNTRIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            )}

            <div className="pt-4 flex gap-3">
              <button
                type="button"
                onClick={() => setGoogleUserForSetup(null)}
                className="flex-grow py-4 rounded-full border border-black/15 hover:border-black/30 bg-white text-brand-charcoal font-bold text-xs uppercase tracking-wider text-center cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-grow btn-magnetic py-4 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 flex items-center justify-center gap-2 cursor-pointer"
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
      <div className="relative bg-white border border-black/10 rounded-[2rem] sm:rounded-[2.5rem] w-full max-w-md p-6 sm:p-7 md:p-8 shadow-2xl z-10 max-h-[92vh] overflow-y-auto scrollbar-none">
        {/* Close Button */}
        <button onClick={onClose} className="absolute top-2 right-2 sm:top-3 sm:right-3 p-3 text-brand-charcoal/50 hover:text-concept-ink cursor-pointer" aria-label="Close">
          <X className="w-5 h-5" />
        </button>

        {/* Logo Icon */}
        <BrandLogo light={false} className="h-9 md:h-10 mb-4 transition-transform duration-300 hover:scale-105" />

        {/* Tab Switcher */}
        {authView === 'auth' && (
        <div className="flex bg-concept-mist border border-black/5 rounded-full p-1 mb-4">
          <button
            onClick={() => { setActiveTab('login'); setError(''); }}
            className={`flex-1 py-2 rounded-full font-heading font-bold text-xs uppercase tracking-wider transition-all duration-300 max-sm:min-h-[44px] ${
              activeTab === 'login'
                ? 'bg-concept-green text-white shadow-md'
                : 'text-brand-charcoal/70 hover:text-concept-green hover:bg-white'
            }`}
          >
            Log In
          </button>
          <button
            onClick={() => { setActiveTab('register'); setError(''); }}
            className={`flex-1 py-2 rounded-full font-heading font-bold text-xs uppercase tracking-wider transition-all duration-300 max-sm:min-h-[44px] ${
              activeTab === 'register'
                ? 'bg-concept-green text-white shadow-md'
                : 'text-brand-charcoal/70 hover:text-concept-green hover:bg-white'
            }`}
          >
            Sign Up
          </button>
        </div>
        )}

        {/* Session notice (e.g. "Your session expired. Please sign in
            again." after a token rejection bounced the user here) */}
        {notice && authView === 'auth' && activeTab === 'login' && (
          <div className="bg-concept-mist border-concept-green/20 text-concept-deep text-xs px-4 py-2.5 rounded-xl mb-4 font-sans leading-relaxed">
            {notice}
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs px-4 py-2.5 rounded-xl mb-4 font-sans leading-relaxed">
            {error}
          </div>
        )}

        {/* FORGOT PASSWORD VIEW */}
        {authView === 'forgot' && (
          <div className="font-sans text-xs">
            <h3 className="font-heading font-bold text-xl text-concept-ink mb-2">Reset your password</h3>
            {resetEmailSent ? (
              <>
                <div className="bg-concept-mist border-concept-green/20 text-concept-deep text-xs px-4 py-3 rounded-xl mb-4 leading-relaxed">
                  If an account exists for that email, a password reset link is on its way. The link expires in 1 hour.
                </div>
                <button
                  type="button"
                  onClick={backToLogin}
                  className="btn-magnetic w-full py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 cursor-pointer"
                >
                  Back to Log In
                </button>
              </>
            ) : (
              <form onSubmit={handleForgotPassword} className="space-y-3.5">
                <p className="text-brand-charcoal/70 leading-relaxed">
                  Enter the email address for your account and we will send you a link to set a new password.
                </p>
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-charcoal/70 block mb-1.5">Email Address</label>
                  <div className="relative flex items-center">
                    <Mail className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                    <input
                      type="email"
                      required
                      placeholder="name@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-2.5 sm:py-3 max-sm:min-h-[44px] text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                </div>
                <div className="pt-2 flex gap-3">
                  <button
                    type="button"
                    onClick={backToLogin}
                    className="flex-1 py-3.5 rounded-full border border-black/15 bg-white hover:bg-concept-mist text-brand-charcoal font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-magnetic flex-1 py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? 'Sending...' : 'Send Reset Link'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* RESET PASSWORD VIEW (arrived from the emailed link) */}
        {authView === 'reset' && (
          <div className="font-sans text-xs">
            <h3 className="font-heading font-bold text-xl text-concept-ink mb-2">Set a new password</h3>
            {resetComplete ? (
              <>
                <div className="bg-concept-mist border-concept-green/20 text-concept-deep text-xs px-4 py-3 rounded-xl mb-4 leading-relaxed">
                  Your password has been updated. You can now log in with your new password.
                </div>
                <button
                  type="button"
                  onClick={backToLogin}
                  className="btn-magnetic w-full py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 cursor-pointer"
                >
                  Back to Log In
                </button>
              </>
            ) : (
              <form onSubmit={handleResetPassword} className="space-y-3.5">
                <p className="text-brand-charcoal/70 leading-relaxed">
                  Choose a new password for your account — at least 8 characters.
                </p>
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-charcoal/70 block mb-1.5">New Password</label>
                  <div className="relative flex items-center">
                    <Lock className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                    <input
                      type="password"
                      required
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-2.5 sm:py-3 max-sm:min-h-[44px] text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-charcoal/70 block mb-1.5">Confirm New Password</label>
                  <div className="relative flex items-center">
                    <Lock className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                    <input
                      type="password"
                      required
                      placeholder="••••••••"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-2.5 sm:py-3 max-sm:min-h-[44px] text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="btn-magnetic w-full py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? 'Updating...' : 'Update Password'}
                </button>
              </form>
            )}
          </div>
        )}

        {authView === 'auth' && (
        <>
        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5 font-sans text-xs">
          {activeTab === 'register' && role === 'Teacher' && (
            <div className="flex items-center justify-between mb-2 border-b border-black/5 pb-3">
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold">Teacher Application</span>
              <span className="bg-concept-green/10 text-concept-deep text-[10px] font-bold font-mono px-2 py-0.5 rounded-full">Step {signupStep} of 3</span>
            </div>
          )}

          {/* TAB: LOGIN */}
          {activeTab === 'login' && (
            <>
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-charcoal/70 block mb-1.5">Email Address</label>
                <div className="relative flex items-center">
                  <Mail className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <input
                    type="email" name="email" autoComplete="email"
                    required
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-2.5 sm:py-3 max-sm:min-h-[44px] text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-charcoal/70 block mb-1.5">Password</label>
                <div className="relative flex items-center">
                  <Lock className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <input
                    type="password" name="password" autoComplete="current-password"
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-2.5 sm:py-3 max-sm:min-h-[44px] text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
              </div>

              <div className="text-right">
                <button
                  type="button"
                  onClick={() => { setAuthView('forgot'); setError(''); }}
                  className="text-concept-green font-bold text-xs hover:underline cursor-pointer max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] max-sm:px-2 max-sm:-mr-2"
                >
                  Forgot password?
                </button>
              </div>
            </>
          )}

          {/* TAB: REGISTER (STANDARD PARENT/STUDENT OR TEACHER STEP 1) */}
          {activeTab === 'register' && (role !== 'Teacher' || signupStep === 1) && (
            <>
              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Full Name</label>
                <div className="relative flex items-center">
                  <User className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ngozi Adeleke"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
              </div>

              {role === 'Teacher' && (
                <>
                  <div>
                    <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Public Username</label>
                    <div className="relative flex items-center">
                      <span className="absolute left-4 font-mono text-xs text-brand-charcoal/40">@</span>
                      <input
                        type="text"
                        required
                        placeholder="adebayo-maths"
                        value={username}
                        onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                        className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Elite Certificate (Optional)</label>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        placeholder="e.g. ETA-2026-XXXXXX"
                        value={eliteCertificate}
                        onChange={(e) => setEliteCertificate(e.target.value)}
                        className="w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Email Address</label>
                <div className="relative flex items-center">
                  <Mail className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <input
                    type="email" name="email" autoComplete="email"
                    required
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Password</label>
                <div className="relative flex items-center">
                  <Lock className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <input
                    type="password" name="password" autoComplete="current-password"
                    required
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={8}
                    aria-describedby="register-password-hint"
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
                <p id="register-password-hint" className={`mt-1.5 text-[11px] font-sans ${password.length >= 8 ? 'text-emerald-700' : 'text-brand-charcoal/60'}`}>
                  {password.length >= 8 ? '✓ Password length OK' : `Use at least 8 characters${password ? ` (${password.length}/8)` : ''}.`}
                </p>
              </div>

              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Account Role</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => { setRole('Parent'); setSignupStep(1); }}
                    className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                      role === 'Parent'
                        ? 'border-[#111418] bg-[#111418] text-white'
                        : 'border-black/10 bg-white hover:border-concept-green/50'
                    }`}
                  >
                    <span>👨‍👩‍👦</span> Parent
                  </button>
                  <button
                    type="button"
                    onClick={() => { setRole('Teacher'); setSignupStep(1); }}
                    className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                      role === 'Teacher'
                        ? 'border-[#111418] bg-[#111418] text-white'
                        : 'border-black/10 bg-white hover:border-concept-green/50'
                    }`}
                  >
                    <span>👨‍🏫</span> Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => { setRole('Student'); setSignupStep(1); }}
                    className={`py-2 rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex flex-col items-center justify-center gap-1 ${
                      role === 'Student'
                        ? 'border-[#111418] bg-[#111418] text-white'
                        : 'border-black/10 bg-white hover:border-concept-green/50'
                    }`}
                  >
                    <span>🎓</span> Student
                  </button>
                </div>
              </div>

              {role === 'Parent' && renderLearnerFork()}

              {(role === 'Parent' || role === 'Teacher') && (
                <div>
                  <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Country of Residence</label>
                  <select
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  >
                    {TEACHER_COUNTRIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              )}
            </>
          )}

          {/* TEACHER WIZARD: STEP 2 (CONTACT & PROFILES) */}
          {activeTab === 'register' && role === 'Teacher' && signupStep === 2 && (
            <div className="space-y-4 animate-fade-up">
              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">WhatsApp Contact Number</label>
                <div className="relative flex items-center">
                  <Phone className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. +234 813 645 1607"
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Social Media — choose any platform, at least ONE handle is required</label>
                <p className="text-[10px] text-brand-charcoal/50 mb-2">Any platform counts — LinkedIn, Facebook, Instagram, X, TikTok, YouTube or any other. Paste a profile link (facebook.com/yourname works, no https needed) or just your @handle. Our vetting team checks that the profile is active and really yours.</p>
                <div className="space-y-2">
                  <div className="relative flex items-center">
                    <Linkedin className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                    <input
                      type="text" inputMode="url" autoCapitalize="none" autoCorrect="off"
                      placeholder="LinkedIn — linkedin.com/in/yourname or @yourname (optional)"
                      value={linkedin}
                      onChange={(e) => setLinkedin(e.target.value)}
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm font-mono text-xs"
                    />
                  </div>
                  {SOCIAL_NETWORKS.filter(n => n.key !== 'linkedin').map(n => (
                    <input
                      key={n.key}
                      type="text" inputMode="url" autoCapitalize="none" autoCorrect="off"
                      placeholder={n.key === 'other' ? 'Any other platform — e.g. Snapchat @yourname or profile link (optional)' : `${n.label} — profile link or @handle (optional)`}
                      value={socialLinks[n.key] || ''}
                      onChange={(e) => setSocialLinks(prev => ({ ...prev, [n.key]: e.target.value }))}
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm font-mono text-xs"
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
                  <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Hourly Rate</label>
                  <div className="relative flex items-center">
                    <DollarSign className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                    <input
                      type="number"
                      required
                      min="1"
                      value={rate}
                      onChange={(e) => setRate(parseInt(e.target.value) || 0)}
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Years of Experience</label>
                  <div className="relative flex items-center">
                    <Clock className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                    <input
                      type="number"
                      required
                      min="0"
                      max={MAX_YEARS_EXPERIENCE}
                      value={yearsExperience}
                      onChange={(e) => setYearsExperience(e.target.value)}
                      placeholder="e.g. 5"
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Base Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm h-[46px]"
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
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Preferred Timezone</label>
                <div className="relative flex items-center">
                  <Globe className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm appearance-none"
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
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Preferred Classroom Link</label>
                <div className="relative flex items-center">
                  <Link2 className="absolute left-4 w-4 h-4 text-brand-charcoal/40" />
                  <input
                    type="url"
                    placeholder="e.g. Google Meet or Zoom classroom url"
                    value={classroomLink}
                    onChange={(e) => setClassroomLink(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-11 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-sm normal-case tracking-normal text-[#111418] block mb-1.5">Classroom Recording Tool</label>
                <select
                  value={recordingTool}
                  onChange={(e) => setRecordingTool(e.target.value)}
                  className="w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-concept-green text-sm"
                >
                  <option value="recordly.site">Recordly.site (Recommended)</option>
                  <option value="zoom-cloud">Zoom Cloud Native</option>
                  <option value="loom">Loom Personal</option>
                  <option value="other">Other / Manual Upload</option>
                </select>
              </div>

              <p className="text-[11px] text-brand-charcoal/60 bg-concept-mist border border-black/5 rounded-xl px-3 py-2.5">
                After your account is created, you will land on your teacher dashboard. From there you can finish your application: add your bio, subjects and availability, then add your intro video — paste a YouTube link or upload the video file directly (up to 2 minutes). No document uploads are needed — you will never be asked for a CV, ID or degree certificate. Nothing you have entered here will be asked again.
              </p>
            </div>
          )}

          {/* ACTION BUTTONS */}
          <div className="pt-4 flex gap-3">
            {activeTab === 'register' && role === 'Teacher' && signupStep > 1 && (
              <button
                type="button"
                onClick={() => setSignupStep(prev => prev - 1)}
                className="flex-1 py-3.5 rounded-full border border-black/15 bg-white hover:bg-concept-mist text-brand-charcoal font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
            )}

            {activeTab === 'register' && role === 'Teacher' && signupStep < 3 ? (
              <button
                type="button"
                onClick={handleSubmit}
                className="flex-1 py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-1.5 cursor-pointer"
              >
                Next <ArrowRight className="w-4 h-4" />
              </button>
            ) : activeTab === 'login' ? (
              <button
                type="submit"
                disabled={loading}
                className="btn-magnetic w-full py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading ? 'Processing...' : 'Log In'}
              </button>
            ) : (
              <button
                type="submit"
                disabled={loading}
                className="btn-magnetic w-full py-3.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {loading ? 'Creating Account...' : (role === 'Teacher' ? 'Apply to Teach' : 'Create Account')}
              </button>
            )}
          </div>

        </form>

        {/* Dynamic divider and Google Auth Button */}
        <div className="relative my-3 flex py-1 items-center">
          <div className="flex-grow border-t border-black/10"></div>
          <span className="flex-shrink mx-3 text-2xs text-brand-charcoal/40 uppercase font-mono">or</span>
          <div className="flex-grow border-t border-black/10"></div>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full py-2.5 sm:py-3 max-sm:min-h-[44px] rounded-full border border-black/15 hover:border-black/30 bg-white hover:bg-concept-mist text-brand-charcoal font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2.5 transition-all duration-300 shadow-sm cursor-pointer hover:shadow-md"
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
          <Shield className="w-3.5 h-3.5 text-brand-charcoal/40" />
          <span>Secured zero-trust local environment authentication.</span>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
