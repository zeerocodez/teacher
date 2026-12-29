import { useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';

// Modesayo (EduVistar admin) exact-structure feedback, 27 Dec 2026:
// Exam Prep = African & International Examination Directory with
// West/East/North/Central/Southern Africa + International tabs, and
// country/board subtabs under each tab. Skills = all skills grouped,
// tabs with subtabs, incl. wig making, hair making, hair barbing,
// cake making and event decoration. EduVistar brand; every card seeds
// the real directory (empty state routes to Request a Tutor).
const EXAM_DIRECTORY = {
  'West Africa': [['Benin','CEP, BEPC, Bac'],['Burkina Faso','CEP, BEPC, Bac'],['Cabo Verde','National examinations'],['Côte d’Ivoire','CEPE, BEPC, Bac'],['Gambia','WAEC, WASSCE'],['Ghana','BECE, WASSCE'],['Guinea','CEE, BEPC, Bac'],['Guinea-Bissau','National examinations'],['Liberia','WAEC, WASSCE'],['Mali','DEF, Bac'],['Mauritania','BEPC, Bac'],['Niger','BEPC, Bac'],['Nigeria','Common Entrance, BECE, WAEC, NECO, JAMB, NABTEB'],['Senegal','CFEE, BFEM, Bac'],['Sierra Leone','NPSE, BECE, WASSCE'],['Togo','CEPD, BEPC, BAC I, BAC II']],
  'East Africa': [['Burundi','National examinations'],['Comoros','BEPC, Bac'],['Djibouti','BEPC, Bac'],['Eritrea','National examinations'],['Ethiopia','Grade 8, Grade 12 National Exam'],['Kenya','KJSEA, KCSE'],['Madagascar','CEPE, BEPC, Bac'],['Malawi','PSLCE, JCE, MSCE'],['Mauritius','PSAC, NCE, SC, HSC'],['Mozambique','National examinations'],['Rwanda','NESA'],['Seychelles','National examinations'],['Somalia','National examinations'],['South Sudan','Primary Leaving, Certificate of Secondary Education'],['Tanzania','NECTA, FTNA, CSEE, ACSEE'],['Uganda','PLE, UCE, UACE'],['Zambia','Grade 7, Grade 9, ECZ Grade 12'],['Zimbabwe','ZIMSEC O Level, ZIMSEC A Level']],
  'North Africa': [['Algeria','BEM, Bac'],['Egypt','Thanaweya Amma'],['Libya','National examinations'],['Morocco','Regional Exam, National Bac'],['Sudan','Sudan School Certificate'],['Tunisia','Bac']],
  'Central Africa': [['Angola','National examinations'],['Cameroon','CEP, BEPC, Probatoire, Bac, GCE O/A Level'],['Central African Republic','BEPC, Bac'],['Chad','BEPC, Bac'],['Congo','BEPC, Bac'],['DR Congo','TENAFEP, EXETAT'],['Equatorial Guinea','National examinations'],['Gabon','CEP, BEPC, Bac'],['São Tomé and Príncipe','National examinations']],
  'Southern Africa': [['Botswana','PSLE, JCE, BGCSE'],['Eswatini','EPC, JC, EGCSE'],['Lesotho','PSLE, JC, LGCSE'],['Namibia','NSSCO, NSSCAS'],['South Africa','NSC, IEB']],
  'International': [['Cambridge','Cambridge Checkpoint, Cambridge IGCSE, Cambridge A Level'],['Pearson Edexcel','Pearson Edexcel GCSE, Pearson Edexcel A Level'],['IB','IB PYP, IB MYP, IB Diploma'],['University & English','SAT, IELTS, TOEFL']],
};
const SKILL_GROUPS = {
  'Technology': [['Coding & Programming','Build real projects, from first lines of code to apps and games.'],['Robotics','Design, build and programme robots that move and think.'],['Graphic Design','Design posters, logos and social media art.'],['Photography & Video','Shoot and edit photos and videos like a creator.']],
  'Creative Arts': [['Music & Guitar','Guitar, piano and voice — learn an instrument you love.'],['Creative Writing','Stories, poems and essays with a voice of their own.'],['Drawing & Painting','Sketch, colour and paint with confidence.'],['Drama & Acting','Perform, present and tell stories on stage.']],
  'Communication': [['Public Speaking','Speak with confidence in class, on stage and in interviews.'],['French','Speak, read and write French with a fluent tutor.'],['Debate','Argue a case clearly and think on your feet.']],
  'Business & Money': [['Financial Literacy','Saving, budgeting and how money really works.'],['Entrepreneurship','Turn an idea into a small business, step by step.']],
  'Beauty & Hair': [['Wig Making','Make, style and maintain wigs like a professional.'],['Hair Making','Braiding, weaving and everyday hair styling.'],['Hair Barbing','Clipper work, fades and barbing fundamentals.'],['Makeup & Beauty','Makeup application and beauty basics.']],
  'Culinary & Events': [['Cake Making','Bake, ice and decorate cakes for every occasion.'],['Event Decoration','Plan and decorate events that guests remember.'],['Cooking','Practical cooking skills, step by step.'],['Fashion & Tailoring','Sewing, cutting and garment making.']],
};
const SUBJECT_FOR = { 'Music & Guitar':'Music', 'French':'French Language', 'Public Speaking':'Public Speaking & Communication', 'Photography & Video':'Photography' };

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
function Tabs({ tabs, active, onChange, label }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-2 overflow-x-auto pb-2 -mx-5 px-5 sm:mx-0 sm:px-0">
      {tabs.map(t => (
        <button key={t} type="button" role="tab" aria-selected={active === t} onClick={() => onChange(t)}
          className={`shrink-0 min-h-[48px] px-5 rounded-full font-bold text-sm cursor-pointer border ${active === t ? 'bg-[#DC6733] text-white border-[#DC6733]' : 'bg-white text-[#104760] border-black/15 hover:border-[#DC6733]'}`}>{t}</button>
      ))}
    </div>
  );
}
function MentorBand({ onMentors, heading }) {
  return (
    <section className="relative bg-[#0B0B0C] text-white rounded-[14px] overflow-hidden mt-10 p-8 sm:p-10">
      <p className="text-[15px] font-bold text-[#FFB287]">Youth Mentorship · Ages 15–19</p>
      <h2 className="font-heading font-extrabold text-2xl sm:text-4xl mt-2 max-w-2xl">{heading}</h2>
      <button type="button" onClick={onMentors} className="mt-6 min-h-[52px] px-6 rounded-[10px] bg-[#DC6733] text-white font-bold cursor-pointer hover:opacity-90">Explore Mentors Connect</button>
    </section>
  );
}

export function ExamPrepPage({ onBrowse, onMentors }) {
  const regions = Object.keys(EXAM_DIRECTORY);
  const [region, setRegion] = useState('West Africa');
  const [country, setCountry] = useState('Nigeria');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = q ? Object.entries(EXAM_DIRECTORY).flatMap(([r, list]) => list.filter(([c, b]) => `${c} ${b} ${r}`.toLowerCase().includes(q)).map(([c, b]) => ({ region: r, country: c, boards: b }))) : [];
  const entries = EXAM_DIRECTORY[region];
  const selected = entries.find(([c]) => c === country) || entries[0];
  const pickRegion = r => { setRegion(r); setCountry(EXAM_DIRECTORY[r][0][0]); };
  return (
    <main className="bg-[#F7F8FA] min-h-screen">
      <Hero eyebrow="Exam Preparation" title="African & International Examination Directory"
        sub="Structured examination database across all 54 African countries plus Cambridge IGCSE, Cambridge A Level, Pearson Edexcel, and IB."
        cta="Find exam tutors" onCta={() => onBrowse({ examBody: 'WAEC' })}
        image="/images/home/exam-prep-study-1200.jpg" imageAlt="Students revising together for their examinations" />
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12">
        <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-concept-ink">Choose your region, then your country</h2>
        <p className="text-[15px] text-concept-ink/80 mt-3 max-w-2xl">West, East, North, Central and Southern Africa, plus international examination boards. Under each tab are the countries and boards in that region.</p>
        <div className="mt-7">
          <label className="block max-w-xl">
            <span className="font-sans text-sm font-bold text-[#104760]">Search country or examination board</span>
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search WAEC, KCSE, NESA, Cambridge IGCSE…"
              className="mt-2 w-full min-h-[52px] rounded-full border border-black/15 bg-white px-5 font-sans text-sm outline-none focus:border-[#33A8DC]" />
          </label>
          {q && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-5">
              {matches.length === 0 && <p className="text-sm text-concept-ink/80">No country or board matches that search yet. Try WAEC, KCSE or IGCSE.</p>}
              {matches.map(m => (
                <button key={`${m.region}-${m.country}`} type="button"
                  onClick={() => { setRegion(m.region); setCountry(m.country); setQuery(''); }}
                  className="text-left bg-white border border-black/10 rounded-[14px] p-5 shadow-sm hover:border-[#33A8DC]/60 cursor-pointer min-h-[48px]">
                  <span className="block text-xs font-bold text-[#DC6733]">{m.region}</span>
                  <span className="block font-heading font-bold text-lg text-[#104760] mt-1">{m.country}</span>
                  <span className="block text-sm text-concept-ink/80 mt-1.5">{m.boards}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-7"><Tabs tabs={regions} active={region} onChange={pickRegion} label="Examination regions" /></div>
        <div className="mt-4"><Tabs tabs={entries.map(([c]) => c)} active={selected[0]} onChange={setCountry} label={`${region} countries and boards`} /></div>
        <article className="bg-white border border-black/10 rounded-[14px] p-6 sm:p-8 shadow-sm mt-6">
          <p className="text-sm font-bold text-[#DC6733]">{region}</p>
          <h3 className="font-heading font-extrabold text-2xl text-[#104760] mt-1">{selected[0]}</h3>
          <div className="flex flex-wrap gap-2 mt-5">
            {selected[1].split(', ').map(body => (
              <button key={body} type="button" onClick={() => onBrowse({ examBody: body })}
                className="min-h-[48px] rounded-full border border-[#33A8DC]/50 bg-[#EAF6FC] hover:bg-[#33A8DC] text-[#104760] text-sm font-semibold px-5 py-2 cursor-pointer">{body}</button>
            ))}
          </div>
          <p className="text-sm text-concept-ink/80 mt-5">Tap an examination to see tutors who prepare students for it. If nobody teaches it yet, tell us — we will find and vet a tutor.</p>
        </article>
        <div className="grid sm:grid-cols-3 gap-4 mt-8">
          {['One-hour live lessons, one-to-one with a tutor you choose', 'Past-question practice and exam technique, board by board', 'After the lesson, your tutor can leave a written report of what was covered'].map(t => (
            <div key={t} className="flex gap-2.5 bg-white border border-black/10 rounded-[14px] p-5 text-sm text-concept-ink/85">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-[#DC6733]" />{t}
            </div>
          ))}
        </div>
        <MentorBand onMentors={onMentors} heading="Exams are one step. A mentor helps with the whole journey." />
      </section>
    </main>
  );
}

export function SkillsPage({ onBrowse, onMentors }) {
  const groups = Object.keys(SKILL_GROUPS);
  const [group, setGroup] = useState(groups[0]);
  const [skill, setSkill] = useState(SKILL_GROUPS[groups[0]][0][0]);
  const entries = SKILL_GROUPS[group];
  const selected = entries.find(([s]) => s === skill) || entries[0];
  const pickGroup = g => { setGroup(g); setSkill(SKILL_GROUPS[g][0][0]); };
  return (
    <main className="bg-[#F7F8FA] min-h-screen">
      <Hero eyebrow="Beyond Classroom · Practical Skills" title="What do you want your child to learn?"
        sub="Technology, creative arts, communication, business, beauty and hair, culinary and events — every skill grouped, live one-hour lessons with tutors who teach the skill, not just the subject."
        cta="Find a skills tutor" onCta={() => onBrowse({ subject: 'Coding & Programming' })}
        image="/images/home/guitar-teacher-1200.jpg" imageAlt="A smiling teacher playing acoustic guitar" />
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12">
        <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-concept-ink">Discover new skills, group by group</h2>
        <p className="text-[15px] text-concept-ink/80 mt-3 max-w-2xl">Choose a group, then a skill under it — including wig making, hair making, hair barbing, cake making and event decoration.</p>
        <div className="mt-7"><Tabs tabs={groups} active={group} onChange={pickGroup} label="Skill groups" /></div>
        <div className="mt-4"><Tabs tabs={entries.map(([s]) => s)} active={selected[0]} onChange={setSkill} label={`${group} skills`} /></div>
        <article className="bg-white border border-black/10 rounded-[14px] p-6 sm:p-8 shadow-sm mt-6">
          <p className="text-sm font-bold text-[#DC6733]">{group}</p>
          <h3 className="font-heading font-extrabold text-2xl text-[#104760] mt-1">{selected[0]}</h3>
          <p className="text-[15px] text-concept-ink/85 mt-3 max-w-2xl">{selected[1]}</p>
          <button type="button" onClick={() => onBrowse({ subject: SUBJECT_FOR[selected[0]] || selected[0] })}
            className="mt-6 min-h-[52px] px-6 rounded-[10px] bg-[#DC6733] text-white font-bold cursor-pointer hover:opacity-90 inline-flex items-center gap-2">
            Find {selected[0]} tutors <ArrowRight className="w-5 h-5" />
          </button>
          <p className="text-sm text-concept-ink/80 mt-4">If nobody teaches it yet, tell us — we will find and vet a tutor for your child.</p>
        </article>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-8">
          {entries.map(([label, blurb]) => (
            <button key={label} type="button" onClick={() => { setSkill(label); onBrowse({ subject: SUBJECT_FOR[label] || label }); }}
              className="text-left bg-white border border-black/10 rounded-[14px] p-6 shadow-sm hover:border-[#DC6733]/60 cursor-pointer min-h-[48px]">
              <h3 className="font-heading font-bold text-lg text-concept-ink">{label}</h3>
              <p className="text-sm text-concept-ink/80 mt-1.5 leading-relaxed">{blurb}</p>
              <span className="inline-flex items-center gap-1.5 mt-4 text-sm font-bold text-[#DC6733]">Find tutors <ArrowRight className="w-4 h-4" /></span>
            </button>
          ))}
        </div>
        <MentorBand onMentors={onMentors} heading="Skills grow faster with a mentor in their corner." />
      </section>
    </main>
  );
}
