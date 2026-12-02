// ── WhatsApp Cloud API provider adapter — ALL Meta-specific detail lives
// in this file ─────────────────────────────────────────────────────────────
// Transactional WhatsApp notifications (Pain-point programme Phase 1,
// Emmanuel, 2 Dec 2026): EduVistar talks to parents and teachers by email
// only today, but Nigerian parents live on WhatsApp. This adapter sends
// Meta WhatsApp TEMPLATE messages via the Cloud API — the only message
// type Meta allows a business to initiate outside the 24-hour service
// window, which is exactly the transactional case (confirmations,
// reminders, sign-off prompts).
//
// DESIGN (env-gated dark, mirrors server/lib/verification/dojah.js):
//  - Active ONLY when WHATSAPP_NOTIFY_ENABLED is exactly 'true' AND
//    WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN are set. Without
//    them the feature is off: nothing is attempted, nothing is logged,
//    and production behaviour is unchanged (email + in-app remain the
//    channels, exactly as before this module existed).
//  - The sender number itself is activation configuration, never a code
//    constant: Emmanuel registers/connects the designated EduVistar
//    number under the Morichcare WABA and Meta issues the phone-number
//    ID that goes into the env var.
//  - Graph API version from WHATSAPP_GRAPH_API_VERSION (default pinned
//    below); base URL from WHATSAPP_GRAPH_BASE_URL (default Meta's).
//
// Every send returns a normalised result and NEVER throws:
//   { outcome: 'sent' | 'error' | 'disabled',
//     providerMessageId: string | null,
//     reasonCode: string | null }
// 'error' means the SEND could not be completed (config, auth, provider,
// network) — it is never a judgement on the recipient, and callers must
// treat it as best-effort telemetry: the underlying business action
// (booking, payout, enrolment) has already succeeded on its own merits.

const DEFAULT_GRAPH_BASE_URL = 'https://graph.facebook.com';
const DEFAULT_GRAPH_VERSION = 'v21.0';
const DEFAULT_TIMEOUT_MS = 20_000;

export function whatsappConfig() {
  return {
    enabled: process.env.WHATSAPP_NOTIFY_ENABLED === 'true',
    phoneNumberId: String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    accessToken: String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim(),
    baseUrl: String(process.env.WHATSAPP_GRAPH_BASE_URL || DEFAULT_GRAPH_BASE_URL).replace(/\/+$/, ''),
    version: String(process.env.WHATSAPP_GRAPH_API_VERSION || DEFAULT_GRAPH_VERSION).trim() || DEFAULT_GRAPH_VERSION,
    languageCode: String(process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en').trim() || 'en',
    timeoutMs: (() => {
      const n = Number(process.env.WHATSAPP_TIMEOUT_MS);
      return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
    })(),
  };
}

export function isWhatsAppNotifyEnabled() {
  const cfg = whatsappConfig();
  return Boolean(cfg.enabled && cfg.phoneNumberId && cfg.accessToken);
}

// Test seam: unit tests inject a fake HTTP transport so no network is
// used. Production code never calls this. The transport receives
// (url, { method, headers, body }) and resolves { status, body } where
// body is the parsed JSON (or null); it rejects to simulate network
// failures and rejects with an AbortError-named error for timeouts.
let httpOverride = null;
export function __setHttpForTests(fn) {
  httpOverride = fn;
}

async function defaultHttp(url, { method, headers, body }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), whatsappConfig().timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    let parsed = null;
    try { parsed = await res.json(); } catch { parsed = null; }
    return { status: res.status, body: parsed };
  } finally {
    clearTimeout(timer);
  }
}

function http(url, options) {
  return (httpOverride || defaultHttp)(url, options);
}

function errorResult(reasonCode) {
  return { outcome: 'error', providerMessageId: null, reasonCode };
}

function mapHttpError(status, body) {
  const providerCode = body && body.error && Number.isFinite(Number(body.error.code))
    ? Number(body.error.code)
    : null;
  if (status === 401 || status === 403 || providerCode === 190) return errorResult('PROVIDER_UNAUTHORIZED');
  if (status === 400 && providerCode === 132000) return errorResult('TEMPLATE_PARAM_MISMATCH');
  if (status === 400 && providerCode === 132001) return errorResult('TEMPLATE_NOT_FOUND');
  if (status === 400) return errorResult('PROVIDER_BAD_REQUEST');
  if (status === 404) return errorResult('PROVIDER_NOT_FOUND');
  if (status === 429 || providerCode === 130429 || providerCode === 131056) return errorResult('PROVIDER_RATE_LIMITED');
  if (status >= 500) return errorResult('PROVIDER_UNAVAILABLE');
  return errorResult(`PROVIDER_HTTP_${status}`);
}

/**
 * Send one template message. `to` must be digits-only international
 * format (the notify layer formats before calling). `bodyParams` are
 * positional text parameters for the template's body component, in the
 * order the template defines them.
 */
export async function sendTemplateMessage({ to, templateName, languageCode, bodyParams = [] }) {
  const cfg = whatsappConfig();
  if (!isWhatsAppNotifyEnabled()) return { outcome: 'disabled', providerMessageId: null, reasonCode: null };
  if (!to || !templateName) return errorResult('INVALID_SEND_INPUT');

  const parameters = (Array.isArray(bodyParams) ? bodyParams : [])
    .map((p) => ({ type: 'text', text: String(p ?? '') }));
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(to),
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode || cfg.languageCode },
      ...(parameters.length > 0
        ? { components: [{ type: 'body', parameters }] }
        : {}),
    },
  };

  let res;
  try {
    res = await http(`${cfg.baseUrl}/${cfg.version}/${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: payload,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) return errorResult('PROVIDER_TIMEOUT');
    return errorResult('PROVIDER_NETWORK');
  }

  if (res.status >= 200 && res.status < 300) {
    const messageId = res.body && Array.isArray(res.body.messages) && res.body.messages[0]
      ? (res.body.messages[0].id || null)
      : null;
    return { outcome: 'sent', providerMessageId: messageId, reasonCode: null };
  }
  return mapHttpError(res.status, res.body);
}
