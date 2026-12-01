// insertBefore NotFoundError — production crash fix (1 Dec 2026).
//
// SYMPTOM: the error boundary intermittently showed "Something went wrong
// loading this section" with "Failed to execute 'insertBefore' on 'Node':
// The node before which the new node is to be inserted is not a child of
// this node." — on the homepage and in a session that ended in the Admin
// Control Room.
//
// ROOT CAUSE: GSAP ScrollTrigger pinning of the homepage #protocol section
// (src/App.jsx, protocol pin effect). On creation, ScrollTrigger's
// _swapPinIn() moves the pinned element into a GSAP-created .pin-spacer
// div (pin.parentNode.insertBefore(spacer, pin); spacer.appendChild(pin)).
// React's fiber tree still records the section as a direct child of the
// homepage wrapper, so any later commit that inserts a sibling BEFORE the
// section — the lazy Academy <Suspense> directly above it resolving is the
// proven trigger — calls wrapper.insertBefore(node, sectionEl) with
// sectionEl no longer a child of the wrapper and the browser throws
// NotFoundError inside React DOM's commitPlacement.
//
// FIX: the section's parent is a React-rendered wrapper div passed to
// ScrollTrigger as a native pinSpacer (the integration GSAP's own source
// supports "for React & Angular"). _swapPinIn then skips the reparenting
// entirely (pin.parentNode === spacer), so React's sibling model stays
// true for every later commit. The pin effect itself is unchanged.
//
// These pins follow the repo's source-pin convention for UI-structure
// regressions (see homepageDedup.test.js, productionPolish.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const app = readSrc('src/App.jsx');

// The scrollTrigger config block for the protocol pin.
function protocolScrollTriggerBlock(src) {
  const start = src.indexOf("trigger: '#protocol'");
  assert.notEqual(start, -1, 'protocol ScrollTrigger config must exist');
  const end = src.indexOf('});', start);
  return src.slice(start, end);
}

test('protocol pin: React renders the pin spacer around #protocol', () => {
  const wrapperIdx = app.indexOf('<div ref={protocolSpacerRef} className="protocol-pin-spacer">');
  const sectionIdx = app.indexOf('<section id="protocol"');
  assert.notEqual(wrapperIdx, -1, 'the React-rendered pin-spacer wrapper must exist');
  assert.notEqual(sectionIdx, -1, 'the #protocol section must exist');
  assert.ok(wrapperIdx < sectionIdx, 'the spacer wrapper must open before the section it pins');
  // The wrapper closes after the section closes (FAQ section follows it).
  const sectionClose = app.indexOf('</section>', sectionIdx);
  const wrapperClose = app.indexOf('</div>', sectionClose);
  const faqIdx = app.indexOf('{/* FAQ Section */}');
  assert.ok(sectionClose < wrapperClose && wrapperClose < faqIdx,
    'the spacer wrapper must close after #protocol and before the FAQ section');
});

test('protocol pin: ScrollTrigger receives the React spacer via pinSpacer', () => {
  const block = protocolScrollTriggerBlock(app);
  assert.match(block, /pin:\s*true/, 'the pin itself must stay enabled');
  assert.match(block, /pinSpacer:\s*protocolSpacerRef\.current/,
    'pinSpacer must be the React-rendered wrapper element, never a GSAP-created div');
});

test('protocol pin: effect refuses to pin when the spacer ref is missing', () => {
  const guardIdx = app.indexOf('if (!protocolSpacerRef.current) return;');
  const timelineIdx = app.indexOf('gsap.timeline({', app.indexOf('// Protocol pin ScrollTrigger'));
  assert.notEqual(guardIdx, -1, 'the missing-spacer guard must exist');
  assert.ok(guardIdx < timelineIdx, 'the guard must run before the timeline is created');
});

test('protocol pin: the pin effect itself is preserved (no fix-by-deletion)', () => {
  const block = protocolScrollTriggerBlock(app);
  assert.match(block, /start:\s*'top top'/);
  assert.match(block, /end:\s*\(\) => `\+=\$\{window\.innerHeight \* 2\}`/);
  assert.match(block, /scrub:\s*true/);
  assert.match(block, /anticipatePin:\s*1/);
  // The stacking animation still targets the three protocol cards.
  assert.match(app, /tl\.to\(cards\[1\]/);
  assert.match(app, /tl\.to\(cards\[2\]/);
});

test('protocol pin: the section markup is byte-identical (visual behaviour unchanged)', () => {
  assert.ok(app.includes('<section id="protocol" className="relative bg-brand-moss text-brand-cream py-16 sm:py-20 lg:min-h-screen flex flex-col justify-between overflow-hidden">'),
    'the #protocol section element and its classes must not change');
});

test('no unspaced ScrollTrigger pin anywhere in src (the crash class, not just the instance)', () => {
  const srcDir = path.join(ROOT, 'src');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(jsx?|tsx?)$/.test(entry.name)) files.push(full);
    }
  };
  walk(srcDir);
  let pinCount = 0;
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    let idx = src.indexOf('pin:');
    while (idx !== -1) {
      // The whole enclosing scrollTrigger block: pinSpacer may sit a
      // comment's length below `pin: true`, so scan generously both ways.
      const context = src.slice(Math.max(0, idx - 300), idx + 1000);
      if (/pin:\s*true/.test(src.slice(idx, idx + 20))) {
        pinCount += 1;
        assert.match(context, /pinSpacer:/,
          `${path.relative(ROOT, file)}: a ScrollTrigger pin without a React-owned pinSpacer reparents a React node and reintroduces the insertBefore crash`);
      }
      idx = src.indexOf('pin:', idx + 1);
    }
  }
  assert.equal(pinCount, 1, 'exactly one ScrollTrigger pin exists today (the protocol stack)');
});

// Contract test against the installed GSAP: with a native (supplied)
// spacer whose element is already the pin's parent, _swapPinIn performs
// no reparenting, and _swapPinOut restores styles only — it never moves
// or removes DOM nodes. If a future GSAP upgrade changed that contract,
// this pin fails loudly instead of the crash returning silently.
const gsapTriggerPath = path.join(ROOT, 'node_modules', 'gsap', 'ScrollTrigger.js');
test('gsap contract: a native pinSpacer that is already the pin parent is never reparented', { skip: !fs.existsSync(gsapTriggerPath) && 'gsap not installed in this checkout' }, () => {
  const gsapSrc = fs.readFileSync(gsapTriggerPath, 'utf8');
  assert.match(gsapSrc, /if \(pin\.parentNode !== spacer\) \{\s*pin\.parentNode\.insertBefore\(spacer, pin\);/,
    '_swapPinIn must keep the parent-check that skips reparenting for native spacers');
  assert.match(gsapSrc, /spacerIsNative/, 'ScrollTrigger must keep the native-spacer code path');
});
