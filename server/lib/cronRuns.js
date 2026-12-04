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
