// ── Money-path integrity guard (5 Dec 2026) ─────────────────────────────
// The platform's first real booking exposed the failure family this
// module exists to close: an instance whose cloud backend did not
// answer at boot silently fell back to the packaged local JSON files
// (connectDb in server/db.js), and an instance could also serve with a
// money collection whose boot load had FAILED (its cache an empty
// array indistinguishable from a genuinely empty collection). A money
// operation executed on such an instance moves money inside a dataset
// nobody else can see — the 5 Dec 2026 departure sign-off released
// escrow, wrote a ledger record and sent the "funds released" email
// entirely inside one divergent instance, while the real store kept
// the parent's ₦10 in escrow, the teacher's wallet at ₦0 and the
// admin commission at ₦0.
//
// THE RULE: a money-moving operation (escrow release, payout
// request/approval, wallet top-up crediting, booking debit) may only
// run on an instance that can prove it is looking at the real store:
//   1. the backend did NOT fall back to local JSON after a cloud
//      backend was selected/configured (db.didBackendFallback), and
//   2. every money collection's last load SUCCEEDED (LOAD_STATE 'ok'
//      for wallets, transactions, sessions, users).
// Refusal is LOUD and HONEST: a MoneyGuardError (HTTP 503) with a full
// internal log line and a safe user-facing message that says no money
// moved. It is never a silent branch-skip and never a fabricated
// success. Genuine local development (no cloud backend configured at
// all) is unaffected: no fallback is recorded there and the JSON loads
// mark their collections 'ok' exactly as before.

export const MONEY_COLLECTIONS = ['wallets', 'transactions', 'sessions', 'users'];

export const MONEY_GUARD_SAFE_MESSAGE =
  'This money operation is temporarily unavailable — the server could not verify it is connected to the live data store, so no money has moved. Please retry in a moment.';

export class MoneyGuardError extends Error {
  constructor(operation, reason) {
    super(`Money operation refused (${operation}): ${reason}`);
    this.name = 'MoneyGuardError';
    this.code = 'MONEY_PATH_UNAVAILABLE';
    this.status = 503;
    this.operation = operation;
    this.reason = reason;
    this.safeMessage = MONEY_GUARD_SAFE_MESSAGE;
  }
}

export function isMoneyGuardError(err) {
  return Boolean(err && err.code === 'MONEY_PATH_UNAVAILABLE');
}

// state = { fellBack: boolean, loadState: { [collection]: { status } } }
// `loadState` entries are only enforced when present: a caller with no
// load-state bookkeeping at all (a pure unit-test fake) is not the
// production hazard this guard exists for — production always goes
// through server/db.js, whose getCollectionLoadState() covers every
// registered collection after connectDb().
export function assertMoneyPathSafe(state, operation) {
  if (state && state.fellBack) {
    const reason = 'this instance fell back to the local JSON store after its cloud database did not answer at boot; money operations are disabled on it so no funds can move inside a divergent dataset';
    console.error(`MONEY GUARD: refusing "${operation}" — ${reason}.`);
    throw new MoneyGuardError(operation, reason);
  }
  const loadState = (state && state.loadState) || {};
  const blind = MONEY_COLLECTIONS.filter(
    (col) => loadState[col] && loadState[col].status !== 'ok',
  );
  if (blind.length > 0) {
    const reason = `money collection(s) did not load successfully on this instance: ${blind.join(', ')}`;
    console.error(`MONEY GUARD: refusing "${operation}" — ${reason}. The instance's cache for those collections cannot be trusted as the real store.`);
    throw new MoneyGuardError(operation, reason);
  }
}

// ── Canonical wallet resolution ─────────────────────────────────────────
// One wallet per uid. Every money path resolves the wallet for a uid
// through here so the rule lives in exactly one place: the canonical
// record is the FIRST record stored for the uid (the same record
// db.findOne returns everywhere else, so reads and writes agree).
// Duplicate wallet records for one uid are a data-integrity fault:
// they are logged loudly wherever they are met, and money is only ever
// credited to / debited from the canonical record — never split across
// duplicates, never silently merged (merging money requires an audited
// record; see the reconciliation tool).
export function findWalletForUid(db, uid) {
  const matches = db.find('wallets', (w) => w.uid === uid) || [];
  if (matches.length > 1) {
    console.error(
      `WALLET INTEGRITY ALERT: ${matches.length} wallet records share uid "${uid}" ` +
      `(ids: ${matches.map((w) => w.id || w.uid).join(', ')}). ` +
      'Money will move only on the canonical (first) record; the duplicates need an audited reconciliation — they are never auto-merged.',
    );
  }
  return { wallet: matches[0] || null, duplicates: matches.slice(1) };
}

// Find-or-create the canonical wallet for a uid, creating exactly one
// record (balance 0, escrow 0) when none exists. Used by money paths
// that legitimately create a wallet on first use (top-up crediting,
// escrow release to a teacher who has never held a wallet).
export async function findOrCreateWalletForUid(db, uid) {
  const { wallet } = findWalletForUid(db, uid);
  if (wallet) return wallet;
  return db.insert('wallets', { uid, balance: 0, escrow: 0 });
}

// Uids that currently hold more than one wallet record — the boot/read
// duplicate report and the reconciliation tool both read this.
export function duplicateWalletUids(db) {
  const byUid = new Map();
  for (const w of db.find('wallets') || []) {
    if (!w || !w.uid) continue;
    if (!byUid.has(w.uid)) byUid.set(w.uid, []);
    byUid.get(w.uid).push(w);
  }
  return [...byUid.entries()]
    .filter(([, records]) => records.length > 1)
    .map(([uid, records]) => ({ uid, count: records.length, ids: records.map((r) => r.id || r.uid) }));
}
