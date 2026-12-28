// Modesayo feedback round (28 Dec 2026), two items:
//  1. Homepage hero copy: "The right tutor for your child. Peace of
//     mind for you." + the exam-prep / digital-skills sub, EN exact,
//     FR/SW translated, guitar-teacher photo kept.
//  2. Tutor public profile: the "Active profiles" social-links section
//     is removed entirely (parents must not contact the tutor
//     privately off-platform) and replaced with a shareable EduVistar
//     referral link (copy + WhatsApp) to the verified profile,
//     eduvistar.com/teacher/<slug>?ref=<slug>. Social URLs are also
//     stripped from the public payload server-side, and the teacher
//     dashboard share card carries the referral link with a copy
//     button. Registration still collects social links for vetting,
//     and admin/own-dashboard payloads still carry them — only the
//     public surface loses them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const { translations } = await import('../src/locales/i18n.js');
const { teacherReferralUrl, teacherProfileUrl } = await import('../src/utils/teacherUsername.js');
const { buildShareCardModel, buildProfileReferralMessage, profileReferralWhatsappUrl } =
  await import('../src/utils/shareCard.js');

test('hero: Modesayo headline + sub exact in EN, translated FR/SW, guitar photo kept', () => {
  assert.equal(translations.en.heroTitleFirst, 'The right tutor for your child.');
  assert.equal(translations.en.heroTitleSecond, 'Peace of mind for you.');
  assert.equal(
    translations.en.heroSubText,
    'From focused national exam prep to digital skills mentoring, EduVistar makes finding and managing great tuition simple.',
  );
  for (const lang of ['fr', 'sw']) {
    assert.ok(translations[lang].heroTitleFirst, `${lang} heroTitleFirst missing`);
    assert.ok(translations[lang].heroTitleSecond, `${lang} heroTitleSecond missing`);
    assert.ok(translations[lang].heroSubText, `${lang} heroSubText missing`);
    assert.notEqual(translations[lang].heroTitleFirst, translations.en.heroTitleFirst, `${lang} headline untranslated`);
    assert.notEqual(translations[lang].heroSubText, translations.en.heroSubText, `${lang} sub untranslated`);
  }
  const app = readRepo('src/App.jsx');
  assert.ok(app.includes('base="guitar-teacher"'), 'exact guitar hero image must stay');
  assert.ok(app.includes("t('heroTitleFirst')") && app.includes("t('heroTitleSecond')") && app.includes("t('heroSubText')"),
    'hero renders headline + sub from i18n');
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
  const wa = profileReferralWhatsappUrl(teacher);
  assert.ok(wa.startsWith('https://wa.me/?text='), 'WhatsApp share opens wa.me');
  assert.ok(decodeURIComponent(wa).includes(model.referralUrl), 'WhatsApp share carries the referral link');
});

test('public profile: no social links rendered; referral share section in their place', () => {
  const profile = readRepo('src/components/TeacherPublicProfile.jsx');
  // The removed section and every social-rendering path are gone.
  assert.ok(!profile.includes('Active profiles:'), '"Active profiles" label still rendered');
  assert.ok(!profile.includes('normaliseSocialLinks'), 'profile still reads socialLinks');
  assert.ok(!profile.includes('SOCIAL_NETWORKS'), 'profile still renders social networks');
  assert.ok(!profile.includes('socialLinkHref'), 'profile still links social URLs');
  assert.ok(!/teacher\.(socialLinks|linkedin)/.test(profile), 'profile still reads teacher social fields');
  // Replacement: shareable EduVistar referral link, copy + WhatsApp.
  assert.ok(profile.includes('teacherReferralUrl(teacher.username || username)'), 'referral URL built from the profile slug');
  assert.ok(profile.includes('aria-label="Share this tutor"'), 'share section present');
  assert.ok(profile.includes('handleCopyReferral'), 'copy-link button wired');
  assert.ok(profile.includes('navigator.clipboard.writeText(referralUrl)'), 'copy writes the referral link');
  assert.ok(profile.includes('profileReferralWhatsappUrl(teacher)'), 'WhatsApp share wired');
});

test('public payload: socialLinks/linkedin stripped server-side; vetting collection untouched', () => {
  const server = readRepo('server/server.js');
  const sanitize = server.slice(server.indexOf('function sanitizePublicTeacher'), server.indexOf('function isApprovedTeacher'));
  assert.ok(sanitize.length > 0, 'sanitizePublicTeacher found');
  assert.ok(/\bsocialLinks,\n\s+linkedin,/.test(sanitize), 'sanitizePublicTeacher must strip socialLinks + linkedin from public payloads');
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
