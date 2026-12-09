/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          moss: '#111418',      // Primary dark — the logo black (near-black neutral)
          clay: '#0F6CA8',      // The brand blue's AA shade (deepened #33A8DC: white-on-clay 5.63:1, clay-on-canvas 5.63:1 — the old clay orange left the system in the 9 Dec 2026 two-colour unification)
          'clay-light': '#8FCDEE', // Pale sky tint for display/label text on dark (black/charcoal) surfaces
          cream: '#F5F9FB',     // Background — clean pale blue-grey neutral
          charcoal: '#1A1A1A',  // Text/Dark
          primary: '#111418',
          accent: '#0F6CA8',
          bg: '#F5F9FB',
          dark: '#1A1A1A'
        },
        // Concept skin (homepage visual match, Emmanuel 7 Dec 2026:
        // "the site was meant to look like the eduvistar.ai.studio
        // copy — make it look identical"): adopted by the homepage and
        // the shared header/footer chrome first, then by the teacher
        // dashboard + application, the parent dashboard and the admin
        // control room (7 Dec 2026 reskins — presentation only,
        // behaviour frozen).
        // TWO-COLOUR UNIFICATION (Emmanuel, 9 Dec 2026 — "They used
        // only two colours and the colours is from their logo. It
        // feels professional that way", citing edX): every token in
        // every family now resolves to the logo's own system — BLACK
        // (#111418/#1A1A1A ink family) + the logo sky blue #33A8DC,
        // its AA shade #0F6CA8 (for white-text fills and small blue
        // text: #33A8DC itself fails WCAG AA for text at 2.70:1), on
        // white and the pale neutral canvas #F5F9FB. The old green,
        // clay, gold, violet, yellow and plum values are retired;
        // token NAMES survive so every surface that consumes them
        // lands in the one system without a class rewrite.
        concept: {
          green: '#0F6CA8',      // Lead blue — the brand blue's AA shade (concept buttons, wordmark)
          deep: '#10161B',       // Near-black (footer, hover states)
          gold: '#33A8DC',       // Banner lead-ins / eyebrows on dark — the logo sky blue itself
          ink: '#1A1A1A',        // Near-black headline ink (one ink across the system)
          mist: '#F5F9FB',       // Pale blue-grey section wash (one canvas across the system)
          // CTA panels (Emmanuel, 7 Dec 2026: the concept's two-panel
          // close "as it is"): the teacher panel's violet eyebrow/button.
          violet: '#111418',     // Teacher-panel eyebrow + button — black pattern (two-colour unification, 9 Dec 2026)
          'violet-deep': '#000000' // Teacher-panel button hover
        },
        // Kid palette (homepage design replacement, Emmanuel 8 Dec
        // 2026: the homepage's section designs re-skinned in a "child
        // friendly colour pallette"). Scoped to the HOMEPAGE BODY:
        // hero, browse grids, exam-prep card, featured-tutors panel,
        // stats band and the homepage's own sections. Since the
        // two-colour unification (9 Dec 2026, above) its values also
        // resolve to the logo system — black hero panel, sky-blue
        // CTAs with dark ink text, near-black dark sections — so the
        // homepage reads as the same product as every other surface.
        kid: {
          violet: '#111418',     // Hero panel — the logo black (two-colour unification, 9 Dec 2026)
          'violet-deep': '#000000', // Hero gradient foot / violet hover
          sun: '#33A8DC',        // Primary CTA — the logo sky blue (always paired with dark ink text)
          sky: '#33A8DC',        // Secondary buttons / tutor banner — the logo sky blue itself
          'sky-deep': '#0F6CA8', // Sky text on white / sky hover — the blue's AA shade
          leaf: '#0F6CA8',       // Exam-prep card — blue-deep (white text 5.63:1)
          'leaf-deep': '#0B5E94', // Exam-prep gradient foot (white text 6.90:1)
          coral: '#33A8DC',      // Small accents — the logo sky blue
          plum: '#10161B',       // Dark sections (featured panel, stats band) — near-black
          'plum-deep': '#000000', // Stats band / darkest ground
          cream: '#F5F9FB',      // Pale blue-grey canvas (one canvas across the system)
          gold: '#33A8DC',       // Eyebrows + ticks on dark — the logo sky blue
          ink: '#1A1A1A'         // Near-black headings on light (one ink across the system)
        }
      },
      fontFamily: {
        // One family across the whole site (Emmanuel, 4 Dec 2026):
        // Poppins for sans, headings, display and mono alike — the
        // utility names stay, the typeface is a single voice. Files
        // are self-hosted; see the @font-face block in src/index.css.
        sans: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        heading: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        drama: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
      },
      animation: {
        'pulse-slow': 'pulse-slow 2s ease-in-out infinite',
      },
      keyframes: {
        'pulse-slow': {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.6', transform: 'scale(1.2)' },
        }
      }
    },
  },
  plugins: [],
}
