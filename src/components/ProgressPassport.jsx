import { useEffect, useState } from 'react';
import {
  X,
  Download,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  ListChecks,
  TrendingUp
} from 'lucide-react';

// The Progress Passport (Phase 5): one learner's progress OVER TIME —
// lessons completed, topics covered, the teacher-recorded grasp scores in
// order, attendance, homework and every teacher report in sequence —
// aggregated server-side from the learner's real records only
// (GET /api/parents/students/:studentId/passport). The downloadable
// document is rendered from the same aggregation, so what a parent hands
// to a new teacher or school can never disagree with this view.
//
// Mobile-first: parents live on phones, so the panel is a full-screen
// sheet on small screens and every action is at least 44px tall.
export default function ProgressPassport({ student, onClose }) {
  const studentId = student?.uid || student?.id;
  const [passport, setPassport] = useState(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  const getAuthHeaders = () => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/parents/students/${studentId}/passport`, { headers: getAuthHeaders() });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error || 'The Progress Passport could not be loaded. Please try again.');
          return;
        }
        setPassport(data.passport);
      } catch {
        if (!cancelled) setError('The Progress Passport could not be loaded. Please check your connection and try again.');
      }
    })();
    return () => { cancelled = true; };
  }, [studentId]);

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError('');
    try {
      const res = await fetch(`/api/parents/students/${studentId}/passport/download`, { headers: getAuthHeaders() });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setDownloadError(data.error || 'The download failed. Please try again.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `eduvistar-progress-passport-${String(passport?.learner?.name || 'learner').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setDownloadError('The download failed. Please check your connection and try again.');
    } finally {
      setDownloading(false);
    }
  };

  const fmtDate = (v) => {
    if (!v) return '';
    const d = new Date(v);
    return Number.isNaN(d.getTime())
      ? ''
      : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const learnerName = passport?.learner?.name || student?.name || 'Learner';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-brand-charcoal/40 backdrop-blur-xs" onClick={onClose} />
      <div className="relative bg-brand-cream w-full sm:max-w-2xl max-h-[92vh] sm:max-h-[88vh] overflow-y-auto rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl animate-fade-up">
        {/* Header */}
        <div className="sticky top-0 bg-brand-moss text-white px-6 py-5 rounded-t-[2rem] z-10">
          <div className="flex items-start justify-between gap-4">
            <div>
              <span className="font-mono text-[9px] uppercase tracking-wider text-brand-cream/60 font-bold block">
                Progress Passport
              </span>
              <h3 className="font-heading font-extrabold text-xl leading-tight mt-1">{learnerName}</h3>
              {passport?.period?.firstLessonAt ? (
                <p className="font-sans text-xs text-white/75 mt-1">
                  {fmtDate(passport.period.firstLessonAt)} – {fmtDate(passport.period.lastLessonAt)}
                  {passport.subjects?.length ? ` · ${passport.subjects.join(', ')}` : ''}
                </p>
              ) : (
                <p className="font-sans text-xs text-white/75 mt-1">Progress over time, from real lesson records</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Progress Passport"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="px-6 py-6 space-y-7">
          {error && (
            <div className="bg-white border border-red-200 rounded-2xl p-5">
              <p className="font-sans text-sm text-red-700">{error}</p>
              <button
                type="button"
                onClick={onClose}
                className="mt-3 min-h-[44px] px-5 rounded-full bg-brand-moss text-white font-heading font-bold text-xs uppercase tracking-wider cursor-pointer"
              >
                Go back
              </button>
            </div>
          )}

          {!error && !passport && (
            <p className="font-sans text-sm text-brand-charcoal/60 py-8 text-center">Loading the passport…</p>
          )}

          {passport && !passport.hasActivity && (
            <div className="bg-white border border-brand-moss/10 rounded-2xl p-6 text-center">
              <GraduationCap className="w-8 h-8 text-brand-clay mx-auto mb-3" />
              <h4 className="font-heading font-bold text-brand-moss">No completed lessons yet</h4>
              <p className="font-sans text-sm text-brand-charcoal/60 mt-2 leading-relaxed">
                {learnerName}&rsquo;s passport fills in as lessons are completed and teachers write their
                lesson reports — topics covered, grasp scores, attendance and homework will all appear here,
                in order, ready to share with a new teacher or school.
              </p>
            </div>
          )}

          {passport && passport.hasActivity && (
            <>
              {/* Headline numbers — every one counted from real records */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 text-center">
                  <span className="font-heading font-extrabold text-2xl text-brand-moss block">{passport.totals.lessonsCompleted}</span>
                  <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">Lessons completed</span>
                </div>
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 text-center">
                  <span className="font-heading font-extrabold text-2xl text-brand-moss block">
                    {passport.attendance.rate === null ? '—' : `${passport.attendance.rate}%`}
                  </span>
                  <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">
                    Attendance ({passport.attendance.completed} of {passport.attendance.total} lessons took place)
                  </span>
                </div>
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 text-center">
                  <span className="font-heading font-extrabold text-2xl text-brand-clay block">
                    {passport.grasp.average === null ? '—' : `${passport.grasp.average}/5`}
                  </span>
                  <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">Average grasp score</span>
                </div>
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 text-center">
                  <span className="font-heading font-extrabold text-2xl text-brand-moss block">{passport.homework.graded}</span>
                  <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">
                    Homework graded ({passport.homework.set} set, {passport.homework.submitted} submitted)
                  </span>
                </div>
              </div>

              {passport.teachers.length > 0 && (
                <p className="font-sans text-xs text-brand-charcoal/60">
                  Teachers so far: {passport.teachers.map(t => `${t.teacherName} (${t.lessonsCompleted} lesson${t.lessonsCompleted === 1 ? '' : 's'})`).join(' · ')}
                  {passport.attendance.arrivalVerified > 0
                    ? ` · Arrival confirmed in person for ${passport.attendance.arrivalVerified} lesson${passport.attendance.arrivalVerified === 1 ? '' : 's'}`
                    : ''}
                </p>
              )}

              {/* Grasp trend — the recorded /5 scores, in order, unmodified */}
              {passport.grasp.trend.length > 0 && (
                <section>
                  <h4 className="font-heading font-bold text-brand-moss flex items-center gap-2 mb-3">
                    <TrendingUp className="w-4 h-4 text-brand-clay" /> Grasp scores over time
                  </h4>
                  <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 space-y-2.5">
                    {passport.grasp.trend.map((g, i) => (
                      <div key={i} className="flex items-center gap-3">
                        <span className="font-sans text-2xs text-brand-charcoal/50 w-20 shrink-0">{fmtDate(g.at)}</span>
                        <div className="flex-1 bg-brand-moss/10 rounded-full h-3 overflow-hidden">
                          <div className="bg-brand-clay h-full rounded-full" style={{ width: `${(g.score / 5) * 100}%` }} />
                        </div>
                        <span className="font-heading font-bold text-xs text-brand-moss w-10 text-right shrink-0">{g.score}/5</span>
                        <span className="font-sans text-2xs text-brand-charcoal/50 flex-1 truncate hidden sm:block">{g.topic || g.subject}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Topics covered, in the order they were covered */}
              {passport.topicsCovered.length > 0 && (
                <section>
                  <h4 className="font-heading font-bold text-brand-moss flex items-center gap-2 mb-3">
                    <ListChecks className="w-4 h-4 text-brand-clay" /> Topics covered
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {passport.topicsCovered.map((t, i) => (
                      <span key={i} className="bg-white border border-brand-moss/15 rounded-full px-3.5 py-2 font-sans text-xs text-brand-charcoal">
                        {t}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* Teacher reports in sequence */}
              {passport.reports.length > 0 && (
                <section>
                  <h4 className="font-heading font-bold text-brand-moss flex items-center gap-2 mb-3">
                    <BookOpen className="w-4 h-4 text-brand-clay" /> Teacher reports
                  </h4>
                  <div className="space-y-3">
                    {passport.reports.slice().reverse().map((r, i) => (
                      <article key={i} className="bg-white border border-brand-moss/10 rounded-2xl p-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <strong className="font-heading text-sm text-brand-moss">{r.subject || 'Lesson'} · {r.teacherName}</strong>
                          <span className="font-sans text-2xs text-brand-charcoal/50">{fmtDate(r.at)}</span>
                        </div>
                        {r.topicsCovered && (
                          <p className="font-sans text-xs text-brand-charcoal/70 mt-1.5"><strong>Topics:</strong> {r.topicsCovered}</p>
                        )}
                        <p className="font-sans text-sm text-brand-charcoal/80 leading-relaxed mt-1.5">{r.classSummary}</p>
                        {r.nextFocus && (
                          <p className="font-sans text-xs text-brand-charcoal/70 mt-1.5"><strong>Next focus:</strong> {r.nextFocus}</p>
                        )}
                        {r.homework && (
                          <p className="font-sans text-xs text-brand-charcoal/70 mt-1"><strong>Homework:</strong> {r.homework}</p>
                        )}
                      </article>
                    ))}
                  </div>
                  {passport.totals.reportsPending > 0 && (
                    <p className="font-sans text-xs text-brand-charcoal/50 mt-2 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      {passport.totals.reportsPending} completed lesson{passport.totals.reportsPending === 1 ? ' is' : 's are'} still waiting for the teacher&rsquo;s report.
                    </p>
                  )}
                </section>
              )}

              {/* Lesson timeline */}
              <section>
                <h4 className="font-heading font-bold text-brand-moss flex items-center gap-2 mb-3">
                  <CheckCircle2 className="w-4 h-4 text-brand-clay" /> Lesson timeline
                </h4>
                <div className="bg-white border border-brand-moss/10 rounded-2xl divide-y divide-brand-moss/5">
                  {passport.timeline.slice().reverse().map((t) => (
                    <div key={t.sessionId} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <span className="font-heading font-bold text-xs text-brand-moss block truncate">
                          {t.subject || 'Lesson'}{t.topic ? ` — ${t.topic}` : ''}
                        </span>
                        <span className="font-sans text-2xs text-brand-charcoal/50 block">{t.teacherName}</span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-sans text-2xs text-brand-charcoal/50 block">{fmtDate(t.at)}</span>
                        <span className={`font-mono text-[9px] font-bold uppercase ${t.hasReport ? 'text-emerald-600' : 'text-brand-charcoal/40'}`}>
                          {t.hasReport ? 'Report written' : 'Report pending'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Graded homework */}
              {passport.homework.gradedWork.length > 0 && (
                <section>
                  <h4 className="font-heading font-bold text-brand-moss mb-3">Graded homework</h4>
                  <div className="bg-white border border-brand-moss/10 rounded-2xl divide-y divide-brand-moss/5">
                    {passport.homework.gradedWork.map((g, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <span className="font-heading font-bold text-xs text-brand-moss block truncate">{g.title}</span>
                          <span className="font-sans text-2xs text-brand-charcoal/50 block">{fmtDate(g.at)}{g.teacherName ? ` · ${g.teacherName}` : ''}</span>
                        </div>
                        <span className="font-heading font-extrabold text-sm text-brand-clay shrink-0">{g.score}/100</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

          {/* Download — the portable document, same data as this view */}
          {passport && (
            <div className="pb-2">
              <button
                type="button"
                onClick={handleDownload}
                disabled={downloading}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full bg-brand-clay hover:bg-brand-clay/90 disabled:opacity-60 text-white font-heading font-extrabold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {downloading ? 'Preparing…' : 'Download passport to share'}
              </button>
              <p className="font-sans text-2xs text-brand-charcoal/50 text-center mt-2">
                A document you can hand to a new teacher or school — it opens in any browser and prints to PDF.
              </p>
              {downloadError && (
                <p className="font-sans text-xs text-red-600 text-center mt-2">{downloadError}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
