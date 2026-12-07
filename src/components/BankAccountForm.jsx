import React, { useEffect, useState } from 'react';
import { ShieldCheck, Landmark, RefreshCw } from 'lucide-react';
import { FALLBACK_BANKS, bankNameForCode } from '../utils/banks';

// ── Payout bank account capture (Build 4) ─────────────────────────────────
// One component, two modes:
//   mode="collect" (teacher onboarding wizard): verifies the account name
//     live via POST /api/teachers/bank-account/resolve and reports the
//     verified details upward via onStateChange — NOTHING is saved by the
//     component; the wizard's submit carries the details and the server
//     re-verifies before storing. The account number is deliberately kept
//     OUT of the onboarding continuity draft (sensitive field).
//   mode="manage" (teacher dashboard settings): verifies, then saves via
//     POST /api/teachers/bank-account (the server re-resolves the name —
//     a client-supplied name is never trusted) and calls onSaved() so the
//     dashboard can refresh; the parent passes the masked `savedAccount`
//     view back down.
// Display rule in both modes: a saved account is shown MASKED (bank +
// last four digits + the name the bank returned) — the full number is
// never rendered.
export default function BankAccountForm({
  mode = 'manage',
  getAuthHeaders,
  savedAccount = null,
  onStateChange,
  onSaved,
}) {
  const [banks, setBanks] = useState(FALLBACK_BANKS);
  const [replacing, setReplacing] = useState(false);
  const [bankCode, setBankCode] = useState(FALLBACK_BANKS[0].code);
  const [accountNumber, setAccountNumber] = useState('');
  const [resolvedName, setResolvedName] = useState('');
  const [resolvedFor, setResolvedFor] = useState(null); // "number|code" the name was resolved for
  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const showForm = !savedAccount || replacing;
  const verificationKey = `${accountNumber}|${bankCode}`;
  const isVerified = resolvedName !== '' && resolvedFor === verificationKey;

  // Bank list: Paystack's own codes via our endpoint; the static major
  // banks remain if the fetch fails, so the picker never dead-ends.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/teachers/banks', { headers: getAuthHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && Array.isArray(data.banks) && data.banks.length > 0) {
          setBanks(data.banks);
          setBankCode((prev) => (data.banks.some((b) => b.code === prev) ? prev : data.banks[0].code));
        }
      } catch { /* fallback list already in state */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line
  }, []);

  // Report collect-mode state upward: 'saved' (an account is already on
  // file and not being replaced), 'empty', 'editing' (typed but not
  // verified), or 'verified' (with the details to submit).
  useEffect(() => {
    if (mode !== 'collect' || !onStateChange) return;
    if (savedAccount && !replacing) {
      onStateChange({ status: 'saved', details: null });
    } else if (isVerified) {
      onStateChange({
        status: 'verified',
        details: { accountNumber, bankCode, bankName: bankNameForCode(banks, bankCode) },
      });
    } else if (accountNumber === '' && !replacing) {
      onStateChange({ status: 'empty', details: null });
    } else {
      onStateChange({ status: 'editing', details: null });
    }
  }, [mode, onStateChange, savedAccount, replacing, isVerified, accountNumber, bankCode, banks]);

  const handleVerify = async () => {
    setError('');
    setNotice('');
    if (!/^\d{10}$/.test(accountNumber)) {
      setError('Enter the 10-digit account number.');
      return;
    }
    setVerifying(true);
    try {
      const res = await fetch('/api/teachers/bank-account/resolve', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ accountNumber, bankCode, bankName: bankNameForCode(banks, bankCode) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'That account could not be verified. Check the number and bank, then try again.');
        return;
      }
      setResolvedName(data.accountName || '');
      setResolvedFor(verificationKey);
      setNotice(data.simulated ? 'Verified (simulated in this environment).' : 'Account name confirmed by your bank.');
    } catch {
      setError('Network error while verifying the account. Nothing was saved — please try again.');
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = async () => {
    setError('');
    setSaving(true);
    try {
      const res = await fetch('/api/teachers/bank-account', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ accountNumber, bankCode, bankName: bankNameForCode(banks, bankCode) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'That account could not be saved. Nothing was stored — please try again.');
        return;
      }
      setReplacing(false);
      setAccountNumber('');
      setResolvedName('');
      setResolvedFor(null);
      if (onSaved) onSaved(data.bankAccount || null);
    } catch {
      setError('Network error while saving the account. Nothing was stored — please try again.');
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full bg-white border border-concept-deep/10 rounded-xl px-3 py-3 min-h-[44px] focus:outline-none focus:border-concept-green text-sm';
  const labelClass = 'block text-[10px] text-concept-ink/50 uppercase font-bold mb-1 tracking-wider';

  return (
    <div className="space-y-3">
      {savedAccount && !replacing && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between border border-emerald-200 bg-emerald-50/60 rounded-2xl px-4 py-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-heading font-bold text-sm text-concept-deep block">
                {savedAccount.bankName || 'Bank account'} · {savedAccount.accountNumberMasked}
              </span>
              <span className="font-sans text-xs text-concept-ink/70 block">
                {savedAccount.accountName} — name verified with the bank. Payouts go to this account.
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setReplacing(true); setError(''); setNotice(''); }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl border border-concept-deep/20 bg-white font-heading font-bold text-[11px] uppercase tracking-wider text-concept-deep hover:border-concept-green transition-colors shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Replace
          </button>
        </div>
      )}

      {showForm && (
        <div className="border border-concept-deep/10 bg-concept-mist/10 p-4 rounded-2xl space-y-3">
          <span className="font-mono text-[9px] text-concept-green font-bold tracking-widest uppercase flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5" /> {savedAccount ? 'New Bank Account' : 'Bank Account for Payouts'}
          </span>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Select Bank</label>
              <select
                value={bankCode}
                onChange={(e) => { setBankCode(e.target.value); setError(''); }}
                className={inputClass}
              >
                {banks.map((b) => (
                  <option key={b.code} value={b.code}>{b.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Account Number</label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="e.g. 0123456789 (10 digits)"
                maxLength={10}
                value={accountNumber}
                onChange={(e) => { setAccountNumber(e.target.value.replace(/\D/g, '')); setError(''); }}
                className={inputClass}
              />
            </div>
          </div>

          {isVerified && (
            <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl px-4 py-3">
              <span className="font-sans text-[10px] uppercase tracking-wider font-bold text-emerald-700 block">Account name at the bank</span>
              <span className="font-heading font-bold text-sm text-concept-deep block mt-0.5">{resolvedName}</span>
              <span className="font-sans text-xs text-concept-ink/70 block mt-0.5">
                {mode === 'manage'
                  ? 'If this is your name, save the account — payouts will go here.'
                  : 'If this is your name, you are set — the account is saved when you submit your application.'}
              </span>
            </div>
          )}

          {error && (
            <div className="font-sans text-xs font-bold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">{error}</div>
          )}
          {notice && !error && (
            <div className="font-sans text-xs font-bold text-emerald-700">{notice}</div>
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            {!isVerified ? (
              <button
                type="button"
                onClick={handleVerify}
                disabled={verifying || accountNumber.length !== 10}
                className="min-h-[44px] px-5 rounded-xl bg-concept-green hover:bg-concept-deep disabled:bg-concept-ink/20 text-white font-heading font-bold uppercase text-[11px] tracking-wider transition-colors"
              >
                {verifying ? 'Verifying…' : 'Verify Account Name'}
              </button>
            ) : mode === 'manage' ? (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="min-h-[44px] px-5 rounded-xl bg-concept-green hover:bg-concept-deep disabled:bg-concept-ink/20 text-white font-heading font-bold uppercase text-[11px] tracking-wider transition-colors"
              >
                {saving ? 'Saving…' : 'Save This Account'}
              </button>
            ) : null}
            {savedAccount && replacing && (
              <button
                type="button"
                onClick={() => { setReplacing(false); setAccountNumber(''); setResolvedName(''); setResolvedFor(null); setError(''); }}
                className="min-h-[44px] px-5 rounded-xl border border-concept-deep/20 bg-white font-heading font-bold uppercase text-[11px] tracking-wider text-concept-deep transition-colors"
              >
                Keep Current Account
              </button>
            )}
          </div>
          <p className="font-sans text-[11px] text-concept-ink/55 leading-relaxed">
            We confirm the account name with your bank before saving — an account that cannot be verified is never saved, and payouts are only ever sent to the account on file.
          </p>
        </div>
      )}
    </div>
  );
}
