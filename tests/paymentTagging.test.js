// Payment tagging (Emmanuel, 11 Dec 2026: "Create and tag every
// payment") — one Paystack business serves EduVistar + DSS/CloseCraft,
// so every EduVistar payment carries product=EDUVISTAR,
// entity=Morichcare Educational Enterprise, a purpose, and payer /
// payee / booking references where applicable; new merchant references
// are EV-prefixed; legacy records classify from their provable shape
// or stay UNCLASSIFIED; the admin Money view splits totals by purpose
// and exports an accounting CSV.
//
// Tagging/reporting ONLY: nothing here may alter escrow release,
// payout verification, sweep thresholds or amounts — the money-path
// suites pin those behaviours separately.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PAYMENT_PRODUCT,
  PAYMENT_ENTITY,
  PAYMENT_ENTITY_RC,
  paymentTag,
  paystackTagMetadata,
  newEvReference,
  transferReason,
  classifyRecordTag,
} from '../server/lib/paymentTags.js';
import { computeAdminMoney, buildTaggedPaymentsCsv } from '../server/lib/adminMoney.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('tag schema: product, entity, RC, purpose and refs', () => {
  const tag = paymentTag('wallet_topup', { payerRef: 'parent_1', payeeRef: 'parent_1' });
  assert.equal(tag.product, 'EDUVISTAR');
  assert.equal(tag.entity, 'Morichcare Educational Enterprise');
  assert.equal(tag.entityRc, '2819279');
  assert.equal(tag.purpose, 'wallet_topup');
  assert.equal(tag.payerRef, 'parent_1');
  assert.equal(PAYMENT_PRODUCT, 'EDUVISTAR');
  assert.equal(PAYMENT_ENTITY, 'Morichcare Educational Enterprise');
  assert.equal(PAYMENT_ENTITY_RC, '2819279');
  // Unknown purposes never pass through as invented labels.
  assert.equal(paymentTag('nonsense').purpose, 'other_payment');
  // Empty refs are omitted, not stored as blanks.
  assert.equal('bookingRef' in paymentTag('refund', { bookingRef: '  ' }), false);
});

test('Paystack metadata carries the flat tag; transfer reason names the entity', () => {
  const meta = paystackTagMetadata('academy_enrollment', { payerRef: 't1', bookingRef: 'EV-ACAD-x' });
  assert.deepEqual(meta, {
    product: 'EDUVISTAR',
    entity: 'Morichcare Educational Enterprise',
    entityRc: '2819279',
    purpose: 'academy_enrollment',
    payerRef: 't1',
    bookingRef: 'EV-ACAD-x',
  });
  assert.match(transferReason('teacher_payout'), /EduVistar teacher payout \(Morichcare Educational Enterprise\)/);
  assert.match(transferReason('commission_sweep'), /EduVistar commission sweep \(Morichcare Educational Enterprise\)/);
});

test('new references are EV-prefixed per purpose and unique', () => {
  assert.match(newEvReference('wallet_topup'), /^EV-TOPUP-/);
  assert.match(newEvReference('teacher_payout'), /^EV-PAYOUT-/);
  assert.match(newEvReference('commission_sweep'), /^EV-SWEEP-/);
  assert.match(newEvReference('academy_enrollment'), /^EV-ACAD-/);
  assert.match(newEvReference('refund'), /^EV-REFUND-/);
  assert.match(newEvReference('escrow_hold'), /^EV-HOLD-/);
  assert.notEqual(newEvReference('wallet_topup'), newEvReference('wallet_topup'));
});

test('every Paystack initiation carries tags (source contract)', () => {
  const payments = read('server/routes/payments.js');
  // Wallet checkout: EV reference + tag metadata on initialize.
  assert.match(payments, /reference: checkoutReference/);
  assert.match(payments, /\.\.\.paystackTagMetadata\(checkoutPurpose/);
  const server = read('server/server.js');
  // Academy initialize: EV-ACAD reference (existing) + tag metadata.
  assert.match(server, /\.\.\.paystackTagMetadata\('academy_enrollment'/);
  // Teacher payout transfer: EV-PAYOUT merchant reference + tagged reason.
  assert.match(server, /newEvReference\('teacher_payout'\)/);
  assert.match(server, /reason: transferReason\('teacher_payout'\)/);
  const sweep = read('server/lib/commissionSweep.js');
  assert.match(sweep, /EV-SWEEP-/);
  assert.match(sweep, /SWEEP_TRANSFER_REASON = transferReason\('commission_sweep'\)/);
  const dva = read('server/lib/paystackDva.js');
  assert.match(dva, /metadata: paystackTagMetadata\('wallet_topup'/);
});

test('every ledger insert is tagged (source contract)', () => {
  for (const rel of ['server/routes/payments.js', 'server/server.js', 'server/lib/academyPayment.js', 'server/lib/escrowReconciliation.js']) {
    const src = read(rel);
    const inserts = (src.match(/insert\('transactions'/g) || []).length;
    const tags = (src.match(/paymentTag: paymentTag\(/g) || []).length;
    assert.ok(tags >= inserts, `${rel}: ${inserts} transaction inserts but only ${tags} paymentTag stamps`);
  }
});

test('legacy classification: provable shapes classify, the rest is UNCLASSIFIED', () => {
  const cases = [
    [{ type: 'wallet_topup', toUserId: 'p1' }, 'transactions', 'wallet_topup'],
    [{ type: 'bank_transfer_topup', toUserId: 'p1' }, 'transactions', 'wallet_topup'],
    [{ type: 'session_booking', fromUserId: 'p1', toUserId: 't1' }, 'transactions', 'escrow_hold'],
    // The untyped wallet-booking hold shape.
    [{ status: 'secured', paymentProcessor: 'escrow', sessionId: 's1', fromUserId: 'p1', toUserId: 't1' }, 'transactions', 'escrow_hold'],
    [{ type: 'escrow_release', sessionId: 's1' }, 'transactions', 'escrow_release'],
    [{ type: 'commission' }, 'transactions', 'commission'],
    [{ type: 'booking_refund', sessionId: 's1' }, 'transactions', 'refund'],
    [{ type: 'Refund', sessionId: 's1' }, 'transactions', 'refund'],
    [{ type: 'academy_payment', fromUserId: 't1' }, 'transactions', 'academy_enrollment'],
    [{ type: 'admin_balance_reset' }, 'transactions', 'admin_adjustment'],
    [{ teacherId: 't1', amount: 100 }, 'payout_requests', 'teacher_payout'],
    [{ totalMinor: 100, reference: 'cmsweep_old' }, 'commission_sweeps', 'commission_sweep'],
    [{ teacherId: 't1' }, 'academy_payments', 'academy_enrollment'],
    [{ parentId: 'p1' }, 'pending_topups', 'wallet_topup'],
  ];
  for (const [rec, collection, purpose] of cases) {
    const tag = classifyRecordTag(rec, collection);
    assert.equal(tag.purpose, purpose, `${collection} ${rec.type || ''}`);
    assert.equal(tag.product, 'EDUVISTAR');
    assert.equal(tag.entity, 'Morichcare Educational Enterprise');
    assert.equal(tag.classification, 'legacy_classified');
  }
  // Booking ref is recovered from the session link.
  assert.equal(classifyRecordTag({ type: 'booking_refund', sessionId: 's9' }).bookingRef, 's9');
  // Unprovable shapes are honestly UNCLASSIFIED — never allocated.
  for (const rec of [{ type: 'mystery' }, { amount: 500 }, null, {}]) {
    const tag = classifyRecordTag(rec, 'transactions');
    assert.equal(tag.classification, 'unclassified');
    assert.equal(tag.product, 'UNCLASSIFIED');
    assert.equal(tag.purpose, 'UNCLASSIFIED');
  }
  // A stored tag wins and reads back as tagged.
  const stored = classifyRecordTag({
    type: 'wallet_topup',
    paymentTag: paymentTag('wallet_topup', { payerRef: 'p1', payeeRef: 'p1' }),
  });
  assert.equal(stored.classification, 'tagged');
  assert.equal(stored.payerRef, 'p1');
});

// ── Purpose split + CSV over a fixture ledger ──────────────────────────
const NOW = Date.parse('2026-12-11T12:00:00.000Z');
const IN = '2026-12-10T10:00:00.000Z';
const OUT = '2026-11-01T10:00:00.000Z';

function fixtureDb() {
  const collections = {
    wallets: [
      { uid: 'parent_1', balance: 500000, escrow: 200000 },
      { uid: 'teacher_1', balance: 100000, escrow: 300000 },
      { uid: 'admin_1', balance: 0, escrow: 0 },
    ],
    users: [
      { uid: 'parent_1', role: 'Parent' },
      { uid: 'teacher_1', role: 'Teacher' },
    ],
    sessions: [],
    platform_config: [{ id: 'default', commissionRate: 15 }],
    transactions: [
      // Collected: card top-up with a stamped fee (tagged) …
      {
        id: 'tx1', type: 'wallet_topup', amount: 1000000, toUserId: 'parent_1',
        paymentReference: 'EV-TOPUP-1', paystackFeeMinor: 15000, date: IN,
        paymentTag: paymentTag('wallet_topup', { payerRef: 'parent_1', payeeRef: 'parent_1' }),
      },
      // … a legacy DVA top-up with NO fee stamp (fees unknown) …
      { id: 'tx2', type: 'bank_transfer_topup', amount: 500000, toUserId: 'parent_1', paymentReference: 'legacy_ref', date: IN },
      // … a flagged top-up (never credited — not collected) …
      { id: 'tx3', type: 'wallet_topup', status: 'flagged_unresolved_parent', amount: 999999, toUserId: 'ghost', date: IN },
      // … and an Academy card payment (collected) vs its wallet leg (not).
      { id: 'tx4', type: 'academy_payment', status: 'completed', paymentProcessor: 'paystack', amount: 5000000, fromUserId: 'teacher_1', paymentReference: 'EV-ACAD-1', paystackFeeMinor: 75000, date: IN },
      { id: 'tx5', type: 'academy_payment', status: 'completed', paymentProcessor: 'wallet', amount: 5000000, fromUserId: 'teacher_1', paymentReference: 'EV-ACAD-2', date: IN },
      // Settled release: commission earned + retained (unswept).
      { id: 'tx6', type: 'escrow_release', status: 'settled', amount: 400000, commission: 60000, payout: 340000, sessionId: 's1', fromUserId: 'parent_1', toUserId: 'teacher_1', date: IN },
      // Refund back to the parent wallet.
      { id: 'tx7', type: 'booking_refund', status: 'refunded', amount: 200000, sessionId: 's2', fromUserId: 'teacher_1', toUserId: 'parent_1', date: IN },
      // Unclassifiable legacy row.
      { id: 'tx8', type: 'mystery', amount: 12345, date: IN },
      // Out of period: excluded everywhere.
      { id: 'tx9', type: 'wallet_topup', amount: 777000, toUserId: 'parent_1', date: OUT },
    ],
    payout_requests: [
      { id: 'po1', teacherId: 'teacher_1', amount: 300000, status: 'approved', processedAt: IN, transferReference: 'EV-PAYOUT-1' },
      { id: 'po2', teacherId: 'teacher_1', amount: 111000, status: 'pending', requestedAt: IN },
    ],
    commission_sweeps: [
      { id: 'EV-SWEEP-1', reference: 'EV-SWEEP-1', totalMinor: 45000, status: 'success', createdAt: IN },
      { id: 'cmsweep_old', reference: 'cmsweep_old', totalMinor: 99000, status: 'failed', createdAt: IN },
    ],
  };
  return { find: (col) => collections[col] || [] };
}

const WINDOW = { startMs: Date.parse('2026-12-01T00:00:00.000Z'), endMs: Date.parse('2027-01-01T00:00:00.000Z'), nowMs: NOW };

test('purpose split totals are exact and honest about unknown fees', () => {
  const money = computeAdminMoney(fixtureDb(), WINDOW);
  const split = money.taggedSplit;
  assert.equal(split.product, 'EDUVISTAR');
  assert.equal(split.entity, 'Morichcare Educational Enterprise');
  assert.equal(split.collected, 1000000 + 500000 + 5000000);
  assert.equal(split.heldInEscrow, 500000);
  assert.equal(split.escrowReleased, 400000);
  assert.equal(split.teacherShareReleased, 340000);
  assert.equal(split.commissionEarned, 60000);
  assert.equal(split.commissionRetained, 60000);
  assert.equal(split.commissionSwept, 45000);
  assert.equal(split.payouts, 300000);
  assert.equal(split.refunds, 200000);
  assert.equal(split.fees, 15000 + 75000);
  assert.equal(split.feesUnknownCount, 1);
  assert.equal(split.feesComplete, false);
  assert.equal(split.netExternal, 6500000 - 90000 - 300000 - 45000);
  assert.equal(split.recordsInPeriod, 8);
  assert.equal(split.taggedCount, 1);
  assert.equal(split.unclassifiedCount, 1);
  assert.equal(split.unclassifiedAmount, 12345);
  // Existing figures are untouched by the split.
  assert.equal(money.flows.topupsReceived, 1500000);
  assert.equal(money.flows.payoutsDisbursed, 300000);
});

test('CSV export carries tags, legacy classification and UNCLASSIFIED honestly', () => {
  const csv = buildTaggedPaymentsCsv(fixtureDb(), WINDOW);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /^date,product,entity,entity_rc,purpose,classification,reference,/);
  // 8 in-period transactions + 2 payout requests + 2 sweeps.
  assert.equal(lines.length, 1 + 8 + 2 + 2);
  const body = lines.slice(1).join('\n');
  assert.match(body, /EDUVISTAR,Morichcare Educational Enterprise,2819279,wallet_topup,tagged,EV-TOPUP-1,parent_1,parent_1,,1000000,10000\.00,,,15000/);
  assert.match(body, /wallet_topup,legacy_classified,legacy_ref/);
  assert.match(body, /academy_enrollment,legacy_classified,EV-ACAD-1,teacher_1/);
  assert.match(body, /escrow_release,legacy_classified,tx6,parent_1,teacher_1,s1,400000,4000\.00,60000,340000/);
  assert.match(body, /refund,legacy_classified,tx7,teacher_1,parent_1,s2,200000/);
  assert.match(body, /UNCLASSIFIED,UNCLASSIFIED,,UNCLASSIFIED,unclassified,tx8/);
  assert.match(body, /teacher_payout,legacy_classified,EV-PAYOUT-1,,teacher_1,,300000/);
  assert.match(body, /commission_sweep,legacy_classified,EV-SWEEP-1/);
  // Out-of-period money never appears.
  assert.equal(body.includes('777000'), false);
  // No DSS/CloseCraft vocabulary can appear: rows come only from this
  // platform's own collections.
  assert.equal(/DSS|CloseCraft/i.test(body), false);
});
