/**
 * EduVista Africa - WhatsApp service (Phase 1 replacement)
 *
 * This file used to hold a free-text WhatsApp sender: it composed
 * marketing-style messages inline, logged every "dispatch" to the
 * console as if a message had been sent, and would only have delivered
 * anything if a Termii key happened to be configured. Its templates
 * also carried claims the platform does not make ("100% Tutor Fit
 * Guarantee"). It has been retired.
 *
 * All WhatsApp notifications now go through the env-gated template
 * engine in server/lib/whatsapp/ (Meta WhatsApp Cloud API):
 *   - provider.js  — the Cloud API adapter (dark without env config)
 *   - templates.js — the transactional event catalogue
 *   - notify.js    — the one send path: dedupe, opt-out, audit log,
 *                    and a never-throws contract
 *
 * This module remains only as a compatibility shim for the phone
 * formatter's historical name. New code must import notifyWhatsApp
 * from '../lib/whatsapp/notify.js' and must never compose free-text
 * WhatsApp messages.
 */

export { formatWhatsAppPhone, formatWhatsAppPhone as formatAfricanPhone, notifyWhatsApp } from '../lib/whatsapp/notify.js';
