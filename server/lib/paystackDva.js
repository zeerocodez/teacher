// ── Paystack Dedicated Virtual Accounts (DVA) — ALL Paystack DVA detail
// lives in this file ──
// Automatic bank-transfer crediting for parent wallets (Emmanuel, 2 Dec
// 2026: "parents should be able to do direct bank transfers and it should
// get credited to their accounts automatically").
//
// HOW IT WORKS (Paystack docs, paystack.com/docs — Dedicated Virtual
// Accounts; pricing at paystack.com/pricing):
//  - Each parent gets their OWN bank account number (a "dedicated virtual
//    account") at a Paystack provider bank. Transfers to that number are
//    identifiable to the parent, unlike the old manual flow (one shared
//    pot + WhatsApp receipts + a human crediting by hand).
//  - Provisioning is the two-step synchronous flow: POST /customer, then
//    POST /dedicated_account { customer, preferred_bank }. The create
//    response carries data.bank{name,slug}, data.account_name,
//    data.account_number, data.id (dedicated account id) and
//    data.customer.customer_code — stored on the user record as
//    user.virtualAccount { bankName, accountNumber, accountName,
//    paystackCustomerCode, dedicatedAccountId }.
//  - Deposits arrive on the EXISTING Paystack webhook as charge.success
//    events with data.authorization.channel === 'dedicated_nuban' — the
//    crediting branch lives in server/routes/payments.js and resolves the
//    parent from the stored customer code / account number.
//  - Fee: Paystack charges 1% per DVA deposit, capped at ₦300 (plus VAT
//    on the fee). It is settled by Paystack out of the business balance —
//    parents are credited the FULL transferred amount, exactly like card
//    top-ups (whose 1.5% + ₦100 fee is likewise never deducted from the
//    parent's credit).
//  - Customer validation (BVN + bank account) is mandatory ONLY for the
//    Betting, Financial Services and General Services business
//    categories. EduVistar's Paystack business (Zeerocodes Automation) is
//    Pre-Approved for DVA and has live DVAs created with plain customer
//    details and no validation step, so validation is not expected to
//    apply — but every failure here FAILS SOFT: provisioning returns a
//    normalised failure and the wallet UI keeps the manual-contact
//    fallback. Nothing in this module throws into a request handler.
//
// Env-gated like the Dojah adapter: active only when PAYSTACK_SECRET_KEY
// holds a real key (the same live-mode test the checkout route uses).

import { paystackTagMetadata } from './paymentTags.js';

const BASE_URL = 'https://api.paystack.co';
const DEFAULT_TIMEOUT_MS = 20_000;

// Provider bank choice: Paystack-Titan is Paystack's own partner bank,
// purpose-built for virtual accounts (their launch post is literally
// "Introducing Virtual Accounts, with Paystack-Titan") — assignment is
// handled inside Paystack's own stack rather than queued at a third-party
// bank. Test keys cannot create live-bank accounts, so test mode uses
// Paystack's documented "test-bank". PAYSTACK_DVA_BANK overrides either.
export function preferredDvaBank(secretKey) {
  if (process.env.PAYSTACK_DVA_BANK) return process.env.PAYSTACK_DVA_BANK;
  return String(secretKey || '').startsWith('sk_test_') ? 'test-bank' : 'titan-paystack';
}

export function isDvaConfigured() {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  return Boolean(secret) && !secret.includes('mock_paystack_secret_key');
}

async function paystackRequest(path, { method = 'GET', body } = {}) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    return { httpOk: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

function looksLikeValidationRequired(message) {
  const m = String(message || '').toLowerCase();
  return m.includes('validat') || m.includes('identification') || m.includes('bvn');
}

// Create the Paystack customer for a parent. If the email already has a
// customer (e.g. an earlier attempt created the customer but the DVA step
// failed), recover that customer code instead of erroring — provisioning
// must be safely retryable.
export async function createOrFetchCustomer({ email, firstName, lastName, phone, payerRef = null }) {
  const created = await paystackRequest('/customer', {
    method: 'POST',
    body: {
      email,
      first_name: firstName || undefined,
      last_name: lastName || undefined,
      phone: phone || undefined,
      // Payment tagging (11 Dec 2026): the DVA customer itself is
      // labelled EduVistar/Morichcare/wallet_topup on Paystack, so its
      // deposits are attributable inside the shared business.
      metadata: paystackTagMetadata('wallet_topup', { payerRef, payeeRef: payerRef }),
    },
  });
  if (created.httpOk && created.data?.status && created.data?.data?.customer_code) {
    return { ok: true, customerCode: created.data.data.customer_code };
  }
  // Fall back to fetching the existing customer for this email.
  try {
    const fetched = await paystackRequest(`/customer/${encodeURIComponent(email)}`);
    if (fetched.httpOk && fetched.data?.status && fetched.data?.data?.customer_code) {
      return { ok: true, customerCode: fetched.data.data.customer_code };
    }
  } catch { /* fall through to the normalised failure */ }
  return {
    ok: false,
    reason: 'error',
    message: created.data?.message || 'Paystack customer creation failed.',
  };
}

// POST /dedicated_account for an existing customer code. Returns the five
// stored fields on success; a normalised failure otherwise.
export async function createDedicatedAccount(customerCode) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  const res = await paystackRequest('/dedicated_account', {
    method: 'POST',
    body: { customer: customerCode, preferred_bank: preferredDvaBank(secret) },
  });
  const d = res.data?.data;
  if (res.httpOk && res.data?.status && d?.account_number) {
    return {
      ok: true,
      virtualAccount: {
        bankName: d.bank?.name || '',
        accountNumber: String(d.account_number),
        accountName: d.account_name || '',
        paystackCustomerCode: d.customer?.customer_code || customerCode,
        dedicatedAccountId: d.id != null ? String(d.id) : '',
      },
    };
  }
  const message = res.data?.message || 'Paystack dedicated account creation failed.';
  return {
    ok: false,
    reason: looksLikeValidationRequired(message) ? 'validation_required' : 'error',
    message,
  };
}

// Full lazy provisioning for a parent user record. Returns
//   { ok: true, virtualAccount } | { ok: false, reason, message }
// and never throws. The CALLER persists virtualAccount on the user record.
export async function provisionVirtualAccount(user) {
  try {
    if (!isDvaConfigured()) {
      return { ok: false, reason: 'unavailable', message: 'Dedicated accounts are not configured.' };
    }
    if (user.virtualAccount?.accountNumber) {
      return { ok: true, virtualAccount: user.virtualAccount, existing: true };
    }
    const nameParts = String(user.displayName || '').trim().split(/\s+/).filter(Boolean);
    const firstName = nameParts[0] || 'EduVistar';
    const lastName = nameParts.slice(1).join(' ') || 'Parent';
    const customer = await createOrFetchCustomer({
      email: user.email,
      firstName,
      lastName,
      phone: user.phone || '',
      payerRef: user.uid || user.id || null,
    });
    if (!customer.ok) return customer;
    return await createDedicatedAccount(customer.customerCode);
  } catch (err) {
    return { ok: false, reason: 'error', message: err?.message || 'Provisioning failed.' };
  }
}
