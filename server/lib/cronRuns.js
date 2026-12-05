// ── Cron run records (gap audit A6) ────────────────────────────────────
// The escrow-release cron is the platform's only scheduled job, and
// until now nothing recorded that it had ever run: an operator could
// not distinguish "ran fine, nothing to release" from "has not run in
// days" without triggering it manually. Every run — the daily Vercel
// cron and the admin's manual trigger alike — now upserts ONE record
// in 'cron_runs' (id 'escrow-release'): when it ran, from which
// trigger, whether the sweep completed, and how much it released.
//
// The record is written best-effort by the handlers: a failure to
// record must never fail the cron itself (the escrow outcome is the
// important part), so callers wrap the write in try/catch. A missing
// record is itself an honest state — the health line renders "no run
// recorded yet" rather than guessing.
export const ESCROW_CRON_RUN_ID = 'escrow-release';

export async function recordEscrowCronRun(db, { source, status = 'ok', releasedCount = null, checkedAt = null } = {}) {
  const fields = {
    lastRunAt: new Date().toISOString(),
    source: source || 'cron',
    status,
    releasedCount,
    checkedAt,
  };
  const existing = db.findOne('cron_runs', r => r && r.id === ESCROW_CRON_RUN_ID);
  if (existing) {
    return db.update('cron_runs', existing.id, fields);
  }
  return db.insert('cron_runs', { id: ESCROW_CRON_RUN_ID, ...fields });
}

export function readEscrowCronRun(db) {
  return db.findOne('cron_runs', r => r && r.id === ESCROW_CRON_RUN_ID);
}

// ── Top-up reconcile sweep run records (5 Dec 2026) ────────────────────
// The auto top-up reconcile sweeper (runTopupReconcileSweep in
// server/server.js) credits wallet top-ups whose charge.success
// webhook never landed. Like the escrow job it upserts ONE record per
// run (id 'topup-reconcile-sweep') so the operator can distinguish
// "swept, nothing stranded" from "has not swept in days". Written
// best-effort by the sweep's callers; a recording failure must never
// change the sweep outcome.
export const TOPUP_SWEEP_RUN_ID = 'topup-reconcile-sweep';

export async function recordTopupSweepRun(db, { source, status = 'ok', summary = null } = {}) {
  const fields = {
    lastRunAt: new Date().toISOString(),
    source: source || 'interval',
    status,
    checkedCount: summary && Number.isFinite(summary.checked) ? summary.checked : null,
    creditedCount: summary && Number.isFinite(summary.credited) ? summary.credited : null,
    checkedAt: summary && summary.checkedAt ? summary.checkedAt : null,
  };
  const existing = db.findOne('cron_runs', r => r && r.id === TOPUP_SWEEP_RUN_ID);
  if (existing) {
    return db.update('cron_runs', existing.id, fields);
  }
  return db.insert('cron_runs', { id: TOPUP_SWEEP_RUN_ID, ...fields });
}

export function readTopupSweepRun(db) {
  return db.findOne('cron_runs', r => r && r.id === TOPUP_SWEEP_RUN_ID);
}
