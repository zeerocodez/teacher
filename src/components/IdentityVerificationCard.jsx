import { useState, useEffect, useCallback } from 'react';
import { ShieldCheck, Camera, RefreshCw, CheckCircle2, AlertTriangle, Clock, XCircle } from 'lucide-react';
import { fetchVerificationStatus, VERIFICATION_CARD_ID } from '../utils/verificationStatus';

// ── Automated identity verification (Dojah) ─────────────────────────────────
// Lets a teacher verify their government identity from the dashboard:
// NIN checked against the national identity database + a live selfie
// matched against the government photo, with a liveness check. On a pass
// the server records the result and the Government ID grade criterion is
// met automatically — no document upload or admin eyeball needed.
//
// The card renders NOTHING while the feature is off (the server reports
// enabled:false until DOJAH_APP_ID / DOJAH_SECRET_KEY are configured), so
// deploying this changes nothing for teachers until the keys exist.
//
// Privacy, stated to the teacher and enforced by the server: the NIN and
// the selfie are sent to the verification provider for the check and are
// never stored by EduVistar — only the result and its reference are kept.

const API_BASE = '/api';

const CHECK_LABELS = {
  nin: 'NIN check',
  ninSelfie: 'NIN + selfie match',
  liveness: 'Liveness check',
};

function statusChip(status) {
  switch (status) {
    case 'verified':
      return { text: 'Verified', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200', Icon: CheckCircle2 };
    case 'pending':
      return { text: 'Processing', classes: 'bg-sky-50 text-sky-800 border-sky-200', Icon: Clock };
    case 'review':
      return { text: 'Needs review', classes: 'bg-amber-50 text-amber-800 border-amber-200', Icon: AlertTriangle };
    case 'failed':
      return { text: 'Did not pass', classes: 'bg-red-50 text-red-800 border-red-200', Icon: XCircle };
    case 'error':
      return { text: 'Service issue', classes: 'bg-concept-green/5 text-concept-ink/70 border-concept-deep/15', Icon: AlertTriangle };
    default:
      return { text: 'Not started', classes: 'bg-concept-green/5 text-concept-ink/60 border-concept-deep/10', Icon: Clock };
  }
}

// Downscale a captured photo before sending: the provider needs a clear
// face, not a 12-megapixel original, and a smaller payload fails less
// often on mobile connections.
function fileToSelfieBase64(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 720;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that photo.')); };
    img.src = url;
  });
}

export default function IdentityVerificationCard() {
  const [enabled, setEnabled] = useState(null); // null = still loading
  const [verification, setVerification] = useState(null);
  const [consent, setConsent] = useState(false);
  const [nin, setNin] = useState('');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(null); // { kind: 'error' | 'info', text }

  const authHeaders = () => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const refreshStatus = useCallback(async () => {
    try {
      const result = await fetchVerificationStatus();
      setEnabled(result.enabled);
      if (result.verification) setVerification(result.verification);
    } catch {
      // Leave the card hidden rather than show a broken control.
      setEnabled(false);
    }
  }, []);

  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  const post = async (path, body) => {
    const res = await fetch(`${API_BASE}${path}`, { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    return { res, data };
  };

  const applyResult = (data) => {
    if (data?.verification) setVerification(data.verification);
  };

  const runNinCheck = async () => {
    setNotice(null);
    setBusy('nin');
    try {
      const { res, data } = await post('/verification/nin', { nin: nin.trim(), consent });
      applyResult(data);
      if (!res.ok) setNotice({ kind: 'error', text: data?.error || 'The NIN check could not be completed.' });
    } catch {
      setNotice({ kind: 'error', text: 'Network problem — the check was not run. Please try again.' });
    } finally { setBusy(''); }
  };

  const runSelfieChecks = async () => {
    setNotice(null);
    if (!selfieDataUrl) { setNotice({ kind: 'error', text: 'Take or choose a selfie first, then run the selfie checks.' }); return; }
    const base64 = selfieDataUrl.split(',')[1] || '';
    setBusy('liveness');
    try {
      const live = await post('/verification/liveness', { image: base64, consent });
      applyResult(live.data);
      if (!live.res.ok) { setNotice({ kind: 'error', text: live.data?.error || 'The liveness check could not be completed.' }); return; }
      if (live.data?.verification?.checks?.liveness?.status === 'failed') {
        setNotice({ kind: 'error', text: 'The liveness check did not pass, so the selfie match was not run. Retake the selfie live, in good light, and try again.' });
        return;
      }
      setBusy('ninSelfie');
      const match = await post('/verification/nin-selfie', { nin: nin.trim(), selfieImage: base64, consent });
      applyResult(match.data);
      if (!match.res.ok) setNotice({ kind: 'error', text: match.data?.error || 'The selfie match could not be completed.' });
    } catch {
      setNotice({ kind: 'error', text: 'Network problem — the check was not completed. Please try again.' });
    } finally { setBusy(''); }
  };

  const onSelfieFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    try {
      setSelfieDataUrl(await fileToSelfieBase64(file));
    } catch {
      setNotice({ kind: 'error', text: 'Could not read that photo. Please try another one.' });
    }
  };

  if (enabled !== true) return null;

  const overall = verification?.status || 'none';
  const checks = verification?.checks || {};
  const OverallChip = statusChip(overall);
  const ninDigitsOk = /^\d{11}$/.test(nin.trim());
  const canRun = consent && !busy;

  return (
    <section id={VERIFICATION_CARD_ID} className="bg-white border border-concept-deep/10 rounded-[1.5rem] p-5 sm:p-6 shadow-sm" aria-label="Verify your identity">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-heading font-bold text-base text-concept-deep flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-concept-green" /> Verify Your Identity
        </h3>
        <span className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${OverallChip.classes}`}>
          <OverallChip.Icon className="w-3 h-3" /> {OverallChip.text}
        </span>
      </div>

      <p className="mt-2 font-sans text-xs text-concept-ink/70 leading-relaxed">
        Verify once, from your phone: we check your National Identification Number (NIN) against the national
        identity database and match a live selfie to the photo on that record, via our verification partner Dojah.
        When it passes, your <strong>Government ID</strong> grade criterion above is met automatically — no document
        upload needed. Your NIN and selfie are used only for this check and are <strong>never stored</strong> by
        EduVistar; we keep only the result and its reference number.
      </p>

      {verification?.verifiedName && overall === 'verified' && (
        <p className="mt-3 font-sans text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
          Identity verified — name on the national record: {verification.verifiedName}
        </p>
      )}
      {overall === 'review' && (
        <p className="mt-3 font-sans text-xs font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          Your check needs a manual review by our team. You do not need to do anything else right now — we will update your status here.
        </p>
      )}
      {overall === 'failed' && (
        <p className="mt-3 font-sans text-xs font-bold text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
          The check did not pass yet. Confirm the NIN is exactly as printed on your NIN slip, and take the selfie in good light with your face uncovered — then try again.
        </p>
      )}
      {overall === 'pending' && (
        <p className="mt-3 font-sans text-xs font-bold text-sky-900 bg-sky-50 border border-sky-200 rounded-xl px-3 py-2">
          Your check is still processing, or one step is still outstanding. Complete any step below that has not passed, or refresh the status in a few moments.
        </p>
      )}

      {Object.keys(checks).length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {Object.entries(CHECK_LABELS).map(([key, label]) => {
            const c = checks[key];
            if (!c) return null;
            const chip = statusChip(c.status);
            return (
              <li key={key} className="flex items-center justify-between gap-2 font-sans text-xs text-concept-ink/80">
                <span>{label}</span>
                <span className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${chip.classes}`}>
                  <chip.Icon className="w-3 h-3" /> {chip.text}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {overall !== 'verified' && (
        <div className="mt-4 space-y-4">
          <label className="flex items-start gap-2.5 bg-concept-mist/60 border border-concept-deep/10 rounded-xl px-3.5 py-3 cursor-pointer">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 accent-emerald-700"
            />
            <span className="font-sans text-[11px] leading-relaxed text-concept-ink/80">
              I consent to EduVistar (Morichcare Educational Enterprise) verifying my identity under the Nigeria
              Data Protection Act 2023: my NIN will be checked against the NIMC database and my selfie matched
              against that record by Dojah, our verification provider. I understand only the result and its
              reference will be stored — not my NIN or selfie.
            </span>
          </label>

          <div>
            <label htmlFor="dojah-nin" className="font-heading font-bold text-xs text-concept-deep uppercase tracking-wider block mb-1.5">
              National Identification Number (NIN)
            </label>
            <input
              id="dojah-nin"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              value={nin}
              onChange={(e) => setNin(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="11-digit NIN"
              className="w-full sm:w-72 font-mono text-sm border border-concept-deep/20 rounded-xl px-3.5 py-2.5 max-sm:min-h-[44px] focus:outline-none focus:ring-2 focus:ring-concept-green/30"
            />
            {verification?.checks?.nin?.status === 'verified' && verification?.verifiedName && (
              <p className="mt-1.5 font-sans text-[11px] text-emerald-700 font-semibold">
                Name on the national record: {verification.verifiedName}. If this is not you, do not continue — contact support.
              </p>
            )}
          </div>

          <div>
            <span className="font-heading font-bold text-xs text-concept-deep uppercase tracking-wider block mb-1.5">
              Live selfie
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {selfieDataUrl ? (
                <img src={selfieDataUrl} alt="Your selfie preview" className="w-16 h-16 rounded-full object-cover border-2 border-concept-green" />
              ) : (
                <span className="w-16 h-16 rounded-full bg-concept-green/5 border border-concept-deep/10 flex items-center justify-center">
                  <Camera className="w-6 h-6 text-concept-deep/40" />
                </span>
              )}
              <label className="inline-flex items-center gap-1.5 py-2 px-3.5 max-sm:min-h-[44px] bg-white border border-concept-deep/25 text-concept-deep rounded-xl font-heading font-bold text-[11px] uppercase tracking-wider cursor-pointer hover:bg-concept-green/5 transition-all">
                <Camera className="w-3.5 h-3.5" /> {selfieDataUrl ? 'Retake selfie' : 'Take / choose selfie'}
                <input type="file" accept="image/*" capture="user" className="hidden" onChange={onSelfieFile} />
              </label>
              <span className="font-sans text-[11px] text-concept-ink/55 max-w-xs">
                Face the camera in good light, no glasses or cap. The photo is sent for the check only and is not kept.
              </span>
            </div>
          </div>

          {notice && (
            <p role="alert" className={`font-sans text-xs font-bold rounded-xl px-3 py-2 border ${notice.kind === 'error' ? 'text-red-800 bg-red-50 border-red-200' : 'text-concept-deep bg-concept-green/5 border-concept-deep/15'}`}>
              {notice.text}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canRun || !ninDigitsOk}
              onClick={runNinCheck}
              className="py-2.5 px-4 max-sm:min-h-[44px] bg-white border border-concept-deep/30 text-concept-deep rounded-xl font-heading font-bold text-xs uppercase tracking-wider disabled:opacity-40 hover:bg-concept-green/5 transition-all"
            >
              {busy === 'nin' ? 'Checking…' : 'Check NIN only'}
            </button>
            <button
              type="button"
              disabled={!canRun || !ninDigitsOk || !selfieDataUrl}
              onClick={runSelfieChecks}
              className="py-2.5 px-4 max-sm:min-h-[44px] bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider disabled:opacity-40 transition-all shadow-xs"
            >
              {busy === 'liveness' ? 'Checking liveness…' : busy === 'ninSelfie' ? 'Matching selfie…' : 'Verify selfie & match'}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={refreshStatus}
              className="inline-flex items-center gap-1.5 py-2.5 px-4 max-sm:min-h-[44px] bg-white border border-concept-deep/15 text-concept-ink/70 rounded-xl font-heading font-bold text-xs uppercase tracking-wider disabled:opacity-40 hover:bg-concept-green/5 transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh status
            </button>
          </div>
          {!consent && (
            <p className="font-sans text-[11px] text-concept-ink/50">Tick the consent box to enable the check buttons.</p>
          )}
        </div>
      )}
    </section>
  );
}
