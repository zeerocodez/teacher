#!/usr/bin/env node
// ── Reconcile the payout recovery — the 7 Dec 2026 mis-settlement repair ──
// The payout recovery's first live apply refunded manny2's ₦178.50
// payout as 'refunded_transfer_not_found' even though the transfer
// had been OTP-finalised at Paystack and the teacher's bank credited:
// its single-transfer lookup collapsed Paystack's response into
// "not found". The teacher held the money twice (bank + wallet).
// This job reconciles ONLY the records that recovery stamped
// 'refunded_transfer_not_found'.
//
// DRY-RUN BY DEFAULT: prints every in-scope record's stored fields —
// teacher, amount, the recovery's stamps, and the stored transfer
// reference's diagnostics (length / charset / ellipsis, settling
// whether the looked-up reference was byte-complete) — and writes
// NOTHING (Paystack is never even called). Pass --apply to verify
// each transfer with the HARDENED two-lookup check (fetch by
// reference + transfers-list search, evidence preserved):
//   - Paystack verifies the transfer SUCCESSFUL → the erroneous
//     wallet refund is reversed exactly once (refused, with no
//     writes, when the wallet cannot cover it) and the record is
//     restored to 'approved' / transferStatus 'success' with the
//     reconciliation marker + note;
//   - Paystack definitively has no such transfer (both lookups miss
//     on an explicit not-found), or the transfer failed → the refund
//     was right; the record is left exactly as the recovery left it;
//   - the transfer is still non-final, or its state is unprovable →
//     the record is skipped untouched and the evidence is printed.
// Idempotent: a second --apply plans zero candidates.
//
// The admin endpoint POST /api/admin/payouts/reconcile-recovery is
// the in-production twin; both are thin shells over
// server/lib/payoutReconcile.js (verification itself lives in
// server/lib/payoutRecovery.js).
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET, the Mongo configuration and
// PAYSTACK_SECRET_KEY), from the project root:
//   node scripts/reconcile-recovery-payouts.js           # dry-run
//   node scripts/reconcile-recovery-payouts.js --apply   # reconcile records

import dotenv from 'dotenv';
dotenv.config();

const { db, connectDb } = await import('../server/db.js');
const { planPayoutReconcile, executePayoutReconcile } = await import('../server/lib/payoutReconcile.js');
const { createPayoutPaystackClient } = await import('../server/lib/payoutRecovery.js');

const apply = process.argv.includes('--apply');

await connectDb();

const allRequests = db.find('payout_requests');
const teachers = db.find('teachers');
const users = db.find('users');
const nameFor = (teacherId) => {
  const u = users.find((x) => x.uid === teacherId || x.id === teacherId);
  const t = teachers.find((x) => x.uid === teacherId || x.id === teacherId);
  return u?.displayName || t?.name || null;
};

const candidates = planPayoutReconcile(allRequests, nameFor);

console.log(`Reconcile payout recovery — ${apply ? 'APPLY' : 'DRY-RUN (no writes)'} — ${allRequests.length} payout request(s) scanned, ${candidates.length} recovery-refunded (not-found) record(s) in scope.\n`);

for (const c of candidates) {
  const diag = c.referenceDiagnostics;
  console.log(`  ${c.id} — ${c.teacherName} (${c.teacherId}): ₦${c.amountNgn.toLocaleString('en-US')} (minor ${c.amount})`);
  console.log(`      recovery: outcome ${c.recoveryOutcome} · recoveredAt ${c.recoveredAt || '—'}`);
  console.log(`      transferReference: ${c.transferReference || '—'} · diagnostics: length ${diag.length} · charset ${diag.charsetOk ? 'clean [A-Za-z0-9_-]' : 'HAS CHARACTERS OUTSIDE [A-Za-z0-9_-]'}${diag.containsEllipsis ? ' · CONTAINS A LITERAL ELLIPSIS (truncated bytes)' : ''}`);
  console.log(`      bank: account ${c.accountMasked || '—'}${c.bankName ? ` · ${c.bankName}` : ''}`);
  console.log(`      planned: ${c.plannedAction}`);
}

if (!apply) {
  console.log('\nDry-run only — nothing was written and Paystack was not called. Re-run with --apply to reconcile these records.');
} else if (candidates.length > 0) {
  const paystack = createPayoutPaystackClient(process.env);
  const results = await executePayoutReconcile({ db, paystack, candidates });
  console.log('\nResults:');
  for (const r of results) {
    const reversed = r.reversedAmount ? ` — reversed ₦${(r.reversedAmount / 100).toLocaleString('en-US')} from the wallet` : '';
    const why = r.reason ? ` — ${r.reason}` : '';
    const ev = r.paystackEvidence?.byReference
      ? ` — Paystack said: single fetch HTTP ${r.paystackEvidence.byReference.httpStatus} (${r.paystackEvidence.byReference.outcome}${r.paystackEvidence.byReference.message ? `: ${r.paystackEvidence.byReference.message}` : ''})`
      : '';
    console.log(`  ${r.id}: ${r.outcome}${reversed}${why}${ev}`);
  }
  const reversedCount = results.filter((r) => r.reversedAmount).length;
  console.log(`\nSummary: ${results.length} record(s) settled, ${reversedCount} erroneous refund(s) reversed.`);
} else {
  console.log('\nNothing to reconcile.');
}

process.exit(0);
