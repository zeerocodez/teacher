// ── WhatsApp hand-off links (wa.me) ─────────────────────────────────────────
// One source for the wa.me link construction the admin dossier, the
// teacher directory and the tutor-request cards use.
//
// wa.me only resolves FULL INTERNATIONAL numbers: country code first, no
// leading trunk 0, no '+', no spaces (https://wa.me/2348035551234).
// Teachers and parents routinely store Nigerian numbers in local form
// (0803 555 1234, or 8035551234 with no trunk 0). Reducing those to
// digits verbatim produced https://wa.me/08035551234 — a link WhatsApp
// cannot resolve to a chat, so the app opened on whatever conversation
// was already on screen and the admin landed back on the FIRST teacher
// they had messaged instead of the one they just clicked (Emmanuel,
// 22 Dec 2026). The server-side notify engine already knew this
// (formatWhatsAppPhone in server/lib/whatsapp/notify.js converts
// 08012345678 → 2348012345678); this module now applies the same
// normalisation so every hand-off link agrees with it.
//
// This is a HAND-OFF, not an API send: opening the link starts a chat in
// the admin's own WhatsApp with the message prefilled. EduVistar has no
// WhatsApp Business API integration, and nothing here records a send.

// International digits-only form of a stored phone/WhatsApp number; ''
// when the stored value cannot be a real international number, so
// callers hide the link instead of handing WhatsApp an unresolvable one.
export function normalizeWhatsAppNumber(phone) {
  let digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';

  // International call prefix: 00234… → 234…
  if (digits.startsWith('00')) digits = digits.slice(2);

  // Nigerian local form: 0803 555 1234 (trunk 0 + 10 digits) → 234…
  if (digits.startsWith('0') && digits.length === 11) {
    digits = '234' + digits.slice(1);
  }
  // Nigerian mobile with neither trunk 0 nor country code: 8035551234.
  // EduVistar is Nigeria-first and registrants enter local numbers
  // despite the +234 placeholder, so a bare 10-digit mobile starting
  // 7/8/9 is read as Nigerian (same assumption the notify engine's
  // 080… rule makes). Numbers with an explicit country code never
  // reach this branch.
  else if (digits.length === 10 && /^[789]/.test(digits)) {
    digits = '234' + digits;
  }
  // Country code AND trunk 0 both present: +234 0803 555 1234 → 234803…
  else if (digits.startsWith('2340') && digits.length === 14) {
    digits = '234' + digits.slice(4);
  }

  // Anything still carrying a trunk 0, or outside E.164 length bounds,
  // is not a number wa.me can resolve (e.g. a Kenyan 0712… local form,
  // or a truncated entry). No link is better than a link that silently
  // opens the wrong chat.
  if (digits.startsWith('0') || digits.length < 10 || digits.length > 15) return '';
  return digits;
}

// wa.me link for a teacher's number. An empty/blank message yields the
// plain open-chat link; a message is trimmed and URL-encoded. Returns ''
// when the teacher has no usable phone number on file.
export function buildWhatsAppLink(phone, message) {
  const digits = normalizeWhatsAppNumber(phone);
  if (!digits) return '';
  const text = typeof message === 'string' ? message.trim() : '';
  return text
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${digits}`;
}
