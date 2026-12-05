// Action-clarity copy (persona review §9, 5 Dec 2026) — source pins.
//
// Emmanuel's governing principle: "I don't want user confused on what to
// do next when they get to their dashboard." Every money-moving or
// state-changing button on the parent, teacher and admin dashboards now
// names its action AND its consequence in plain language, and any state
// that waits on the other party says so. These pins keep the shipped
// labels from silently regressing to the vague originals ("Sign Off
// Escrow", "Link Pending", "Disburse via Paystack ⚡", …). Copy/labels
// only — the handlers and API actions behind the buttons are unchanged,
// and the teacher respond test pins that contract explicitly.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const parent = readFileSync(join(root, 'src/components/ParentDashboard.jsx'), 'utf8');
const teacher = readFileSync(join(root, 'src/components/TeacherDashboard.jsx'), 'utf8');
const admin = readFileSync(join(root, 'src/components/AdminDashboard.jsx'), 'utf8');
const lessonHome = readFileSync(join(root, 'src/components/LessonHome.jsx'), 'utf8');

const count = (src, needle) => src.split(needle).length - 1;

/* ---- Parent ---- */

test('parent: sign-off buttons name the payment release (row 1)', () => {
  assert.ok(count(parent, 'Sign Off & Release Payment') >= 2, 'banner + session card');
  assert.ok(!parent.includes('/> Sign Off Escrow'), 'old vague label is gone from rendered buttons');
  // The banner states the consequence with the real held amount.
  assert.ok(parent.includes('from escrow to {session.teacherName} and complete this lesson'));
});

test('parent: missing class link says who it waits on (row 2)', () => {
  assert.ok(parent.includes("Waiting for {session.teacherName}'s class link"));
  assert.ok(parent.includes("Your tutor adds the lesson link. You'll be able to join from here once it's set — nothing is needed from you."));
  assert.ok(!parent.includes('Link Pending'));
});

test('parent: join action is unchanged (row 3)', () => {
  assert.ok(lessonHome.includes('Join the Lesson'));
});

test('parent: no-show buttons name the teacher (row 4)', () => {
  assert.ok(count(parent, 'Report Teacher No-Show') >= 2, 'banner + action row');
  assert.ok(!parent.includes('Report No-Show'));
});

test('parent: top-up submit is Top Up Wallet with the Paystack helper (row 15)', () => {
  assert.ok(parent.includes("'Top Up Wallet'"));
  assert.ok(!parent.includes('Authorize Wallet Deposit'));
  assert.ok(parent.includes("You'll pay on Paystack's secure page. Your wallet is credited with the amount Paystack verifies."));
});

/* ---- Teacher ---- */

test('teacher: request card buttons + consequence helper (rows 6–7)', () => {
  assert.ok(teacher.includes('Confirm Booking'));
  assert.ok(teacher.includes('Decline Booking'));
  assert.ok(teacher.includes("Confirming schedules this lesson and holds the parent's payment in escrow. Declining notifies the parent and nothing is charged."));
  // The API contract behind the buttons is untouched.
  assert.ok(teacher.includes("handleBookingRespond(request.id, 'Confirm')"));
  assert.ok(teacher.includes("handleBookingRespond(request.id, 'Reject')"));
});

test('teacher: end-lesson button and modal helper (row 5)', () => {
  assert.ok(teacher.includes('End Lesson & Log Note'));
  assert.ok(!teacher.includes('Complete & Log Note'));
  assert.ok(teacher.includes('Ends the lesson now and sends your note to the parent. The parent then signs off to release payment.'));
});

test('teacher: missing class link is labelled with its consequence (row 8)', () => {
  assert.ok(teacher.includes('Add Your Class Link'));
  assert.ok(teacher.includes("The parent can't join until you add a link"));
});

test('teacher: payout helper states admin approval and who pays the fee (row 9)', () => {
  assert.ok(teacher.includes('Request Payout'));
  assert.ok(teacher.includes("Requests are approved by EduVistar admin; the transfer fee is charged to the platform's Paystack balance, not to you."));
});

/* ---- Admin ---- */

test('admin: bulk approve names the full queue and warns about real money (row 12)', () => {
  assert.ok(admin.includes("'Approve All Pending'"));
  assert.ok(!admin.includes(": 'Bulk Approve'"));
  assert.ok(admin.includes('Each sends real money from the Paystack balance'));
});

test('admin: payout row states amount, destination and both outcomes (rows 10–11)', () => {
  assert.ok(admin.includes('Approve & Send ${formatCurrency(convertMinor(pay.amount, selectedCurrency), selectedCurrency)}'));
  assert.ok(!admin.includes('Disburse via Paystack'));
  assert.ok(admin.includes('Reject & Refund'));
  assert.ok(!admin.includes('Reject Payout'));
  assert.ok(admin.includes("If the balance can't cover it, nothing is sent and the amount returns to the teacher's wallet."));
  assert.ok(admin.includes("nothing leaves the platform"));
});

test('admin: release-early names the escrow and the skipped cooling window (row 14)', () => {
  assert.ok(admin.includes('Release Escrow Now'));
  assert.ok(!admin.includes('Release Early'));
  assert.ok(admin.includes('skipping the rest of the 24h cooling window'));
});

test('admin: commission release keeps its plain label and gains the helper (row 13)', () => {
  assert.ok(admin.includes('Release commission to bank'));
  assert.ok(admin.includes('to the Morichcare account configured on the server'));
  assert.ok(admin.includes('"not configured" until the sweep account is set'));
  // The separate admin-wallet withdrawal form no longer poses as the
  // commission release: its button says what it does.
  assert.ok(admin.includes("'Request Withdrawal'"));
  assert.ok(!admin.includes(": 'Withdraw Funds'"));
  assert.ok(admin.includes('the request joins the payout queue'));
});
