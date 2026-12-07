import { useState, useEffect, useCallback } from 'react';
import { ShieldCheck, AlertOctagon, HelpCircle, RefreshCw, Wallet, Building, Scale } from 'lucide-react';
import { expireSessionIfRejected } from '../utils/sessionExpiry';

// ── Single Reconciliation Point (admin, Money → Reconciliation) ──────
// Emmanuel, 7 Dec 2026: "Let's have a single point to reconcile
// accounts." This panel is READ-ONLY — it renders GET
// /api/admin/reconcile and offers no action besides Refresh. The
// layout is discrepancy-first: anything the checks named as a
// discrepancy appears at the top, before the accounts. External
// (Paystack) figures always carry their fetch time; a check that
// could not be verified reads Unverified, never a pass. All money is
// NGN (Paystack transfers and the platform ledger are naira), shown
// from minor units.

const fmtNgn = (minor) => {
  if (minor === null || minor === undefined || Number.isNaN(Number(minor))) return '—';
  return `₦${(Number(minor) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'medium' });
};

const STATUS_STYLES = {
  pass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  fail: 'bg-red-50 text-red-700 border-red-200',
  unverified: 'bg-amber-50 text-amber-700 border-amber-200',
};
const STATUS_LABELS = { pass: 'Verified', fail: 'Discrepancy', unverified: 'Unverified' };

const StatusChip = ({ status }) => (
  <span className={`inline-flex items-center px-2.5 py-1 rounded-full border font-mono text-[9px] uppercase tracking-wider font-bold ${STATUS_STYLES[status] || STATUS_STYLES.unverified}`}>
    {STATUS_LABELS[status] || status}
  </span>
);

const Figure = ({ label, value, sub }) => (
  <div className="bg-white border border-brand-moss/10 rounded-2xl px-4 py-3">
    <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 block">{label}</span>
    <span className="font-heading font-extrabold text-lg text-brand-moss block mt-0.5">{value}</span>
    {sub && <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/40 block mt-0.5">{sub}</span>}
  </div>
);

export default function ReconciliationPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('eduvista_token');
      const res = await fetch('/api/admin/reconcile', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setData(body);
        setError('');
      } else {
        if (expireSessionIfRejected(res.status, body)) return;
        setError(body.error || 'The reconciliation could not be loaded.');
      }
    } catch {
      setError('The reconciliation could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const discrepancies = (data?.checks || []).flatMap((c) =>
    (c.discrepancies || []).map((d) => ({ ...d, checkLabel: c.label })));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">RECONCILIATION</span>
          <h3 className="font-heading font-bold text-lg text-brand-moss mt-0.5">One point to reconcile accounts</h3>
          <p className="text-sm text-brand-charcoal/60 mt-1 max-w-2xl">
            Platform records lined up against Paystack, live. This view is read-only — it moves no money and edits
            nothing. Fixes stay in the payout and commission tools.
          </p>
          {data && (
            <p className="font-mono text-[10px] uppercase tracking-wider text-brand-charcoal/40 mt-2">
              Generated {fmtTime(data.generatedAt)} · Paystack read at {fmtTime(data.external?.fetchedAt)}
              {data.external?.simulated ? ' · simulated Paystack environment' : ''}
              {data.degraded ? ` · Unavailable collections: ${data.unavailableCollections.join(', ')}` : ''}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="min-h-[44px] inline-flex items-center gap-2 px-5 rounded-full bg-brand-moss text-white font-heading font-bold text-[11px] uppercase tracking-wider shadow-md disabled:opacity-60"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> {loading ? 'Reading…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-2xl px-5 py-4 text-sm font-medium">{error}</div>
      )}

      {!data && !error && (
        <div className="bg-white border border-brand-moss/10 rounded-3xl px-5 py-8 text-center text-brand-charcoal/50 text-sm">
          Reading platform records and Paystack…
        </div>
      )}

      {data && (
        <>
          {/* Overall + discrepancies first — the point of the screen. */}
          <div className={`rounded-3xl border px-5 py-4 flex items-start gap-3 ${data.overall === 'fail' ? 'bg-red-50 border-red-200' : data.overall === 'unverified' ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
            {data.overall === 'fail'
              ? <AlertOctagon className="text-red-600 shrink-0 mt-0.5" size={20} />
              : data.overall === 'unverified'
                ? <HelpCircle className="text-amber-600 shrink-0 mt-0.5" size={20} />
                : <ShieldCheck className="text-emerald-600 shrink-0 mt-0.5" size={20} />}
            <div>
              <span className="font-heading font-bold text-sm text-brand-charcoal block">
                {data.overall === 'fail'
                  ? `${discrepancies.length} discrepancy(ies) need your eyes`
                  : data.overall === 'unverified'
                    ? 'No discrepancies proven — but some checks could not be verified'
                    : 'Everything reconciles'}
              </span>
              <span className="text-sm text-brand-charcoal/60 block mt-0.5">
                {data.overall === 'fail'
                  ? 'Each item below names the record, the amount and what Paystack says. Nothing here has been changed — the fix tools are in Finance.'
                  : data.overall === 'unverified'
                    ? 'Paystack or a platform collection could not be read, so the affected checks read Unverified rather than passing on a guess.'
                    : 'Every paid record is backed by a successful Paystack transfer, and the conservation equation balances.'}
              </span>
            </div>
          </div>

          {discrepancies.length > 0 && (
            <div className="space-y-2">
              {discrepancies.map((d, i) => (
                <div key={i} className="bg-white border border-red-200 rounded-2xl px-5 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-heading font-bold text-sm text-red-700">{d.checkLabel}{d.kind ? ` — ${d.kind.replace(/_/g, ' ')}` : ''}</span>
                    {d.amountMinor !== undefined && <span className="font-heading font-extrabold text-brand-moss">{fmtNgn(d.amountMinor)}</span>}
                  </div>
                  <p className="text-sm text-brand-charcoal/70 mt-1">{d.detail}</p>
                  <p className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/40 mt-1.5">
                    {d.teacherName ? `${d.teacherName} · ` : ''}{d.id ? `Record ${d.id} · ` : ''}{d.reference ? `Ref ${d.reference} · ` : ''}{d.accountMasked ? `Acct ${d.accountMasked} · ` : ''}{d.recipientAccountMasked ? `Recipient ${d.recipientAccountMasked} · ` : ''}{d.createdAt ? fmtTime(d.createdAt) : ''}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Checks */}
          <div className="bg-white border border-brand-moss/10 rounded-3xl overflow-hidden">
            <div className="px-5 py-4 border-b border-brand-moss/5 flex items-center gap-2">
              <Scale size={16} className="text-brand-moss" />
              <span className="font-heading font-bold text-sm text-brand-moss">Checks</span>
            </div>
            {data.checks.map((check, i) => (
              <div key={check.id} className={`px-5 py-4 ${i > 0 ? 'border-t border-brand-moss/5' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-heading font-bold text-sm text-brand-charcoal">{check.label}</span>
                  <StatusChip status={check.status} />
                </div>
                <p className="text-sm text-brand-charcoal/60 mt-1">{check.summary}</p>
                {check.id === 'conservation' && check.components && (
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mt-3">
                    <Figure label="Top-ups in (all time)" value={fmtNgn(check.components.topupsIn)} />
                    <Figure label="Parent balances" value={fmtNgn(check.components.parentBalances)} />
                    <Figure label="Escrow held" value={fmtNgn(check.components.escrowHeld)} />
                    <Figure label="Teacher balances" value={fmtNgn(check.components.teacherBalances)} />
                    <Figure label="Admin wallet" value={fmtNgn(check.components.adminBalance)} />
                    <Figure label="Payouts out (verified)" value={fmtNgn(check.components.payoutsOut)} />
                    <Figure label="Residual" value={fmtNgn(check.residualMinor)} sub={check.residualMinor === 0 ? 'Balances exactly' : 'Unexplained — see notes'} />
                  </div>
                )}
                {check.id === 'conservation' && (check.notes || []).map((n, j) => (
                  <p key={j} className="font-mono text-[10px] text-brand-charcoal/45 mt-2">{n}</p>
                ))}
                {check.id === 'processing_fresh' && (check.items || []).length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {check.items.map((item, j) => (
                      <div key={j} className="flex flex-wrap items-center justify-between gap-2 bg-brand-cream/40 rounded-xl px-3.5 py-2.5">
                        <span className="text-sm text-brand-charcoal/80">
                          <b>{item.kind === 'sweep' ? 'Commission sweep' : `Payout — ${item.name}`}</b>
                          {' · '}{fmtNgn(item.amountMinor)}
                          {' · '}internal: {item.internalStatus}
                          {' · '}Paystack: {item.paystackPresence === 'found' ? (item.paystackStatus || 'found') : item.paystackPresence}
                          {item.ageHours !== null && item.ageHours !== undefined ? ` · ${item.ageHours}h old` : ''}
                        </span>
                        {item.recordedError && <span className="font-mono text-[10px] text-red-600">{item.recordedError}</span>}
                      </div>
                    ))}
                  </div>
                )}
                {(check.unverifiedItems || []).map((u, j) => (
                  <p key={j} className="font-mono text-[10px] text-amber-700 mt-2">
                    Unverified: {u.teacherName ? `${u.teacherName} · ` : ''}{fmtNgn(u.amountMinor)} — {u.detail}
                  </p>
                ))}
              </div>
            ))}
          </div>

          {/* Accounts */}
          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-brand-charcoal/50 flex items-center gap-1.5"><Wallet size={12} /> Platform records (stored)</span>
              <div className="grid grid-cols-2 gap-2">
                <Figure label="Parent wallet balances" value={fmtNgn(data.accounts.parentWalletBalances)} />
                <Figure label="Held in escrow" value={fmtNgn(data.accounts.heldInEscrow)} />
                <Figure label="Teacher wallet balances" value={fmtNgn(data.accounts.teacherWalletBalances)} />
                <Figure label="Admin wallet balance" value={fmtNgn(data.accounts.adminWalletBalance)} />
                <Figure label="Retained commission" value={fmtNgn(data.accounts.retainedCommission)} sub="Earned, not yet swept" />
              </div>
              {(data.accounts.payoutsByState || []).map((s) => (
                <Figure key={`p-${s.status}`} label={`Payouts — ${s.status}`} value={fmtNgn(s.amountMinor)} sub={`${s.count} record(s)`} />
              ))}
              {(data.accounts.sweepsByState || []).map((s) => (
                <Figure key={`s-${s.status}`} label={`Commission sweeps — ${s.status}`} value={fmtNgn(s.amountMinor)} sub={`${s.count} record(s)`} />
              ))}
              {(data.accounts.nonFinalSweeps || []).map((s) => (
                <div key={s.id} className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-amber-700 block">Sweep {s.status} — {s.id}</span>
                  <span className="font-heading font-bold text-sm text-brand-charcoal block mt-0.5">{fmtNgn(s.amountMinor)}</span>
                  {s.recordedError && <span className="text-xs text-red-600 block mt-0.5">Paystack said: {s.recordedError}</span>}
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-brand-charcoal/50 flex items-center gap-1.5"><Building size={12} /> Paystack (live at {fmtTime(data.external?.fetchedAt)})</span>
              {data.external?.paystackBalance
                ? <Figure label="Transfer balance available" value={fmtNgn(data.external.paystackBalance.availableMinor)} sub={data.external.paystackBalance.currency} />
                : <Figure label="Transfer balance available" value="Unverified" sub={data.external?.errors?.balance || 'Could not be read'} />}
              {data.external?.transfers
                ? <Figure label="Transfers scanned" value={String(data.external.transfers.scanned)} sub={data.external.transfers.exhausted ? 'List scanned to its end' : 'List NOT scanned to its end'} />
                : <Figure label="Transfers scanned" value="Unverified" sub={data.external?.errors?.transfers || 'Could not be read'} />}
              {data.external?.settlements
                ? data.external.settlements.length > 0
                  ? data.external.settlements.map((s, i) => (
                    <Figure key={i} label={`Settlement — ${s.status || 'unknown'}`} value={fmtNgn(s.totalAmountMinor)} sub={fmtTime(s.settlementDate)} />
                  ))
                  : <Figure label="Settlements" value="None returned" sub="Paystack returned no settlement batches" />
                : <Figure label="Settlements" value="Unverified" sub={data.external?.errors?.settlements || 'Could not be read'} />}
              <div className="bg-brand-cream/50 border border-brand-moss/10 rounded-2xl px-4 py-3">
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 block">Flutterwave MFB commission account — manual confirmation</span>
                <span className="font-heading font-extrabold text-lg text-brand-moss block mt-0.5">
                  {fmtNgn(data.accounts.flutterwaveCommissionAccount.sweptTotalMinor)}
                </span>
                <span className="text-xs text-brand-charcoal/60 block mt-0.5">
                  Swept per platform records across {data.accounts.flutterwaveCommissionAccount.successfulSweeps ?? '—'} successful sweep(s)
                  {data.accounts.flutterwaveCommissionAccount.accountNumber
                    ? ` to account ${data.accounts.flutterwaveCommissionAccount.accountNumber} (bank code ${data.accounts.flutterwaveCommissionAccount.bankCode})`
                    : ' — sweep destination not configured in env'}.
                </span>
                <span className="text-xs text-brand-charcoal/50 block mt-1">{data.accounts.flutterwaveCommissionAccount.note}</span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
