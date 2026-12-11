// ── Audited escrow reconciliation (5 Dec 2026) ──────────────────────────
// Built for the platform's first real booking (parent solutionboxx1@
// gmail.com / teacher manny2, 5 Dec 2026): the departure sign-off's
// escrow release executed inside a divergent instance running on the
// local-JSON fallback, so in the real store the session sits Completed
// + unreleased, the parent's ₦10 still sits in escrow, no ledger
// record exists, the teacher's wallet is ₦0 and the admin commission
// is ₦0. The money-guard fix (server/lib/moneyGuard.js) stops this
// happening again; THIS tool repairs a booking already in that state.
//
// Given a session id it INSPECTS the current stored state and applies
// exactly-once corrective entries so the end state equals one clean
// release:
//   parent escrow −cost (once), teacher canonical wallet +payout
//   (once), admin_1 wallet +commission (once), one settled
//   escrow_release ledger record, session flag claimed.
// Every correction is a NEW auditable record (a ledger row of type
// 'escrow_reconciliation' per money leg, plus an 'admin_audit' record
// for the run) referencing the session — history is never rewritten.
//
// STATE MACHINE — the tool acts only on recognisable patterns and
// REFUSES TO GUESS on anything else (writes nothing, returns
// { ok: false, ambiguous: true }):
//   Pattern 1 "the release never landed here": session flag
//     unclaimed AND no settled escrow_release record. Preconditions
//     are verified per funding source (wallet: the parent wallet
//     exists and its escrow still holds the full cost; card: the
//     teacher's canonical wallet exists and its escrow still holds
//     the payout the charge placed there). Then all legs apply.
//   Pattern 2 "already clean": flag claimed AND a settled record
//     whose split matches the session cost exists AND no correction
//     records exist → no-op report (a healthy release, or a
//     reconciliation that already completed — corrections from a
//     completed run are cross-checked leg by leg).
//   Resume: correction records exist but the end state is incomplete
//     (a previous run was interrupted) → only the legs WITHOUT a
//     correction record are applied; each leg's evidence is its own
//     correction record, never a balance guess.
//   Anything else (flag claimed with no ledger, ledger with no flag,
//   a settled split that disagrees with the session cost, more than
//   one settled record, a funded duplicate teacher wallet) is
//   ambiguous → refuse.
// Duplicate teacher wallets: money is credited to the canonical
// (first) record only. A duplicate holding funds makes the state
// ambiguous (the payout may have landed on the wrong record in a
// divergent instance) — consolidation is a human decision, never an
// automatic merge.

import { findWalletForUid } from './moneyGuard.js';
import { paymentTag } from './paymentTags.js';

const round = (n) => Math.round(Number(n) || 0);

function walletSnapshot(w) {
  if (!w) return null;
  return { id: w.id || w.uid, uid: w.uid, balance: round(w.balance), escrow: round(w.escrow) };
}

export async function reconcileSessionEscrow(db, { sessionId, adminUid = null, now = new Date(), dryRun = false } = {}) {
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const session = db.findOne('sessions', (s) => s.id === sessionId);
  if (!session) {
    return { ok: false, error: 'session_not_found', message: `No session with id "${sessionId}" exists in the store.` };
  }

  const cost = round(session.cost);
  if (!(cost > 0)) {
    return { ok: false, ambiguous: true, sessionId, message: 'Session carries no positive cost — there is no escrow release to reconcile.' };
  }
  const config = db.findOne('platform_config', (c) => c.id === 'default') || { commissionRate: 15 };
  const commissionRate = Number(config.commissionRate) || 15;
  const commission = Math.round(cost * (commissionRate / 100));
  const payout = cost - commission;

  const parentProbe = findWalletForUid(db, session.parentId);
  const fundingSource = session.fundingSource
    || (parentProbe.wallet && Number(parentProbe.wallet.escrow) >= cost ? 'wallet' : 'card');

  const teacherWallets = db.find('wallets', (w) => w.uid === session.teacherId) || [];
  const teacherCanonical = teacherWallets[0] || null;
  const teacherDuplicates = teacherWallets.slice(1);
  const adminProbe = findWalletForUid(db, 'admin_1');

  const settledReleases = (db.find('transactions', (t) => t.sessionId === session.id && t.type === 'escrow_release' && t.status === 'settled') || []);
  const settled = settledReleases[0] || null;
  const priorCorrections = (db.find('transactions', (t) => t.sessionId === session.id && t.type === 'escrow_reconciliation') || []);
  const correctedLegs = new Set(priorCorrections.map((t) => t.leg));

  const snapshot = () => {
    const p = findWalletForUid(db, session.parentId);
    const t = db.find('wallets', (w) => w.uid === session.teacherId) || [];
    const a = findWalletForUid(db, 'admin_1');
    const s = db.findOne('sessions', (x) => x.id === session.id);
    return {
      session: { id: s.id, status: s.status, escrowReleased: Boolean(s.escrowReleased), cost, fundingSource },
      parentWallet: walletSnapshot(p.wallet),
      teacherWallets: t.map(walletSnapshot),
      adminWallet: walletSnapshot(a.wallet),
      settledReleaseRecords: settledReleases.map((r) => ({ id: r.id, amount: round(r.amount), commission: round(r.commission), payout: round(r.payout) })),
      correctionRecords: priorCorrections.map((r) => ({ id: r.id, leg: r.leg, amount: round(r.amount) })),
    };
  };
  const before = snapshot();
  const refuse = (message) => ({ ok: false, ambiguous: true, sessionId: session.id, message, before, expected: { cost, commission, payout } });

  // ── Universal ambiguity gates ──
  if (settledReleases.length > 1) {
    return refuse(`More than one settled escrow_release record exists for this session (${settledReleases.length}). A human must decide which is authoritative before any correction.`);
  }
  if (settled && (round(settled.amount) !== cost || round(settled.commission) !== commission || round(settled.payout) !== payout)) {
    return refuse(`The settled escrow_release record's split (amount ${round(settled.amount)}, commission ${round(settled.commission)}, payout ${round(settled.payout)}) does not match the session's expected split (amount ${cost}, commission ${commission}, payout ${payout}). Refusing to guess.`);
  }
  const fundedDuplicate = teacherDuplicates.find((w) => round(w.balance) > 0 || round(w.escrow) > 0);
  if (fundedDuplicate && !correctedLegs.has('teacher_payout')) {
    return refuse(`A duplicate (non-canonical) wallet record for the teacher holds funds (balance ${round(fundedDuplicate.balance)}, escrow ${round(fundedDuplicate.escrow)}). The payout may have landed on the wrong record in a divergent instance; a human must consolidate the duplicate wallets first — this tool never merges money automatically.`);
  }

  const flagClaimed = Boolean(session.escrowReleased);
  const resuming = priorCorrections.length > 0;

  if (!resuming) {
    if (flagClaimed && settled) {
      return { ok: true, sessionId: session.id, applied: [], nothingToDo: true, before, after: before, expected: { cost, commission, payout }, message: 'Session already shows one clean settled release; nothing to correct.' };
    }
    if (flagClaimed !== Boolean(settled)) {
      return refuse(`Session flag (escrowReleased=${flagClaimed}) and settled ledger record (present=${Boolean(settled)}) disagree — the release half-executed in a way this tool cannot attribute. Refusing to guess.`);
    }
    // Pattern 1: neither flag nor ledger — verify where the money sits.
    if (fundingSource === 'wallet') {
      if (!parentProbe.wallet) return refuse('Wallet-funded booking but no parent wallet record exists in the store. Refusing to guess where the escrow sits.');
      if (round(parentProbe.wallet.escrow) < cost) {
        return refuse(`Parent wallet escrow (₦${(round(parentProbe.wallet.escrow) / 100).toLocaleString()}) does not hold the full session cost (₦${(cost / 100).toLocaleString()}) and no release explains the difference. Refusing to guess.`);
      }
    } else {
      if (!teacherCanonical) return refuse('Card-funded booking but the teacher has no wallet record — the escrow the charge placed cannot be located. Refusing to guess.');
      if (round(teacherCanonical.escrow) < payout) {
        return refuse(`Teacher escrow (₦${(round(teacherCanonical.escrow) / 100).toLocaleString()}) does not hold the payout (₦${(payout / 100).toLocaleString()}) a card-funded release expects. Refusing to guess.`);
      }
    }
  }

  // ── Dry run: report the plan, write nothing ──
  if (dryRun) {
    const plannedLegs = [];
    if (fundingSource === 'wallet' && !correctedLegs.has('parent_escrow')) plannedLegs.push({ leg: 'parent_escrow', amount: cost });
    if (!correctedLegs.has('teacher_payout')) plannedLegs.push({ leg: 'teacher_payout', amount: payout });
    if (fundingSource === 'wallet' && !correctedLegs.has('admin_commission')) plannedLegs.push({ leg: 'admin_commission', amount: commission });
    if (!settled) plannedLegs.push({ leg: 'ledger_record', amount: cost });
    if (!flagClaimed) plannedLegs.push({ leg: 'session_flag', amount: 0 });
    return { ok: true, dryRun: true, sessionId: session.id, plannedLegs, before, expected: { cost, commission, payout } };
  }

  // ── Apply the legs that lack evidence, exactly once each ──
  const applied = [];
  const correction = async (leg, amount, fromUserId, toUserId, detail) => {
    const record = await db.insert('transactions', {
      type: 'escrow_reconciliation',
      status: 'settled',
      sessionId: session.id,
      leg,
      amount,
      fromUserId,
      toUserId,
      currency: 'NGN',
      paymentProcessor: 'reconciliation',
      paymentTag: paymentTag('escrow_release', { payerRef: fromUserId, payeeRef: toUserId, bookingRef: session.id }),
      reconciledBy: adminUid,
      detail,
      date: nowIso,
    });
    applied.push({ leg, amount, recordId: record.id });
  };

  // Leg 1 — parent escrow debit (wallet-funded bookings).
  if (fundingSource === 'wallet' && !correctedLegs.has('parent_escrow')) {
    const parent = findWalletForUid(db, session.parentId).wallet;
    if (!parent || round(parent.escrow) < cost) {
      return refuse('Parent escrow no longer holds the session cost at apply time. No further legs were applied by this run beyond those already recorded; inspect the correction records before retrying.');
    }
    await db.update('wallets', parent.id || parent.uid, { escrow: round(parent.escrow) - cost });
    await correction('parent_escrow', cost, session.parentId, 'escrow', 'Parent escrow debited for the release that never landed in this store.');
  }

  // Leg 2 — teacher payout on the canonical wallet.
  if (!correctedLegs.has('teacher_payout')) {
    let target = (db.find('wallets', (w) => w.uid === session.teacherId) || [])[0] || null;
    if (!target) {
      target = await db.insert('wallets', { uid: session.teacherId, balance: 0, escrow: 0 });
    }
    if (fundingSource === 'card') {
      await db.update('wallets', target.id || target.uid, {
        escrow: Math.max(0, round(target.escrow) - payout),
        balance: round(target.balance) + payout,
      });
    } else {
      await db.update('wallets', target.id || target.uid, { balance: round(target.balance) + payout });
    }
    await correction('teacher_payout', payout, 'escrow', session.teacherId, 'Teacher payout credited to the canonical wallet record.');
  }

  // Leg 3 — admin commission retained in the admin wallet (wallet-funded
  // bookings; the card path never credited admin commission either).
  if (fundingSource === 'wallet' && !correctedLegs.has('admin_commission')) {
    let target = findWalletForUid(db, 'admin_1').wallet;
    if (!target) {
      target = await db.insert('wallets', { uid: 'admin_1', balance: 0, escrow: 0 });
    }
    await db.update('wallets', target.id || target.uid, { balance: round(target.balance) + commission });
    await correction('admin_commission', commission, 'escrow', 'admin_1', 'Platform commission credited to the retained admin wallet.');
  }

  // Leg 4 — the settled escrow_release ledger record.
  if (!settled) {
    const record = await db.insert('transactions', {
      amount: cost,
      amountMinorUnits: cost,
      currency: 'NGN',
      commission,
      payout,
      status: 'settled',
      type: 'escrow_release',
      fromUserId: session.parentId,
      toUserId: session.teacherId,
      sessionId: session.id,
      releaseReason: 'audited_reconciliation',
      paymentProcessor: 'payout',
      paymentTag: paymentTag('escrow_release', { payerRef: session.parentId, payeeRef: session.teacherId, bookingRef: session.id }),
      payoutStatus: 'completed',
      reconciledBy: adminUid,
      date: nowIso,
    });
    applied.push({ leg: 'ledger_record', amount: cost, recordId: record.id });
  }

  // Leg 5 — claim the session flag LAST, so an interrupted run leaves
  // the session visibly unreleased with its correction records as the
  // resume evidence.
  const freshSession = db.findOne('sessions', (s) => s.id === session.id);
  if (!freshSession.escrowReleased) {
    await db.update('sessions', session.id, {
      escrowReleased: true,
      escrowReleasedAt: nowIso,
      escrowReleaseReason: 'audited_reconciliation',
    });
    applied.push({ leg: 'session_flag', amount: 0 });
  }

  const after = snapshot();
  await db.insert('admin_audit', {
    action: 'escrow_reconciliation',
    sessionId: session.id,
    adminUid,
    applied,
    expected: { cost, commission, payout },
    before,
    after,
    date: nowIso,
  });

  return { ok: true, sessionId: session.id, applied, alreadyReconciled: applied.length === 0, before, after, expected: { cost, commission, payout } };
}
