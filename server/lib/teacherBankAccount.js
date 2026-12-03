// ── Teacher payout bank account (Build 4, Emmanuel's design of 2 Dec 2026) ──
// A teacher's payout destination is collected ONCE — during onboarding or
// later in the dashboard's Payout Settings — verified live against
// Paystack's account-resolution endpoint, and then used automatically by
// every payout request. The old flow re-typed bank details on every
// payout request and saved whatever was typed, unverified.
//
// CONTRACT:
//   - The account NAME is only ever the name Paystack returns from
//     /bank/resolve for the (accountNumber, bankCode) pair. A
//     client-supplied name is never stored — the save paths re-resolve
//     server-side, so what is stored is what the bank confirmed.
//   - A failed resolution saves NOTHING and surfaces an honest error.
//   - Verified details live on the teacher record as `bankDetails`
//     ({ accountNumber, accountName, bankCode, bankName, verifiedAt }) —
//     the same shape payout_requests have always carried, so the admin
//     approve/transfer path is untouched. sanitizePublicTeacher already
//     strips `bankDetails` from every public teacher payload, and the
//     owner dashboard payload replaces it with the masked view below.
//   - The full account number is NEVER logged here and NEVER returned
//     to a client: the only client-bound shape is bankAccountView()
//     (bank + last four digits + resolved name).
//   - Key guard mirrors executePaystackTransfer / the commission sweep
//     exactly: a test/mock-looking key SIMULATES resolution only outside
//     production; in production it BLOCKS (a payout destination must
//     never be "verified" against a simulated bank).
import { FALLBACK_BANKS, bankNameForCode } from '../../src/utils/banks.js';
import { paystackKeyLooksTest } from './commissionSweep.js';

const PAYSTACK_BASE_URL = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 20_000;

export const BANK_ERROR_CODES = {
  NOT_CONFIGURED: 'PAYSTACK_NOT_CONFIGURED',
  BLOCKED_IN_PRODUCTION: 'PAYSTACK_TEST_KEY_IN_PRODUCTION',
  RESOLUTION_FAILED: 'BANK_RESOLUTION_FAILED',
  INVALID_INPUT: 'BANK_INPUT_INVALID',
};

function bankError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// Map a thrown error to the HTTP response a client may see. Only the
// crafted bankError messages above are ever surfaced (they are written
// for teachers: what happened, what to do); anything unexpected becomes
// a generic honest 503 — raw internal error text never reaches a client
// (the hardening rule server.js is scanned for).
export function bankErrorResponse(err) {
  switch (err?.code) {
    case BANK_ERROR_CODES.INVALID_INPUT:
    case BANK_ERROR_CODES.RESOLUTION_FAILED:
      return { status: 400, error: err.message };
    case BANK_ERROR_CODES.NOT_CONFIGURED:
    case BANK_ERROR_CODES.BLOCKED_IN_PRODUCTION:
      return { status: 503, error: err.message };
    default:
      return { status: 503, error: 'Bank account verification is temporarily unavailable. Please try again shortly — nothing was saved.' };
  }
}

// ── Input validation ──────────────────────────────────────────────────────
// Nigerian NUBAN account numbers are exactly 10 digits. Bank codes are
// short numeric strings (3–6 digits covers every Paystack NUBAN code).
export function validateBankAccountInput(input) {
  const accountNumber = String(input?.accountNumber ?? '').replace(/\D/g, '');
  const bankCode = String(input?.bankCode ?? '').trim();
  if (!/^\d{10}$/.test(accountNumber)) {
    return 'Enter the 10-digit account number.';
  }
  if (!/^\d{3,6}$/.test(bankCode)) {
    return 'Select your bank.';
  }
  return null;
}

export function normalizeBankAccountInput(input) {
  return {
    accountNumber: String(input?.accountNumber ?? '').replace(/\D/g, ''),
    bankCode: String(input?.bankCode ?? '').trim(),
    bankName: String(input?.bankName ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
  };
}

// ── Stored details + masked view ──────────────────────────────────────────
// A record counts as having an account on file only when the three
// transfer-critical fields are all present — anything less cannot move
// money and must behave exactly like "no account".
export function getStoredBankDetails(teacher) {
  const d = teacher?.bankDetails;
  if (!d || typeof d !== 'object') return null;
  const accountNumber = String(d.accountNumber ?? '').replace(/\D/g, '');
  const bankCode = String(d.bankCode ?? '').trim();
  const accountName = String(d.accountName ?? '').trim();
  if (!/^\d{10}$/.test(accountNumber) || !bankCode || !accountName) return null;
  return {
    accountNumber,
    bankCode,
    bankName: String(d.bankName ?? '').trim(),
    accountName,
    verifiedAt: d.verifiedAt || null,
  };
}

export function maskAccountNumber(accountNumber) {
  const digits = String(accountNumber ?? '').replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `••••••${digits.slice(-4)}`;
}

// The ONLY shape a client ever receives for a stored account: bank,
// last four digits, resolved name. No full account number, ever.
export function bankAccountView(teacher) {
  const stored = getStoredBankDetails(teacher);
  if (!stored) return null;
  return {
    bankCode: stored.bankCode,
    bankName: stored.bankName,
    accountName: stored.accountName,
    accountNumberMasked: maskAccountNumber(stored.accountNumber),
    last4: stored.accountNumber.slice(-4),
    verifiedAt: stored.verifiedAt,
  };
}

// The exact snapshot a payout request carries (the shape the admin
// approve path has always consumed from payout_requests.bankDetails).
export function payoutBankDetailsSnapshot(teacher) {
  const stored = getStoredBankDetails(teacher);
  if (!stored) return null;
  return {
    accountNumber: stored.accountNumber,
    accountName: stored.accountName,
    bankCode: stored.bankCode,
    bankName: stored.bankName,
  };
}

// ── Paystack client (injectable for tests) ────────────────────────────────
// Mirrors createCommissionSweepPaystackClient: Bearer key, JSON,
// abort-timeout, and the shared test-key simulation contract.
export function createBankAccountClient(env = process.env, fetchImpl = fetch) {
  const secretKey = env.PAYSTACK_SECRET_KEY;
  const looksTest = paystackKeyLooksTest(secretKey);
  const simulated = looksTest && env.NODE_ENV !== 'production' && Boolean(secretKey);

  if (simulated) {
    return {
      simulated: true,
      resolveAccount: async ({ accountNumber }) => ({
        accountName: 'Simulated Account Holder',
        simulated: true,
        // Echo nothing sensitive back; the number stays out of logs.
        last4: String(accountNumber).slice(-4),
      }),
      listBanks: async () => FALLBACK_BANKS.map((b) => ({ ...b })),
    };
  }

  const request = async (path) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${PAYSTACK_BASE_URL}${path}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      return { httpOk: res.ok, statusCode: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  };

  const guardError = () => {
    if (!secretKey) {
      return bankError(BANK_ERROR_CODES.NOT_CONFIGURED, 'Payments are not configured on the server, so bank accounts cannot be verified right now.');
    }
    if (looksTest && env.NODE_ENV === 'production') {
      return bankError(BANK_ERROR_CODES.BLOCKED_IN_PRODUCTION, 'Bank account verification is unavailable: the payment processor is not configured with a live key.');
    }
    return null;
  };

  return {
    simulated: false,

    // GET /bank/resolve — the account name on file at the bank for this
    // number+bank pair. Throws a coded bankError on any failure; the
    // caller must treat a throw as "do not save".
    async resolveAccount({ accountNumber, bankCode }) {
      const blocked = guardError();
      if (blocked) throw blocked;
      let out;
      try {
        const qs = `?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`;
        out = await request(`/bank/resolve${qs}`);
      } catch (err) {
        throw bankError(BANK_ERROR_CODES.RESOLUTION_FAILED, 'We could not reach the bank to verify that account. Please try again.');
      }
      const { httpOk, data } = out;
      if (!httpOk || !data?.status || !data?.data?.account_name) {
        throw bankError(
          BANK_ERROR_CODES.RESOLUTION_FAILED,
          data?.message || 'That account number could not be verified for the selected bank. Check the number and bank, then try again.'
        );
      }
      return { accountName: String(data.data.account_name).trim() };
    },

    // GET /bank — Paystack's own list (codes always resolvable). Any
    // failure falls back to the static major-bank list so the picker
    // still works; the fallback is display-only and resolution remains
    // the real verification.
    async listBanks() {
      if (!secretKey || (looksTest && env.NODE_ENV === 'production')) {
        return FALLBACK_BANKS.map((b) => ({ ...b }));
      }
      try {
        const { httpOk, data } = await request('/bank?country=nigeria&perPage=100');
        const rows = Array.isArray(data?.data) ? data.data : [];
        const banks = rows
          .filter((b) => b && b.code && b.name)
          .map((b) => ({ code: String(b.code), name: String(b.name) }));
        return banks.length > 0 ? banks : FALLBACK_BANKS.map((b) => ({ ...b }));
      } catch {
        return FALLBACK_BANKS.map((b) => ({ ...b }));
      }
    },
  };
}

// ── Verify + build the record to store ────────────────────────────────────
// Resolves the name via the client and returns the bankDetails object to
// persist. The stored bankName prefers the canonical name for the code
// (the fallback list covers the majors; the client-picked name from
// Paystack's own list is used otherwise). Throws — storing nothing —
// when resolution fails.
export async function verifyAndBuildBankDetails(client, input) {
  const { accountNumber, bankCode, bankName } = normalizeBankAccountInput(input);
  const inputError = validateBankAccountInput({ accountNumber, bankCode });
  if (inputError) {
    throw bankError(BANK_ERROR_CODES.INVALID_INPUT, inputError);
  }
  const { accountName } = await client.resolveAccount({ accountNumber, bankCode });
  if (!accountName) {
    throw bankError(BANK_ERROR_CODES.RESOLUTION_FAILED, 'The bank did not return an account name for that number, so nothing was saved.');
  }
  return {
    accountNumber,
    bankCode,
    bankName: bankNameForCode(FALLBACK_BANKS, bankCode) || bankName,
    accountName,
    verifiedAt: new Date().toISOString(),
  };
}
