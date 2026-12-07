#!/usr/bin/env node
// ── Recover unverified payouts — the 7 Dec 2026 payout incident repair ────
// An admin approval of a teacher's ₦178.50 payout was recorded
// 'approved' and announced as disbursed while Paystack's own history
// proved NO transfer ever ran; the teacher's wallet had been deducted
// at request time and never refunded. The respond endpoint is fixed;
// this job repairs records already mis-marked: payout_requests with
// status 'approved' whose transfer is NOT verified successful
// (transferStatus !== 'success', or the reference missing/'simulated').
//
// DRY-RUN BY DEFAULT: prints every in-scope record's stored fields —
// teacher, amount, processedAt, transferReference, transferStatus,
// whether its bankDetails carried a bank code, and the suspected
// defective path — and writes NOTHING (Paystack is never even called).
// Pass --apply to settle each record against Paystack truth:
//   - Paystack confirms 'success' under the stored reference → the
//     record's transferStatus is corrected to 'success' (it was real);
//   - Paystack still non-final → the record becomes 'processing';
//   - Paystack failed/not-found, or no real reference exists → the
//     full amount is refunded to the teacher's wallet exactly once and
//     the record is marked 'failed', naming this recovery;
//   - Paystack state unprovable → the record is skipped untouched.
// Idempotent: a second --apply plans zero candidates.
//
// The admin endpoint POST /api/admin/payouts/recover-unverified is the
// in-production twin; both are thin shells over
// server/lib/payoutRecovery.js.
//
// Run it in the same environment the server runs in (same env vars —
// DB_ENCRYPTION_KEY / JWT_SECRET, the Mongo configuration and
// PAYSTACK_SECRET_KEY), from the project root:
//   node scripts/recover-unverified-payouts.js           # dry-run
//   node scripts/recover-unverified-payouts.js --apply   # settle records

import dotenv from 'dotenv';
dotenv.config();

const { db, connectDb } = await import('../server/db.js');
const { planPayoutRecovery, executePayoutRecovery, createPayoutPaystackClient } = await import('../server/lib/payoutRecovery.js');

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

const candidates = planPayoutRecovery(allRequests, nameFor);

console.log(`Recover unverified payouts — ${apply ? 'APPLY' : 'DRY-RUN (no writes)'} — ${allRequests.length} payout request(s) scanned, ${candidates.length} unverified 'approved' record(s) in scope.\n`);

for (const c of candidates) {
  console.log(`  ${c.id} — ${c.teacherName} (${c.teacherId}): ₦${c.amountNgn.toLocaleString('en-US')} (minor ${c.amount})`);
  console.log(`      processedAt: ${c.processedAt || '—'} · transferReference: ${c.transferReference || '—'} · transferStatus: ${c.transferStatus || '—'}`);
  console.log(`      bankDetails: bankCode ${c.hasBankCode ? 'present' : 'MISSING'} · account ${c.accountMasked || '—'}${c.bankName ? ` · ${c.bankName}` : ''}`);
  console.log(`      suspected path: ${c.suspectedPath}`);
}

if (!apply) {
  console.log('\nDry-run only — nothing was written and Paystack was not called. Re-run with --apply to settle these records.');
} else if (candidates.length > 0) {
  const paystack = createPayoutPaystackClient(process.env);
  const results = await executePayoutRecovery({ db, paystack, candidates });
  console.log('\nResults:');
  for (const r of results) {
    const refund = r.refundedAmount ? ` — refunded ₦${(r.refundedAmount / 100).toLocaleString('en-US')} to the wallet` : '';
    const why = r.reason ? ` — ${r.reason}` : '';
    console.log(`  ${r.id}: ${r.outcome}${refund}${why}`);
  }
  const refunded = results.filter((r) => r.refundedAmount).length;
  console.log(`\nSummary: ${results.length} record(s) settled, ${refunded} refunded to teacher wallets.`);
} else {
  console.log('\nNothing to settle.');
}

process.exit(0);
