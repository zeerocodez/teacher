// Booking invoice tests (Emmanuel, 2 Dec 2026): "Send parents an
// invoice on each class booking."
//
// Contract under test:
//   - Every successful booking emails the parent ONE numbered,
//     itemised invoice — on BOTH payment paths (wallet booking via
//     POST /api/sessions/book, and card booking via
//     processSuccessfulCharge).
//   - EXACTLY-ONCE per booking: the invoice number is stamped on the
//     booking's session records; a second invocation (sequential,
//     concurrent, or a re-delivered webhook) sends nothing more.
//   - The template renders with realistic data and contains no
//     "undefined"/blank fields (the snake_case data contract between
//     server/lib/bookingInvoice.js and the 'booking_invoice' renderer
//     in server/services/email.js).
//   - Invoice failure never fails a booking: the issuer no-ops safely
//     on unusable input instead of throwing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'booking-invoice-test-secret';
process.env.DB_ENCRYPTION_KEY = 'booking-invoice-test-key';
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { db } = await import('../server/db.js');
const { sendTransactionalEmail, readSentEmails } = await import('../server/services/email.js');
const {
  buildBookingInvoiceData, issueBookingInvoice, generateInvoiceNumber,
  BOOKING_INVOICE_TEMPLATE,
} = await import('../server/lib/bookingInvoice.js');
const { processSuccessfulCharge } = await import('../server/routes/payments.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `inv${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const waitFor = async (fn, timeoutMs = 3000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return fn();
};

const PARENT = `${RUN}_parent`;
const PARENT_EMAIL = `${RUN}_parent@test.local`;
const TEACHER = `${RUN}_teacher`;
const RATE = 500000; // ₦5,000.00 per 60-minute lesson, minor units
const invoiceEmailsTo = (email) => readSentEmails().filter((e) => e.template === BOOKING_INVOICE_TEMPLATE && e.to === email);

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT, email: PARENT_EMAIL, displayName: 'Invoice Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT, balance: 10000000, escrow: 0 });

  await db.insert('users', { uid: TEACHER, email: `${RUN}_teacher@test.local`, displayName: 'Ada Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER, name: 'Ada Teacher', status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['WAEC'] });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

// ---------- invoice numbers ----------
test('unit: invoice numbers are well-formed and unique', () => {
  const a = generateInvoiceNumber(new Date('2026-12-02T10:00:00Z'));
  const b = generateInvoiceNumber(new Date('2026-12-02T10:00:00Z'));
  assert.match(a, /^EV-INV-20261202-[0-9A-F]{8}$/);
  assert.notEqual(a, b);
});

// ---------- builder + render ----------
test('render: invoice email renders every field, no undefined/blank', () => {
  const data = buildBookingInvoiceData({
    parent: { displayName: 'Funke Parent', email: 'funke.render@test.local' },
    sessions: [
      { teacherName: 'Ada Teacher', subject: 'Mathematics', slot: { day: 'Mon, Feb 1, 2027', dateString: '2027-02-01', time: '9:00 AM' }, durationMinutes: 60, cost: RATE },
      { teacherName: 'Ada Teacher', subject: 'Mathematics', slot: { day: 'Wed, Feb 3, 2027', dateString: '2027-02-03', time: '10:00 AM' }, durationMinutes: 60, cost: RATE },
    ],
    paymentMethod: 'Wallet',
    invoiceNumber: 'EV-INV-20261202-DEADBEEF',
    issuedAt: new Date('2026-12-02T13:30:00Z'),
  });

  // Builder math: two ₦5,000 lessons → ₦10,000.00 total.
  assert.equal(data.invoice_number, 'EV-INV-20261202-DEADBEEF');
  assert.equal(data.line_count, 2);
  assert.equal(data.total_minor, 1000000);
  assert.equal(data.formatted_total, '₦10,000.00');
  assert.equal(data.lines[0].formatted_amount, '₦5,000.00');
  assert.equal(data.lines[0].duration_label, '60 minutes');

  const record = sendTransactionalEmail('funke.render@test.local', 'Your EduVistar invoice EV-INV-20261202-DEADBEEF', BOOKING_INVOICE_TEMPLATE, data);
  for (const rendered of [record.body, record.htmlBody]) {
    assert.ok(!rendered.includes('undefined'), 'rendered invoice must not contain "undefined"');
    assert.ok(!rendered.includes('NaN'), 'rendered invoice must not contain "NaN"');
    assert.ok(rendered.includes('EV-INV-20261202-DEADBEEF'), 'invoice number renders');
    assert.ok(rendered.includes('Funke Parent'), 'parent name renders');
    assert.ok(rendered.includes('funke.render@test.local'), 'parent email renders');
    assert.ok(rendered.includes('Ada Teacher'), 'tutor name renders');
    assert.ok(rendered.includes('Mathematics'), 'subject renders');
    assert.ok(rendered.includes('Mon, Feb 1, 2027'), 'lesson date renders');
    assert.ok(rendered.includes('9:00 AM'), 'lesson time renders');
    assert.ok(rendered.includes('60 minutes'), 'duration renders');
    assert.ok(rendered.includes('₦5,000.00'), 'line amount renders');
    assert.ok(rendered.includes('₦10,000.00'), 'total renders');
    assert.ok(rendered.includes('Wallet'), 'payment method renders');
    assert.ok(rendered.includes('held in escrow'), 'escrow note renders');
    assert.ok(rendered.includes('only after you confirm'), 'escrow release condition renders');
  }
});

// ---------- issuer: exactly-once at the module level ----------
const seedBareSession = async (suffix, time) => db.insert('sessions', {
  parentId: PARENT,
  teacherId: `${RUN}_fake_teacher`,
  teacherName: 'Ada Teacher',
  studentName: 'Kid',
  subject: 'Mathematics',
  slot: { day: 'Mon, Feb 1, 2027', dateString: '2027-02-01', time, durationMinutes: 60 },
  durationMinutes: 60,
  cost: RATE,
  status: 'Pending Confirmation',
  fundingSource: 'wallet',
  marker: suffix,
});

test('issuer: first call stamps + sends once; second call no-ops with the same number', async () => {
  const s1 = await seedBareSession('seq1', '9:00 AM');
  const s2 = await seedBareSession('seq2', '10:00 AM');
  const parent = { displayName: 'Invoice Parent', email: `${RUN}_module@test.local` };

  const first = await issueBookingInvoice({ parent, sessions: [s1, s2], paymentMethod: 'Wallet' });
  assert.equal(first.sent, true);
  assert.match(first.invoiceNumber, /^EV-INV-/);

  for (const s of [s1, s2]) {
    const fresh = db.findOne('sessions', (x) => x.id === s.id);
    assert.equal(fresh.invoiceNumber, first.invoiceNumber, 'invoice number stamped on every session of the booking');
    assert.equal(fresh.invoiceEmailSent, true, 'sent marker stamped');
    assert.ok(fresh.invoiceIssuedAt, 'issued timestamp stamped');
    assert.equal(fresh.invoicePaymentMethod, 'Wallet');
  }
  assert.ok(await waitFor(() => invoiceEmailsTo(parent.email).length === 1), 'exactly one invoice email sent');
  const mail = invoiceEmailsTo(parent.email)[0];
  assert.ok(mail.subject.includes(first.invoiceNumber), 'email subject carries the invoice number');
  assert.ok(mail.body.includes('₦10,000.00'), 'email totals both lessons');

  const second = await issueBookingInvoice({ parent, sessions: [s1, s2], paymentMethod: 'Wallet' });
  assert.equal(second.sent, false);
  assert.equal(second.reason, 'already_invoiced');
  assert.equal(second.invoiceNumber, first.invoiceNumber, 'the original number is reported, never a new one');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(invoiceEmailsTo(parent.email).length, 1, 'still exactly one invoice email after the double-fire');
});

test('issuer: concurrent double-fire produces exactly one invoice', async () => {
  const s1 = await seedBareSession('conc1', '11:00 AM');
  const parent = { displayName: 'Invoice Parent', email: `${RUN}_concurrent@test.local` };
  const [a, b] = await Promise.all([
    issueBookingInvoice({ parent, sessions: [s1], paymentMethod: 'Card' }),
    issueBookingInvoice({ parent, sessions: [s1], paymentMethod: 'Card' }),
  ]);
  assert.equal([a, b].filter((r) => r.sent).length, 1, 'exactly one of the concurrent calls sends');
  assert.ok(await waitFor(() => invoiceEmailsTo(parent.email).length === 1), 'exactly one invoice email');
  assert.ok(invoiceEmailsTo(parent.email)[0].body.includes('Card'), 'card payment method renders');
});

test('issuer: unusable input no-ops without throwing', async () => {
  assert.deepEqual(await issueBookingInvoice({ parent: { displayName: 'No Email' }, sessions: [{ id: 'x' }], paymentMethod: 'Wallet' }), { sent: false, reason: 'no_parent_email' });
  assert.deepEqual(await issueBookingInvoice({ parent: { email: 'a@b.test' }, sessions: [], paymentMethod: 'Wallet' }), { sent: false, reason: 'no_sessions' });
  assert.deepEqual(await issueBookingInvoice({ parent: null, sessions: null, paymentMethod: 'Wallet' }), { sent: false, reason: 'no_sessions' });
});

test('issuer: a different booking for the same parent gets its own invoice', async () => {
  const s1 = await seedBareSession('other1', '12:00 PM');
  const parent = { displayName: 'Invoice Parent', email: `${RUN}_module@test.local` };
  const result = await issueBookingInvoice({ parent, sessions: [s1], paymentMethod: 'Wallet' });
  assert.equal(result.sent, true);
  assert.ok(await waitFor(() => invoiceEmailsTo(parent.email).length === 2), 'second booking → second invoice email');
  const numbers = invoiceEmailsTo(parent.email).map((e) => e.subject);
  assert.notEqual(numbers[0], numbers[1], 'each booking has a distinct invoice number');
});

// ---------- wallet path, end to end ----------
test('wallet path: booking via POST /api/sessions/book emails exactly one invoice', async () => {
  const slots = [
    { day: 'Mon, Feb 1, 2027', dateString: '2027-02-01', time: '9:00 AM' },
    { day: 'Wed, Feb 3, 2027', dateString: '2027-02-03', time: '10:00 AM' },
  ];
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT, 'Parent'),
    body: { teacherId: TEACHER, teacherName: 'Ada Teacher', parentId: PARENT, studentName: 'Kid', subject: 'Mathematics', slots },
  });
  assert.equal(res.status, 200, `booking succeeds (got ${res.status}: ${res.text})`);

  const sessions = db.find('sessions', (s) => s.parentId === PARENT && s.teacherId === TEACHER && s.fundingSource === 'wallet');
  assert.equal(sessions.length, 2, 'both lessons booked');
  const numbers = new Set(sessions.map((s) => s.invoiceNumber));
  assert.equal(numbers.size, 1, 'one invoice number across the whole booking');
  const [invoiceNumber] = [...numbers];
  assert.match(invoiceNumber, /^EV-INV-/);
  assert.ok(sessions.every((s) => s.invoiceEmailSent === true && s.invoicePaymentMethod === 'Wallet'));

  assert.ok(await waitFor(() => invoiceEmailsTo(PARENT_EMAIL).length === 1), 'exactly one invoice email to the parent');
  const mail = invoiceEmailsTo(PARENT_EMAIL)[0];
  assert.ok(mail.subject.includes(invoiceNumber), 'email carries the stamped invoice number');
  assert.ok(mail.body.includes('₦10,000.00'), 'invoice totals both lessons');
  assert.ok(mail.body.includes('Wallet'), 'wallet payment method on the invoice');
  assert.ok(!mail.body.includes('undefined'), 'no undefined fields in the live-path invoice');
});

// ---------- card path, end to end (incl. webhook double-fire) ----------
test('card path: processSuccessfulCharge invoices once; re-delivery adds nothing', async () => {
  const reference = `${RUN}_card_ref_1`;
  const args = {
    reference,
    parentId: PARENT,
    paymentType: 'session_booking',
    amountNgnMinor: RATE,
    customerEmail: PARENT_EMAIL,
    metadata: {
      teacherId: TEACHER,
      teacherName: 'Ada Teacher',
      subject: 'Mathematics',
      studentName: 'Kid',
      slots: [{ day: 'Fri, Feb 5, 2027', dateString: '2027-02-05', time: '11:00 AM' }],
    },
  };

  const first = await processSuccessfulCharge(args);
  assert.equal(first.outcome, 'booked', `first delivery books (got ${first.outcome})`);

  const sessions = db.find('sessions', (s) => s.parentId === PARENT && s.fundingSource === 'card');
  assert.equal(sessions.length, 1, 'one card session created');
  assert.match(sessions[0].invoiceNumber || '', /^EV-INV-/, 'card session stamped with the invoice number');
  assert.equal(sessions[0].invoicePaymentMethod, 'Card');

  const emailsBefore = invoiceEmailsTo(PARENT_EMAIL).length;
  assert.ok(await waitFor(() => invoiceEmailsTo(PARENT_EMAIL).some((e) => e.subject.includes(sessions[0].invoiceNumber))), 'invoice email sent for the card booking');
  const cardMail = invoiceEmailsTo(PARENT_EMAIL).find((e) => e.subject.includes(sessions[0].invoiceNumber));
  assert.ok(cardMail.body.includes('Card'), 'card payment method on the invoice');
  assert.ok(cardMail.body.includes('₦5,000.00'), 'card invoice amount renders');
  assert.ok(!cardMail.body.includes('undefined'), 'no undefined fields in the card invoice');

  // Webhook re-delivery / reconcile re-run with the same reference:
  const second = await processSuccessfulCharge(args);
  assert.equal(second.outcome, 'already_processed', 're-delivery is deduped at the charge layer');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(db.find('sessions', (s) => s.parentId === PARENT && s.fundingSource === 'card').length, 1, 'no duplicate session');
  assert.equal(invoiceEmailsTo(PARENT_EMAIL).length, emailsBefore, 'no second invoice email');
});
