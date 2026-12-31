import { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Users, CalendarCheck, ArrowLeft, CheckCircle2, Star } from 'lucide-react';
import { MENTOR_TRACKS, MENTOR_PLANS, MENTOR_MIN_AGE, MENTOR_INTERVIEW_QUESTIONS, MIN_MENTOR_INTERVIEW_ANSWER_CHARS, MENTOR_AVAILABILITY_DAYS, MENTOR_AVAILABILITY_SLOTS, MENTOR_MANDATORY_BOUNDARIES, MENTOR_SAFEGUARDING_DECLARATION_COMMITMENTS, validateMenteeRegistration, validateMentorApplication, validateMentorRecommendation, MENTOR_RECOMMENDATION_DECLARATION, ageFromDob, lagosToday } from '../utils/mentorship';
import { uploadMentorMedia, MENTOR_VIDEO_MAX_BYTES } from '../utils/mentorMediaUpload';
import { probeVideoDuration, checkVideoDuration } from '../utils/mediaStandards';
import { FALLBACK_BANKS } from '../utils/banks';

const inputCls = 'w-full min-h-[48px] rounded-xl border border-concept-deep/20 bg-white px-3.5 py-2.5 text-sm text-concept-ink outline-none focus:border-[#DC6733]';
const labelCls = 'block text-xs font-bold uppercase tracking-wider text-concept-deep mb-1.5';
// DNG Hub mentor-application surface (Emmanuel, 29 Dec 2026: exactly
// as DNG: same wording, colour, content, width and attitude).
const dngInputCls = 'mt-1.5 w-full min-h-[48px] rounded-lg border border-white/15 bg-[#0b0b0b] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-[#33A8DC]';
const dngLabelCls = 'block text-xs font-medium text-zinc-300 mb-1.5';

function Field({ label, error, children, dark = false }) {
  return (
    <label className="block">
      <span className={dark ? dngLabelCls : labelCls}>{label}</span>
      {children}
      {error && <span className={`block text-xs mt-1 ${dark ? 'text-red-300' : 'text-rose-600'}`}>{error}</span>}
    </label>
  );
}


const DEMO_MENTORS = [
 {id:'demo-2',demo:true,featured:true,name:'Amara Okafor (demo)',headline:'Career Consultant · University Pathways',photoUrl:'/mentors/demo-2.jpg',trackIds:['career']},
 {id:'demo-3',demo:true,featured:true,name:'Chidi Eze (demo)',headline:'Entrepreneur · Business Builder',photoUrl:'/mentors/demo-3.jpg',trackIds:['business']},
 {id:'demo-1',demo:true,featured:true,name:'Fatima Bello (demo)',headline:'Education Consultant · Exam Success Coach',photoUrl:'/mentors/demo-1.jpg',trackIds:['academic']},
 {id:'demo-4',demo:true,featured:true,name:'Grace Adeyemi (demo)',headline:'Youth Mentor · Character & Life Skills',photoUrl:'/mentors/demo-4.jpg',trackIds:['life-skills']},
 {id:'demo-6',demo:true,name:'Tunde Bakare (demo)',headline:'Youth Mentor · Boys Pathway',photoUrl:'/mentors/demo-6.jpg',trackIds:['boys']},
 {id:'demo-5',demo:true,name:'Zainab Yusuf (demo)',headline:'Youth Mentor · Girls Pathway',photoUrl:'/mentors/demo-5.jpg',trackIds:['girls']},
];

export default function MentorsConnect({ initialSection = 'home' }) {
  const [section, setSection] = useState(initialSection); // home | register | apply | recommend | book
  const [mentors, setMentors] = useState([]);
  const [mentorsState, setMentorsState] = useState('loading');
  const [trackFilter, setTrackFilter] = useState('all');
  const [notice, setNotice] = useState('');

  useEffect(() => { setSection(initialSection); }, [initialSection]);
  useEffect(() => {
    fetch('/api/mentorship/mentors')
      .then(r => r.json())
      .then(d => { setMentors(d.mentors || []); setMentorsState('ready'); })
      .catch(() => setMentorsState('error'));
  }, []);

  const directory = mentors.length ? mentors : DEMO_MENTORS;
  const shownMentors = useMemo(
    () => trackFilter === 'all' ? directory : directory.filter(m => (m.trackIds || []).includes(trackFilter)),
    [directory, trackFilter]);
  const go = (s, path) => { setSection(s); window.history.pushState({}, '', path); window.scrollTo({ top: 0 }); };

  const scrollToId = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <main className="bg-[#F7F8FA] min-h-screen">
      {/* Mentors Connect home: layout/sections/order as seen on DNG Hub
          (Emmanuel, 25 Dec 2026: "exactly as seen"), EduVistar logo in the
          site header above, EduVistar orange #DC6733 in place of DNG purple,
          sample names shown until real mentors complete vetting. */}
      {section === 'home' && (
        <>
          {/* Black hero + Featured Mentors, one continuous dark section */}
          <section className="relative bg-[#0B0B0C] text-white overflow-hidden">
            <img src="/mentors/demo-2.jpg" alt="" className="absolute inset-0 h-full w-full object-cover object-[70%_12%] opacity-45 md:left-auto md:right-0 md:w-[55%] md:opacity-60" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0C] via-[#0B0B0C]/95 to-[#0B0B0C]/45" />
            
            <div className="relative max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 pt-7 sm:pt-12 pb-9">
              <p className="text-[15px] font-bold text-[#FFB287]">Youth Mentorship · Ages 15–19</p>
              <h1 className="font-heading font-extrabold tracking-tight text-[34px] min-[390px]:text-[40px] leading-[1.05] sm:text-6xl mt-2">Mentors Connect</h1>
              <p className="text-[24px] leading-[1.25] sm:text-[32px] font-semibold mt-3 max-w-2xl">
                Connecting you to wisdom,<br className="hidden sm:block" /> experience and opportunity.
              </p>
              <p className="text-white/90 mt-4 max-w-2xl text-[16px] sm:text-[17px] leading-relaxed">
                One-on-one monthly online mentorship connecting young people aged 15 to 19 with
                experienced African mentors across six dedicated tracks.
              </p>
              <p className="mt-4 max-w-2xl text-sm text-white/85">Mentors join by recommendation and invitation only. There is no open mentor registration.</p>
              <div className="flex w-full max-w-[360px] flex-col items-stretch gap-3 mt-7">
                <button type="button" onClick={() => go('register', '/mentors/register')}
                  className="min-h-[52px] w-full px-5 rounded-[10px] bg-[#DC6733] text-white font-bold text-base cursor-pointer hover:opacity-90">
                  Register as Mentee (15–19)
                </button>
                <button type="button" onClick={() => go('recommend', '/mentors/recommend')}
                  className="min-h-[52px] w-full px-5 rounded-[10px] border border-[#33A8DC]/70 bg-black/40 text-white font-bold text-base cursor-pointer hover:bg-[#33A8DC]/20">
                  Recommend a Mentor
                </button>
              </div>
              {notice && <p className="mt-6 bg-white/10 border border-white/25 rounded-2xl px-4 py-3 text-sm max-w-2xl">{notice}</p>}

              <div className="border-t border-white/25 mt-9 pt-6" id="mentors-featured">
                <div className="flex items-end justify-between gap-3">
                  <h2 className="font-heading font-bold text-[20px] sm:text-2xl">Featured Mentors</h2>
                  <button type="button" onClick={() => scrollToId('mentors-tracks')}
                    className="min-h-[44px] inline-flex items-center text-sm sm:text-base text-white font-semibold underline decoration-[#DC6733] decoration-2 underline-offset-4 cursor-pointer hover:text-white">
                    Browse all tracks
                  </button>
                </div>
                
                {trackFilter !== 'all' && (
                  <button type="button" onClick={() => setTrackFilter('all')}
                    className="mt-3 min-h-[40px] px-4 rounded-full bg-[#DC6733] text-white text-xs font-bold cursor-pointer">
                    {MENTOR_TRACKS.find(t => t.id === trackFilter)?.name} pathway × Clear
                  </button>
                )}
                {mentorsState === 'loading' && <p className="text-sm text-white/90 py-6">Loading mentors…</p>}
                {mentorsState === 'error' && <p className="text-sm text-rose-300 py-6">We could not load mentors just now. Please refresh. Registration still works.</p>}
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-5 mt-5">
                  {shownMentors.map(m => (
                    <article key={m.id} className="bg-white text-concept-ink rounded-[10px] overflow-hidden">
                      {m.photoUrl
                        ? <img src={m.photoUrl} alt={m.name} className="w-full aspect-square sm:aspect-[4/5] object-cover object-top" loading="lazy" />
                        : <div className="w-full aspect-square sm:aspect-[4/5] bg-[#DC6733]/10 flex items-center justify-center"><Users className="w-12 h-12 text-[#DC6733]/60" /></div>}
                      <div className="p-3 sm:p-4">
                        
                        <h3 className="font-heading font-bold text-[15px] leading-snug">{m.name}</h3>
                        <p className="text-[13px] text-concept-ink/80 mt-1 leading-snug line-clamp-3">{m.headline}</p>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#DC6733] mt-2">
                          {(m.trackIds || []).map(id => MENTOR_TRACKS.find(t => t.id === id)?.name).filter(Boolean).join(' · ')}
                        </p>
                        <button type="button" onClick={() => m.demo ? go('register', '/mentors/register') : go('book', '/mentors/book')}
                          className="mt-3.5 w-full min-h-[44px] rounded-[10px] bg-[#DC6733] text-white text-xs font-bold cursor-pointer hover:opacity-90">
                          {m.demo ? 'Register to be matched' : 'Book a session'}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                {shownMentors.length === 0 && mentorsState === 'ready' && (
                  <p className="text-sm text-white/90 py-6">No mentors listed on this pathway yet. Register and we will match you as it opens.</p>
                )}
              </div>
            </div>
          </section>

          {/* Six pathways */}
          <section className="bg-white" id="mentors-tracks">
            <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12">
              <p className="text-[15px] font-semibold text-[#DC6733]">Six dedicated tracks</p>
              <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-concept-ink mt-1.5">Choose your pathway</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-7">
                {MENTOR_TRACKS.map(t => (
                  <button key={t.id} type="button"
                    onClick={() => { setTrackFilter(t.id); scrollToId('mentors-featured'); }}
                    className={`text-left rounded-[14px] p-5 border cursor-pointer transition-colors ${trackFilter === t.id ? 'border-[#DC6733] bg-[#DC6733]/5' : 'border-black/10 bg-[#F7F8FA] hover:border-[#DC6733]/60'}`}>
                    <h3 className="font-heading font-bold text-lg text-concept-ink">{t.name}</h3>
                    <p className="text-sm text-concept-ink/80 mt-1.5 leading-relaxed">{t.blurb}</p>
                    <span className="inline-block mt-3 text-sm font-bold text-[#DC6733]">View mentors →</span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Subscription plans */}
          <section className="bg-[#F7F8FA] border-y border-black/5" id="mentors-plans">
            <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12">
              <p className="text-[15px] font-semibold text-[#DC6733]">Monthly one-on-one mentorship</p>
              <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-concept-ink mt-1.5">Subscription plans</h2>
              <p className="text-[15px] text-concept-ink/80 mt-3 max-w-2xl leading-relaxed">
                One-on-one monthly online sessions with a vetted mentor, open to families
                across Africa and the diaspora. All plans are priced in US dollars.
              </p>
              <div className="grid md:grid-cols-3 gap-4 mt-7">
                {MENTOR_PLANS.map(p => (
                  <article key={p.id} className={`flex h-full flex-col rounded-[14px] p-6 border ${p.featured ? 'bg-[#0B0B0C] text-white border-[#0B0B0C]' : 'bg-white border-black/10'}`}>
                    {p.featured && <p className="text-[11px] font-bold uppercase tracking-widest text-[#DC6733] flex items-center gap-1"><Star className="w-3.5 h-3.5" /> Most chosen</p>}
                    <h3 className="font-heading font-extrabold text-xl mt-1">{p.name}</h3>
                    <p className="mt-3"><span className="font-heading font-extrabold text-3xl">${p.priceUsd}</span><span className="text-sm opacity-65">/month</span></p>
                    <ul className="mt-4 space-y-2 pb-6 text-sm">
                      {p.features.map(f => <li key={f} className="flex gap-2"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#DC6733]" />{f}</li>)}
                    </ul>
                    <button type="button" onClick={() => go('register', '/mentors/register')}
                      className="mt-auto w-full min-h-[50px] rounded-[10px] bg-[#DC6733] text-white font-bold text-sm cursor-pointer hover:opacity-90">
                      Register on {p.name}
                    </button>
                  </article>
                ))}
              </div>
            </div>
          </section>

          {/* Safeguarding + how it works */}
          <section className="bg-white">
            <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 grid md:grid-cols-2 gap-10">
              <div>
                <h2 className="font-heading font-extrabold tracking-tight text-2xl sm:text-3xl text-concept-ink flex items-center gap-2.5">
                  <ShieldCheck className="w-7 h-7 text-[#0E7C6B] shrink-0" /> Mandatory youth safeguarding
                </h2>
                <ul className="mt-5 space-y-3 text-[15px] text-concept-ink/85 leading-relaxed">
                  <li><b className="text-concept-ink">Age 15–17 vs. Age 18–19.</b> Applicants under 18 require verified parental or legal guardian consent before booking sessions. Applicants aged 18–19 may register independently.</li>
                  <li>All sessions take place via scheduled EduVistar-issued video links with guardian notifications for under-18 mentees.</li>
                  <li>Private unrestricted messaging with minors is strictly prohibited: no personal contact exchange, ever.</li>
                  <li>Every mentor passes ID, referee and interview checks and signs our safeguarding code before listing.</li>
                  <li>Parents/guardians receive a written summary and goals plan after every session.</li>
                </ul>
              </div>
              <div>
                <h2 className="font-heading font-extrabold tracking-tight text-2xl sm:text-3xl text-concept-ink flex items-center gap-2.5">
                  <CalendarCheck className="w-7 h-7 text-[#DC6733] shrink-0" /> How it works
                </h2>
                <ol className="mt-5 space-y-3 text-[15px] text-concept-ink/85 leading-relaxed list-decimal pl-5">
                  <li>Register as a mentee (15–19) and choose your pathway and plan.</li>
                  <li>We verify guardian consent (under 18) and match you with a vetted mentor.</li>
                  <li>Book your 60-minute one-on-one sessions (3, 5 or 9 a month, by plan).</li>
                  <li>Meet on the scheduled link; goals and summary go to parent/guardian.</li>
                </ol>
                <button type="button" onClick={() => go('book', '/mentors/book')}
                  className="mt-6 min-h-[50px] px-6 rounded-[10px] bg-white border border-black/20 text-concept-ink font-bold text-sm cursor-pointer hover:border-[#DC6733]">
                  Already registered? Book a session
                </button>
              </div>
            </div>
          </section>

          {/* Frequently asked questions (Emmanuel, 29 Dec 2026) */}
          <section className="bg-[#F7F8FA] border-t border-black/5" id="mentors-faq">
            <div className="max-w-4xl mx-auto px-5 sm:px-6 lg:px-8 py-12">
              <p className="text-[15px] font-semibold text-[#DC6733]">Mentors Connect</p>
              <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-concept-ink mt-1.5">Frequently asked questions</h2>
              <div className="mt-7 space-y-3">
                {[
                  {
                    q: 'Who can join Mentors Connect as a mentee?',
                    a: 'Mentors Connect is built exclusively for young people aged 15 to 19. Mentees aged 18–19 can register independently, while mentees under 18 require verified parent or guardian consent before booking sessions.',
                  },
                  {
                    q: 'How are Eduvistar mentors vetted before going live?',
                    a: 'Mentors join by recommendation and invitation only. There is no open mentor registration, and a recommendation does not guarantee acceptance. Every invited mentor must complete the full application, including a C.V., identity details, at least two references, interview questions and a one-minute intro video. EduVistar then completes independent review, identity, reference and interview checks, and the mentor must agree to the code of conduct and safeguarding rules. Only mentors approved by the Mentors Connect team go live and can be booked.',
                  },
                  {
                    q: 'How do monthly mentorship sessions work?',
                    a: 'Choose a monthly plan and pathway, register as a mentee, and we match you with an approved mentor. Starter is $30 for 3 sessions a month, Growth is $60 for 5 sessions a month, and Intensive is $90 for 9 sessions a month. Each session is a scheduled 60-minute one-on-one online meeting on an EduVistar-issued link. Every plan includes a written goals plan and progress tracker, with session summaries for the parent or guardian.',
                  },
                  {
                    q: 'How are young people kept safe during mentorship?',
                    a: 'Mentees under 18 need verified parent or guardian consent before booking, and guardians receive schedule notifications and session summaries. Sessions happen only through scheduled EduVistar-issued links. Private unrestricted messaging and personal contact exchange with minors are strictly prohibited. Mentors are vetted before going live and must follow our safeguarding rules. Parents, guardians and mentees can raise a concern with EduVistar for review.',
                  },
                ].map(item => (
                  <details key={item.q} className="group rounded-[14px] border border-black/10 bg-white px-5 py-1 open:border-[#DC6733]/50">
                    <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-4 py-3 font-heading text-[16px] font-bold leading-snug text-concept-ink [&::-webkit-details-marker]:hidden">
                      <span>{item.q}</span>
                      <span aria-hidden="true" className="shrink-0 text-xl leading-none text-[#DC6733] transition-transform group-open:rotate-45">+</span>
                    </summary>
                    <p className="pb-5 text-[15px] leading-relaxed text-concept-ink/85">{item.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>

          {/* Closing CTA: same black band as the hero */}
          <section className="relative bg-[#0B0B0C] text-white overflow-hidden">
            <img src="/mentors/demo-1.jpg" alt="" className="absolute right-0 top-0 hidden h-full w-[38%] object-cover object-[50%_15%] opacity-50 md:block" loading="lazy" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0C] via-[#0B0B0C]/95 to-[#0B0B0C]/50" />
            <div className="relative max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-14">
              <p className="text-[15px] font-bold text-[#FFB287]">Youth Mentorship · Ages 15–19</p>
              <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-5xl leading-tight mt-2 max-w-2xl">
                Connecting you to wisdom, experience and opportunity.
              </h2>
              <div className="flex w-full max-w-[360px] flex-col items-stretch gap-3 mt-7">
                <button type="button" onClick={() => go('register', '/mentors/register')}
                  className="min-h-[52px] w-full px-5 rounded-[10px] bg-[#DC6733] text-white font-bold text-base cursor-pointer hover:opacity-90">
                  Register as Mentee (15–19)
                </button>
                <button type="button" onClick={() => go('recommend', '/mentors/recommend')}
                  className="min-h-[52px] w-full px-5 rounded-[10px] border border-[#33A8DC]/70 bg-black/40 text-white font-bold text-base cursor-pointer hover:bg-[#33A8DC]/20">
                  Recommend a Mentor
                </button>
              </div>
            </div>
          </section>
        </>
      )}

      {section === 'register' && <MenteeForm onDone={(msg) => { setNotice(msg); go('book', '/mentors/book'); }} onBack={() => go('home', '/mentors')} />}
      {section === 'recommend' && <MentorRecommendationForm onDone={(msg) => { setNotice(msg); go('home', '/mentors'); }} onBack={() => go('home', '/mentors')} />}
      {section === 'apply' && <MentorForm onDone={(msg) => { setNotice(msg); go('home', '/mentors'); }} onBack={() => go('home', '/mentors')} onRecommend={() => go('recommend', '/mentors/recommend')} onRegister={() => go('register', '/mentors/register')} />}
      {section === 'book' && <BookingForm mentors={mentors} onDone={setNotice} onBack={() => go('home', '/mentors')} onRegister={() => go('register', '/mentors/register')} />}
    </main>
  );
}

function MenteeForm({ onDone, onBack }) {
  const [form, setForm] = useState({ country: 'Nigeria', planId: 'starter', preferredMentorGender: 'No preference' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const age = form.dateOfBirth ? ageFromDob(form.dateOfBirth) : null;
  const isMinor = age !== null && age < 18;

  const submit = async (e) => {
    e.preventDefault();
    const check = validateMenteeRegistration(form);
    setErrors(check.errors);
    if (!check.ok) return;
    setBusy(true);
    try {
      const r = await fetch('/api/mentorship/mentees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const d = await r.json();
      if (!r.ok) { setErrors(d.fields || {}); setNoticeError(d.error); return; }
      localStorage.setItem('eduvistar_mentee_id', d.menteeId);
      onDone(`${d.message} Your registration ID: ${d.menteeId}`);
    } catch { setNoticeError('Network error. Please try again.'); } finally { setBusy(false); }
  };
  const [formError, setNoticeError] = useState('');

  return (
    <section className="max-w-3xl mx-auto px-5 sm:px-6 py-8 sm:py-10">
      <button type="button" onClick={onBack} className="min-h-[44px] inline-flex items-center gap-2 text-[17px] font-bold text-[#DC6733] cursor-pointer"><ArrowLeft className="w-5 h-5" /> Back to Mentors Connect</button>
      <p className="text-[15px] font-semibold text-concept-ink/70 mt-1">View Subscription Plans ($30 / $60 / $90)</p>
      <div className="bg-white rounded-[20px] border border-black/10 p-6 sm:p-8 mt-5 shadow-sm">
        <h2 className="font-heading font-extrabold tracking-tight text-[36px] min-[390px]:text-[40px] leading-[1.08] sm:text-5xl text-[#C2511F]">Mentee<br />Registration</h2>
        <p className="font-heading font-bold text-[22px] leading-snug text-[#0E7C6B] mt-4">Connecting you to wisdom, experience and opportunity.</p>
        <p className="text-[17px] text-concept-ink/65 mt-4 leading-relaxed">
          Open exclusively to young people aged <b className="text-concept-ink/80">15 to 19 years</b>. Build skills, clarify career
          and academic decisions, and meet one-on-one online with vetted EduVistar mentors.
        </p>
        <div className="border-t border-black/5 mt-6 pt-6 space-y-6">
          <div className="flex gap-3.5">
            <Users className="w-6 h-6 shrink-0 text-[#DC6733] mt-0.5" />
            <div>
              <h3 className="font-heading font-bold text-[17px] text-concept-ink">Age 15–17 vs. Age 18–19</h3>
              <p className="text-[15px] text-concept-ink/65 leading-relaxed mt-1">Applicants under 18 require verified parental or legal guardian consent before booking sessions. Applicants aged 18–19 may register independently.</p>
            </div>
          </div>
          <div className="flex gap-3.5">
            <ShieldCheck className="w-6 h-6 shrink-0 text-[#0E7C6B] mt-0.5" />
            <div>
              <h3 className="font-heading font-bold text-[17px] text-concept-ink">Mandatory Youth Safeguarding</h3>
              <p className="text-[15px] text-concept-ink/65 leading-relaxed mt-1">All sessions take place via scheduled EduVistar-issued video links with guardian notifications for under-18 mentees. Private unrestricted messaging with minors is strictly prohibited.</p>
            </div>
          </div>
        </div>
        {formError && <p className="mt-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm">{formError}</p>}
        <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="First name *" error={errors.firstName}><input className={inputCls} value={form.firstName || ''} onChange={set('firstName')} autoComplete="given-name" /></Field>
            <Field label="Last name *" error={errors.lastName}><input className={inputCls} value={form.lastName || ''} onChange={set('lastName')} autoComplete="family-name" /></Field>
            <Field label="Email *" error={errors.email}><input type="email" className={inputCls} value={form.email || ''} onChange={set('email')} autoComplete="email" /></Field>
            <Field label="Phone / WhatsApp *" error={errors.phone}><input type="tel" className={inputCls} value={form.phone || ''} onChange={set('phone')} placeholder="0803 000 0000" /></Field>
            <Field label="Date of birth *" error={errors.dateOfBirth}><input type="date" className={inputCls} value={form.dateOfBirth || ''} onChange={set('dateOfBirth')} /></Field>
            <Field label="Gender"><select className={inputCls} value={form.gender || ''} onChange={set('gender')}><option value="">Select</option><option>Female</option><option>Male</option><option>Prefer not to say</option></select></Field>
            <Field label="Country"><input className={inputCls} value={form.country || ''} onChange={set('country')} /></Field>
            <Field label="City"><input className={inputCls} value={form.city || ''} onChange={set('city')} /></Field>
            <Field label="School"><input className={inputCls} value={form.school || ''} onChange={set('school')} /></Field>
            <Field label="Class / level"><input className={inputCls} value={form.classLevel || ''} onChange={set('classLevel')} placeholder="SS2, Year 12, 100 level…" /></Field>
          </div>
          {age !== null && <p className="text-xs font-semibold text-[#DC6733]">Age: {age}{isMinor ? ': parent/guardian details required below.' : ': you may register independently.'}</p>}
          <Field label="Mentorship track *" error={errors.trackId}>
            <select className={inputCls} value={form.trackId || ''} onChange={set('trackId')}>
              <option value="">Choose your track</option>
              {MENTOR_TRACKS.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <Field label="Your goals: what do you want from mentorship? *" error={errors.goals}>
            <textarea className={`${inputCls} min-h-[110px]`} value={form.goals || ''} onChange={set('goals')} placeholder="Subjects, exams, career questions, skills you want to build…" />
          </Field>
          <Field label="Interests & strengths"><textarea className={`${inputCls} min-h-[80px]`} value={form.interests || ''} onChange={set('interests')} /></Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Preferred mentor gender">
              <select className={inputCls} value={form.preferredMentorGender} onChange={set('preferredMentorGender')}>
                <option>No preference</option><option>Female</option><option>Male</option>
              </select>
            </Field>
            <Field label="Availability"><input className={inputCls} value={form.availability || ''} onChange={set('availability')} placeholder="e.g. Saturdays, weekday evenings" /></Field>
          </div>
          <Field label="Subscription plan *" error={errors.planId}>
            <select className={inputCls} value={form.planId} onChange={set('planId')}>
              {MENTOR_PLANS.map(p => <option key={p.id} value={p.id}>{p.name}: ${p.priceUsd}/month · {p.sessionsPerMonth} session{p.sessionsPerMonth > 1 ? 's' : ''}</option>)}
            </select>
          </Field>
          {(isMinor || age === null) && (
            <fieldset className="border border-concept-deep/15 rounded-3xl p-5 space-y-4">
              <legend className="px-2 font-heading font-bold text-concept-deep">Parent / guardian {isMinor ? '(required under 18)' : ''}</legend>
              <div className="grid sm:grid-cols-2 gap-4">
                <Field label="Guardian full name *" error={errors.guardianName}><input className={inputCls} value={form.guardianName || ''} onChange={set('guardianName')} /></Field>
                <Field label="Relationship *" error={errors.guardianRelationship}><input className={inputCls} value={form.guardianRelationship || ''} onChange={set('guardianRelationship')} placeholder="Mother, Father, Aunt…" /></Field>
                <Field label="Guardian email *" error={errors.guardianEmail}><input type="email" className={inputCls} value={form.guardianEmail || ''} onChange={set('guardianEmail')} /></Field>
                <Field label="Guardian phone / WhatsApp *" error={errors.guardianPhone}><input type="tel" className={inputCls} value={form.guardianPhone || ''} onChange={set('guardianPhone')} /></Field>
              </div>
              <label className="flex gap-3 text-sm text-concept-ink/85 cursor-pointer">
                <input type="checkbox" className="mt-1 w-5 h-5 shrink-0" checked={!!form.guardianConsent} onChange={set('guardianConsent')} />
                <span>I am the parent/legal guardian and I consent to this young person joining EduVistar Mentors Connect, to scheduled online sessions, and to receiving schedule notifications and session summaries. *</span>
              </label>
              {errors.guardianConsent && <p className="text-xs text-rose-600">{errors.guardianConsent}</p>}
            </fieldset>
          )}
          <label className="flex gap-3 text-sm text-concept-ink/85 cursor-pointer">
            <input type="checkbox" className="mt-1 w-5 h-5 shrink-0" checked={!!form.safeguardingAck} onChange={set('safeguardingAck')} />
            <span>I understand sessions happen only on scheduled EduVistar links, guardians are notified for under-18s, and private messaging/contact exchange is prohibited. *</span>
          </label>
          {errors.safeguardingAck && <p className="text-xs text-rose-600">{errors.safeguardingAck}</p>}
          <Field label="How did you hear about us?"><input className={inputCls} value={form.howHeard || ''} onChange={set('howHeard')} /></Field>
          <button type="submit" disabled={busy} className="w-full min-h-[54px] rounded-[10px] bg-[#DC6733] text-white font-bold text-sm cursor-pointer disabled:opacity-60">
            {busy ? 'Submitting…' : 'Submit Mentee Registration'}
          </button>
        </form>
      </div>
    </section>
  );
}

function MentorForm({ onDone, onBack, onRecommend, onRegister }) {
  const inviteParams = new URLSearchParams(window.location.search);
  const recommendationId = inviteParams.get('recommendation') || '';
  const inviteToken = inviteParams.get('invite') || '';
  const [form, setForm] = useState({
    recommendationId,
    inviteToken,
    country: 'Nigeria', timezone: 'Africa/Lagos', trackId: '',
    availabilityCalendar: {}, socialLinks: {}, interviewAnswers: {}, identityDocumentType: 'National ID / Passport', references: [{name:'',relationship:'',contact:''},{name:'',relationship:'',contact:''}],
    safeguardingDeclarationDate: lagosToday(),
  });
  const [signatureTouched, setSignatureTouched] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(''); // '' | 'photo' | 'video' | 'cv'
  const [uploadPct, setUploadPct] = useState(0);
  const set = (k) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'safeguardingDeclarationSignatureName') setSignatureTouched(true);
    setForm(f => {
      const next = { ...f, [k]: value };
      if (!signatureTouched && (k === 'firstName' || k === 'lastName')) {
        next.safeguardingDeclarationSignatureName = `${next.firstName || ''} ${next.lastName || ''}`.trim();
      }
      return next;
    });
  };
  const setSocial = (k) => (e) => setForm(f => ({ ...f, socialLinks: { ...f.socialLinks, [k]: e.target.value } }));
  const setAnswer = (k) => (e) => setForm(f => ({ ...f, interviewAnswers: { ...f.interviewAnswers, [k]: e.target.value } }));
  const toggleSlot = (day, slot) => setForm(f => {
    const daySlots = f.availabilityCalendar[day] || [];
    const next = daySlots.includes(slot) ? daySlots.filter(x => x !== slot) : [...daySlots, slot];
    return { ...f, availabilityCalendar: { ...f.availabilityCalendar, [day]: next } };
  });

  // Profile picture: resized in-browser (max 1000px JPEG, as in the
  // admin mentor editor) then stored via the shared hosted-upload
  // helper: a real hosted URL only, never blob:/data:.
  const uploadPhoto = async (file) => {
    if (!file) return;
    setUploading('photo'); setFormError('');
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
      if (!blob) throw new Error('Could not prepare that photo. Try a JPG or PNG.');
      const url = await uploadMentorMedia(new File([blob], 'mentor-profile.jpg', { type: 'image/jpeg' }), 'photo');
      setForm(f => ({ ...f, photoUrl: url }));
      setErrors(e => ({ ...e, photoUrl: undefined }));
    } catch (err) { setFormError(err.message || 'Photo upload failed. Try a JPG/PNG photo.'); }
    finally { setUploading(''); }
  };

  // 1-minute intro video: length probed from the file itself and
  // checked against the platform 45–75s standard BEFORE upload, then
  // stored via the shared hosted-upload helper with its duration.
  const uploadVideo = async (file) => {
    if (!file) return;
    setFormError('');
    if (!/^video\//.test(file.type || '') && !/\.(mp4|webm|mov|m4v)$/i.test(file.name || '')) {
      setFormError('Please choose a video file (MP4, WebM or MOV) for your intro video.'); return;
    }
    if (file.size > MENTOR_VIDEO_MAX_BYTES) {
      setFormError(`That file is ${Math.round(file.size / (1024 * 1024))}MB. The upload limit is 100MB. Please record at 720p or compress the video, then try again.`); return;
    }
    const seconds = await probeVideoDuration(file);
    const verdict = checkVideoDuration(seconds);
    if (!verdict.ok) { setFormError(verdict.message); return; }
    setUploading('video'); setUploadPct(0);
    try {
      const url = await uploadMentorMedia(file, 'video', setUploadPct);
      setForm(f => ({ ...f, introVideoUrl: url, introVideoDurationSeconds: Math.round(seconds * 10) / 10 }));
      setErrors(e => ({ ...e, introVideoUrl: undefined }));
    } catch (err) { setFormError(err.message || 'Video upload failed. Please try again.'); }
    finally { setUploading(''); }
  };

  // C.V. upload (Emmanuel, 29 Dec 2026): PDF/DOC/DOCX, 5MB, stored
  // as a protected document; admin-only viewing.
  const uploadCv = async (file) => {
    if (!file) return;
    setFormError('');
    if (!/\.(pdf|docx?)$/i.test(file.name || '')) { setFormError('Upload your C.V. as PDF or DOC/DOCX.'); return; }
    if (file.size > 5 * 1024 * 1024) { setFormError(`That C.V. is ${(file.size/(1024*1024)).toFixed(1)}MB. The limit is 5MB. Please compress it and try again.`); return; }
    setUploading('cv');
    try {
      const fileData = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });
      const r = await fetch('/api/mentorship/mentors/cv-upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileData, fileName: file.name, fileType: file.type, recommendationId, inviteToken }) });
      const d = await r.json();
      if (!r.ok || !d.url) throw new Error(d.error || 'C.V. upload failed. Please try again.');
      setForm(f => ({ ...f, cvUrl: d.url, cvFileName: d.fileName || file.name }));
      setErrors(e => ({ ...e, cvUrl: undefined }));
    } catch (err) { setFormError(err.message || 'C.V. upload failed. Please try again.'); }
    finally { setUploading(''); }
  };

  const submit = async (e) => {
    e.preventDefault();
    const check = validateMentorApplication(form);
    setErrors(check.errors);
    if (!check.ok) { setFormError('Please fix the highlighted fields.'); return; }
    setBusy(true); setFormError('');
    try {
      const r = await fetch('/api/mentorship/mentors/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const d = await r.json();
      if (!r.ok) { setErrors(d.fields || {}); setFormError(d.error); return; }
      onDone(d.message);
    } catch { setFormError('Network error. Please try again.'); } finally { setBusy(false); }
  };
  if (!recommendationId || !inviteToken) return (
    <section className="bg-[#0b0b0b] min-h-screen px-4 sm:px-6 py-8 sm:py-12">
      <div className="bg-[#141414] border border-white/10 rounded-xl p-6 sm:p-10 max-w-2xl mx-auto space-y-5">
        <p className="text-xs font-medium text-[#33A8DC]">Mentors Connect</p>
        <h2 className="text-2xl sm:text-3xl font-bold text-white">Mentors join by recommendation only</h2>
        <p className="text-sm text-zinc-300 leading-relaxed">We do not accept random or direct mentor registrations. A mentor must first be recommended, reviewed by EduVistar, and invited with a personal application link. If your link has expired or was sent before personal invite links, please contact EduVistar for a fresh invite. Full ID, reference, interview and safeguarding vetting still apply.</p>
        <div className="flex flex-col sm:flex-row gap-3">
          <button type="button" onClick={onRecommend} className="min-h-[52px] px-6 rounded-[10px] bg-[#33A8DC] text-black font-bold text-sm cursor-pointer">Recommend a Mentor</button>
          <button type="button" onClick={onRegister} className="min-h-[52px] px-6 rounded-[10px] bg-[#DC6733] text-white font-bold text-sm cursor-pointer">Register as Mentee (15–19)</button>
          <button type="button" onClick={onBack} className="min-h-[52px] px-6 rounded-[10px] border border-white/30 text-white font-bold text-sm cursor-pointer">Back to Mentors Connect</button>
        </div>
      </div>
    </section>
  );
  return (
    <section className="bg-[#0b0b0b] min-h-screen px-4 sm:px-6 py-8 sm:py-12">
      <button type="button" onClick={onBack} className="min-h-[44px] inline-flex items-center gap-2 text-sm font-semibold text-[#33A8DC] hover:text-white cursor-pointer max-w-4xl mx-auto w-full"><ArrowLeft className="w-5 h-5" /> Back to Mentors Connect</button>
      <div className="bg-[#141414] border border-white/10 rounded-xl p-6 sm:p-10 space-y-7 max-w-4xl mx-auto mt-4">
        <div className="space-y-2 border-b border-white/10 pb-5">
          <p className="text-xs font-medium text-[#33A8DC]">Free Mentor Application ($0) · Minimum 90% Assessment Score Required</p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">Apply to Become an EduVistar Mentor</h2>
          <p className="text-sm text-zinc-400 leading-relaxed">Complete every required safeguarding, identity, reference, video, and background step. Only applicants scoring at least 90% on the EduVistar mentor assessment and interview with verified ID and references are approved.</p>
          {recommendationId && <p className="text-sm text-[#7DD3FC] leading-relaxed">You were recommended to EduVistar. Welcome. Please complete the full application below with the email that was recommended. Recommendation does not bypass ID, reference, interview or safeguarding vetting.</p>}
        </div>
        {formError && <p className="mt-4 bg-red-950/60 border border-red-500/40 rounded-lg px-4 py-3 text-sm text-red-200">{formError}</p>}
        <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
          <div className="flex flex-wrap items-center gap-4">
            {form.photoUrl
              ? <img src={form.photoUrl} alt="Your profile" className="w-24 h-24 rounded-3xl object-cover object-top" />
              : <span className="w-24 h-24 rounded-3xl bg-white/10 flex items-center justify-center text-xs font-bold text-zinc-300 text-center px-2">No photo yet</span>}
            <div className="space-y-1.5 min-w-[220px] flex-1">
              <span className={dngLabelCls}>Profile picture *</span>
              <label className="inline-flex min-h-[48px] items-center px-5 rounded-full bg-[#33A8DC] hover:bg-[#104760] hover:text-white text-black text-sm font-semibold cursor-pointer">
                {uploading === 'photo' ? 'Uploading…' : form.photoUrl ? 'Change profile picture' : 'Upload profile picture'}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={!!uploading}
                  onChange={e => { uploadPhoto(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              <p className="text-xs text-zinc-400">A clear photo of you alone, shown on your mentor profile.</p>
              {errors.photoUrl && <p className="text-xs text-red-300">{errors.photoUrl}</p>}
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field dark label="First Name *" error={errors.firstName}><input className={dngInputCls} value={form.firstName || ''} onChange={set('firstName')} /></Field>
            <Field dark label="Last Name *" error={errors.lastName}><input className={dngInputCls} value={form.lastName || ''} onChange={set('lastName')} /></Field>
            <Field dark label="Contact Email *" error={errors.email}><input type="email" className={dngInputCls} value={form.email || ''} onChange={set('email')} /></Field>
            <Field dark label="Contact Phone *" error={errors.phone}><input type="tel" className={dngInputCls} value={form.phone || ''} onChange={set('phone')} /></Field>
            <Field dark label={`Age (mentors are ${MENTOR_MIN_AGE}+) *`} error={errors.age}><input type="number" min={MENTOR_MIN_AGE} max="100" className={dngInputCls} value={form.age || ''} onChange={set('age')} placeholder="e.g. 34" /></Field>
            <Field dark label="Country"><input className={dngInputCls} value={form.country || ''} onChange={set('country')} /></Field>
            <Field dark label="City"><input className={dngInputCls} value={form.city || ''} onChange={set('city')} /></Field>
            <Field dark label="Professional headline *" error={errors.headline}><input className={dngInputCls} value={form.headline || ''} onChange={set('headline')} placeholder="e.g. Senior Software Engineer & Tech Lead" /></Field>
            <Field dark label="Profession *" error={errors.profession}><input className={dngInputCls} value={form.profession || ''} onChange={set('profession')} /></Field>
            <Field dark label="Organisation"><input className={dngInputCls} value={form.organisation || ''} onChange={set('organisation')} /></Field>
            <Field dark label="Years of Relevant Experience" error={errors.yearsExperience}><input type="number" min="0" className={dngInputCls} value={form.yearsExperience || ''} onChange={set('yearsExperience')} /></Field>
          </div>
          <Field dark label="Area of Mentorship *" error={errors.trackIds}>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Mentorship track">
              {MENTOR_TRACKS.map(t => (
                <button key={t.id} type="button" role="radio" aria-checked={form.trackId === t.id}
                  onClick={() => setForm(f => ({ ...f, trackId: t.id }))}
                  className={`min-h-[44px] px-4 rounded-full text-xs font-bold cursor-pointer ${form.trackId === t.id ? 'bg-[#33A8DC] text-black' : 'bg-[#141414] border border-white/15 text-zinc-300'}`}>
                  {form.trackId === t.id ? '✓ ' : ''}{t.name}
                </button>
              ))}
            </div>
          </Field>
          <Field dark label="Key Expertise Areas (comma-separated)"><textarea className={`${dngInputCls} min-h-[80px]`} value={form.expertise || ''} onChange={set('expertise')} /></Field>
          <Field dark label="Public Biography (minimum 30 characters) *" error={errors.bio}><textarea className={`${dngInputCls} min-h-[130px]`} value={form.bio || ''} onChange={set('bio')} /></Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field dark label="Educational Background (where applicable)"><input className={dngInputCls} value={form.qualifications || ''} onChange={set('qualifications')} /></Field>
            <Field dark label="Languages"><input className={dngInputCls} value={form.languages || ''} onChange={set('languages')} /></Field>
            <Field dark label="Max mentees"><input type="number" min="1" max="20" className={dngInputCls} value={form.maxMentees || ''} onChange={set('maxMentees')} placeholder="3" /></Field>
          </div>
          <Field dark label="Portfolio link" error={errors.portfolioUrl}>
            <input className={dngInputCls} value={form.portfolioUrl || ''} onChange={set('portfolioUrl')} placeholder="yourwebsite.com/work" />
          </Field>
          <Field dark label="Your works: projects, publications, achievements">
            <textarea className={`${dngInputCls} min-h-[80px]`} value={form.portfolioWorks || ''} onChange={set('portfolioWorks')} placeholder="Tell us about work you have done that a young person could learn from. A portfolio link or this description is required." />
          </Field>
          <fieldset className="bg-[#0b0b0b] border border-white/10 rounded-xl p-4 space-y-4">
            <legend className="px-2 text-xs font-semibold text-white">Social / LinkedIn Profile *</legend>
            <p className="text-xs text-zinc-400">At least one active profile is required. Any platform counts.</p>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field dark label="LinkedIn"><input className={dngInputCls} value={form.socialLinks.linkedin || ''} onChange={setSocial('linkedin')} placeholder="linkedin.com/in/…" /></Field>
              <Field dark label="Instagram"><input className={dngInputCls} value={form.socialLinks.instagram || ''} onChange={setSocial('instagram')} placeholder="@yourhandle" /></Field>
              <Field dark label="X (Twitter)"><input className={dngInputCls} value={form.socialLinks.x || ''} onChange={setSocial('x')} placeholder="@yourhandle" /></Field>
              <Field dark label="Facebook"><input className={dngInputCls} value={form.socialLinks.facebook || ''} onChange={setSocial('facebook')} placeholder="facebook.com/…" /></Field>
            </div>
            {errors.socialLinks && <p className="text-xs text-red-300">{errors.socialLinks}</p>}
          </fieldset>
          <fieldset className="bg-[#0b0b0b] border border-white/10 rounded-xl p-4 space-y-4">
            <legend className="px-2 text-xs font-semibold text-white">Weekly Availability Calendar *</legend>
            <p className="text-xs text-zinc-400">Pick the days and start times you can mentor each week. Sessions are 60 minutes.</p>
            <Field dark label="Timezone">
              <select className={dngInputCls} value={form.timezone} onChange={set('timezone')}>
                {['Africa/Lagos', 'Africa/Accra', 'Africa/Nairobi', 'Africa/Johannesburg', 'Europe/London', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Dubai'].map(tz => <option key={tz} value={tz}>{tz}</option>)}
              </select>
            </Field>
            <div className="space-y-4 max-h-[350px] overflow-y-auto pr-2 border border-white/10 rounded-xl p-4 bg-[#0b0b0b]">
              {MENTOR_AVAILABILITY_DAYS.map(day => (
                <div key={day} className="border-b border-white/10 pb-3 last:border-b-0 last:pb-0">
                  <span className="text-xs font-semibold text-white block mb-2">{day}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {MENTOR_AVAILABILITY_SLOTS.map(slot => {
                      const selected = (form.availabilityCalendar[day] || []).includes(slot);
                      return (
                        <button key={slot} type="button" aria-pressed={selected} onClick={() => toggleSlot(day, slot)}
                          className={`min-h-[36px] py-1.5 px-3 rounded-lg border text-[11px] font-mono tracking-tight cursor-pointer ${selected ? 'bg-[#33A8DC] text-black border-[#33A8DC] font-bold' : 'bg-[#141414] border-white/15 text-zinc-300'}`}>
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {errors.availabilityCalendar && <p className="text-xs text-red-300">{errors.availabilityCalendar}</p>}
          </fieldset>
          <fieldset className="bg-[#0b0b0b] border border-white/10 rounded-xl p-4 space-y-4">
            <legend className="px-2 text-xs font-semibold text-white">Payout Bank Account *</legend>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field dark label="Bank name *" error={errors.bankName}>
                <input className={dngInputCls} value={form.bankName || ''} onChange={set('bankName')} list="mentor-banks" placeholder="e.g. Guaranty Trust Bank (GTBank)" />
                <datalist id="mentor-banks">{FALLBACK_BANKS.map(b => <option key={b.code} value={b.name} />)}</datalist>
              </Field>
              <Field dark label="Account number *" error={errors.accountNumber}>
                <input className={dngInputCls} value={form.accountNumber || ''} onChange={set('accountNumber')} inputMode="numeric" autoComplete="off" placeholder="0123456789" />
              </Field>
            </div>
            <p className="text-xs text-zinc-400">Used only for your mentor payouts, never shown on your public profile.</p>
          </fieldset>
          <fieldset className="bg-[#0b0b0b] border border-white/10 rounded-xl p-4 space-y-5">
            <legend className="px-2 text-xs font-semibold text-white">Interview Questions *</legend>
            {MENTOR_INTERVIEW_QUESTIONS.map(({ key, question }, i) => (
              <Field key={key} label={`${i + 1}. ${question}`} error={errors[`interviewAnswers.${key}`]}>
                <textarea className={`${dngInputCls} min-h-[90px]`} value={form.interviewAnswers[key] || ''} onChange={setAnswer(key)} />
                <span className="block text-[11px] text-zinc-500 mt-1">
                  {(form.interviewAnswers[key] || '').trim().length} / {MIN_MENTOR_INTERVIEW_ANSWER_CHARS}+ characters
                </span>
              </Field>
            ))}
          </fieldset>
          <div className="space-y-2">
            <span className={dngLabelCls}>1-minute intro video *</span>
            <p className="text-xs text-zinc-400">Introduce yourself: your name, your experience, and how you will guide a young person. About 1 minute (45–75 seconds), MP4/WebM/MOV, up to 100MB. You can upload from your phone or computer. Keep this page open until it reaches 100%.</p>
            {form.introVideoUrl && (
              <video src={form.introVideoUrl} controls className="w-full max-w-md rounded-2xl bg-black" />
            )}
            <label className="inline-flex min-h-[48px] items-center px-5 rounded-full bg-[#33A8DC] hover:bg-[#104760] hover:text-white text-black text-sm font-semibold cursor-pointer">
              {uploading === 'video' ? `Uploading video… ${uploadPct}%` : form.introVideoUrl ? 'Replace intro video' : 'Upload 1-minute intro video'}
              <input type="file" accept="video/mp4,video/webm,video/quicktime,.mov,.m4v" className="hidden" disabled={!!uploading}
                onChange={e => { uploadVideo(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {form.introVideoUrl && <p className="text-xs font-semibold text-emerald-300">✓ Video uploaded{form.introVideoDurationSeconds ? `: ${Math.round(form.introVideoDurationSeconds)} seconds` : ''}.</p>}
            {errors.introVideoUrl && <p className="text-xs text-red-300">{errors.introVideoUrl}</p>}
          </div>
          <div className="space-y-2">
            <span className={dngLabelCls}>Upload Your C.V. *</span>
            <p className="text-xs text-zinc-400">PDF or DOC/DOCX, up to 5MB. Seen only by the EduVistar vetting team, never shown on your public profile.</p>
            <label className="inline-flex min-h-[48px] items-center px-5 rounded-lg bg-[#33A8DC] hover:bg-[#104760] hover:text-white text-black text-sm font-semibold cursor-pointer">
              {uploading === 'cv' ? 'Uploading C.V.…' : form.cvUrl ? 'Replace C.V.' : 'Upload C.V.'}
              <input type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" disabled={!!uploading}
                onChange={e => { uploadCv(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {form.cvUrl && <p className="text-xs font-semibold text-emerald-300">✓ C.V. uploaded{form.cvFileName ? `: ${form.cvFileName}` : ''}.</p>}
            {errors.cvUrl && <p className="text-xs text-red-300">{errors.cvUrl}</p>}
          </div>
          <div className="space-y-3 bg-[#0b0b0b] border border-white/10 rounded-xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-white">References (minimum 2 required) *</p>
              <button type="button" onClick={() => setForm(f => ({ ...f, references: [...(f.references || []), {name:'',relationship:'',contact:''}] }))}
                className="text-xs font-semibold text-[#33A8DC] hover:underline cursor-pointer min-h-[44px]">+ Add Reference</button>
            </div>
            {(form.references || []).map((r, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input type="text" placeholder={`Reference ${i+1} Full Name`} value={r.name}
                  onChange={e => setForm(f => ({ ...f, references: f.references.map((x,j) => j===i ? {...x,name:e.target.value} : x) }))}
                  className="px-3 py-2 text-xs bg-[#141414] text-white placeholder:text-zinc-500 border border-white/15 rounded-lg min-h-[44px]" />
                <input type="text" placeholder="Relationship (e.g. Principal, Manager)" value={r.relationship}
                  onChange={e => setForm(f => ({ ...f, references: f.references.map((x,j) => j===i ? {...x,relationship:e.target.value} : x) }))}
                  className="px-3 py-2 text-xs bg-[#141414] text-white placeholder:text-zinc-500 border border-white/15 rounded-lg min-h-[44px]" />
                <input type="text" placeholder="Email or Phone Contact" value={r.contact}
                  onChange={e => setForm(f => ({ ...f, references: f.references.map((x,j) => j===i ? {...x,contact:e.target.value} : x) }))}
                  className="px-3 py-2 text-xs bg-[#141414] text-white placeholder:text-zinc-500 border border-white/15 rounded-lg min-h-[44px]" />
              </div>
            ))}
            {errors.references && <p className="text-xs text-red-300">{errors.references}</p>}
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field dark label="Identity Document Type *" error={errors.identityDocumentType}>
              <select className={dngInputCls} value={form.identityDocumentType} onChange={set('identityDocumentType')}>
                <option>National ID / Passport</option><option>International Passport</option><option>Driver's Licence</option>
              </select>
            </Field>
            <Field dark label="Identity Document Reference Number *" error={errors.identityDocumentRef}>
              <input className={dngInputCls} value={form.identityDocumentRef || ''} onChange={set('identityDocumentRef')} placeholder="e.g. NGN-PASS-99102" />
            </Field>
          </div>
          <section className="bg-[#0b0b0b] border border-[#33A8DC]/40 rounded-xl p-4 sm:p-6 space-y-6" aria-labelledby="mentor-safeguarding-declaration">
            <div className="space-y-2">
              <p className="text-xs font-bold tracking-[0.18em] text-[#33A8DC]">MENTORS CONNECT</p>
              <h3 id="mentor-safeguarding-declaration" className="text-xl sm:text-2xl font-bold text-white">Mentor Commitment and Safeguarding Declaration</h3>
              <p className="text-sm text-zinc-300 leading-relaxed">Please read the mandatory mentor boundaries and the full declaration before you sign and submit.</p>
            </div>

            <div className="space-y-3">
              <h4 className="text-base font-bold text-white">Mandatory mentor boundaries</h4>
              <div className="overflow-hidden rounded-xl border border-white/10">
                <div className="hidden sm:grid grid-cols-[190px_minmax(0,1fr)] bg-white/10 text-xs font-bold uppercase tracking-wider text-white">
                  <div className="px-4 py-3">Area</div>
                  <div className="px-4 py-3">Mentors Connect standard</div>
                </div>
                {MENTOR_MANDATORY_BOUNDARIES.map(({ area, standard }) => (
                  <div key={area} className="grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] border-t border-white/10 first:border-t-0 sm:first:border-t">
                    <div className="px-4 pt-3 sm:py-3 text-sm font-bold text-[#7DD3FC] break-words">{area}</div>
                    <div className="px-4 pb-3 sm:py-3 text-sm text-zinc-200 leading-relaxed break-words">{standard}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-4 text-sm text-zinc-200 leading-relaxed">
              <p>I understand that becoming a mentor through Mentors Connect is a position of trust and responsibility.</p>
              <p className="font-semibold text-white">I hereby commit to:</p>
              <ol className="list-decimal pl-6 space-y-2 marker:text-[#33A8DC] marker:font-bold">
                {MENTOR_SAFEGUARDING_DECLARATION_COMMITMENTS.map(commitment => (
                  <li key={commitment} className="pl-1">{commitment}</li>
                ))}
              </ol>
              <p>I understand that any breach of these commitments may result in suspension, investigation or termination of my membership.</p>
              <p>I confirm that the information I have provided is accurate and complete and that I am willing to undergo appropriate identity, professional and safeguarding verification.</p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field dark label="Full Name (electronic signature) *" error={errors.safeguardingDeclarationSignatureName}>
                <input className={dngInputCls} value={form.safeguardingDeclarationSignatureName || ''} onChange={set('safeguardingDeclarationSignatureName')} autoComplete="name" placeholder="Type your full name" />
              </Field>
              <Field dark label="Date *" error={errors.safeguardingDeclarationDate}>
                <input type="date" className={dngInputCls} value={form.safeguardingDeclarationDate || ''} onChange={set('safeguardingDeclarationDate')} max={lagosToday()} />
              </Field>
              <div className="sm:col-span-2">
                <span className={dngLabelCls}>Mentors Connect Representative</span>
                <p className="min-h-[48px] rounded-lg border border-white/15 bg-white/5 px-3.5 py-3 text-sm text-zinc-400">Pending countersignature after approval</p>
              </div>
            </div>

            <label className="flex gap-3 text-sm text-zinc-200 cursor-pointer leading-relaxed">
              <input type="checkbox" className="mt-0.5 accent-[#33A8DC] w-5 h-5 shrink-0" checked={!!form.safeguardingDeclarationAck} onChange={set('safeguardingDeclarationAck')} />
              <span>I have read, understand and agree to the mandatory mentor boundaries and the Mentor Commitment and Safeguarding Declaration above. *</span>
            </label>
            {errors.safeguardingDeclarationAck && <p className="text-xs text-red-300">{errors.safeguardingDeclarationAck}</p>}
          </section>
          <label className="flex gap-3 text-xs text-zinc-300 cursor-pointer">
            <input type="checkbox" className="mt-0.5 accent-[#33A8DC] w-5 h-5 shrink-0" checked={!!form.codeOfConductAck} onChange={set('codeOfConductAck')} />
            <span>I agree to EduVistar's Mentor Code of Conduct, including zero private unrestricted messaging with underage mentees (under 18). *</span>
          </label>
          {errors.codeOfConductAck && <p className="text-xs text-red-300">{errors.codeOfConductAck}</p>}
          <label className="flex gap-3 text-xs text-zinc-300 cursor-pointer">
            <input type="checkbox" className="mt-0.5 accent-[#33A8DC] w-5 h-5 shrink-0" checked={!!form.safeguardingAck} onChange={set('safeguardingAck')} />
            <span>I confirm completion of mandatory EduVistar Child & Youth Safeguarding Training and consent to identity, reference, and interview checks (90% minimum score). *</span>
          </label>
          {errors.safeguardingAck && <p className="text-xs text-red-300">{errors.safeguardingAck}</p>}
          <button type="submit" disabled={busy || !!uploading} className="px-7 py-3 text-sm font-semibold text-black bg-[#33A8DC] rounded-lg hover:bg-[#104760] hover:text-white cursor-pointer disabled:opacity-60 transition-colors w-full sm:w-auto min-h-[48px]">
            {busy ? 'Submitting Free Application...' : uploading ? 'Uploading…' : 'Submit Free Mentor Application'}
          </button>
        </form>
      </div>
    </section>
  );
}


function MentorRecommendationForm({ onDone, onBack }) {
  const [form, setForm] = useState({ trackId: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    const check = validateMentorRecommendation(form);
    setErrors(check.errors);
    if (!check.ok) { setFormError('Please fix the highlighted fields.'); return; }
    setBusy(true); setFormError('');
    try {
      const r = await fetch('/api/mentorship/mentors/recommend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const d = await r.json();
      if (!r.ok) { setErrors(d.fields || {}); setFormError(d.error || 'Recommendation could not be submitted.'); return; }
      onDone(d.message);
    } catch { setFormError('Network error. Please try again.'); } finally { setBusy(false); }
  };
  return (
    <section className="bg-[#0b0b0b] min-h-screen px-4 sm:px-6 py-8 sm:py-12">
      <button type="button" onClick={onBack} className="min-h-[44px] inline-flex items-center gap-2 text-sm font-semibold text-[#33A8DC] hover:text-white cursor-pointer max-w-4xl mx-auto w-full"><ArrowLeft className="w-5 h-5" /> Back to Mentors Connect</button>
      <div className="bg-[#141414] border border-white/10 rounded-xl p-6 sm:p-10 space-y-7 max-w-4xl mx-auto mt-4">
        <div className="space-y-2 border-b border-white/10 pb-5">
          <p className="text-xs font-medium text-[#33A8DC]">Mentor Recommendation</p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">Recommend a Mentor</h2>
          <p className="text-sm text-zinc-400 leading-relaxed">Know someone with wisdom, experience and character who should guide a young person? Recommend them here. EduVistar will review your recommendation and invite them to complete the full mentor application. Recommendation does not bypass ID, reference, interview or safeguarding vetting.</p>
        </div>
        {formError && <p className="bg-red-950/60 border border-red-500/40 rounded-lg px-4 py-3 text-sm text-red-200">{formError}</p>}
        <form onSubmit={submit} className="space-y-7" noValidate>
          <fieldset className="space-y-4">
            <legend className="text-base font-bold text-white">About you, the recommender</legend>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field dark label="Your full name *" error={errors.recommenderName}><input className={dngInputCls} value={form.recommenderName || ''} onChange={set('recommenderName')} autoComplete="name" /></Field>
              <Field dark label="Your email *" error={errors.recommenderEmail}><input type="email" className={dngInputCls} value={form.recommenderEmail || ''} onChange={set('recommenderEmail')} autoComplete="email" /></Field>
              <Field dark label="Your phone / WhatsApp *" error={errors.recommenderPhone}><input type="tel" className={dngInputCls} value={form.recommenderPhone || ''} onChange={set('recommenderPhone')} autoComplete="tel" /></Field>
              <Field dark label="Your organisation"><input className={dngInputCls} value={form.recommenderOrganisation || ''} onChange={set('recommenderOrganisation')} /></Field>
            </div>
            <Field dark label="How do you know the nominee? *" error={errors.recommenderRelationship}><input className={dngInputCls} value={form.recommenderRelationship || ''} onChange={set('recommenderRelationship')} placeholder="e.g. Former manager, pastor, school principal, colleague" /></Field>
          </fieldset>
          <fieldset className="space-y-4">
            <legend className="text-base font-bold text-white">About the mentor nominee</legend>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field dark label="Nominee full name *" error={errors.nomineeName}><input className={dngInputCls} value={form.nomineeName || ''} onChange={set('nomineeName')} /></Field>
              <Field dark label="Nominee email *" error={errors.nomineeEmail}><input type="email" className={dngInputCls} value={form.nomineeEmail || ''} onChange={set('nomineeEmail')} /></Field>
              <Field dark label="Nominee phone / WhatsApp"><input type="tel" className={dngInputCls} value={form.nomineePhone || ''} onChange={set('nomineePhone')} /></Field>
              <Field dark label="Nominee profession *" error={errors.nomineeProfession}><input className={dngInputCls} value={form.nomineeProfession || ''} onChange={set('nomineeProfession')} /></Field>
              <Field dark label="Nominee organisation"><input className={dngInputCls} value={form.nomineeOrganisation || ''} onChange={set('nomineeOrganisation')} /></Field>
              <Field dark label="Years of relevant experience *" error={errors.yearsExperience}><input type="number" min="2" className={dngInputCls} value={form.yearsExperience || ''} onChange={set('yearsExperience')} /></Field>
            </div>
            <Field dark label="Recommended mentorship pathway *" error={errors.trackId}>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Recommended mentorship pathway">
                {MENTOR_TRACKS.map(t => (
                  <button key={t.id} type="button" role="radio" aria-checked={form.trackId === t.id}
                    onClick={() => setForm(f => ({ ...f, trackId: t.id }))}
                    className={`min-h-[44px] px-4 rounded-full text-xs font-bold cursor-pointer ${form.trackId === t.id ? 'bg-[#33A8DC] text-black' : 'bg-[#141414] border border-white/15 text-zinc-300'}`}>
                    {form.trackId === t.id ? '✓ ' : ''}{t.name}
                  </button>
                ))}
              </div>
            </Field>
            <Field dark label="Why do you recommend them? *" error={errors.whyRecommend}>
              <textarea className={`${dngInputCls} min-h-[120px]`} value={form.whyRecommend || ''} onChange={set('whyRecommend')} placeholder="Their experience, character, work with young people, and why they would guide a mentee well." />
            </Field>
            <Field dark label="Nominee LinkedIn or profile link" error={errors.profileLink}><input className={dngInputCls} value={form.profileLink || ''} onChange={set('profileLink')} placeholder="linkedin.com/in/…" /></Field>
          </fieldset>
          <div className="space-y-3">
            {[
              ['nomineeConsent', 'The nominee knows about this recommendation and agrees that EduVistar may contact them about completing the mentor application. *'],
              ['safeguardingAck', 'I understand recommendation does not bypass the full application, ID check, references, interview or safeguarding vetting. *'],
              ['declarationConsent', `${MENTOR_RECOMMENDATION_DECLARATION} *`],
            ].map(([key, label]) => (
              <div key={key}>
                <label className="flex gap-3 text-sm text-zinc-300 cursor-pointer">
                  <input type="checkbox" className="mt-1 w-5 h-5 shrink-0 accent-[#33A8DC]" checked={!!form[key]} onChange={set(key)} />
                  <span>{label}</span>
                </label>
                {errors[key] && <p className="text-xs text-red-300 mt-1">{errors[key]}</p>}
              </div>
            ))}
          </div>
          <button type="submit" disabled={busy} className="w-full min-h-[54px] rounded-[10px] bg-[#33A8DC] hover:bg-[#104760] hover:text-white text-black font-bold text-sm cursor-pointer disabled:opacity-60">
            {busy ? 'Submitting recommendation…' : 'Submit Mentor Recommendation'}
          </button>
        </form>
      </div>
    </section>
  );
}

function BookingForm({ mentors, onDone, onBack, onRegister }) {
  const [form, setForm] = useState(() => ({ menteeId: localStorage.getItem('eduvistar_mentee_id') || '' }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const startsAt = form.date && form.time ? new Date(`${form.date}T${form.time}`).toISOString() : '';
      const r = await fetch('/api/mentorship/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menteeId: form.menteeId, email: form.email, mentorId: form.mentorId, startsAt, notes: form.notes }) });
      const d = await r.json();
      if (!r.ok) { setError(d.error); return; }
      onDone(`${d.message} Booking ID: ${d.bookingId}`);
      onBack();
    } catch { setError('Network error. Please try again.'); } finally { setBusy(false); }
  };
  return (
    <section className="max-w-3xl mx-auto px-5 sm:px-6 py-8 sm:py-10">
      <button type="button" onClick={onBack} className="min-h-[44px] inline-flex items-center gap-2 text-[17px] font-bold text-[#DC6733] cursor-pointer"><ArrowLeft className="w-5 h-5" /> Back to Mentors Connect</button>
      <div className="bg-white rounded-[20px] border border-black/10 p-6 sm:p-8 mt-4 shadow-sm">
        <h2 className="font-heading font-extrabold tracking-tight text-[36px] min-[390px]:text-[40px] leading-[1.08] sm:text-5xl text-[#C2511F]">Book a session</h2>
        <p className="text-sm text-concept-ink/75 mt-3">60-minute one-on-one online session. Under-18 mentees need verified guardian consent on file before booking.</p>
        {mentors.length === 0 && (
          <p className="mt-4 bg-concept-mist border border-concept-deep/10 rounded-2xl px-4 py-3 text-sm">
            No approved mentors are listed yet. Vetting is in progress. <button type="button" onClick={onRegister} className="font-bold text-[#DC6733] cursor-pointer">Register as a mentee</button> and we will match you as your track opens.
          </p>
        )}
        {error && <p className="mt-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm">{error}</p>}
        <form onSubmit={submit} className="mt-6 space-y-5">
          <Field label="Mentee registration ID *"><input className={inputCls} value={form.menteeId || ''} onChange={set('menteeId')} placeholder="mentee_…" required /></Field>
          <Field label="Registered email (mentee or guardian) *"><input type="email" className={inputCls} value={form.email || ''} onChange={set('email')} required /></Field>
          <Field label="Mentor *">
            <select className={inputCls} value={form.mentorId || ''} onChange={set('mentorId')} required>
              <option value="">Choose your mentor</option>
              {mentors.map(m => <option key={m.id} value={m.id}>{m.name}: {m.headline}</option>)}
            </select>
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Session date *"><input type="date" className={inputCls} value={form.date || ''} onChange={set('date')} required /></Field>
            <Field label="Session time *"><input type="time" className={inputCls} value={form.time || ''} onChange={set('time')} required /></Field>
          </div>
          <Field label="What do you want to focus on?"><textarea className={`${inputCls} min-h-[90px]`} value={form.notes || ''} onChange={set('notes')} /></Field>
          <button type="submit" disabled={busy || mentors.length === 0} className="w-full min-h-[54px] rounded-[10px] bg-[#DC6733] text-white font-bold text-sm cursor-pointer disabled:opacity-50">
            {busy ? 'Requesting…' : 'Request Session'}
          </button>
        </form>
      </div>
    </section>
  );
}
