// ── WhatsApp hand-off links (wa.me) ─────────────────────────────────────────
// One source for the wa.me link construction the admin dossier and the
// teacher directory used to inline: the number is the teacher's own
// `whatsapp` field reduced to digits exactly as those links always did
// (replace(/[^0-9]/g, '')), and a typed message rides along as the
// URL-encoded `text` parameter.
//
// This is a HAND-OFF, not an API send: opening the link starts a chat in
// the admin's own WhatsApp with the message prefilled. EduVistar has no
// WhatsApp Business API integration, and nothing here records a send.

// Digits-only form of a stored phone/WhatsApp number; '' when there is
// no usable number on file.
export function normalizeWhatsAppNumber(phone) {
  return String(phone || '').replace(/[^0-9]/g, '');
}

// wa.me link for a teacher's number. An empty/blank message yields the
// plain open-chat link; a message is trimmed and URL-encoded. Returns ''
// when the teacher has no phone number on file.
export function buildWhatsAppLink(phone, message) {
  const digits = normalizeWhatsAppNumber(phone);
  if (!digits) return '';
  const text = typeof message === 'string' ? message.trim() : '';
  return text
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${digits}`;
}
