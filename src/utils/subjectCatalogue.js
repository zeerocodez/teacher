// ── Canonical subject catalogue ─────────────────────────────────────────────
// The ONE list of subjects EduVistar offers, grouped for display. Every
// surface that offers or filters by teaching subjects reads from here —
// teacher onboarding + profile pickers, the directory filter, the
// request-a-tutor form, the homepage subject cards — and the server's
// directory filter imports the flat list too (server/lib/teacherDirectory.js),
// so the surfaces cannot drift apart.
//
// History: the catalogue began school-only (21 subjects, incl. the Nigerian
// languages / CRS / culture set added 1 Dec 2026 at Emmanuel's direction;
// one religious-studies subject was removed the same day at his direction
// and must not return — tests/subjectTaxonomy.test.js pins its absence).
// On 2 Dec 2026 Emmanuel directed the expansion beyond school
// subjects for adult/self learners: Languages, Music, Tech & Skills,
// Exams & Certifications, and Digital, AI & Sales ("include AI, AI image
// and video generation, remote sales, tech sales etc. include top rated
// digital skills", plus "AI Automation" added minutes later).
// On 7 Dec 2026, reviewing the AI Studio concept's directory filter
// against this catalogue, Emmanuel directed "expand the subjects with
// what we already have": the concept list added exactly ONE genuinely
// new subject — 'Early Literacy & Numeracy' (School Subjects, after
// Quantitative Reasoning) — matching free-form values ("Basic Numeracy
// & Literacy") already stored on live teacher records. Every other
// concept item was already canonical, a combined duplicate of separate
// entries, or an exam body (a separate axis — utils/teacherApplication
// EXAM_BODIES, now also a directory filter). Spec:
// teacher-fixes/SUBJECT_TAXONOMY_EXPANSION.md.
// On 8 Dec 2026 Emmanuel directed a further expansion ("expand our
// skill and subject catalogues") with a level focus ("Our focus at the
// start are pre primary, and primary courses. Then post primary
// courses, etc"): the School group is now ordered BY LEVEL —
// Pre-Primary first, then Primary, then Post-Primary — and gained
// Geography, History, Social Studies, Civic Education, Agricultural
// Science, Business Studies, Home Economics, Financial Accounting
// (the school-level subject, distinct from the professional
// Accounting (ACCA/ICAN)), Computer Studies & ICT, Creative Writing
// and Verbal Reasoning. The combined coding entry was split into
// Coding & Programming and Robotics; the combined value survives as
// a recognised legacy form (server/lib/teacherDirectory.js
// LEGACY_STANDARD_SUBJECTS and the Marketplace twin), so stored
// records carrying it stay standard. Languages gained Chinese
// (Mandarin) and Arabic; Tech & Skills gained Financial Literacy,
// Entrepreneurship and Photography; Music gained Drums & Percussion;
// Exams & Certifications gained TOEFL Preparation, GMAT Preparation
// and GRE Preparation. NABTEB joined EXAM_BODIES the same day.
//
// Stored teacher subjects are free-form strings; this module only defines
// the OFFERED options. New groups will initially have few or no teachers —
// surfaces must present them as requestable (demand capture via the
// request-a-tutor flow), never as staffed availability.
export const SUBJECT_GROUPS = [
  {
    id: 'school',
    label: 'School Subjects',
    subjects: [
      // Pre-Primary (level ordering, 8 Dec 2026)
      'Early Literacy & Numeracy',
      'English Phonics',
      // Primary
      'Mathematics',
      'English Language',
      'Quantitative Reasoning',
      'Verbal Reasoning',
      'Basic Science',
      'Social Studies',
      'Civic Education',
      'Nigerian Culture & Heritage',
      'Christian Religious Studies',
      'Yoruba Language',
      'Igbo Language',
      'Hausa Language',
      'Efik Language',
      'Ibibio Language',
      'Computer Studies & ICT',
      'Creative Writing',
      'Home Economics',
      'Agricultural Science',
      // Post-Primary
      'Further Mathematics',
      'Physics',
      'Chemistry',
      'Biology',
      'Literature-in-English',
      'Economics',
      'Commerce',
      'Government',
      'Geography',
      'History',
      'Business Studies',
      'Financial Accounting',
      'Coding & Programming',
      'Robotics'
    ]
  },
  {
    id: 'languages',
    label: 'Languages',
    subjects: [
      'French Language',
      'Spanish Language',
      'German Language',
      'Chinese (Mandarin)',
      'Arabic'
    ]
  },
  {
    id: 'music',
    label: 'Music',
    subjects: [
      'Piano & Keyboard',
      'Guitar',
      'Violin',
      'Singing & Voice Training',
      'Music Theory',
      'Drums & Percussion'
    ]
  },
  {
    id: 'skills',
    label: 'Tech & Skills',
    subjects: [
      'Python Programming',
      'Web Development',
      'Data Analysis',
      'Public Speaking & Communication',
      'Financial Literacy',
      'Entrepreneurship',
      'Photography'
    ]
  },
  {
    id: 'exams',
    label: 'Exams & Certifications',
    subjects: [
      'IELTS Preparation',
      'SAT Preparation',
      'Accounting (ACCA/ICAN)',
      'TOEFL Preparation',
      'GMAT Preparation',
      'GRE Preparation'
    ]
  },
  {
    id: 'digital',
    label: 'Digital, AI & Sales',
    subjects: [
      'Artificial Intelligence (AI)',
      'AI Automation',
      'AI Image & Video Generation',
      'Digital Marketing',
      'Social Media Marketing & Management',
      'Content Creation & Video Editing',
      'Graphic Design',
      'UI/UX Design',
      'Copywriting',
      'Remote Sales',
      'Tech Sales'
    ]
  }
];

// Flat canonical list, in display order (school subjects lead, ordered
// by level — Pre-Primary, Primary, Post-Primary — since 8 Dec 2026).
export const ALL_SUBJECTS = SUBJECT_GROUPS.flatMap((g) => g.subjects);

// The groups added by the 2 Dec 2026 expansion — everything beyond the
// original school catalogue. Surfaces that already render the school list
// separately (e.g. the request form's popular suggestions) use this to
// render the expansion groups on top.
export const EXPANSION_GROUPS = SUBJECT_GROUPS.filter((g) => g.id !== 'school');

export const EXPANSION_SUBJECTS = EXPANSION_GROUPS.flatMap((g) => g.subjects);
