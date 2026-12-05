// Admin dashboard simplification tests (3 Dec 2026).
// Owner directive (Emmanuel, 3 Dec 2026): "Upgrade and simplify the
// admin dashboard... Only essential items", with the audited structure
// and the fake/dead panel removals approved the same day ("build all
// 3 phases, remove the fake/dead panels too").
//
// These pins keep the removed fabrications out of the admin console:
// the hard-coded revenue chart constants, the hard-coded disputes
// banner, the Groups & Bundles revenue constant, the invented 17%
// commission display, and the local-only theatre handlers. They also
// pin the honest replacements: the status strip, the money module,
// the wired Bulk Approve, and the Reject Payout relabel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const admin = fs.readFileSync(path.join(ROOT, 'src/components/AdminDashboard.jsx'), 'utf8');

test('simplification: the invented revenue figures stay out of the admin console', () => {
  for (const fake of ['₦6.8M', '₦1.15M', 'Total Bundle Revenue', '₦14.8M', '14.8M']) {
    assert.ok(!admin.includes(fake), `AdminDashboard must not contain the invented figure "${fake}"`);
  }
  assert.ok(!admin.includes('chartTrend'), 'the hard-coded revenue chart must not return');
  assert.ok(!admin.includes('revenueSubjectFilter'), 'the revenue chart subject filter must not return');
  assert.ok(!admin.includes('revenueCountryFilter'), 'the revenue chart country filter must not return');
});

test('simplification: the hard-coded disputes banner stays out', () => {
  assert.ok(!admin.includes('Currently tracking 4 open disputes'), 'the invented disputes banner text must not return');
  assert.ok(!admin.includes('Oldest open dispute: 31 hours'), 'the invented dispute age must not return');
  assert.ok(!admin.includes('Clock discrepancies (2)'), 'the invented dispute category tags must not return');
});

test('simplification: no 17% commission display — the platform rate is the real flat 15%', () => {
  assert.ok(!admin.includes('configCommission'), 'the invented config commission state must not return');
  assert.ok(!admin.includes('Commission Rates'), 'the "Commission Rates" card that rendered 17% must not return');
  assert.ok(!admin.includes('Platform Config Panel'), 'the non-persisting config panel must not return');
});

test('simplification: the fake/dead panels stay out', () => {
  for (const panel of [
    'Groups & Bundles',
    'Background Check Seals',
    'Recording Access Vows',
    'Flagged Reviews Moderation Queue',
    'NDPR / GDPR Compliance Logs',
    'Monthly School Invoices',
    'Emergency Refund Override',
    'Session Refund Queue',
    'Compliance Verification Checklist',
    'Verification Dossier Preview',
  ]) {
    assert.ok(!admin.includes(panel), `removed panel "${panel}" must not return`);
  }
});

test('simplification: local-only theatre handlers stay out', () => {
  for (const handler of [
    'handleRetryPayout',
    'handleGenerateApiKey',
    'handleGenerateBulkCodes',
    'handleGenerateSchoolInvoice',
    'handleTogglePortalAccess',
    'handleProcessRefund',
    'handleBulkApproveRefunds',
    'handleEmergencyRefundOverride',
    'handleProcessBundleRefund',
    'handleReviewModeration',
    'handleVerifyBackground',
  ]) {
    assert.ok(!admin.includes(handler), `local-only handler "${handler}" must not return`);
  }
  assert.ok(!admin.includes('Freeze Escrow'), '"Freeze Escrow" (a disguised reject) must not return');
  assert.ok(!admin.includes('Withdrawal simulation complete.'), 'the false withdrawal confirmation must not return');
  assert.ok(!admin.includes('SEED_TEACHERS'), 'the applications list must not initialise from seed teachers');
});

test('simplification: the honest structure is in place', () => {
  // Status strip + five destinations + Overview queues
  assert.ok(admin.includes('PLATFORM STATUS — ACTION QUEUES'), 'status strip missing');
  assert.ok(admin.includes("ADMIN_DESTINATIONS = ['overview', 'money', 'people', 'requests', 'tools']"), 'five-destination shell missing');
  // Money module incorporated (server-driven figures, real rate note)
  assert.ok(admin.includes('/admin/money'), 'money view endpoint wiring missing');
  assert.ok(admin.includes('commission on released lessons, trailing 30 days'), 'honest MRR basis note missing');
  // Bulk Approve is wired to the real per-payout respond endpoint
  assert.ok(admin.includes('handleBulkApprovePayouts'), 'bulk approve handler missing');
  assert.ok(admin.includes("/respond`"), 'respond endpoint call missing');
  // Freeze relabelled to what it does.
  // RE-PINNED (persona build item 4, 5 Dec 2026): the action-clarity pass
  // renamed the button once more — 'Reject Payout' → 'Reject & Refund' —
  // so the label states the refund consequence (PERSONA review §9, row 11).
  assert.ok(admin.includes('Reject & Refund'), 'Reject & Refund action missing');
  assert.ok(admin.includes("p.status === 'rejected' ? 'Rejected'"), 'rejected status mapping missing');
  // One teachers list with a status filter
  assert.ok(admin.includes('showTeacherQueue'), 'unified teacher status filter missing');
  // Data maintenance has its own Tools home
  assert.ok(admin.includes("toolsTab === 'maintenance'"), 'Tools data maintenance view missing');
});
