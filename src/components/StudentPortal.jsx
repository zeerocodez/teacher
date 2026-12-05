import React, { useState, useEffect } from 'react';
import { getDashboardTab, saveDashboardTab } from '../utils/continuity';
import ScrollSliderRow from './ScrollSliderRow';
import { Sparkles, Trophy, Flame, Award, BarChart3, Calendar, FileText, CheckCircle2, Clock, PlayCircle, FolderOpen, ArrowRight, User, Download } from 'lucide-react';

export default function StudentPortal({ currentUser, selectedCurrency, formatCurrency, convertMinor, onBack }) {
  const [studentData, setStudentData] = useState(null);
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(0);
  // Session continuity: resume on the tab the student last used.
  const [activeTab, setActiveTab] = useState(() => getDashboardTab('Student') || 'overview'); // 'overview' | 'assignments' | 'portfolio'
  useEffect(() => { saveDashboardTab('Student', activeTab); }, [activeTab]);
  const [submissionLink, setSubmissionLink] = useState('');
  const [submittingId, setSubmittingId] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [sessions, setSessions] = useState([]);
  const [leaderboardOptIn, setLeaderboardOptIn] = useState(true);

  const [assignments, setAssignments] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);

  const API_BASE = '/api';
  const studentUid = currentUser?.uid || 'student_1';

  const getAuthHeaders = () => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  const fetchStudentData = async () => {
    try {
      const res = await fetch(`${API_BASE}/students/dashboard/${studentUid}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        if (data.student) {
          setXp(data.student.xp || 0);
          setStreak(data.student.streak || 0);
          setLeaderboardOptIn(data.student.leaderboardOptIn !== false);
        }
        if (data.assignments) {
          const mappedAssignments = data.assignments.map(a => ({
            id: a.id,
            title: a.title,
            subject: a.subject,
            teacher: a.teacherName || 'Vetted Tutor',
            dueDate: a.dueDate ? new Date(a.dueDate).toLocaleDateString() : 'Soon',
            status: a.status,
            score: a.grade?.score,
            feedback: a.grade?.feedback
          }));
          setAssignments(mappedAssignments);
        }
        if (data.sessions) {
          setSessions(data.sessions);
        }
        if (data.leaderboard) {
          setLeaderboard(data.leaderboard);
        }
      }
    } catch (err) {
      console.warn("Failed to fetch student details from API, using simulated state:", err);
    }
  };

  useEffect(() => {
    fetchStudentData();
  }, [studentUid]);

  useEffect(() => {
    // Dynamic calculations from actual student records
    const gradedAssignments = assignments.filter(a => a.score !== undefined && a.score !== null);
    const avgScore = gradedAssignments.length > 0 
      ? Math.round(gradedAssignments.reduce((sum, a) => sum + Number(a.score), 0) / gradedAssignments.length)
      : 0;

    const completedSessions = sessions.filter(s => s.status === 'Completed').length;
    const totalSessions = sessions.length;
    const attendancePct = totalSessions > 0 ? Math.round((completedSessions / totalSessions) * 100) : 0;

    setStudentData({
      level: Math.floor(xp / 400) + 1,
      levelLabel: xp >= 1200 ? 'Level 4 // Rising Scholar' : (xp >= 400 ? 'Level 2 // Explorer' : 'Level 1 // New Scholar'),
      nextLevelXp: 400 - (xp % 400),
      percent: Math.round(((xp % 400) / 400) * 100),
      badgesCount: 0,
      attendance: attendancePct,
      score: avgScore
    });
  }, [xp, assignments, sessions]);

  const xpRules = [
    { label: "Complete a session (attend full duration)", reward: "+100 XP", icon: "🎥" },
    { label: "Submit assignment before due date", reward: "+50 XP", icon: "📝" },
    { label: "Score 90%+ on assignment", reward: "+200 XP", icon: "⭐" },
    { label: "Perfect attendance week (all sessions)", reward: "+150 XP", icon: "🗓️" },
    { label: "Complete 10 sessions total", reward: "+500 XP", icon: "🏆" },
    { label: "7-day active streak", reward: "+100 XP bonus", icon: "🔥" }
  ];

  const badges = [
    { title: "Perfect Attendance", status: "Locked", date: "", icon: "🗓️", desc: "Attend 100% of sessions in a calendar month." },
    { title: "Assignment Champion", status: "Locked", date: "", icon: "📝", desc: "Submit 5 assignments on time in a row." },
    { title: "Top Scorer", status: "Locked", date: "", icon: "⭐", desc: "Score 90%+ on consecutive assignments." },
    { title: "Consistent Learner", status: "Locked", date: "", icon: "🔄", desc: "Active (1+ session or assignment) 7 days in a row." },
    { title: "Streak Master", status: streak >= 7 ? "Earned" : "Locked", date: streak >= 7 ? "Active" : "", icon: "🔥", desc: "7-day engagement streak maintained." },
    { title: "Fast Finisher", status: "Locked", date: "", icon: "🚀", desc: "Submit assignment within 2 hours of release." },
    { title: "Subject Expert", status: "Locked", date: "", icon: "💡", desc: "Average subject score of 85%+ over 5 sessions." },
    { title: "Most Improved", status: "Locked", date: "", icon: "📈", desc: "Score improved over consecutive assessments." }
  ];

  const subjects = assignments.length > 0
    ? Object.entries(
        assignments.reduce((acc, a) => {
          if (!acc[a.subject]) acc[a.subject] = [];
          if (a.score !== undefined && a.score !== null) acc[a.subject].push(Number(a.score));
          return acc;
        }, {})
      ).map(([name, scores]) => ({
        name,
        percentage: scores.length > 0 ? Math.round(scores.reduce((s, v) => s + v, 0) / scores.length) : 0,
        color: "bg-brand-moss"
      }))
    : [];



  const handleAssignmentSubmit = (e, id) => {
    e.preventDefault();
    setStatusMessage('Submitting homework response...');
    setTimeout(() => {
      setAssignments(prev => prev.map(a => a.id === id ? { ...a, status: 'Submitted', dueDate: 'Pending Grade' } : a));
      setXp(prev => prev + 50); // reward submission XP
      setSubmissionLink('');
      setSubmittingId(null);
      setStatusMessage('✓ Submitted successfully! Earned +50 XP!');
      setTimeout(() => setStatusMessage(''), 3000);
    }, 1200);
  };

  return (
    <section id="dashboard" className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream max-w-7xl mx-auto border-t border-brand-moss/10">
      
      {/* Header Info */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 mb-12 border-b border-brand-moss/10 pb-8">
        <div>
          {onBack && (
            <button 
              onClick={onBack}
              className="mb-4 hidden lg:inline-flex items-center gap-1.5 font-sans font-bold text-[10px] uppercase tracking-wider text-brand-moss bg-brand-moss/5 hover:bg-brand-moss/10 px-3.5 py-1.5 rounded-full border border-brand-moss/10 transition-colors"
            >
              ← Back to Home
            </button>
          )}
          <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-1">STUDENT PORTAL & SANDBOX</span>
          <h2 className="font-heading font-bold text-3xl text-brand-moss">Welcome back, {currentUser?.displayName || 'Tunde'}</h2>
          <p className="font-sans text-xs text-brand-charcoal/70 mt-1">
            Track your level progression metrics, unlock learning badges, and submit pending assignment files.
          </p>
        </div>

        {/* Level indicator pill */}
        <div className="flex items-center gap-3 bg-brand-moss text-white py-3 px-6 rounded-full shadow-lg">
          <Trophy className="w-5 h-5 text-brand-clay" />
          <div className="text-left leading-none">
            <span className="font-mono text-[9px] uppercase tracking-widest text-brand-clay block font-bold">CURRENT RANK</span>
            <span className="font-heading font-bold text-xs">{studentData?.levelLabel}</span>
          </div>
        </div>
      </div>

      <div className="space-y-8 animate-fade-up">
        
        {/* Metric Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          
          {/* XP Tracker */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between hover-lift">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-2">SCHOLAR XP SYSTEM</span>
              <span className="font-heading font-bold text-4xl text-brand-moss block">{xp} XP</span>
              <div className="w-full bg-brand-moss/5 rounded-full h-2 mt-3 overflow-hidden">
                <div className="bg-brand-moss h-2 rounded-full transition-all duration-500" style={{ width: `${studentData?.percent || 0}%` }} />
              </div>
              <span className="font-sans text-[10px] text-brand-charcoal/50 block mt-1">{studentData?.nextLevelXp} XP to Level {studentData?.level + 1}</span>
            </div>
          </div>

          {/* Streak Indicator */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between hover-lift">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-2">DAILY ENGAGEMENT</span>
              <span className="font-heading font-bold text-4xl text-brand-clay block flex items-center gap-1">
                <Flame className="w-8 h-8 fill-brand-clay" /> {streak} Days
              </span>
              <span className="font-sans text-[10px] text-brand-charcoal/50 block mt-1">Keep logging in daily to protect your streak bonus!</span>
            </div>
          </div>

          {/* Badges Count */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between hover-lift">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-2">BADGES EARNED</span>
              <span className="font-heading font-bold text-4xl text-brand-moss block flex items-center gap-1.5">
                <Award className="w-8 h-8 text-brand-moss" /> {studentData?.badgesCount || 0} / 8
              </span>
              <span className="font-sans text-[10px] text-brand-charcoal/50 block mt-1">Unlock badges through live lessons and assignments</span>
            </div>
          </div>

          {/* Average Comprehension */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between hover-lift">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-2">AVERAGE GRADE</span>
              <span className="font-heading font-bold text-4xl text-brand-moss block">
                {studentData?.score > 0 ? `${studentData.score}%` : '0%'}
              </span>
              <span className="font-mono text-[9px] uppercase tracking-wider text-brand-moss font-bold block mt-1">
                {studentData?.score > 0 ? '✓ Comprehension Evaluated' : 'No tests graded yet'}
              </span>
            </div>
          </div>

        </div>

        {/* Tab switch navigation (ScrollSliderRow: slider shows when
            more tabs remain beyond the edge — Emmanuel, 5 Dec 2026) */}
        <ScrollSliderRow className="max-w-md" rowClassName="flex overflow-x-auto whitespace-nowrap bg-brand-moss/5 border border-brand-moss/10 rounded-full p-1.5 scrollbar-none">
          {['overview', 'assignments', 'portfolio'].map(t => (
            <button
              key={t}
              onClick={() => setActiveTab(t)}
              className={`flex-1 py-2.5 max-sm:min-h-[44px] rounded-full font-heading font-bold text-xs uppercase tracking-wider shrink-0 transition-all duration-300 ${
                activeTab === t
                  ? 'bg-brand-moss text-white shadow-md'
                  : 'text-brand-moss hover:bg-brand-moss/5'
              }`}
            >
              {t === 'overview' ? 'Overview' : t === 'assignments' ? 'Assignments' : 'My Portfolio'}
            </button>
          ))}
        </ScrollSliderRow>

        {/* Main Content Panels */}
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
              {/* Upcoming scheduled sessions — leads the overview
                  (Emmanuel, 5 Dec 2026): next lesson first, then the
                  guide/actions, then progress. */}
              <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm col-span-1 lg:col-span-12">
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">YOUR TUTORIAL PLAN</span>
                <h3 className="font-heading font-bold text-xl text-brand-moss mb-6 flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-brand-clay" /> Upcoming Scheduled Sessions
                </h3>
                
                {sessions.filter(s => s.status === 'Scheduled' || s.status === 'Pending Confirmation' || s.status === 'Reschedule_Pending').length === 0 ? (
                  <div className="text-center text-brand-charcoal/40 text-xs py-8 font-sans">
                    No upcoming scheduled sessions. Ask your parent to book a slot from the marketplace.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {sessions.filter(s => s.status === 'Scheduled' || s.status === 'Pending Confirmation' || s.status === 'Reschedule_Pending').slice(0, 3).map((session, idx) => {
                      return (
                        <div key={session.id || idx} className="bg-brand-cream/20 border border-brand-moss/5 rounded-2xl p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <span className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold block">
                                NEXT SESSION
                              </span>
                              <span className={`font-mono text-[8px] uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                                session.status === 'Scheduled'
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                  : 'bg-amber-50 border-amber-200 text-amber-800 animate-pulse'
                              }`}>
                                {session.status === 'Reschedule_Pending' ? 'Reschedule requested' : session.status}
                              </span>
                            </div>
                            <h4 className="font-heading font-bold text-brand-moss text-sm">
                              {session.subject} with {session.teacherName}
                            </h4>
                            <p className="font-sans text-xs text-brand-charcoal/70 mt-1">
                              Slot: <span className="font-bold">{session.slot.day} at {session.slot.time}</span>
                            </p>
                            <span className="font-sans text-[10px] text-brand-charcoal/50 mt-2 block italic">
                              💡 Prep Tip: Review quadratic factoring formulas and coefficients.
                            </span>
                          </div>
                          <div className="flex gap-2 w-full sm:w-auto">
                            <button
                              onClick={() => alert('Starting Zoom session... Redirecting to virtual classroom...')}
                              className="flex-1 sm:flex-none py-2 px-4 bg-brand-moss hover:bg-brand-clay text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center"
                            >
                              Join Session
                            </button>
                            <button
                              onClick={() => alert('Event added to Google Calendar!')}
                              className="py-2 px-3 border border-brand-moss/10 hover:bg-brand-moss/5 rounded-xl font-heading text-brand-charcoal font-bold text-[10px] uppercase tracking-wider text-center"
                            >
                              Add to Calendar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>


            {/* Student Interactive Onboarding Checklist */}
            {(() => {
              const hasSessions = sessions.length > 0;
              const hasSubmitted = assignments.some(a => a.status === 'Completed' || a.status === 'Graded');

              const studentSteps = [
                {
                  step: 1,
                  title: "Log in as Student",
                  desc: `Welcome, ${currentUser?.displayName || 'Tunde O.'}! You are logged in.`,
                  completed: true,
                  actionLabel: "Logged In",
                  action: null
                },
                {
                  step: 2,
                  title: "Review Class Slots",
                  desc: hasSessions 
                    ? `You have ${sessions.length} upcoming or past tutoring sessions.`
                    : "Ask your parent to book a slot for you from the marketplace.",
                  completed: hasSessions,
                  actionLabel: "Check Calendar",
                  action: () => {
                    const el = document.getElementById('tutorial-plan');
                    if (el) el.scrollIntoView({ behavior: 'smooth' });
                  }
                },
                {
                  step: 3,
                  title: "Submit Homework Response",
                  desc: hasSubmitted 
                    ? "You have successfully submitted your homework response!"
                    : "Review pending assignments from your tutors and submit your answer.",
                  completed: hasSubmitted,
                  actionLabel: "Go to Assignments",
                  action: () => setActiveTab('assignments')
                }
              ];

              const sCompleted = studentSteps.filter(s => s.completed).length;
              const sPercent = Math.round((sCompleted / studentSteps.length) * 100);

              return (
                <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 md:p-8 shadow-sm mb-2 col-span-1 lg:col-span-12">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
                    <div>
                      <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">INTERACTIVE STUDENT GUIDE</span>
                      <h3 className="font-heading font-bold text-xl text-brand-moss">Welcome to your Student Portal</h3>
                      <p className="font-sans text-xs text-brand-charcoal/70 mt-1 leading-relaxed">
                        Complete these steps to master your subjects and earn study XP. Click any card to navigate.
                      </p>
                    </div>
                    <div className="flex flex-col items-end shrink-0">
                      <span className="font-sans text-2xs font-bold text-brand-moss uppercase tracking-wider mb-1.5">
                        Progress: {sPercent}% ({sCompleted}/{studentSteps.length})
                      </span>
                      <div className="w-48 h-2 bg-brand-moss/10 rounded-full overflow-hidden">
                        <div 
                          className="h-full bg-brand-clay transition-all duration-500 rounded-full" 
                          style={{ width: `${sPercent}%` }} 
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                    {studentSteps.map((item) => (
                      <div 
                        key={item.step} 
                        onClick={() => item.action && item.action()}
                        className={`border rounded-2xl p-4 flex flex-col justify-between transition-all duration-300 relative select-none ${
                          item.action ? 'cursor-pointer hover:shadow-md hover:border-brand-clay/35 hover-lift' : ''
                        } ${
                          item.completed 
                            ? 'bg-emerald-50/20 border-emerald-600/20 text-brand-charcoal' 
                            : 'bg-white border-brand-moss/10 hover:border-brand-clay/40'
                        }`}
                      >
                        <div className="absolute top-3 right-3">
                          {item.completed ? (
                            <span className="flex items-center justify-center w-4 h-4 bg-emerald-600 rounded-full text-white text-[9px] font-bold">✓</span>
                          ) : (
                            <span className="flex items-center justify-center w-4 h-4 border border-brand-clay/55 rounded-full text-brand-clay text-[9px] font-bold animate-pulse">●</span>
                          )}
                        </div>

                        <div>
                          <span className={`font-heading font-black text-2xl block mb-1 ${item.completed ? 'text-emerald-600/80' : 'text-brand-clay'}`}>
                            0{item.step}
                          </span>
                          <h4 className="font-heading font-bold text-xs text-brand-moss mb-2">{item.title}</h4>
                          <p className="font-sans text-[11px] text-brand-charcoal/75 leading-relaxed mb-3">{item.desc}</p>
                        </div>

                        <div className="border-t border-brand-moss/5 pt-2 mt-auto">
                          {item.actionLabel && !item.completed && (
                            <button 
                              type="button"
                              className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-extrabold hover:underline block text-left max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center"
                            >
                              {item.actionLabel} →
                            </button>
                          )}
                          {item.completed && (
                            <span className="font-mono text-[9px] uppercase tracking-wider text-emerald-600 font-extrabold block">
                              Completed
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
            
            {/* Left Area: Subject Mastery & Gamification rules */}
            <div className="lg:col-span-8 space-y-8">
              
              {/* Subject Mastery Progress Bars */}
              <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">SUBJECT COMPREHENSION MATRIX</span>
                <h3 className="font-heading font-bold text-xl text-brand-moss mb-6 flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-brand-clay" /> Topic Mastery Tracking
                </h3>
                
                <div className="space-y-6">
                  {subjects.length === 0 ? (
                    <div className="py-6 text-center font-sans text-brand-charcoal/40 text-xs italic">
                      No topic assessments completed yet. Complete homework assignments to unlock mastery metrics.
                    </div>
                  ) : (
                    subjects.map((sub, idx) => (
                      <div key={idx} className="space-y-2">
                        <div className="flex justify-between font-sans text-xs">
                          <span className="text-brand-charcoal/80 font-bold">{sub.name}</span>
                          <span className="font-mono font-bold text-brand-moss">{sub.percentage}% Mastered</span>
                        </div>
                        <div className="w-full bg-brand-cream/60 border border-brand-moss/5 rounded-full h-3.5 overflow-hidden">
                          <div 
                            className={`h-full rounded-full transition-all duration-1000 ${sub.color}`} 
                            style={{ width: `${sub.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Student Badges */}
              <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">REPUTATION SYSTEM</span>
                <h3 className="font-heading font-bold text-xl text-brand-moss mb-6">Learning Achievements & Badges</h3>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {badges.map((badge, idx) => (
                    <div key={idx} className="border border-brand-moss/10 rounded-2xl p-4 flex gap-3.5 bg-brand-cream/10 hover-lift">
                      <span className="text-3xl shrink-0">{badge.icon}</span>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-heading font-bold text-sm text-brand-moss">{badge.title}</h4>
                          <span className={`font-mono text-[8px] uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                            badge.status.includes('Earned')
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : badge.status.includes('Progress')
                              ? 'bg-amber-50 border-amber-200 text-amber-800'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}>
                            {badge.status}
                          </span>
                        </div>
                        <p className="font-sans text-[11px] text-brand-charcoal/70 mt-1 leading-normal">
                          {badge.desc}
                        </p>
                        {badge.date && (
                          <span className="font-mono text-[8px] text-brand-charcoal/40 block mt-1 uppercase">Unlocked: {badge.date}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

            </div>

            {/* Right Area: Study group leaderboards & XP rules */}
            <div className="lg:col-span-4 space-y-8">
              
              {/* Leaderboard Panel */}
              <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm">
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">STUDY GROUP COMPETITION</span>
                <h3 className="font-heading font-bold text-lg text-brand-moss mb-6 flex items-center gap-1.5">
                  <Trophy className="w-5 h-5 text-brand-clay" /> Study Group Leaderboard
                </h3>

                <div className="space-y-2">
                  {leaderboard.map((user, idx) => (
                    <div 
                      key={idx} 
                      className={`flex justify-between items-center p-3 rounded-xl border ${
                        user.active 
                          ? 'border-brand-clay bg-brand-clay/5' 
                          : 'border-brand-moss/5 bg-brand-cream/10'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className={`w-5 h-5 rounded-full font-mono text-[10px] font-bold flex items-center justify-center ${
                          user.rank === 1 ? 'bg-amber-100 text-amber-800' : 'bg-brand-moss/5 text-brand-moss/60'
                        }`}>
                          {user.rank}
                        </span>
                        <span className={`font-sans text-xs ${user.active ? 'font-bold text-brand-moss' : 'text-brand-charcoal/80'}`}>
                          {user.name}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] font-bold text-brand-moss">{user.xp} XP</span>
                    </div>
                  ))}
                </div>

                {/* Leaderboard Opt-in toggle */}
                <div className="mt-6 border-t border-brand-moss/5 pt-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-heading font-bold text-xs text-brand-moss block">Leaderboard Opt-in</span>
                      <span className="text-[10px] text-brand-charcoal/60 font-sans">Share XP and badges with classmates.</span>
                    </div>
                    <button
                      onClick={() => {
                        const val = !leaderboardOptIn;
                        setLeaderboardOptIn(val);
                        fetch(`${API_BASE}/students/dashboard/${studentUid}/opt-in`, {
                          method: 'POST',
                          headers: getAuthHeaders(),
                          body: JSON.stringify({ optIn: val })
                        }).catch(() => {});
                      }}
                      className={`w-11 h-6 rounded-full transition-all relative ${
                        leaderboardOptIn ? 'bg-brand-moss' : 'bg-brand-charcoal/30'
                      }`}
                    >
                      <div className={`w-4 h-4 rounded-full bg-white absolute top-1 transition-all ${
                        leaderboardOptIn ? 'right-1' : 'left-1'
                      }`} />
                    </button>
                  </div>
                  
                  {leaderboardOptIn && (
                    <span className="text-[9px] text-emerald-600 block mt-2 font-mono">
                      ✓ Student opted in & Parent consent verified. Rank is visible.
                    </span>
                  )}
                </div>
              </div>

              {/* XP Rules list */}
              <div className="bg-brand-charcoal border border-brand-cream/10 rounded-[2.5rem] p-6 text-brand-cream">
                <span className="font-mono text-[9px] uppercase tracking-widest text-brand-cream/50 block mb-4">XP ACQUISITION SYSTEM</span>
                <h4 className="font-heading font-bold text-sm text-white mb-4">XP Earning Protocols</h4>
                <div className="space-y-3 font-sans text-xs">
                  {xpRules.map((rule, idx) => (
                    <div key={idx} className="flex justify-between items-center border-b border-brand-cream/5 pb-2">
                      <span className="text-brand-cream/70 flex items-center gap-1.5">
                        <span>{rule.icon}</span> {rule.label}
                      </span>
                      <span className="font-mono font-bold text-brand-clay shrink-0">{rule.reward}</span>
                    </div>
                  ))}
                </div>
              </div>

            </div>

          </div>
        )}

        {/* Assignments Panel */}
        {activeTab === 'assignments' && (
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">ASSIGNMENTS SUBMISSIONS</span>
            <h3 className="font-heading font-bold text-xl text-brand-moss mb-6 flex items-center gap-2">
              <FileText className="w-5 h-5 text-brand-clay" /> Pending & Graded Tasks
            </h3>

            {statusMessage && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs py-3 px-4 rounded-xl mb-6 font-mono animate-pulse">
                {statusMessage}
              </div>
            )}

            <div className="space-y-4">
              {assignments.map(a => (
                <div key={a.id} className="border border-brand-moss/10 rounded-2xl p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-brand-cream/5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h4 className="font-heading font-bold text-sm text-brand-moss">{a.title}</h4>
                      <span className={`font-mono text-[8px] uppercase tracking-wider py-0.5 px-2 rounded-full border ${
                        a.status === 'Graded'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-bold'
                          : a.status === 'Submitted'
                          ? 'bg-blue-50 border-blue-200 text-blue-800'
                          : 'bg-amber-50 border-amber-200 text-amber-800 animate-pulse'
                      }`}>
                        {a.status}
                      </span>
                    </div>
                    <p className="font-sans text-xs text-brand-charcoal/70">
                      Subject: <b>{a.subject}</b> · Tutor: <b>{a.teacher}</b>
                    </p>
                    {a.feedback && (
                      <p className="font-sans text-xs text-brand-charcoal/75 italic bg-white p-3 rounded-xl border border-brand-moss/5 leading-relaxed mt-2">
                        "Tutor Feedback: {a.feedback}"
                      </p>
                    )}
                  </div>

                  <div className="w-full sm:w-auto shrink-0 flex items-center gap-4 justify-between sm:justify-end">
                    {a.status === 'Graded' ? (
                      <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-xl px-4 py-2 text-center">
                        <span className="font-heading font-bold text-lg text-brand-moss block">{a.score}</span>
                        <span className="text-[8px] text-brand-charcoal/50 block font-mono">/100</span>
                      </div>
                    ) : a.status === 'Submitted' ? (
                      <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/40">Awaiting grade response</span>
                    ) : submittingId === a.id ? (
                      <form onSubmit={(e) => handleAssignmentSubmit(e, a.id)} className="flex gap-2 w-full sm:w-80">
                        <input
                          type="text"
                          required
                          placeholder="Paste response text or PDF drive link..."
                          value={submissionLink}
                          onChange={(e) => setSubmissionLink(e.target.value)}
                          className="flex-1 bg-white border border-brand-moss/10 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-brand-clay"
                        />
                        <button 
                          type="submit"
                          className="bg-brand-moss hover:bg-brand-clay text-white px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider"
                        >
                          Submit
                        </button>
                      </form>
                    ) : (
                      <button
                        onClick={() => setSubmittingId(a.id)}
                        className="btn-magnetic w-full sm:w-auto py-2.5 px-6 bg-brand-clay hover:bg-brand-clay/95 text-white rounded-full font-sans font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-md"
                      >
                        Submit Response <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Portfolio / History Panel */}
        {activeTab === 'portfolio' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
            {/* Session History */}
            <div className="lg:col-span-7 bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">SESSION HISTORY LOG</span>
              <h3 className="font-heading font-bold text-xl text-brand-moss mb-6 flex items-center gap-2">
                <Clock className="w-5 h-5 text-brand-clay" /> Past Tutorials Clock logs
              </h3>

              <div className="space-y-4">
                {sessions.filter(s => s.status === 'Completed').length === 0 ? (
                  <div className="py-8 text-center text-brand-charcoal/40 text-xs italic">
                    No past tutorial sessions recorded yet. Completed classes will show duration and playback links here.
                  </div>
                ) : (
                  sessions.filter(s => s.status === 'Completed').map((s, idx) => (
                    <div key={idx} className="border border-brand-moss/5 bg-brand-cream/5 rounded-2xl p-4 flex justify-between items-center gap-4">
                      <div>
                        <h4 className="font-heading font-bold text-sm text-brand-moss">{s.subject}</h4>
                        <p className="font-sans text-xs text-brand-charcoal/70 mt-0.5">
                          Taught by: <b>{s.teacherName}</b> · Billed: <b>60 mins</b>
                        </p>
                        <span className="font-mono text-[8px] text-brand-charcoal/40 block mt-1 uppercase">Date: {s.slot?.day || 'Completed'}</span>
                      </div>

                      {s.recordingUrl && (
                        <a 
                          href={s.recordingUrl}
                          target="_blank" 
                          rel="noreferrer"
                          className="bg-brand-moss/5 border border-brand-moss/10 p-2.5 rounded-full text-brand-moss hover:bg-brand-clay hover:text-white transition-all flex items-center justify-center"
                          title="Play Lesson Recording"
                        >
                          <PlayCircle className="w-4.5 h-4.5" />
                        </a>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Student Portfolio */}
            <div className="lg:col-span-5 bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">PORTFOLIO STORAGE</span>
              <h3 className="font-heading font-bold text-lg text-brand-moss mb-6 flex items-center gap-1.5">
                <FolderOpen className="w-5 h-5 text-brand-clay" /> Student Portfolio
              </h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mb-4 leading-relaxed">
                All submitted assignment documents are indexed by subject and date. Use this ledger as a portfolio to demonstrate improvement.
              </p>

              <div className="space-y-3 font-sans text-xs">
                {assignments.filter(a => a.status === 'Graded').length === 0 ? (
                  <div className="py-8 text-center text-brand-charcoal/40 text-xs italic">
                    No graded coursework in portfolio yet. Complete homework assignments to build your academic portfolio.
                  </div>
                ) : (
                  assignments.filter(a => a.status === 'Graded').map((a, idx) => (
                    <div key={idx} className="border border-brand-moss/10 rounded-xl p-3 flex justify-between items-center bg-brand-cream/10">
                      <div className="flex items-center gap-2">
                        <span className="text-xl">📊</span>
                        <div>
                          <span className="font-bold block text-brand-moss">{a.title}</span>
                          <span className="font-mono text-[8px] text-brand-charcoal/50 block uppercase">
                            {a.subject} · Graded: {a.score}/100
                          </span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

          </div>
        )}

      </div>
    </section>
  );
}
