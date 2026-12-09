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
          clay: '#104760',      // DEEP BLUE — derived from the logo blue #33A8DC (hue 198.5°, sat 70.7% kept; lightness cut to 22%): primary buttons with white text (10.04:1). SabiTeach colour setting mapped to our logo colours (Emmanuel, 9 Dec 2026)
          'clay-light': '#8FCDEE', // Pale sky tint for display/label text on dark (black/charcoal) surfaces
          cream: '#F5F9FB',     // Background — clean pale blue-grey neutral
          charcoal: '#1A1A1A',  // Text/Dark
          primary: '#111418',
          accent: '#104760',
          flame: '#DC6733',     // SECONDARY ACCENT (owner-supplied 8 Dec, reinstated 9 Dec): SabiTeach's sparing warm-accent role — the single most important CTA per page, tiny highlights; never a surface colour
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
        // COLOUR SETTING (Emmanuel, 9 Dec 2026, final word —
        // supersedes the same morning's strict edX two-colour rule):
        // "Use the same colour setting for us using our template" —
        // SABITEACH'S SETTING mapped onto EduVistar's logo colours.
        // Their setting: logo-blue family in two depths (deep navy
        // dark surfaces; royal blue primary with white text), ONE
        // warm secondary accent used sparingly, white/light-grey
        // surfaces, near-black text, green/red for success/error
        // only. Ours: BRIGHT BLUE #33A8DC (the logo colour —
        // highlights, icons, active indicators, links on dark);
        // DEEP BLUE #104760 (derived from #33A8DC: hue/sat kept,
        // lightness 22% — primary buttons with white text, dark
        // bands) and its 15% sibling #0B3141; BLACK #111418/#1A1A1A
        // (logo — headings, text, selected form pills); SECONDARY
        // #DC6733 (the owner's burnt orange — one key CTA per page,
        // tiny highlights, never a surface); neutrals white/#F5F9FB;
        // green/red functional only. Token NAMES survive so every
        // surface lands in the one system without a class rewrite.
        concept: {
          green: '#104760',      // DEEP BLUE — primary buttons / lead actions (white text 10.04:1); derived from #33A8DC at 22% lightness
          deep: '#0B3141',       // DEEPER BLUE — the same derivation at 15% lightness (white text 13.73:1): dark bands, footer, button hovers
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
          'sky-deep': '#104760', // Deep-blue text on white / sky hover (10.04:1)
          leaf: '#104760',       // Exam-prep card — deep blue (white text 10.04:1)
          'leaf-deep': '#0B3141', // Exam-prep gradient foot — deeper blue (white text 13.73:1)
          coral: '#33A8DC',      // Small accents — the logo sky blue
          plum: '#10161B',       // Dark sections (featured panel, stats band) — near-black
          'plum-deep': '#000000', // Stats band / darkest ground
          cream: '#F5F9FB',      // Pale blue-grey canvas (one canvas across the system)
          gold: '#33A8DC',       // Eyebrows + ticks on dark — the logo sky blue
          ink: '#1A1A1A',        // Near-black headings on light (one ink across the system)
          flame: '#DC6733'       // SECONDARY ACCENT — the homepage hero's primary CTA (near-black text on it: 5.00:1); used nowhere else as a fill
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
