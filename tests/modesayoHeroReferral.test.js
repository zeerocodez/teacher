// Modesayo feedback round (28 Dec 2026), two items:
//  1. Homepage copy: hero restored to Emmanuel's "Every step of
//     their journey… We are here!" (Modesayo corrected herself —
//     her "The right tutor for your child. Peace of mind for you."
//     copy was meant for elsewhere, so it heads its own section
//     below the stats band), EN exact, FR/SW translated,
//     guitar-teacher photo kept.
//  2. Tutor public profile: a shareable EduVistar referral link
//     (copy link) to the verified profile,
//     eduvistar.com/teacher/<slug>?ref=<slug>. Modesayo then asked
//     (28 Dec 2026) to remove the WhatsApp share button and write
//     "View online presence" instead, leading to the tutor's social
//     media page — Emmanuel chose her version. The raw social map
//     stays stripped from public payloads; the profile endpoints add
//     back exactly one derived onlinePresenceUrl, and the raw URL is
//     never printed on the profile. The teacher dashboard share card
//     carries the referral link with a copy button. Registration
//     still collects social links for vetting, and admin/own-
//     dashboard payloads still carry them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const { translations } = await import('../src/locales/i18n.js');
const { teacherReferralUrl, teacherProfileUrl } = await import('../src/utils/teacherUsername.js');
const { buildShareCardModel, buildProfileReferralMessage } =
  await import('../src/utils/shareCard.js');
const { onlinePresenceUrl } = await import('../src/utils/socialLinks.js');

test('hero: "We are here" restored; Modesayo copy in its own section, guitar photo kept', () => {
  assert.equal(translations.en.heroTitleFirst, 'Every step of their journey and every stage of their growth.');
  assert.equal(translations.en.heroTitleSecond, 'We are here!');
  assert.equal(
    translations.en.heroSubText,
    'From finding the right tutor to preparing for examinations, discovering new skills and connecting with mentors, we are here, connecting your child to the very best!',
  );
  assert.equal(translations.en.peaceTitleFirst, 'The right tutor for your child.');
  assert.equal(translations.en.peaceTitleSecond, 'Peace of mind for you.');
  assert.equal(
    translations.en.peaceSubText,
    'From focused national exam prep to digital skills mentoring, EduVistar makes finding and managing great tuition simple.',
  );
  for (const lang of ['fr', 'sw']) {
    assert.ok(translations[lang].heroTitleFirst, `${lang} heroTitleFirst missing`);
    assert.ok(translations[lang].heroTitleSecond, `${lang} heroTitleSecond missing`);
    assert.ok(translations[lang].heroSubText, `${lang} heroSubText missing`);
    assert.ok(translations[lang].peaceTitleFirst, `${lang} peaceTitleFirst missing`);
    assert.ok(translations[lang].peaceTitleSecond, `${lang} peaceTitleSecond missing`);
    assert.ok(translations[lang].peaceSubText, `${lang} peaceSubText missing`);
    assert.notEqual(translations[lang].heroTitleFirst, translations.en.heroTitleFirst, `${lang} headline untranslated`);
    assert.notEqual(translations[lang].heroSubText, translations.en.heroSubText, `${lang} sub untranslated`);
  }
  const app = readRepo('src/App.jsx');
  assert.ok(app.includes('base="guitar-teacher"'), 'exact guitar hero image must stay');
  assert.ok(app.includes("t('heroTitleFirst')") && app.includes("t('heroTitleSecond')") && app.includes("t('heroSubText')"),
    'hero renders headline + sub from i18n');
  assert.ok(app.includes("t('peaceTitleFirst')") && app.includes("t('peaceTitleSecond')") && app.includes("t('peaceSubText')"),
    'peace-of-mind section renders from i18n');
  assert.ok(app.indexOf("t('peaceTitleFirst')") > app.indexOf('<HomeStatsBand />'),
    'peace-of-mind copy sits in its own section below the hero/stats, not in the hero');
});

test('referral link: canonical profile URL carrying ?ref=<slug>', () => {
  assert.equal(teacherReferralUrl('adaeze'), 'https://eduvistar.com/teacher/adaeze?ref=adaeze');
  assert.equal(teacherReferralUrl('@Adaeze '), 'https://eduvistar.com/teacher/adaeze?ref=adaeze');
  assert.equal(teacherReferralUrl(''), '');
  assert.equal(teacherReferralUrl(null), '');
  // Canonical (non-referral) URL is unchanged for SEO/share-card use.
  assert.equal(teacherProfileUrl('adaeze'), 'https://eduvistar.com/teacher/adaeze');

  const teacher = { name: 'Adaeze Okafor', username: 'adaeze', subjects: ['Maths'] };
  const model = buildShareCardModel(teacher);
  assert.equal(model.url, 'https://eduvistar.com/teacher/adaeze');
  assert.equal(model.referralUrl, 'https://eduvistar.com/teacher/adaeze?ref=adaeze');
  const msg = buildProfileReferralMessage(teacher);
  assert.ok(msg.includes('Adaeze Okafor'), 'referral message names the tutor');
  assert.ok(msg.includes(model.referralUrl), 'referral message carries the referral link');
});

test('online presence: one derived social URL, handles and junk yield null', () => {
  assert.equal(
    onlinePresenceUrl({ socialLinks: { facebook: 'facebook.com/ada.tutor' } }),
    'https://facebook.com/ada.tutor',
  );
  assert.equal(
    onlinePresenceUrl({ socialLinks: { facebook: 'https://www.facebook.com/profile.php?id=100067641416671' } }),
    'https://www.facebook.com/profile.php?id=100067641416671',
  );
  // Network order wins when several are present; legacy linkedin works.
  assert.equal(
    onlinePresenceUrl({ socialLinks: { instagram: 'instagram.com/ada', linkedin: 'linkedin.com/in/ada' } }),
    'https://linkedin.com/in/ada',
  );
  assert.equal(onlinePresenceUrl({ linkedin: 'linkedin.com/in/ada' }), 'https://linkedin.com/in/ada');
  // A plain handle has no page to lead to — no dead button.
  assert.equal(onlinePresenceUrl({ socialLinks: { instagram: '@ada' } }), null);
  assert.equal(onlinePresenceUrl({ socialLinks: { other: 'javascript:alert(1)' } }), null);
  assert.equal(onlinePresenceUrl({}), null);
  assert.equal(onlinePresenceUrl(null), null);
});

test('public profile: WhatsApp share removed; "View online presence" to social page', () => {
  const profile = readRepo('src/components/TeacherPublicProfile.jsx');
  // No WhatsApp share button, no raw social map, no printed social URL.
  assert.ok(!profile.includes('profileReferralWhatsappUrl'), 'WhatsApp share still wired');
  assert.ok(!profile.includes('<span>WhatsApp</span>'), 'WhatsApp button still rendered');
  assert.ok(!profile.includes('Active profiles:'), '"Active profiles" label still rendered');
  assert.ok(!profile.includes('normaliseSocialLinks'), 'profile reads the raw socialLinks map');
  assert.ok(!/teacher\.(socialLinks|linkedin)/.test(profile), 'profile still reads teacher social fields');
  // Referral link stays (copy link), social page behind the new button.
  assert.ok(profile.includes('teacherReferralUrl(teacher.username || username)'), 'referral URL built from the profile slug');
  assert.ok(profile.includes('aria-label="Share this tutor"'), 'share section present');
  assert.ok(profile.includes('handleCopyReferral'), 'copy-link button wired');
  assert.ok(profile.includes('navigator.clipboard.writeText(referralUrl)'), 'copy writes the referral link');
  assert.ok(profile.includes('socialLinkHref(teacher.onlinePresenceUrl)'), 'online presence URL re-validated');
  assert.ok(profile.includes('<span>View online presence</span>'), '"View online presence" button labelled');
  assert.ok(profile.includes('href={onlinePresenceHref}'), 'button leads to the social page');
});

test('public payload: raw socials stripped; profile endpoints add one derived URL', () => {
  const server = readRepo('server/server.js');
  const sanitize = server.slice(server.indexOf('function sanitizePublicTeacher'), server.indexOf('function isApprovedTeacher'));
  assert.ok(sanitize.length > 0, 'sanitizePublicTeacher found');
  assert.ok(sanitize.includes('PUBLIC_TEACHER_FIELDS'), 'sanitizePublicTeacher is an allowlist, so socialLinks + linkedin cannot leak');
  assert.ok(!sanitize.includes('...publicFields'), 'no denylist spread remains');
  // Exactly the two public-profile endpoints derive the button target.
  assert.equal(server.split('onlinePresenceUrl: onlinePresenceUrl(teacher)').length - 1, 2,
    'both profile endpoints (by-username + by-uid) expose the derived URL, nothing else does');
  // Collection for vetting stays: registration/onboarding still require
  // at least one active profile, admin still sees them.
  const onboarding = readRepo('src/components/TeacherOnboarding.jsx');
  assert.ok(onboarding.includes('validateSocialLinks'), 'onboarding still collects social links for vetting');
  const admin = readRepo('src/components/AdminDashboard.jsx');
  assert.ok(admin.includes('normaliseSocialLinks(selectedApp)'), 'admin vetting still sees social links');
});

test('teacher dashboard: referral link with copy button on the share card', () => {
  const card = readRepo('src/components/TeacherShareCard.jsx');
  assert.ok(card.includes('Your referral link'), 'referral link labelled in dashboard share card');
  assert.ok(card.includes('model.referralUrl'), 'dashboard shows the referral URL');
  assert.ok(card.includes('handleCopyReferral'), 'referral copy button wired');
  assert.ok(card.includes('Copy Referral Link'), 'referral copy button labelled');
  const dash = readRepo('src/components/TeacherDashboard.jsx');
  assert.ok(dash.includes('<TeacherShareCard teacher={teacherProfile} />'), 'share card still mounted in teacher dashboard');
});
