// Brand logo everywhere it belongs (Emmanuel, 7 Dec 2026: "use our
// eduvistar logo" — then "put our logo everywhere it should be").
// The 7 Dec concept visual-match build had replaced the header brand
// with the AI-Studio concept's plain text wordmark ("Eduvistar" in
// bold dark-green type) and the footer carried the same text mark, so
// the platform's real logo — the BrandLogo emblem + EDUVISTAR/AFRICA
// lockup — survived only inside the auth modal. These pins lock the
// restoration in source: header and footer mount the real lockup, the
// modal loading fallback carries the emblem instead of the old "EB"
// monogram, the favicon is the emblem in its true colours, the email
// wrapper's header carries the hosted emblem image with the text name
// as fallback, and the hosted assets those surfaces point at actually
// ship.
//
// COLOUR CORRECTION (Emmanuel, 8 Dec 2026): the 7 Dec restoration
// recoloured the emblem deep green (#2E4036) + terracotta (#CC5833) +
// cream (#F2F0E9), believing those were the brand colours — they were
// not. Emmanuel supplied the actual logo file on 8 Dec: a BLACK disc
// with the S-curve and both dots in the logo's sky blue, #33A8DC, and
// the wordmark spelled EDUVISTAR (the lockup had dropped the R). The
// pins below lock the TRUE colours and spelling; the green/terracotta
// pair is now the one that must stay gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const appJsx = readSrc('src/App.jsx');
const brandLogo = readSrc('src/components/BrandLogo.jsx');

test('brand: BrandLogo is the real emblem lockup (colours + stacked text)', () => {
  assert.ok(brandLogo.includes('fill="#000000"'), 'emblem disc must be the logo black');
  assert.ok(brandLogo.includes('stroke="#33A8DC"'), 'emblem curve must be the logo sky blue');
  assert.ok(brandLogo.includes('EDUVISTAR'), 'lockup carries EDUVISTAR');
  assert.ok(brandLogo.includes('AFRICA'), 'lockup carries AFRICA');
  assert.ok(brandLogo.includes('compact'), 'compact lockup variant exists for the small-screen header');
});

test('brand: header mounts the real logo, not the concept text wordmark', () => {
  assert.ok(appJsx.includes("import BrandLogo from './components/BrandLogo';"), 'App must import BrandLogo');
  assert.ok(appJsx.includes('<BrandLogo className="h-11" />'), 'full lockup mount (lg+) missing');
  assert.ok(appJsx.includes('<BrandLogo compact className="h-8 min-[390px]:h-9 min-[430px]:h-11" />'), 'compact lockup mount (below lg) missing');
  assert.ok(!appJsx.includes('>Eduvistar</span>'), 'the concept text wordmark must stay gone');
  // 29 Dec 2026: the header wrapper capped the lockup at 132px with
  // overflow-hidden, clipping EDUVISTAR to EDUVIST on phones.
  assert.ok(!appJsx.includes('max-[429px]:max-w-[132px]'), 'logo-clipping header cap must stay gone');
});

test('brand: footer mounts the light-variant logo on the dark band', () => {
  assert.ok(appJsx.includes('<BrandLogo light className="h-11" />'), 'footer light lockup missing');
  // Modesayo, 29 Dec 2026: make the footer line straight. The curved
  // rounded top edge (and the oversized padding it needed, which
  // pushed the logo down the band) must stay gone.
  assert.ok(!appJsx.includes('rounded-t-[4rem]'), 'curved footer top edge must stay gone');
  assert.ok(appJsx.includes('bg-concept-deep text-white pt-14 sm:pt-16 pb-12 border-t'), 'straight footer edge missing');
});

test('brand: loading fallbacks carry the emblem, not the EB monogram', () => {
  assert.ok(appJsx.includes('<BrandLogo iconOnly className="h-8 w-8" />'), 'emblem in the modal loading fallback missing');
  assert.ok(appJsx.includes('<BrandLogo iconOnly className="h-6 w-6" />'), 'emblem in the view loading fallback missing');
  assert.ok(!appJsx.includes('>EB</span>'), 'the old EB monogram must stay gone');
});

test('brand: favicon.svg is the emblem in its true colours', () => {
  const favicon = readSrc('public/favicon.svg');
  assert.ok(favicon.includes('fill="#000000"'), 'favicon disc must be the logo black');
  assert.ok(favicon.includes('stroke="#33A8DC"'), 'favicon curve must be the logo sky blue');
  assert.ok(favicon.includes('fill="#33A8DC"'), 'favicon dots must be the logo sky blue');
  assert.ok(!favicon.includes('#2E4036'), 'the mistaken deep green must stay gone');
  assert.ok(!favicon.includes('#CC5833'), 'the mistaken terracotta must stay gone');
});

test('brand: hosted logo assets ship (email emblem, apple touch icon)', () => {
  for (const rel of ['public/images/logo-emblem.png', 'public/images/apple-touch-icon.png']) {
    const p = path.join(ROOT, rel);
    assert.ok(fs.existsSync(p), `${rel} must exist`);
    const bytes = fs.readFileSync(p);
    assert.equal(bytes[0], 0x89, `${rel} must be a PNG`);
    assert.equal(bytes[1], 0x50, `${rel} must be a PNG`);
  }
  const html = readSrc('index.html');
  assert.ok(html.includes('<link rel="apple-touch-icon" href="/images/apple-touch-icon.png" />'),
    'index.html must declare the apple touch icon');
});

test('brand: email wrapper header carries the hosted emblem above the name', () => {
  const email = readSrc('server/services/email.js');
  assert.ok(email.includes('<img src="https://eduvistar.com/images/logo-emblem.png"'),
    'email header must carry the hosted emblem image');
  assert.ok(email.includes('alt="EduVista Africa"'), 'emblem image must carry the brand name as alt');
  assert.ok(email.includes('<h1>EduVista</h1>'), 'the text name stays as the no-images fallback');
});
