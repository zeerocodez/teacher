import { useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, MessageCircle, ShieldCheck } from 'lucide-react';
import {
  DIASPORA_PACKS,
  EXAM_COHORT,
  paymentLinkFor,
  formatUsd,
  formatNgn,
} from '../utils/landingOffers';

// Phase A landing pages (1 Jan 2027): /diaspora and /exam-cohort.
// Rules that bind this file: mobile first, one call to action per page,
// price early, honest proof only (no invented counts, results or
// reviews), the word tutor on every parent facing line, and no long
// dashes in copy. Both pages capture intent through the existing
// tutor request intake. Payment links appear only when the matching
// env var holds a real https checkout URL (see utils/landingOffers).

const WHATSAPP_NUMBER = '2348136451607';

function scrollToForm(ref) {
  if (ref.current) ref.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function CtaButton({ children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-7 min-h-[56px] w-full max-w-[380px] px-6 rounded-full bg-[#DC6733] text-white font-bold text-base cursor-pointer hover:opacity-90 inline-flex items-center justify-center gap-2"
    >
      {children} <ArrowRight className="w-5 h-5" />
    </button>
  );
}

function SectionTitle({ eyebrow, title, sub }) {
  return (
    <div className="max-w-3xl">
      <p className="text-sm font-bold uppercase tracking-wide text-[#DC6733]">{eyebrow}</p>
      <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl text-[#104760] mt-2">{title}</h2>
      {sub && <p className="text-[15px] sm:text-base text-[#1A1A1A]/80 mt-3 leading-relaxed">{sub}</p>}
    </div>
  );
}

function TickList({ items }) {
  return (
    <ul className="mt-5 space-y-3">
      {items.map(item => (
        <li key={item} className="flex gap-2.5 text-[15px] text-[#1A1A1A]/85 leading-relaxed">
          <CheckCircle2 className="w-5 h-5 shrink-0 text-[#33A8DC] mt-0.5" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function FaqList({ items }) {
  return (
    <div className="mt-6 space-y-3">
      {items.map(item => (
        <details key={item.q} className="bg-white border border-black/10 rounded-[14px] p-5">
          <summary className="font-heading font-bold text-[#104760] cursor-pointer min-h-[44px] flex items-center">{item.q}</summary>
          <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-2">{item.a}</p>
        </details>
      ))}
    </div>
  );
}

const inputClass = 'mt-2 w-full min-h-[52px] rounded-[10px] border border-black/15 bg-white px-4 font-sans text-base outline-none focus:border-[#33A8DC]';
const labelClass = 'block font-sans text-sm font-bold text-[#104760]';

// Shared intent form shell. Each page passes its own extra fields and
// payload builder. Submits to the existing tutor request intake, which
// notifies the EduVistar team and emails the parent an acknowledgement.
function IntentForm({ formRef, title, sub, submitLabel, successTitle, successBody, paymentUrl, paymentLabel, whatsappText, buildPayload, children }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError('Please add your name so we know who to ask for.'); return; }
    if (phone.replace(/\D/g, '').length < 7) { setError('Please add a WhatsApp number with the country code, for example +44 or +1.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Please add a valid email address. We send your confirmation there.'); return; }
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/tutor-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload({ parentName: name.trim(), phone: phone.trim(), email: email.trim() })),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'That did not go through. Please try again, or message us on WhatsApp below.');
        return;
      }
      setSubmitted(true);
    } catch {
      setError('That did not go through. Please check your connection and try again, or message us on WhatsApp below.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section ref={formRef} className="scroll-mt-24 bg-[#104760] text-white">
      <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="max-w-xl mx-auto">
          <h2 className="font-heading font-extrabold tracking-tight text-3xl sm:text-4xl">{title}</h2>
          <p className="text-white/85 mt-3 text-[15px] leading-relaxed">{sub}</p>
          {submitted ? (
            <div className="mt-7 bg-white text-[#1A1A1A] rounded-[14px] p-6">
              <CheckCircle2 className="w-8 h-8 text-[#33A8DC]" />
              <h3 className="font-heading font-extrabold text-xl text-[#104760] mt-3">{successTitle}</h3>
              <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-2">{successBody}</p>
              {paymentUrl && (
                <a href={paymentUrl} target="_blank" rel="noopener noreferrer"
                  className="mt-5 min-h-[56px] w-full px-6 rounded-full bg-[#DC6733] text-white font-bold text-base inline-flex items-center justify-center gap-2 hover:opacity-90">
                  {paymentLabel} <ArrowRight className="w-5 h-5" />
                </a>
              )}
              <a href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappText)}`} target="_blank" rel="noopener noreferrer"
                className="mt-3 min-h-[52px] w-full px-6 rounded-full border border-[#104760]/30 text-[#104760] font-bold inline-flex items-center justify-center gap-2 hover:bg-[#F5F9FB]">
                <MessageCircle className="w-5 h-5" /> Message us on WhatsApp
              </a>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="mt-7 bg-white rounded-[14px] p-5 sm:p-7 space-y-5" noValidate>
              <label className={labelClass}>
                Your name
                <input type="text" autoComplete="name" value={name} onChange={e => setName(e.target.value)} placeholder="Your full name" className={inputClass} />
              </label>
              <label className={labelClass}>
                WhatsApp number, with country code
                <input type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+44, +1 or +234" className={inputClass} />
              </label>
              <label className={labelClass}>
                Email address
                <input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" className={inputClass} />
              </label>
              {children}
              {error && <p role="alert" className="text-sm font-semibold text-red-700 bg-red-50 border border-red-200 rounded-[10px] px-4 py-3">{error}</p>}
              <button type="submit" disabled={submitting}
                className="min-h-[56px] w-full px-6 rounded-full bg-[#DC6733] text-white font-bold text-base cursor-pointer hover:opacity-90 disabled:opacity-60 inline-flex items-center justify-center gap-2">
                {submitting ? 'Sending...' : submitLabel} {!submitting && <ArrowRight className="w-5 h-5" />}
              </button>
              <p className="text-xs text-[#1A1A1A]/60 leading-relaxed">
                We use these details only to arrange what you asked for. No payment is taken on this page.
                You can also reach us on WhatsApp at +234 813 645 1607.
              </p>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

export function DiasporaPage() {
  const formRef = useRef(null);
  const [country, setCountry] = useState('United Kingdom');
  const [studentClass, setStudentClass] = useState('');
  const [subjects, setSubjects] = useState('');
  const [preferredTimes, setPreferredTimes] = useState('');
  const [interest, setInterest] = useState('trial');
  const [notes, setNotes] = useState('');
  const timezone = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Lagos'; }
    catch { return 'Africa/Lagos'; }
  })();
  const chosenPack = DIASPORA_PACKS.find(p => p.id === interest) || null;
  const paymentUrl = chosenPack ? paymentLinkFor(import.meta.env, chosenPack.envKey) : null;

  const pickPack = (id) => { setInterest(id); scrollToForm(formRef); };

  return (
    <main className="bg-[#F5F9FB] min-h-screen">
      {/* MATCH: who this is for, price early, one action */}
      <section className="bg-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-10 sm:py-16 grid lg:grid-cols-2 gap-8 items-center">
          <div>
            <p className="text-sm font-bold uppercase tracking-wide text-[#DC6733]">For Nigerian families in the UK, US and Canada</p>
            <h1 className="font-heading font-extrabold tracking-tight text-[34px] min-[390px]:text-[40px] leading-[1.05] sm:text-6xl text-[#104760] mt-3">
              A Nigerian tutor for your child, with a report to you after every lesson
            </h1>
            <p className="text-[16px] sm:text-[17px] text-[#1A1A1A]/80 leading-relaxed mt-4 max-w-xl">
              Live online lessons with a tutor we match to your child by hand. After every lesson,
              you get a WhatsApp report: what was covered, how your child did, and what to practise next.
            </p>
            <p className="mt-5 text-[15px] font-bold text-[#104760]">
              Start with a trial lesson. Then choose 4 lessons for {formatUsd(120)} or 8 lessons for {formatUsd(220)}.
            </p>
            <CtaButton onClick={() => scrollToForm(formRef)}>Book a trial lesson</CtaButton>
            <p className="mt-3 text-sm text-[#1A1A1A]/65">No payment on this page. We confirm the tutor, the time in your timezone, and the trial fee with you first.</p>
          </div>
          <img
            src="/images/home/diaspora-online-lesson-800.jpg"
            srcSet="/images/home/diaspora-online-lesson-480.jpg 480w, /images/home/diaspora-online-lesson-800.jpg 800w"
            sizes="(min-width: 1024px) 50vw, 100vw"
            alt="A young pupil in a live online lesson with her tutor on the laptop screen"
            className="w-full rounded-[14px] object-cover aspect-[4/3]"
            loading="eager"
          />
        </div>
      </section>

      {/* PAIN */}
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
        <SectionTitle
          eyebrow="Sound familiar?"
          title="You want help for your child. You also want to see that it is working."
          sub="Most parents abroad tell us the same three things."
        />
        <div className="grid sm:grid-cols-3 gap-4 mt-8">
          {[
            ['Homework becomes a battle', 'You are tired after work, your child is stuck, and nobody enjoys the evening. A patient tutor takes that fight off your plate.'],
            ['Gaps you cannot see', 'School reports arrive late and say little. You need to know this week what your child understands and what needs work.'],
            ['Roots that matter', 'You want your child strong in school here, and still connected to home: our values, our way of learning, our respect for education.'],
          ].map(([title, body]) => (
            <article key={title} className="bg-white border border-black/10 rounded-[14px] p-6">
              <h3 className="font-heading font-bold text-lg text-[#104760]">{title}</h3>
              <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-2">{body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* PROMISE */}
      <section className="bg-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16 grid lg:grid-cols-2 gap-10">
          <div>
            <SectionTitle
              eyebrow="What you get"
              title="One tutor, one plan, and a report you can read in a minute"
            />
            <TickList items={[
              'A curated Nigerian tutor matched by our team to your child, the subjects and the school level.',
              'Live one to one lessons online, one hour each, at times that fit your timezone.',
              'A WhatsApp report to you after every lesson: topics covered, how your child did, homework and next steps.',
              'Support with school work in the UK, US or Canada, plus Nigerian curriculum topics if you want them.',
            ]} />
          </div>
          <div>
            <SectionTitle
              eyebrow="Safeguarding and trust"
              title="Built so a parent far from home can relax"
            />
            <TickList items={[
              'Only tutors who complete our full application and approval are listed for parents. The application covers profile, subjects, experience and an intro video.',
              'Lessons run through EduVistar arrangements, and you receive the report after every lesson. Nothing happens in a corner you cannot see.',
              'Your lesson money is protected until the lesson happens. It is not handed over upfront.',
              'If anything worries you, message us on WhatsApp and a real person on our team will look into it.',
            ]} />
            <p className="mt-5 flex gap-2.5 text-[15px] text-[#1A1A1A]/80 leading-relaxed">
              <ShieldCheck className="w-5 h-5 shrink-0 text-[#33A8DC] mt-0.5" />
              <span>We are building this carefully, family by family. Start with one trial lesson and judge us on that lesson and that report.</span>
            </p>
          </div>
        </div>
      </section>

      {/* PRICE */}
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
        <SectionTitle
          eyebrow="Simple pricing"
          title="Trial first. Pack only if you are happy."
          sub="Prices are in US dollars. Each lesson is one hour, one to one, live online, with a WhatsApp report to you after the lesson."
        />
        <div className="grid sm:grid-cols-3 gap-4 mt-8">
          <article className="bg-white border border-black/10 rounded-[14px] p-6 flex flex-col">
            <h3 className="font-heading font-bold text-lg text-[#104760]">Trial lesson</h3>
            <p className="font-heading font-extrabold text-3xl text-[#1A1A1A] mt-3">Start here</p>
            <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-2 flex-1">
              Meet the tutor, see how your child responds, and read the first report. We confirm the trial fee with you before you pay anything.
            </p>
            <button type="button" onClick={() => pickPack('trial')}
              className="mt-5 min-h-[52px] w-full px-5 rounded-full border border-[#104760] text-[#104760] font-bold cursor-pointer hover:bg-[#F5F9FB]">
              Book a trial lesson
            </button>
          </article>
          {DIASPORA_PACKS.map(pack => (
            <article key={pack.id} className={`rounded-[14px] p-6 flex flex-col border ${pack.id === 'diaspora-pack-8' ? 'bg-[#104760] text-white border-[#104760]' : 'bg-white border-black/10'}`}>
              <h3 className={`font-heading font-bold text-lg ${pack.id === 'diaspora-pack-8' ? 'text-white' : 'text-[#104760]'}`}>
                {pack.label}{pack.id === 'diaspora-pack-8' ? ' · best value' : ''}
              </h3>
              <p className="font-heading font-extrabold text-3xl mt-3">{formatUsd(pack.priceUsd)}</p>
              <p className={`text-sm mt-1 ${pack.id === 'diaspora-pack-8' ? 'text-white/80' : 'text-[#1A1A1A]/65'}`}>
                {formatUsd(pack.perLessonUsd)} per lesson
              </p>
              <p className={`text-[15px] leading-relaxed mt-3 flex-1 ${pack.id === 'diaspora-pack-8' ? 'text-white/85' : 'text-[#1A1A1A]/80'}`}>
                {pack.id === 'diaspora-pack-4'
                  ? 'A short run to build a routine and see steady progress, lesson by lesson.'
                  : 'A full stretch of learning with the same tutor, so progress compounds week after week.'}
              </p>
              <button type="button" onClick={() => pickPack(pack.id)}
                className={`mt-5 min-h-[52px] w-full px-5 rounded-full font-bold cursor-pointer ${pack.id === 'diaspora-pack-8' ? 'bg-[#DC6733] text-white hover:opacity-90' : 'border border-[#104760] text-[#104760] hover:bg-[#F5F9FB]'}`}>
                Book a trial lesson
              </button>
            </article>
          ))}
        </div>
        <p className="text-sm text-[#1A1A1A]/65 mt-4">You choose a pack after the trial, not before. If the tutor is not the right fit, tell us and we will look for a better match.</p>
      </section>

      {/* PATH */}
      <section className="bg-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
          <SectionTitle eyebrow="How it works" title="Four easy steps" />
          <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-8">
            {[
              ['Tell us about your child', 'Fill the short form below: country, class, subjects and times that suit your family.'],
              ['We match and confirm', 'Our team picks a tutor and confirms the trial time in your timezone on WhatsApp.'],
              ['Trial lesson and report', 'Your child meets the tutor live online. You get the WhatsApp report after the lesson.'],
              ['Choose your pack', 'Happy? Pick 4 or 8 lessons and settle into a weekly routine. Not happy? Tell us why.'],
            ].map(([title, body], i) => (
              <li key={title} className="bg-[#F5F9FB] border border-black/5 rounded-[14px] p-6">
                <span className="font-heading font-extrabold text-2xl text-[#33A8DC]">{i + 1}</span>
                <h3 className="font-heading font-bold text-[#104760] mt-2">{title}</h3>
                <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-2">{body}</p>
              </li>
            ))}
          </ol>
          <FaqList items={[
            { q: 'Which countries do you serve?', a: 'This page is for Nigerian families in the United Kingdom, the United States and Canada. If you live elsewhere, still send the form and tell us your country. We will tell you honestly if we can serve your timezone well.' },
            { q: 'What subjects and ages?', a: 'Tell us the class and subjects in the form, for example Maths and English for a Year 5 child. We confirm a suitable tutor before the trial. If we cannot match well, we say so before you pay.' },
            { q: 'How does the WhatsApp report work?', a: 'After every lesson, the tutor writes a short report and we send it to your WhatsApp: what was covered, how your child did, any homework, and the plan for the next lesson.' },
            { q: 'When do I pay?', a: 'Not on this page. We first confirm the tutor, the trial time and the trial fee with you. Pack payment comes after the trial, only if you choose to continue.' },
          ]} />
          <div className="text-center mt-10">
            <CtaButton onClick={() => scrollToForm(formRef)}>Book a trial lesson</CtaButton>
          </div>
        </div>
      </section>

      <IntentForm
        formRef={formRef}
        title="Book your trial lesson"
        sub="Two minutes. We reply on WhatsApp to confirm the tutor and a trial time in your timezone."
        submitLabel="Book a trial lesson"
        successTitle="Thank you. Your trial request is in."
        successBody={paymentUrl
          ? 'Next step: we confirm your tutor and trial time on WhatsApp. If you are ready to pay for your chosen pack, you can use the secure payment link below.'
          : 'Next step: we confirm your tutor, the trial time in your timezone, and the trial fee with you on WhatsApp. No payment is due until we have confirmed those details with you.'}
        paymentUrl={paymentUrl}
        paymentLabel={chosenPack ? `Pay for ${chosenPack.label} (${formatUsd(chosenPack.priceUsd)})` : ''}
        whatsappText="Hello EduVistar, I just asked for a trial lesson for my child on the diaspora page. Please help me confirm the tutor and time."
        buildPayload={({ parentName, phone, email }) => ({
          parentName,
          phone,
          email,
          learnerType: 'child',
          studentClass: studentClass.trim() || 'Not stated',
          subjects: subjects.split(',').map(s => s.trim()).filter(Boolean),
          lessonMode: 'Online Tutoring (Global)',
          locationCity: country,
          locationArea: '',
          frequency: 'Trial lesson first',
          timezone,
          budget: chosenPack ? `${chosenPack.label} pack ${formatUsd(chosenPack.priceUsd)}` : 'Trial lesson first',
          notes: [
            'Diaspora landing page trial request.',
            `Country: ${country}.`,
            `Interest: ${chosenPack ? `${chosenPack.label} pack (${formatUsd(chosenPack.priceUsd)})` : 'Trial lesson first'}.`,
            preferredTimes.trim() ? `Preferred times: ${preferredTimes.trim()}.` : '',
            notes.trim(),
          ].filter(Boolean).join(' '),
          source: 'diaspora',
          offer: chosenPack ? chosenPack.id : 'diaspora-trial',
        })}
      >
        <label className={labelClass}>
          Country you live in
          <select value={country} onChange={e => setCountry(e.target.value)} className={inputClass}>
            <option>United Kingdom</option>
            <option>United States</option>
            <option>Canada</option>
            <option>Other country</option>
          </select>
        </label>
        <label className={labelClass}>
          Child class or year group
          <input type="text" value={studentClass} onChange={e => setStudentClass(e.target.value)} placeholder="For example Year 5, Grade 6, JSS 2" className={inputClass} />
        </label>
        <label className={labelClass}>
          Subjects needed
          <input type="text" value={subjects} onChange={e => setSubjects(e.target.value)} placeholder="For example Maths, English" className={inputClass} />
        </label>
        <label className={labelClass}>
          Times that suit your family
          <input type="text" value={preferredTimes} onChange={e => setPreferredTimes(e.target.value)} placeholder="For example weekday evenings, Saturday morning" className={inputClass} />
        </label>
        <label className={labelClass}>
          What are you interested in?
          <select value={interest} onChange={e => setInterest(e.target.value)} className={inputClass}>
            <option value="trial">Trial lesson first</option>
            {DIASPORA_PACKS.map(pack => (
              <option key={pack.id} value={pack.id}>{pack.label} pack, {formatUsd(pack.priceUsd)} (after trial)</option>
            ))}
            <option value="unsure">Not sure yet, advise me</option>
          </select>
        </label>
        <label className={labelClass}>
          Anything else we should know? (optional)
          <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} placeholder="Goals, school concerns, anything that helps us match well" className={`${inputClass} py-3`} />
        </label>
      </IntentForm>
    </main>
  );
}

export function ExamCohortPage() {
  const formRef = useRef(null);
  const [exam, setExam] = useState('JAMB 2027');
  const [studentClass, setStudentClass] = useState('');
  const [subjects, setSubjects] = useState('');
  const [notes, setNotes] = useState('');
  const paymentUrl = paymentLinkFor(import.meta.env, EXAM_COHORT.envKey);

  return (
    <main className="bg-[#F5F9FB] min-h-screen">
      {/* MATCH: who this is for, price early, one action */}
      <section className="bg-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-10 sm:py-16 grid lg:grid-cols-2 gap-8 items-center">
          <div>
            <p className="text-sm font-bold uppercase tracking-wide text-[#DC6733]">JAMB and WAEC 2027 cohort</p>
            <h1 className="font-heading font-extrabold tracking-tight text-[34px] min-[390px]:text-[40px] leading-[1.05] sm:text-6xl text-[#104760] mt-3">
              One season of steady exam preparation, on WhatsApp and CBT practice
            </h1>
            <p className="text-[16px] sm:text-[17px] text-[#1A1A1A]/80 leading-relaxed mt-4 max-w-xl">
              Classes on WhatsApp, computer based test practice, past question drills and a topic by topic
              plan that keeps you moving from now until your exam.
            </p>
            <p className="mt-5 text-[15px] font-bold text-[#104760]">
              {formatNgn(EXAM_COHORT.priceNgn)} for the whole season. One payment, no weekly charges.
            </p>
            <CtaButton onClick={() => scrollToForm(formRef)}>Enrol for the 2027 cohort</CtaButton>
            <p className="mt-3 text-sm text-[#1A1A1A]/65">No payment on this page. We confirm your subjects and class details with you first.</p>
          </div>
          <img
            src="/images/home/exam-prep-study-800.jpg"
            srcSet="/images/home/exam-prep-study-800.jpg 800w, /images/home/exam-prep-study-1200.jpg 1200w"
            sizes="(min-width: 1024px) 50vw, 100vw"
            alt="Students revising together for their examinations"
            className="w-full rounded-[14px] object-cover aspect-[4/3]"
            loading="eager"
          />
        </div>
      </section>

      {/* PAIN */}
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
        <SectionTitle
          eyebrow="Sound familiar?"
          title="Reading alone is hard. Reading without a plan is harder."
          sub="Most students who struggle in JAMB and WAEC are not lazy. They are studying without structure."
        />
        <div className="grid sm:grid-cols-3 gap-4 mt-8">
          {[
            ['No timetable that sticks', 'You read hard for two days, then life happens. Weeks pass and whole topics stay untouched.'],
            ['CBT feels like a surprise', 'The exam hall computer, the timer, the speed. If your first real CBT is on exam day, nerves cost you marks.'],
            ['Past questions everywhere', 'Screenshots, PDFs, random answers. Without guidance, practice does not turn into understanding.'],
          ].map(([title, body]) => (
            <article key={title} className="bg-white border border-black/10 rounded-[14px] p-6">
              <h3 className="font-heading font-bold text-lg text-[#104760]">{title}</h3>
              <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-2">{body}</p>
            </article>
          ))}
        </div>
      </section>

      {/* PROMISE plus honest proof */}
      <section className="bg-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16 grid lg:grid-cols-2 gap-10">
          <div>
            <SectionTitle eyebrow="What you get" title="Structure, teaching, practice and feedback" />
            <TickList items={[
              'WhatsApp classes through the season, so you can join from the phone you already have.',
              'CBT practice under timed conditions, so exam day feels familiar, not frightening.',
              'Past question drills with explanations, topic by topic, not random cramming.',
              'A clear study plan that shows what to cover each week and what you have finished.',
              'Progress checks, so you and your parent can see where you stand.',
            ]} />
          </div>
          <div>
            <SectionTitle eyebrow="Our honest word" title="We will not promise you a pass" />
            <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-4">
              No school can promise you a pass, and neither can we. Your result still depends on your
              effort and your exam day. What we promise is the part we control: steady classes, real
              CBT practice, past question work with feedback, and a plan that keeps you on track.
            </p>
            <TickList items={[
              'Tutors on EduVistar complete a full application and approval before they are listed for students.',
              'We confirm your subject set with you before any payment. If we cannot run your subjects well, we tell you first.',
              'You pay once for the season. There are no weekly charges hiding behind the price.',
            ]} />
          </div>
        </div>
      </section>

      {/* PRICE */}
      <section className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
        <SectionTitle
          eyebrow="Simple pricing"
          title={`${formatNgn(EXAM_COHORT.priceNgn)} for the whole season`}
          sub="One payment covers your WhatsApp classes, CBT practice, past question drills and progress checks for the 2027 exam season."
        />
        <div className="max-w-xl mt-8 bg-[#104760] text-white rounded-[14px] p-6 sm:p-8">
          <h3 className="font-heading font-bold text-lg">JAMB and WAEC 2027 cohort</h3>
          <p className="font-heading font-extrabold text-4xl mt-3">{formatNgn(EXAM_COHORT.priceNgn)}</p>
          <p className="text-white/80 text-sm mt-1">Per student, per season</p>
          <ul className="mt-5 space-y-2.5 text-[15px] text-white/90">
            {['WhatsApp classes through the season', 'Timed CBT practice', 'Past question drills with explanations', 'Weekly study plan and progress checks'].map(item => (
              <li key={item} className="flex gap-2.5">
                <CheckCircle2 className="w-5 h-5 shrink-0 text-[#33A8DC] mt-0.5" /> <span>{item}</span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => scrollToForm(formRef)}
            className="mt-6 min-h-[56px] w-full px-6 rounded-full bg-[#DC6733] text-white font-bold text-base cursor-pointer hover:opacity-90 inline-flex items-center justify-center gap-2">
            Enrol for the 2027 cohort <ArrowRight className="w-5 h-5" />
          </button>
          <p className="text-sm text-white/75 mt-3">We confirm your subjects first, then send the payment step. Nothing is charged on this page.</p>
        </div>
      </section>

      {/* PATH */}
      <section className="bg-white">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 lg:px-8 py-12 sm:py-16">
          <SectionTitle eyebrow="How it works" title="Four easy steps" />
          <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-8">
            {[
              ['Fill the enrolment form', 'Tell us your exam, your class and your subjects. It takes two minutes.'],
              ['We confirm on WhatsApp', 'We check your subject set and send your class details and start information.'],
              ['Pay once for the season', `${formatNgn(EXAM_COHORT.priceNgn)} covers the season. We send the payment step after confirmation.`],
              ['Join and keep pace', 'Attend WhatsApp classes, practise CBT under time, and follow the weekly plan.'],
            ].map(([title, body], i) => (
              <li key={title} className="bg-[#F5F9FB] border border-black/5 rounded-[14px] p-6">
                <span className="font-heading font-extrabold text-2xl text-[#33A8DC]">{i + 1}</span>
                <h3 className="font-heading font-bold text-[#104760] mt-2">{title}</h3>
                <p className="text-[15px] text-[#1A1A1A]/80 leading-relaxed mt-2">{body}</p>
              </li>
            ))}
          </ol>
          <FaqList items={[
            { q: 'Is this for JAMB, WAEC, or both?', a: 'Tell us in the form. The cohort prepares you for the 2027 season, and we confirm your exact subject set with you on WhatsApp before payment.' },
            { q: 'What do I need to join?', a: 'A phone with WhatsApp and data for classes, plus a way to open CBT practice links. If data is a concern, tell us in the form so we can advise you honestly.' },
            { q: 'Do you guarantee my result?', a: 'No, and you should be careful with anyone who does. We guarantee the work on our side: classes, CBT practice, drills, feedback and a plan. Your effort does the rest.' },
            { q: 'When do I pay?', a: `After we confirm your subjects and class details. The season fee is ${formatNgn(EXAM_COHORT.priceNgn)}, paid once. No payment is taken on this page.` },
          ]} />
          <div className="text-center mt-10">
            <CtaButton onClick={() => scrollToForm(formRef)}>Enrol for the 2027 cohort</CtaButton>
          </div>
        </div>
      </section>

      <IntentForm
        formRef={formRef}
        title="Enrol for the 2027 cohort"
        sub={`Two minutes. We reply on WhatsApp to confirm your subjects before you pay the ${formatNgn(EXAM_COHORT.priceNgn)} season fee.`}
        submitLabel="Enrol for the 2027 cohort"
        successTitle="Thank you. Your enrolment request is in."
        successBody={paymentUrl
          ? 'Next step: we confirm your subjects and class details on WhatsApp. If you are ready, you can pay the season fee with the secure payment link below.'
          : `Next step: we confirm your subjects and class details on WhatsApp, then send you the payment step for the ${formatNgn(EXAM_COHORT.priceNgn)} season fee. Nothing is charged until we have confirmed with you.`}
        paymentUrl={paymentUrl}
        paymentLabel={`Pay the season fee (${formatNgn(EXAM_COHORT.priceNgn)})`}
        whatsappText="Hello EduVistar, I just enrolled for the JAMB and WAEC 2027 cohort on your website. Please help me confirm my subjects."
        buildPayload={({ parentName, phone, email }) => ({
          parentName,
          phone,
          email,
          learnerType: 'child',
          studentClass: studentClass.trim() || exam,
          subjects: subjects.split(',').map(s => s.trim()).filter(Boolean),
          lessonMode: 'Online Tutoring (Global)',
          locationCity: 'Nigeria',
          locationArea: '',
          frequency: 'Exam cohort season',
          timezone: 'Africa/Lagos',
          budget: `Exam cohort season ${formatNgn(EXAM_COHORT.priceNgn)}`,
          notes: [
            'Exam cohort landing page enrolment.',
            `Exam: ${exam}.`,
            `Season fee: ${formatNgn(EXAM_COHORT.priceNgn)}.`,
            notes.trim(),
          ].filter(Boolean).join(' '),
          source: 'exam-cohort',
          offer: EXAM_COHORT.id,
        })}
      >
        <label className={labelClass}>
          Which exam are you preparing for?
          <select value={exam} onChange={e => setExam(e.target.value)} className={inputClass}>
            <option>JAMB 2027</option>
            <option>WAEC 2027</option>
            <option>JAMB and WAEC 2027</option>
          </select>
        </label>
        <label className={labelClass}>
          Your class now
          <input type="text" value={studentClass} onChange={e => setStudentClass(e.target.value)} placeholder="For example SS3, or finished secondary school" className={inputClass} />
        </label>
        <label className={labelClass}>
          Your subjects
          <input type="text" value={subjects} onChange={e => setSubjects(e.target.value)} placeholder="For example English, Maths, Biology, Chemistry" className={inputClass} />
        </label>
        <label className={labelClass}>
          Anything else we should know? (optional)
          <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} placeholder="Your target course, weak subjects, anything that helps us place you well" className={`${inputClass} py-3`} />
        </label>
      </IntentForm>
    </main>
  );
}
