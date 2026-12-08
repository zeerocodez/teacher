import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Search, Star, ShieldCheck, CheckCircle2, Award, Zap, HelpCircle, Play, ChevronLeft, ChevronRight, RotateCw } from 'lucide-react';
import { getTeacherAvatar, handleAvatarError, getTeacherCardCover } from '../utils/avatar';
import { TeacherGradeBadge } from './TeacherGradeBadge';
import ScrollSliderRow from './ScrollSliderRow';
import { isBioValid } from '../utils/bioRule';
import { getTrustDisplay, hasPlayableIntroVideo } from '../utils/teacherGrade';
import { ALL_SUBJECTS } from '../utils/subjectCatalogue';

// The standard-subjects list behind the 'Others' bucket: a teacher
// matches 'Others' when ANY of their subjects sits outside this list.
// Since the 7 Dec 2026 subject taxonomy build this is DERIVED from the
// canonical catalogue (utils/subjectCatalogue.js) instead of a
// hand-maintained literal copy — the copy had silently drifted (it
// missed six school subjects, e.g. Further Mathematics and Basic
// Science, bucketing their teachers as 'Others' here while the server
// directory treated them as standard). The legacy short forms below
// ('English', 'Literature', 'Data Science', 'French', 'Spanish')
// predate the catalogue and stay for backwards compatibility with
// stored teacher data — the client twin of LEGACY_STANDARD_SUBJECTS in
// server/lib/teacherDirectory.js, whose STANDARD_SUBJECTS is built the
// same way, so the two surfaces cannot drift apart again.
// 'Coding & Robotics' joined the legacy forms on 8 Dec 2026, when the
// catalogue split the combined entry into 'Coding & Programming' and
// 'Robotics' — the twin of the same entry in the server list, keeping
// stored records with the combined value standard here too.
const LEGACY_SUBJECT_FORMS = ['English', 'Literature', 'Data Science', 'French', 'Spanish', 'Coding & Robotics'];
const standardSubjects = [
  ...LEGACY_SUBJECT_FORMS,
  ...ALL_SUBJECTS.filter((s) => !LEGACY_SUBJECT_FORMS.includes(s)),
];

export default function Marketplace({ 
  teachers = [], 
  selectedCurrency, 
  onBookClick, 
  formatCurrency, 
  convertMinor,
  onTeacherSelect,
  onWatchVideo,
  isNested = false
}) {
  const [subjectFilter, setSubjectFilter] = useState('All');
  const [curriculumFilter, setCurriculumFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [leaderboard, setLeaderboard] = useState([]);
  const [rotationIndex, setRotationIndex] = useState(0);
  const [countdownSeconds, setCountdownSeconds] = useState(60);
  const [loadFailed, setLoadFailed] = useState(false);

  // Loads the leaderboard from the API, falling back only to the REAL
  // teacher records passed in as props — never to seed/demo teachers.
  const loadLeaderboard = useCallback(() => {
    setLoadFailed(false);
    fetch('/api/leaderboard')
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data) && data.length > 0) {
          const valid = data.filter(t => t.name && t.name.trim().length >= 3 && isBioValid(t.bio) && Array.isArray(t.subjects) && t.subjects.length > 0);
          setLeaderboard(valid);
        } else {
          // Fall back to complete, active teachers from the props pool
          const pool = Array.isArray(teachers) ? teachers : [];
          const sorted = [...pool]
            .filter(t => t.name && t.name.trim().length >= 3 && isBioValid(t.bio) && Array.isArray(t.subjects) && t.subjects.length > 0 && (!t.status || t.status === 'verified' || t.status === 'active'))
            .sort((a, b) => (b.rating || 0) - (a.rating || 0));
          setLeaderboard(sorted);
        }
      })
      .catch(err => {
        console.warn("Failed to fetch leaderboard:", err);
        setLoadFailed(true);
        const pool = Array.isArray(teachers) ? teachers : [];
        setLeaderboard(pool.filter(t => t.name && t.name.trim().length >= 3 && isBioValid(t.bio) && Array.isArray(t.subjects) && t.subjects.length > 0 && (!t.status || t.status === 'verified' || t.status === 'active')));
      });
  }, [teachers]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  // 1-minute (60 seconds) automatic rotation timer
  useEffect(() => {
    if (!leaderboard || leaderboard.length <= 3) return;

    const timer = setInterval(() => {
      setCountdownSeconds(prev => {
        if (prev <= 1) {
          setRotationIndex(curr => (curr + 3) % leaderboard.length);
          return 60;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [leaderboard]);

  const handleNextBatch = () => {
    if (!leaderboard || leaderboard.length <= 3) return;
    setRotationIndex(curr => (curr + 3) % leaderboard.length);
    setCountdownSeconds(60);
  };

  const handlePrevBatch = () => {
    if (!leaderboard || leaderboard.length <= 3) return;
    setRotationIndex(curr => (curr - 3 + leaderboard.length) % leaderboard.length);
    setCountdownSeconds(60);
  };

  // Slice currently featured batch of 3 educators
  const currentFeaturedBatch = useMemo(() => {
    if (!leaderboard || leaderboard.length === 0) return [];
    if (leaderboard.length <= 3) {
      return leaderboard.map((t, i) => ({ ...t, rank: i + 1 }));
    }
    const batch = [];
    for (let i = 0; i < Math.min(3, leaderboard.length); i++) {
      const idx = (rotationIndex + i) % leaderboard.length;
      batch.push({
        ...leaderboard[idx],
        rank: idx + 1
      });
    }
    return batch;
  }, [leaderboard, rotationIndex]);

  // Filter teachers based on real completeness and active filter criteria.
  // Real prop records only — no seed fallback.
  const basePool = Array.isArray(teachers) ? teachers : [];
  const filteredTeachers = basePool.filter(t => {
    if (!t) return false;
    // Strict completeness gate: only show genuine educators with complete information
    const hasName = t.name && t.name.trim().length >= 3;
    const hasBio = isBioValid(t.bio) && t.bio.trim().toLowerCase() !== 'move';
    const hasSubjects = Array.isArray(t.subjects) && t.subjects.length > 0;
    const hasRate = Number(t.rate) > 0;
    if (!hasName || !hasBio || !hasSubjects || !hasRate) return false;

    const tSubjects = t.subjects || [];
    const tCurricula = t.curricula || t.curriculums || [];

    const standardCurricula = [
      'Nursery (Ages 2-5)', 
      'Primary (Ages 6-11)', 
      'Middle School (Ages 12-14)', 
      'High School (Ages 15-18)', 
      'University Prep', 
      'WAEC', 
      'JAMB', 
      'IGCSE', 
      'Cambridge', 
      'IB Diploma', 
      'SAT',
      'Professional Certs',
      'Vocational & Technical'
    ];

    const matchesSubject = subjectFilter === 'All' || 
      (subjectFilter === 'Others' 
        ? tSubjects.some(subj => !standardSubjects.includes(subj) || subj === 'Others')
        : tSubjects.includes(subjectFilter));

    const matchesCurriculum = curriculumFilter === 'All' || 
      (curriculumFilter === 'Others (Professional)' || curriculumFilter === 'Others'
        ? tCurricula.some(curr => !standardCurricula.includes(curr) || curr === 'Others (Professional)' || curr === 'Others')
        : tCurricula.includes(curriculumFilter));

    const matchesSearch = (t.name || '').toLowerCase().includes(searchQuery.toLowerCase()) || 
                          (t.bio || '').toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSubject && matchesCurriculum && matchesSearch;
  });

  return (
    <section id="marketplace" className={`${isNested ? 'pt-6 pb-24' : 'py-24'} px-6 md:px-16 lg:px-24 bg-brand-cream max-w-7xl mx-auto`}>
      <div className="text-center max-w-3xl mx-auto mb-12">
        <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">EduVista Marketplace</span>
        <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
          Find Your Perfect Instructor
        </h2>
        <p className="font-sans text-sm text-brand-charcoal/70 mt-3 max-w-xl mx-auto">
          Every educator here completed the full EduVistar application and is publicly graded — Grade B, or Grade A for those who also completed the Academy course — and the checklist behind the grade is visible on each profile, so you can see exactly what stands behind it before you book.
        </p>
      </div>

      {/* Leaderboard Section with 1-Minute Live Auto-Rotation */}
      {currentFeaturedBatch.length > 0 && (
        <div className="mb-16">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-heading font-bold text-2xl text-brand-moss flex items-center gap-2">
                  <Award className="w-6 h-6 text-brand-clay" /> Featured Elite Tutors
                </h3>
                {leaderboard.length > 3 && (
                  <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[9px] uppercase tracking-wider font-bold py-0.5 px-2.5 rounded-full flex items-center gap-1.5 animate-pulse">
                    <RotateCw className="w-3 h-3 animate-spin text-emerald-600" /> Rotates in {countdownSeconds}s
                  </span>
                )}
              </div>
              <p className="font-sans text-xs text-brand-charcoal/60 mt-1">
                Rotates every 1 minute highlighting top-rated African educators, ranked by real parent reviews.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {leaderboard.length > 3 && (
                <div className="flex items-center bg-white border border-brand-moss/10 rounded-full px-2 py-1 shadow-xs gap-1">
                  <button
                    onClick={handlePrevBatch}
                    aria-label="Previous tutors"
                    className="p-1 rounded-full text-brand-moss hover:bg-brand-moss/10 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono text-[10px] font-bold text-brand-charcoal/60 px-1.5">
                    {Math.floor(rotationIndex / 3) + 1} / {Math.ceil(leaderboard.length / 3)}
                  </span>
                  <button
                    onClick={handleNextBatch}
                    aria-label="Next tutors"
                    className="p-1 rounded-full text-brand-moss hover:bg-brand-moss/10 transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
              <span className="bg-[#FEF3C7] text-[#92400E] font-mono text-[10px] uppercase tracking-wider font-bold py-1.5 px-3 rounded-full border border-[#FDE68A] text-center shadow-xs">
                ★ Top Global Showcase
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 transition-all duration-500">
            {currentFeaturedBatch.map((teacher, idx) => {
              const teacherId = teacher.username || teacher.uid || teacher.id;
              const displayRank = teacher.rank || (idx + 1);
              const trust = getTrustDisplay(teacher);
              return (
                <div 
                  key={teacher.id || teacher.uid || idx}
                  onClick={() => onTeacherSelect && onTeacherSelect(teacherId)}
                  className="bg-brand-charcoal text-brand-cream border border-brand-cream/10 rounded-3xl p-5 flex items-center gap-4 cursor-pointer hover:border-brand-clay/50 transition-all duration-300 shadow-lg shadow-brand-charcoal/20 relative overflow-hidden group hover:-translate-y-1"
                >
                  <div className="absolute -right-6 -top-6 text-brand-cream/5 group-hover:text-brand-clay/10 transition-colors font-heading font-bold text-9xl pointer-events-none">
                    {displayRank}
                  </div>
                  <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-brand-clay bg-brand-moss z-10 shrink-0 shadow-md">
                    <img
                      src={getTeacherAvatar(teacher.avatar, teacher.name)}
                      alt={teacher.name || 'Tutor'}
                      className="w-full h-full object-cover object-top"
                      onError={handleAvatarError(teacher.name)}
                    />
                  </div>
                  <div className="z-10 min-w-0 flex-1">
                    <h4 className="font-heading font-bold text-lg text-white flex items-center gap-1.5 truncate">
                      <span className="truncate">{teacher.name || 'Elite Tutor'}</span>
                      {trust.verified && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                    </h4>
                    {teacher.reviews && teacher.reviews.length > 0 ? (
                      <div className="flex items-center text-brand-clay mt-1">
                        <Star className="w-3.5 h-3.5 fill-current shrink-0" />
                        {teacher.rating != null && (
                          <span className="font-heading font-bold text-xs ml-1 text-white">{Number(teacher.rating).toFixed(1)}</span>
                        )}
                        <span className="text-xs text-brand-cream/60 ml-1">({teacher.reviews.length} {teacher.reviews.length === 1 ? 'review' : 'reviews'})</span>
                      </div>
                    ) : (
                      <div className={`flex items-center mt-1 ${trust.verified ? 'text-emerald-300' : 'text-amber-300'}`}>
                        <span className="font-sans text-[11px] font-medium text-white/80">{trust.educatorLabel}</span>
                      </div>
                    )}
                    {teacher.subjects && teacher.subjects.length > 0 && (
                      <div className="text-[10px] text-brand-cream/60 truncate mt-1">
                        {teacher.subjects.slice(0, 2).join(' · ')}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search and Filters panel */}
      <div className="bg-white border border-brand-moss/10 rounded-3xl p-6 mb-12 shadow-sm space-y-6">
        <div className="flex flex-col md:flex-row gap-4 justify-between items-center">
          {/* Search bar */}
          <div className="relative w-full md:max-w-md">
            <Search className="w-4.5 h-4.5 text-brand-moss/40 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by name, expertise, bio..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-12 pr-4 py-3 rounded-full border border-brand-moss/10 bg-brand-cream/10 focus:outline-none focus:border-brand-moss focus:ring-1 focus:ring-brand-moss text-sm"
            />
          </div>

          <div className="text-xs text-brand-charcoal/60 font-mono font-bold">
            SHOWING {filteredTeachers.length} EDUCATORS
          </div>
        </div>

        {/* Filter categories */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-brand-moss/5">
          {/* Subject Filter */}
          <div>
            <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">Subjects</span>
            <ScrollSliderRow rowClassName="flex overflow-x-auto md:flex-wrap whitespace-nowrap pb-2 md:pb-0 gap-2 scrollbar-none">
              {[
                'All', 
                'Mathematics', 
                'Physics', 
                'Chemistry', 
                'English', 
                'Literature', 
                'French', 
                'Spanish', 
                'Coding & Programming', 
                'Robotics', 
                'Data Science',
                'Yoruba Language',
                'Igbo Language',
                'Hausa Language',
                'Efik Language',
                'Ibibio Language',
                'Christian Religious Studies',
                'Nigerian Culture & Heritage',
                'French Language',
                'Spanish Language',
                'German Language',
                'Chinese (Mandarin)',
                'Arabic',
                'Piano & Keyboard',
                'Guitar',
                'Violin',
                'Singing & Voice Training',
                'Music Theory',
                'Drums & Percussion',
                'Python Programming',
                'Web Development',
                'Data Analysis',
                'Public Speaking & Communication',
                'Financial Literacy',
                'Entrepreneurship',
                'Photography',
                'IELTS Preparation',
                'SAT Preparation',
                'Accounting (ACCA/ICAN)',
                'TOEFL Preparation',
                'GMAT Preparation',
                'GRE Preparation',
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
                'Tech Sales',
                'Others'
              ].map(subj => (
                <button
                  key={subj}
                  onClick={() => setSubjectFilter(subj)}
                  className={`py-1.5 px-4 rounded-full border font-sans text-xs font-semibold shrink-0 transition-all duration-300 ${
                    subjectFilter === subj
                      ? 'bg-brand-moss border-brand-moss text-white shadow-sm'
                      : 'bg-brand-cream/20 border-brand-moss/10 hover:border-brand-moss/30 text-brand-moss/80'
                  }`}
                >
                  {subj}
                </button>
              ))}
            </ScrollSliderRow>
          </div>

          {/* Curriculum Filter */}
          <div>
            <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">Curriculum Standard</span>
            <ScrollSliderRow rowClassName="flex overflow-x-auto md:flex-wrap whitespace-nowrap pb-2 md:pb-0 gap-2 scrollbar-none">
              {[
                'All', 
                'Nursery (Ages 2-5)', 
                'Primary (Ages 6-11)', 
                'Middle School (Ages 12-14)', 
                'High School (Ages 15-18)', 
                'University Prep', 
                'WAEC', 
                'JAMB', 
                'IGCSE', 
                'Cambridge', 
                'IB Diploma', 
                'SAT',
                'Professional Certs',
                'Vocational & Technical',
                'Others (Professional)'
              ].map(curr => (
                <button
                  key={curr}
                  onClick={() => setCurriculumFilter(curr)}
                  className={`py-1.5 px-4 rounded-full border font-sans text-xs font-semibold shrink-0 transition-all duration-300 ${
                    curriculumFilter === curr
                      ? 'bg-brand-moss border-brand-moss text-white shadow-sm'
                      : 'bg-brand-cream/20 border-brand-moss/10 hover:border-brand-moss/30 text-brand-moss/80'
                  }`}
                >
                  {curr}
                </button>
              ))}
            </ScrollSliderRow>
          </div>
        </div>
      </div>

      {/* Grid listing */}
      {filteredTeachers.length === 0 ? (
        <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-12 text-center max-w-xl mx-auto space-y-4 my-8 shadow-sm">
          <div className="w-16 h-16 bg-brand-cream/50 rounded-full flex items-center justify-center mx-auto border border-brand-moss/5">
            <Search className="w-8 h-8 text-brand-clay animate-pulse" />
          </div>
          {loadFailed ? (
            <>
              <h3 className="font-heading font-bold text-xl text-brand-moss">Couldn't Load Tutors</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 leading-relaxed">
                We couldn't reach the tutor directory just now. Check your connection and try again — we never fill this space with placeholder tutors.
              </p>
              <button
                type="button"
                onClick={loadLeaderboard}
                className="py-2.5 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
              >
                Retry
              </button>
            </>
          ) : (
            <>
              <h3 className="font-heading font-bold text-xl text-brand-moss">No Vetted Tutors Available</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 leading-relaxed">
                We are preparing for our launch. All instructors are currently undergoing vetting and credentials verification. Please check back shortly or register on the waitlist below!
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {[...filteredTeachers].sort((a, b) => {
          const aHasElite = (a.badges || []).includes('badge-ai-cert');
          const bHasElite = (b.badges || []).includes('badge-ai-cert');
          if (aHasElite && !bHasElite) return -1;
          if (!aHasElite && bHasElite) return 1;
          return 0;
        }).map(teacher => {
          const rateValue = Number(teacher.rate) || 400000;
          const convertedRate = convertMinor(rateValue, selectedCurrency);
          const formattedRate = formatCurrency(convertedRate, selectedCurrency);
          const standardRateVal = Number(teacher.rate) || 400000;
          const convertedStandardRate = convertMinor(standardRateVal, selectedCurrency);
          const formattedStandardRate = formatCurrency(convertedStandardRate, selectedCurrency);
          const teacherId = teacher.username || teacher.uid || teacher.id;
          const trust = getTrustDisplay(teacher);
          const cover = getTeacherCardCover(teacher);

          return (
            <div 
              key={teacher.id || teacher.uid} 
              className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 flex flex-col justify-between custom-card-shadow hover-lift relative overflow-hidden"
            >
              <div>
                {/* Intro video simulated screen */}
                <div 
                  onClick={() => onTeacherSelect && onTeacherSelect(teacherId)}
                  className="relative h-44 bg-brand-charcoal rounded-2xl overflow-hidden mb-6 group cursor-pointer border border-brand-moss/10"
                >
                  {/* Cover: the teacher's OWN media only — intro video first
                      frame, else their real photo, else the branded gradient.
                      Never a shared stock photo. */}
                  {cover.kind === 'video' ? (
                    <video
                      src={cover.src}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover opacity-80 group-hover:scale-105 transition-transform duration-700"
                    />
                  ) : cover.kind === 'video-thumbnail' || cover.kind === 'photo' ? (
                    <img
                      src={cover.src}
                      alt={teacher.name}
                      className="w-full h-full object-cover opacity-80 group-hover:scale-105 transition-transform duration-700"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-brand-moss via-brand-moss/85 to-brand-clay/70" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-brand-charcoal via-transparent to-transparent opacity-60" />

                  {/* Labelled Play Button Overlay — only for a real intro video */}
                  {hasPlayableIntroVideo(teacher) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onWatchVideo) onWatchVideo(teacher);
                      }}
                      className="absolute inset-0 m-auto w-fit h-fit rounded-full bg-white/25 hover:bg-white/40 backdrop-blur-md border border-white/30 flex items-center gap-2 px-4 py-2.5 text-white scale-100 hover:scale-105 active:scale-95 transition-all duration-300 shadow-xl z-20 cursor-pointer"
                      title="View teacher's intro video"
                      aria-label="View teacher's intro video"
                    >
                      <Play className="w-4 h-4 fill-current translate-x-0.5 shrink-0" />
                      <span className="font-heading font-bold text-xs tracking-wide whitespace-nowrap">View teacher's intro video</span>
                    </button>
                  )}
                  
                  {/* Status Indicator */}
                  <div className="absolute top-4 left-4 flex items-center gap-1.5 bg-brand-charcoal/60 backdrop-blur-md px-2.5 py-1 rounded-full border border-white/10">
                    <span className={`w-1.5 h-1.5 rounded-full ${teacher.online ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'}`} />
                    <span className="font-mono text-[8px] tracking-wider text-white uppercase">
                      {teacher.online ? 'LIVE // ONLINE' : 'OFFLINE'}
                    </span>
                  </div>

                  {/* Vetting standard display */}
                  <div className="absolute bottom-4 left-4 right-4 flex justify-between items-end">
                    <div className="flex gap-1.5 flex-wrap">
                      {(teacher.badges || []).map(badge => {
                        if (badge === 'badge-top-rated') {
                          return (
                            <span key={badge} className="bg-[#FEF3C7] text-[#92400E] font-mono text-[8px] uppercase tracking-wider font-bold py-0.5 px-2 rounded-full border border-[#FDE68A] shadow-sm whitespace-nowrap">
                              ★ TOP RATED
                            </span>
                          );
                        }
                        if (badge === 'badge-ai-cert') {
                          return (
                            <span key={badge} className="bg-emerald-50 text-emerald-800 font-mono text-[8px] uppercase tracking-wider font-bold py-0.5 px-2 rounded-full border border-emerald-200 shadow-sm whitespace-nowrap">
                              ELITE CERTIFIED
                            </span>
                          );
                        }
                        if (badge === 'badge-verified' && trust.verified) {
                          return (
                            <span key={badge} className="bg-blue-50 text-blue-800 font-mono text-[8px] uppercase tracking-wider font-bold py-0.5 px-2 rounded-full border border-blue-200 shadow-sm flex items-center gap-1 whitespace-nowrap">
                              <ShieldCheck className="w-2.5 h-2.5" /> VERIFIED
                            </span>
                          );
                        }
                        // 'badge-bg-checked' renders NOTHING (5 Dec 2026):
                        // document review and background screening were
                        // retired by the redesign, so that pill would claim
                        // a check that does not exist.
                        return null;
                      })}
                    </div>
                  </div>
                </div>

                {/* Avatar and Info */}
                <div className="flex gap-4 items-start mb-4">
                  <div 
                    onClick={() => onTeacherSelect && onTeacherSelect(teacherId)}
                    className="w-14 h-14 rounded-full overflow-hidden border border-brand-moss/10 bg-brand-moss/5 cursor-pointer"
                  >
                    <img
                      src={getTeacherAvatar(teacher.avatar, teacher.name)}
                      alt={teacher.name || 'Tutor'}
                      className="w-full h-full object-cover object-top"
                      onError={handleAvatarError(teacher.name)}
                    />
                  </div>
                  <div>
                    <h3
                      onClick={() => onTeacherSelect && onTeacherSelect(teacherId)}
                      className="font-heading font-bold text-lg text-brand-moss flex items-center gap-1.5 cursor-pointer hover:underline"
                    >
                      {teacher.name || 'EduVistar Educator'}
                      {trust.verified && <CheckCircle2 className="w-4 h-4 text-emerald-600 fill-emerald-50" />}
                    </h3>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      {teacher.reviews && teacher.reviews.length > 0 ? (
                        <div className="flex items-center text-brand-clay">
                          <Star className="w-3.5 h-3.5 fill-current" />
                          {teacher.rating != null && (
                            <span className="font-heading font-bold text-xs ml-1 text-brand-moss">{Number(teacher.rating).toFixed(1)}</span>
                          )}
                          <span className="text-xs text-brand-charcoal/50 ml-1">({teacher.reviews.length} {teacher.reviews.length === 1 ? 'review' : 'reviews'})</span>
                        </div>
                      ) : (
                        <div className={`flex items-center ${trust.verified ? 'text-emerald-700' : 'text-amber-700'}`}>
                          <span className="text-xs font-sans font-medium text-brand-moss/80">{trust.educatorLabel}</span>
                        </div>
                      )}
                      {hasPlayableIntroVideo(teacher) && (
                        <span className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider font-bold text-brand-clay bg-brand-clay/10 px-2 py-0.5 rounded-full">
                          <Play className="w-2.5 h-2.5 fill-current" /> Video
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Location and Subject tags */}
                <div className="font-sans text-xs text-brand-charcoal/70 mb-4 space-y-1.5 border-b border-brand-moss/5 pb-4">
                  <div>📍 {teacher.location || 'Africa'} · <span className="font-medium text-brand-moss">Teaches Globally</span></div>
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {(teacher.subjects || []).map(s => (
                      <span key={s} className="bg-brand-moss/5 text-brand-moss font-medium text-[10px] px-2.5 py-0.5 rounded-full">
                        {s}
                      </span>
                    ))}
                    {(teacher.curricula || teacher.curriculums || []).map(c => (
                      <span key={c} className="bg-brand-clay/10 text-brand-clay font-medium text-[10px] px-2.5 py-0.5 rounded-full">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Bio text excerpt */}
                {teacher.bio && (
                  <p className="font-sans text-xs text-brand-charcoal/80 leading-relaxed mb-6 line-clamp-2">
                    "{teacher.bio}"
                  </p>
                )}
              </div>

              {/* Hourly Rate & CTA buttons */}
              <div>
                <div className="flex justify-between items-center mb-4 border-t border-brand-moss/5 pt-3">
                  <span className="text-brand-charcoal/60 font-mono text-[10px] uppercase tracking-wider font-bold">Standard Rate:</span>
                  <div className="flex items-baseline gap-0.5">
                    <span className="font-heading font-extrabold text-base text-brand-moss">{formattedStandardRate}</span>
                    <span className="font-mono text-[10px] text-brand-charcoal/50">/ hr</span>
                  </div>
                </div>

                <div className="mb-3"><TeacherGradeBadge teacher={teacher} /></div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onBookClick) onBookClick(teacher);
                    }}
                    className="btn-magnetic bg-brand-clay hover:bg-brand-clay/90 text-white font-bold py-2.5 px-4 rounded-full text-xs uppercase tracking-wider text-center cursor-pointer shadow-sm transition-all"
                  >
                    Book Lesson
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const tutorId = teacher.username || teacher.uid || teacher.id;
                      if (onTeacherSelect) {
                        onTeacherSelect(tutorId);
                      }
                    }}
                    className="btn-magnetic border border-brand-moss/20 text-brand-moss font-bold py-2.5 px-4 rounded-full text-xs uppercase tracking-wider text-center hover:bg-brand-moss/5 transition-colors cursor-pointer"
                  >
                    View Profile
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}
    </section>
  );
}
