// Notification copy routing (Emmanuel, 22 Dec 2026): "Send all
// EduVistar email notifications to morichcare@gmail.com."
//
// Contract under test:
//  - user-facing mail still goes TO its teacher/parent recipient;
//  - morichcare@gmail.com is BCC'd on every transactional email
//    (SMTP envelope + Zeptomail payload), recorded on the audit log;
//  - password_reset is never copied (live credential);
//  - mail already addressed to Morichcare is not duplicated;
//  - NOTIFICATION_EMAIL overrides the inbox, blank/invalid falls back
//    to Morichcare, "off" disables copying;
//  - admin alerts (sendAdminNotificationEmail) go once, directly to
//    the notification inbox.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'net';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'notification-email-test-secret';
process.env.DB_ENCRYPTION_KEY = 'notification-email-test-key';
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.NOTIFICATION_EMAIL;

// Minimal SMTP server capturing envelope recipients (RCPT TO lines) —
// BCC recipients appear there even though no Bcc header is in DATA.
const rcptLines = [];
const smtpServer = net.createServer((socket) => {
  socket.setEncoding('utf8');
  socket.write('220 test.local ESMTP ready\r\n');
  let buffer = '';
  let inData = false;
  let authStage = 0;
  socket.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\r\n')) !== -1) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (inData) {
        if (line === '.') { inData = false; socket.write('250 2.0.0 OK queued\r\n'); }
        continue;
      }
      if (authStage === 1) { authStage = 2; socket.write('334 UGFzc3dvcmQ6\r\n'); continue; }
      if (authStage === 2) { authStage = 0; socket.write('235 2.7.0 Authentication successful\r\n'); continue; }
      const verb = line.split(' ')[0].toUpperCase();
      if (verb === 'EHLO' || verb === 'HELO') socket.write('250-test.local greets\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
      else if (verb === 'AUTH') {
        if (/^AUTH PLAIN/i.test(line)) socket.write('235 2.7.0 Authentication successful\r\n');
        else { authStage = 1; socket.write('334 VXNlcm5hbWU6\r\n'); }
      } else if (verb === 'RCPT') { rcptLines.push(line); socket.write('250 2.1.5 OK\r\n'); }
      else if (verb === 'DATA') { inData = true; socket.write('354 End data with <CR><LF>.<CR><LF>\r\n'); }
      else if (verb === 'QUIT') { socket.write('221 2.0.0 Bye\r\n'); socket.end(); }
      else socket.write('250 OK\r\n');
    }
  });
  socket.on('error', () => {});
});
await new Promise((r) => smtpServer.listen(0, '127.0.0.1', r));

process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = String(smtpServer.address().port);
process.env.SMTP_USER = 'resend';
process.env.SMTP_PASS = 'notification-email-test-pass';
process.env.SMTP_FROM = 'EduVista Test <test@eduvistar.com>';

const {
  sendTransactionalEmail,
  sendAdminNotificationEmail,
  notificationEmail,
  notificationCopyFor,
  DEFAULT_NOTIFICATION_EMAIL,
} = await import('../server/services/email.js');

after(() => smtpServer.close());

async function waitFor(condition, timeoutMs = 9000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (condition()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return condition();
}

test('default notification inbox is morichcare@gmail.com', () => {
  assert.equal(DEFAULT_NOTIFICATION_EMAIL, 'morichcare@gmail.com');
  assert.equal(notificationEmail({}), 'morichcare@gmail.com');
  assert.equal(notificationEmail({ NOTIFICATION_EMAIL: '' }), 'morichcare@gmail.com');
  assert.equal(notificationEmail({ NOTIFICATION_EMAIL: 'not-an-email' }), 'morichcare@gmail.com');
  assert.equal(notificationEmail({ NOTIFICATION_EMAIL: ' Ops@Example.com ' }), 'ops@example.com');
  assert.equal(notificationEmail({ NOTIFICATION_EMAIL: 'off' }), null);
});

test('copy rules: every template copied except password_reset and self-addressed mail', () => {
  assert.equal(notificationCopyFor('parent@test.local', 'welcome', {}), 'morichcare@gmail.com');
  assert.equal(notificationCopyFor('teacher@test.local', 'booking_received', {}), 'morichcare@gmail.com');
  assert.equal(notificationCopyFor('parent@test.local', 'password_reset', {}), null);
  assert.equal(notificationCopyFor('Morichcare@Gmail.com', 'alert', {}), null);
  assert.equal(notificationCopyFor('parent@test.local', 'welcome', { NOTIFICATION_EMAIL: 'off' }), null);
});

test('SMTP send: recipient and Morichcare both on the envelope, bcc on the audit record', async () => {
  const before = rcptLines.length;
  const record = sendTransactionalEmail('parent@test.local', 'Routing probe', 'welcome', {
    displayName: 'Routing Probe', role: 'Parent',
  });
  assert.equal(record.to, 'parent@test.local');
  assert.equal(record.bcc, 'morichcare@gmail.com');
  const arrived = await waitFor(() => rcptLines.length >= before + 2);
  assert.ok(arrived, 'both envelope recipients must reach the SMTP server');
  const lines = rcptLines.slice(before).join('\n').toLowerCase();
  assert.match(lines, /parent@test\.local/);
  assert.match(lines, /morichcare@gmail\.com/);
});

test('SMTP password reset: only the account holder on the envelope', async () => {
  const before = rcptLines.length;
  const record = sendTransactionalEmail('holder@test.local', 'Reset your EduVistar password', 'password_reset', {
    displayName: 'Holder', resetUrl: 'https://eduvistar.com/reset?token=probe',
  });
  assert.equal(record.bcc, undefined);
  const arrived = await waitFor(() => rcptLines.length >= before + 1);
  assert.ok(arrived);
  await new Promise((r) => setTimeout(r, 300));
  const lines = rcptLines.slice(before).join('\n').toLowerCase();
  assert.match(lines, /holder@test\.local/);
  assert.doesNotMatch(lines, /morichcare@gmail\.com/);
});

test('Zeptomail payload carries the bcc copy', async () => {
  const originalFetch = global.fetch;
  let payload = null;
  global.fetch = async (url, options) => {
    payload = JSON.parse(options.body);
    return { ok: true, json: async () => ({ request_id: 'probe' }) };
  };
  process.env.ZEPTOMAIL_API_KEY = 'probe-key';
  try {
    const record = sendTransactionalEmail('teacher@test.local', 'Zepto probe', 'booking_received', {
      parentName: 'P', studentName: 'S', subject: 'Maths', curriculum: 'WAEC',
      slot: { day: 'Monday', time: '10:00' }, formattedPayout: '₦1,000',
    });
    assert.equal(record.bcc, 'morichcare@gmail.com');
    const arrived = await waitFor(() => payload !== null);
    assert.ok(arrived, 'Zeptomail API must be called');
    assert.equal(payload.to[0].email_address.address, 'teacher@test.local');
    assert.equal(payload.bcc[0].email_address.address, 'morichcare@gmail.com');
  } finally {
    delete process.env.ZEPTOMAIL_API_KEY;
    global.fetch = originalFetch;
  }
});

test('admin alert goes once, directly to Morichcare, with no duplicate copy', async () => {
  const before = rcptLines.length;
  const record = sendAdminNotificationEmail('New Teacher Registration', 'Probe alert.');
  assert.equal(record.to, 'morichcare@gmail.com');
  assert.equal(record.bcc, undefined);
  const arrived = await waitFor(() => rcptLines.length >= before + 1);
  assert.ok(arrived);
  await new Promise((r) => setTimeout(r, 300));
  const lines = rcptLines.slice(before);
  assert.equal(lines.length, 1, 'exactly one envelope recipient');
  assert.match(lines[0].toLowerCase(), /morichcare@gmail\.com/);
});
