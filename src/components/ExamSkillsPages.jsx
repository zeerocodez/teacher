import { ArrowRight, CheckCircle2, Code2, Bot, PenLine, Mic, PiggyBank, Rocket, Palette, Languages, Music, Camera } from 'lucide-react';

// Dedicated Exam Prep + Skills pages (Modesayo feedback, 27 Dec 2026:
// "exactly as it is in dng-hub" / skills "dedicated page too just the
// way it is on dng"). DNG structure — black hero, orange CTA, card
// grids — in EduVistar brand (#DC6733, #33A8DC/#104760). Every card
// seeds the real directory filter; nothing claims staffing we don't
// have (empty state routes to Request a Tutor).
const EXAM_REGIONS = [
  { title: 'Nigeria & West Africa', bodies: ['WAEC', 'NECO', 'JAMB', 'BECE', 'NABTEB', 'Common Entrance'] },
  { title: 'International Boards', bodies: ['IGCSE', 'IB', 'Cambridge Checkpoint', '11+'] },
  { title: 'University & English Tests', bodies: ['SAT', 'IELTS', 'TOEFL'] },
];
const SKILLS = [
  { label: 'Coding & Programming', subject: 'Coding & Programming', Icon: Code2, blurb: 'Build real projects, from first lines of code to apps and games.' },
  { label: 'Robotics', subject: 'Robotics', Icon: Bot, blurb: 'Design, build and programme robots that move and think.' },
  { label: 'Creative Writing', subject: 'Creative Writing', Icon: PenLine, blurb: 'Stories, poems and essays with a voice of their own.' },
  { label: 'Public Speaking', subject: 'Public Speaking & Communication', Icon: Mic, blurb: 'Speak with confidence in class, on stage and in interviews.' },
  { label: 'Financial Literacy', subject: 'Financial Literacy', Icon: PiggyBank, blurb: 'Saving, budgeting and how money really works.' },
  { label: 'Entrepreneurship', subject: 'Entrepreneurship', Icon: Rocket, blurb: 'Turn an idea into a small business, step by step.' },
  { label: 'Graphic Design', subject: 'Graphic Design', Icon: Palette, blurb: 'Design posters, logos and social media art.' },
  { label: 'French', subject: 'French Language', Icon: Languages, blurb: 'Speak, read and write French with a fluent tutor.' },
  { label: 'Music & Guitar', subject: 'Music', Icon: Music, blurb: 'Guitar, piano and voice — learn an instrument you love.' },
  { label: 'Photography & Video', subject: 'Photography', Icon: Camera, blurb: 'Shoot and edit photos and videos like a creator.' },
];

function Hero({ eyebrow, title, sub, cta, onCta, image, imageAlt }) {
  return (
    <section className="relative bg-[#0B0B0C] text-white overflow-hidden">
      {image && <img src={image} alt={imageAlt || ''} className="absolute inset-0 h-full w-full object-cover object-[70%_20%] opacity-40 md:left-auto md:right-0 md:w-[55%] md:opacity-55" />}
      <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0C] via-[#0B0B0C]/95 to-[#0B0B0C]/45" />
      <div className="relative max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
        <p className="text-[15px] font-bold text-[#FFB287]">{eyebrow}</p>
        <h1 className="font-heading font-extrabold tracking-tight text-[34px] min-[390px]:text-[40px] leading-[1.05] sm:text-6xl mt-2 max-w-3xl">{title}</h1>
        <p className="text-white/90 mt-4 max-w-2xl text-[16px] sm:text-[17px] leading-relaxed">{sub}</p>
        <button type="button" onClick={onCta} className="mt-7 min-h-[52px] w-full max-w-[360px] px-5 rounded-[10px] bg-[#DC6733] text-white font-bold text-base cursor-pointer hover:opacity-90 inline-flex items-center justify-center gap-2">
          {cta} <ArrowRight className="w-5 h-5" />
        </button>
      </div>
    </section>
  );
}

export function ExamPrepPage({ onBrowse, onMentors }) {
  return (
    <main className="bg-[#F7F8FA] min-h-screen">
      <Hero eyebrow="Exam Preparation" title="Prepare for examinations, board by board"
        sub="One-hour live lessons with a tutor who prepares students for your exact exam board — WAEC, NECO, JAMB, Common Entrance, IGCSE, Cambridge Checkpoint and more. Payment is held until you confirm the lesson."
        cta="Find exam tutors" onCta={() => onBrowse({ examBody: 'WAEC' })}
        image="/images/home/exam-prep-study-1200.jpg" imageAlt="Students revising together for their examinations" />
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12">
        <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-concept-ink">Choose your exam board</h2>
        <p className="text-[15px] text-concept-ink/80 mt-3 max-w-2xl">Tutors declare the boards they prepare students for, so you match with someone who knows your syllabus, past questions and marking style.</p>
        <div className="grid md:grid-cols-3 gap-4 mt-7">
          {EXAM_REGIONS.map(region => (
            <article key={region.title} className="bg-white border border-black/10 rounded-[14px] p-6 shadow-sm flex flex-col">
              <h3 className="font-heading font-bold text-lg text-[#104760]">{region.title}</h3>
              <div className="flex flex-wrap gap-2 mt-4">
                {region.bodies.map(body => (
                  <button key={body} type="button" onClick={() => onBrowse({ examBody: body })}
                    className="min-h-[44px] rounded-full border border-[#33A8DC]/50 bg-[#EAF6FC] hover:bg-[#33A8DC] text-[#104760] text-[13px] font-semibold px-4 py-2 cursor-pointer">{body}</button>
                ))}
              </div>
              <button type="button" onClick={() => onBrowse({ examBody: region.bodies[0] })}
                className="mt-auto pt-6 text-left text-sm font-bold text-[#DC6733] inline-flex items-center gap-1.5 cursor-pointer min-h-[44px]">
                Find exam tutors <ArrowRight className="w-4 h-4" />
              </button>
            </article>
          ))}
        </div>
        <div className="grid sm:grid-cols-3 gap-4 mt-8">
          {['One-hour live lessons, one-to-one with a tutor you choose', 'Past-question practice and exam technique, board by board', 'After the lesson, your tutor can leave a written report of what was covered'].map(t => (
            <div key={t} className="flex gap-2.5 bg-white border border-black/10 rounded-[14px] p-5 text-sm text-concept-ink/85">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-[#DC6733]" />{t}
            </div>
          ))}
        </div>
        <section className="relative bg-[#0B0B0C] text-white rounded-[14px] overflow-hidden mt-10 p-8 sm:p-10">
          <p className="text-[15px] font-bold text-[#FFB287]">Youth Mentorship · Ages 15–19</p>
          <h2 className="font-heading font-extrabold text-2xl sm:text-4xl mt-2 max-w-2xl">Exams are one step. A mentor helps with the whole journey.</h2>
          <button type="button" onClick={onMentors} className="mt-6 min-h-[52px] px-6 rounded-[10px] bg-[#DC6733] text-white font-bold cursor-pointer hover:opacity-90">Explore Mentors Connect</button>
        </section>
      </section>
    </main>
  );
}

export function SkillsPage({ onBrowse, onMentors }) {
  return (
    <main className="bg-[#F7F8FA] min-h-screen">
      <Hero eyebrow="Beyond Classroom · Practical Skills" title="What do you want your child to learn?"
        sub="Coding, robotics, music, public speaking and more — live one-hour lessons with tutors who teach the skill, not just the subject. Every step of their journey, every stage of their growth: we are here."
        cta="Find a skills tutor" onCta={() => onBrowse({ subject: 'Coding & Programming' })}
        image="/images/home/guitar-teacher-1376.jpg" imageAlt="A smiling teacher playing acoustic guitar" />
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12">
        <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-concept-ink">Discover new skills</h2>
        <p className="text-[15px] text-concept-ink/80 mt-3 max-w-2xl">Pick a skill to see tutors who teach it. If nobody teaches it yet, tell us — we will find and vet a tutor for your child.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-7">
          {SKILLS.map(({ label, subject, Icon, blurb }) => (
            <button key={subject} type="button" onClick={() => onBrowse({ subject })}
              className="text-left bg-white border border-black/10 rounded-[14px] p-6 shadow-sm hover:border-[#DC6733]/60 cursor-pointer">
              <Icon className="w-8 h-8 text-[#DC6733]" />
              <h3 className="font-heading font-bold text-lg text-concept-ink mt-3">{label}</h3>
              <p className="text-sm text-concept-ink/80 mt-1.5 leading-relaxed">{blurb}</p>
              <span className="inline-flex items-center gap-1.5 mt-4 text-sm font-bold text-[#DC6733]">Find tutors <ArrowRight className="w-4 h-4" /></span>
            </button>
          ))}
        </div>
        <section className="relative bg-[#0B0B0C] text-white rounded-[14px] overflow-hidden mt-10 p-8 sm:p-10">
          <p className="text-[15px] font-bold text-[#FFB287]">Youth Mentorship · Ages 15–19</p>
          <h2 className="font-heading font-extrabold text-2xl sm:text-4xl mt-2 max-w-2xl">Skills grow faster with a mentor in their corner.</h2>
          <button type="button" onClick={onMentors} className="mt-6 min-h-[52px] px-6 rounded-[10px] bg-[#DC6733] text-white font-bold cursor-pointer hover:opacity-90">Explore Mentors Connect</button>
        </section>
      </section>
    </main>
  );
}
