// "Verify your identity" dashboard pointer (Dojah) — discovery fix.
//
// Emmanuel could not find the Identity Verification card: it lives in the
// dashboard's always-visible zone BELOW the grade checklist and renders
// nothing while the feature is off. This suite pins the pointer added
// under the vetting banner:
//  1. The visibility decision (verifyCtaMode) over every status the
//     endpoint can return — hidden while the feature is off, once
//     verified, or in manual review; the primary button when a check has
//     not started or can be retried; a quiet status variant while pending.
//  2. The shared status seam (fetchVerificationStatus) both the card and
//     the pointer read through — endpoint, bearer header, payload mapping.
//  3. The click behaviour: scroll the anchored card into view.
//  4. Wiring: the dashboard renders the pointer under the vetting banner,
//     the card carries the shared anchor id, and neither component names
//     the status endpoint itself (no duplicated fetch logic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const {
  VERIFICATION_CARD_ID,
  fetchVerificationStatus,
  verifyCtaMode,
  scrollToVerificationCard,
} = await import('../src/utils/verificationStatus.js');

const withGlobals = async (globals, fn) => {
  const saved = {};
  for (const key of Object.keys(globals)) {
    saved[key] = globalThis[key];
    globalThis[key] = globals[key];
  }
  try { return await fn(); }
  finally {
    for (const key of Object.keys(globals)) {
      if (saved[key] === undefined) delete globalThis[key];
      else globalThis[key] = saved[key];
    }
  }
};

const jsonResponse = (payload) => ({ json: async () => payload });

// ── 1. Visibility decision ────────────────────────────────────────────────

test('verifyCtaMode hides the pointer while the feature is off or the status has not loaded', () => {
  assert.equal(verifyCtaMode(null), 'hidden');
  assert.equal(verifyCtaMode(undefined), 'hidden');
  assert.equal(verifyCtaMode({ enabled: false, verification: null }), 'hidden');
});

test('verifyCtaMode shows the primary button when a check has not started or can be retried', () => {
  assert.equal(verifyCtaMode({ enabled: true, verification: null }), 'verify');
  assert.equal(verifyCtaMode({ enabled: true, verification: { status: 'none' } }), 'verify');
  assert.equal(verifyCtaMode({ enabled: true, verification: { status: 'failed' } }), 'verify');
  assert.equal(verifyCtaMode({ enabled: true, verification: { status: 'error' } }), 'verify');
});

test('verifyCtaMode shows the quiet status variant while a check is pending', () => {
  assert.equal(verifyCtaMode({ enabled: true, verification: { status: 'pending' } }), 'status');
});

test('verifyCtaMode hides the pointer once verified or in manual review', () => {
  assert.equal(verifyCtaMode({ enabled: true, verification: { status: 'verified' } }), 'hidden');
  assert.equal(verifyCtaMode({ enabled: true, verification: { status: 'review' } }), 'hidden');
});

// ── 2. Shared status seam ─────────────────────────────────────────────────

test('fetchVerificationStatus maps the disabled payload and sends the stored bearer token', async () => {
  let seen = null;
  await withGlobals({
    localStorage: { getItem: (k) => (k === 'eduvista_token' ? 'tok-123' : null) },
    fetch: async (url, opts) => { seen = { url, opts }; return jsonResponse({ enabled: false }); },
  }, async () => {
    const result = await fetchVerificationStatus();
    assert.deepEqual(result, { enabled: false, verification: null });
  });
  assert.equal(seen.url, '/api/verification/status');
  assert.equal(seen.opts.headers.Authorization, 'Bearer tok-123');
});

test('fetchVerificationStatus passes an enabled verification record through', async () => {
  const verification = { status: 'failed', checks: { nin: { status: 'failed' } } };
  await withGlobals({
    localStorage: { getItem: () => null },
    fetch: async () => jsonResponse({ enabled: true, verification }),
  }, async () => {
    const result = await fetchVerificationStatus();
    assert.equal(result.enabled, true);
    assert.deepEqual(result.verification, verification);
  });
});

test('fetchVerificationStatus treats an unparseable payload as disabled', async () => {
  await withGlobals({
    localStorage: { getItem: () => null },
    fetch: async () => ({ json: async () => { throw new Error('not json'); } }),
  }, async () => {
    assert.deepEqual(await fetchVerificationStatus(), { enabled: false, verification: null });
  });
});

test('fetchVerificationStatus sends no Authorization header without a stored token', async () => {
  let seen = null;
  await withGlobals({
    localStorage: { getItem: () => null },
    fetch: async (url, opts) => { seen = { url, opts }; return jsonResponse({ enabled: true }); },
  }, async () => {
    const result = await fetchVerificationStatus();
    assert.deepEqual(result, { enabled: true, verification: null });
  });
  assert.equal('Authorization' in seen.opts.headers, false);
});

// ── 3. Click behaviour ────────────────────────────────────────────────────

test('scrollToVerificationCard scrolls the anchored card into view', async () => {
  let scrolledWith = null;
  let askedFor = null;
  await withGlobals({
    document: {
      getElementById: (id) => { askedFor = id; return { scrollIntoView: (opts) => { scrolledWith = opts; } }; },
    },
  }, async () => {
    assert.equal(scrollToVerificationCard(), true);
  });
  assert.equal(askedFor, VERIFICATION_CARD_ID);
  assert.equal(VERIFICATION_CARD_ID, 'identity-verification-card');
  assert.deepEqual(scrolledWith, { behavior: 'smooth', block: 'start' });
});

test('scrollToVerificationCard returns false when the card is not on the page', async () => {
  await withGlobals({
    document: { getElementById: () => null },
  }, async () => {
    assert.equal(scrollToVerificationCard(), false);
  });
});

// ── 4. Wiring ─────────────────────────────────────────────────────────────

test('the status endpoint is named only in the shared seam — card and pointer consume it', () => {
  const seam = readRepo('src/utils/verificationStatus.js');
  const card = readRepo('src/components/IdentityVerificationCard.jsx');
  const cta = readRepo('src/components/VerifyIdentityCta.jsx');
  assert.ok(seam.includes('/verification/status'));
  assert.ok(!card.includes('/verification/status'), 'card must not fetch the status endpoint itself');
  assert.ok(!cta.includes('/verification/status'), 'pointer must not fetch the status endpoint itself');
  assert.ok(card.includes('fetchVerificationStatus'));
  assert.ok(cta.includes('fetchVerificationStatus'));
  assert.ok(cta.includes('verifyCtaMode'));
});

test('the card carries the shared anchor id and still self-hides while the feature is off', () => {
  const card = readRepo('src/components/IdentityVerificationCard.jsx');
  assert.ok(card.includes('id={VERIFICATION_CARD_ID}'));
  assert.ok(card.includes("from '../utils/verificationStatus'"));
  assert.ok(card.includes('if (enabled !== true) return null;'));
});

test('the pointer carries the directed button label and renders nothing in the hidden mode', () => {
  const cta = readRepo('src/components/VerifyIdentityCta.jsx');
  assert.ok(cta.includes('Verify Your Identity'));
  assert.ok(cta.includes('View Identity Check'));
  assert.ok(cta.includes('Identity Check In Progress'));
  assert.ok(cta.includes("if (mode === 'hidden') return null;"));
  assert.ok(cta.includes('scrollToVerificationCard()'));
});

test('the dashboard renders the pointer under the vetting banner, above the grade section and the card', () => {
  const dash = readRepo('src/components/TeacherDashboard.jsx');
  assert.ok(dash.includes("import VerifyIdentityCta from './VerifyIdentityCta';"));
  assert.ok(dash.includes('{teacherProfile && <VerifyIdentityCta />}'));
  const bannerAt = dash.indexOf('Vetting & Verification Status');
  const ctaAt = dash.indexOf('<VerifyIdentityCta />');
  const gradeAt = dash.indexOf('MY TEACHER GRADE');
  const cardAt = dash.indexOf('<IdentityVerificationCard />');
  assert.ok(bannerAt > -1 && ctaAt > bannerAt, 'pointer sits below the vetting banner');
  assert.ok(gradeAt > ctaAt, 'pointer sits above the grade section');
  assert.ok(cardAt > ctaAt, 'pointer sits above the card it scrolls to');
});
