// ── Teacher bio entity repair — ONE canonical implementation ──────────────
//
// Why this exists: an earlier version of the server ran every input through
// a global HTML-entity ENCODER before storing it (removed since — see the
// note above sanitizeText in server/server.js: "The previous global
// HTML-entity encoder corrupted stored data — e.g. O'Brien"). Bios written
// in that era are stored entity-encoded ("I&#x27;m", "Electrical&#x2F;
// Electronics"), and bios that were edited repeatedly were encoded once per
// save ("students&amp;amp;amp;#x27;…"). React renders stored strings as
// text, so the entities show literally on public profiles.
//
// decodeBioEntities reverses that corruption:
//  - on READ (sanitizePublicTeacher + the teacher dashboard payload) so
//    every existing stored bio displays correctly with no data migration;
//  - on WRITE (profile / onboard / admin bio saves) so a bio submitted
//    with entities in it — e.g. a form prefilled from a corrupted record —
//    is stored as the real characters, never re-encoded layers.
//
// Safety for clean records: decoding only rewrites actual entity sequences
// (&name;, &#123;, &#x1F;). Ordinary prose — apostrophes, slashes, a bare
// "&" in "Maths & Physics" — contains no entity sequence and passes
// through byte-identical, and decoding is idempotent (decoding an already
// decoded bio changes nothing). The one accepted trade-off: a bio that
// deliberately contains a literal entity spelling (a teacher writing about
// HTML itself) is displayed decoded — vanishingly rare in tutor bios next
// to the corruption this repairs.
//
// Decoding is bounded: each pass peels one encoding layer, and the loop
// stops as soon as a pass changes nothing (max 10 passes — the worst
// production case observed needed 7).

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  nbsp: ' ', copy: '©', reg: '®', trade: '™',
  hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', times: '×', divide: '÷',
  plusmn: '±', deg: '°', middot: '·', bull: '•',
  dagger: '†', permil: '‰', prime: '′', Prime: '″',
  frasl: '⁄', euro: '€', pound: '£', yen: '¥', cent: '¢',
  sect: '§', para: '¶', micro: 'µ', iexcl: '¡', iquest: '¿',
  szlig: 'ß', agrave: 'à', aacute: 'á', egrave: 'è', eacute: 'é',
  igrave: 'ì', iacute: 'í', ograve: 'ò', oacute: 'ó',
  ugrave: 'ù', uacute: 'ú', acirc: 'â', ecirc: 'ê',
  icirc: 'î', ocirc: 'ô', ucirc: 'û', atilde: 'ã',
  otilde: 'õ', auml: 'ä', euml: 'ë', iuml: 'ï',
  ouml: 'ö', uuml: 'ü', yuml: 'ÿ', ccedil: 'ç', ntilde: 'ñ',
};

const ENTITY_PATTERN = /&(#(?:x[0-9a-fA-F]+|\d+)|[a-zA-Z][a-zA-Z0-9]+);/g;

function decodePass(text) {
  return text.replace(ENTITY_PATTERN, (match, body) => {
    if (body.startsWith('#')) {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const codePoint = parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      // Leave invalid / unsafe code points as the literal text.
      if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10FFFF ||
          (codePoint >= 0xD800 && codePoint <= 0xDFFF)) {
        return match;
      }
      return String.fromCodePoint(codePoint);
    }
    const named = NAMED_ENTITIES[body];
    return named !== undefined ? named : match;
  });
}

export function decodeBioEntities(value) {
  if (typeof value !== 'string' || !value.includes('&')) return value;
  let current = value;
  for (let pass = 0; pass < 10; pass += 1) {
    const next = decodePass(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

// Display excerpt for surfaces that quote the bio in passing — the
// intro-video modal above all (Emmanuel, 4 Dec 2026): the full bio
// lives on the teacher's own profile page; a quote inside a modal is
// a teaser, so it is clamped to ~280 characters at a word boundary
// with an ellipsis. Shorter bios pass through unchanged. This is a
// DISPLAY clamp only — the stored bio is never altered by it.
export function bioExcerpt(bio, maxChars = 280) {
  if (typeof bio !== 'string') return '';
  const text = bio.trim();
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  const body = lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${body.trimEnd()}…`;
}

export default decodeBioEntities;
