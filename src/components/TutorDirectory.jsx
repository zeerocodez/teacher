import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  Search, 
  Filter, 
  Star, 
  ShieldCheck,    
  Calendar, 
  X, 
  RotateCcw,
  Play,
  LayoutGrid,
  List,
  Sparkles
} from 'lucide-react';
import { getTeacherAvatar, handleAvatarError, isRealTeacherAvatar, getInitials } from '../utils/avatar';
import ScrollSliderRow from './ScrollSliderRow';
import { getDirectoryFilters, saveDirectoryFilters } from '../utils/continuity';
import { getTeacherGrade } from '../utils/teacherGrade';
import { hasPlayableIntroVideo } from '../utils/teacherGrade';
import { getTutorExperience } from '../utils/tutorExperience';
import { getTeacherQualificationLine } from '../utils/teacherQualification';
import { SUBJECT_GROUPS, ALL_SUBJECTS } from '../utils/subjectCatalogue';
import { CURRICULA } from '../utils/curricula';
import { GRADE_LEVEL_OPTIONS, matchesGradeLevel } from '../utils/homeLevels';
import {
  AFRICAN_COUNTRY_OPTIONS, WORLD_COUNTRY_OPTIONS, EXAM_OPTION_GROUPS,
  LANGUAGE_OPTIONS, matchesCountryFilter, matchesExamFilter,
  matchesCurriculumFilter, matchesLanguageOption, matchesSpecialNeedsFilter,
} from '../utils/directoryTaxonomy';
import { AVAILABILITY_FACETS, matchesAvailability } from '../utils/availability';
import { requestLevelForStage } from '../utils/goals';
import { GroupClassesSection } from './GroupLessons';
import { teacherRateUsdMinor, effectiveRateUsdMinor, formatUsdMinor, usdMinorToNgnMinor } from '../utils/dualPricing';
import { useFxRates } from '../utils/useFxRates';

export default function TutorDirectory({
  teachers: initialTeachers = [],
  selectedCurrency = 'NGN',
  onBookClick,
  onBookGroupClass,
  formatCurrency,
  convertMinor,
  onTeacherSelect,
  onWatchVideo,
  onRequestTutor,
  isNested = false,
  // Goal-first entry (Phase 6): a homepage goal card hands the
  // directory a one-shot seed — { subject } or { stage }, an optional
  // requestLevel for the empty state's request-a-tutor routing, and a
  // fresh `at` identity per click so each click applies exactly once.
  // (8 Dec 2026: the homepage browse grids — Emmanuel's concept
  // subjects/skills/exam cards — seed through the same machinery,
  // adding { examBody } for the exam-prep cards.)
  directorySeed = null,
  // Server-paginated mode (the standalone directory view): pages of SLIM
  // records are fetched from GET /api/teachers?page=… with the filters
  // applied server-side, instead of loading every teacher at once. The
  // default legacy mode (homepage embed history, parent dashboard) keeps
  // the original load-everything behaviour untouched.
  serverPaginated = false,
  // Dual pricing (4 Dec 2026): an international viewer sees teachers'
  // USD rates as the headline price (where set) and filters price in
  // USD. Classification is computed by the app shell from the account
  // country / display currency — the same rule the server prices
  // bookings by.
  viewerInternational = false,
  onCurrencyChange,
}) {
  const [teachers, setTeachers] = useState(() => (Array.isArray(initialTeachers) && initialTeachers.length > 0) ? initialTeachers : []);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState('');

  // Keep teachers synced whenever initialTeachers prop arrives
  useEffect(() => {
    if (serverPaginated) return;
    if (Array.isArray(initialTeachers) && initialTeachers.length > 0) {
      setTeachers(initialTeachers);
    }
  }, [initialTeachers, serverPaginated]);

  // Session continuity: the directory re-opens with the search and
  // filters the user last used (utils/continuity.js validates and
  // sanitizes the saved set). Page is deliberately NOT restored —
  // this component's own filter-change logic restarts pagination.
  const [savedFilters] = useState(() => getDirectoryFilters());

  // Search & Filter States
  const [searchQuery, setSearchQuery] = useState(() => savedFilters?.searchQuery ?? '');
  const [selectedMode, setSelectedMode] = useState(() => savedFilters?.selectedMode ?? 'all'); // 'all' | 'home' | 'online'
  const [selectedCity, setSelectedCity] = useState(() => savedFilters?.selectedCity ?? 'All'); // 'All' | 'Lagos_Island' | 'Lagos_Mainland' | 'Abuja' | 'PortHarcourt' | 'Online'
  const [selectedLanguage, setSelectedLanguage] = useState(() => savedFilters?.selectedLanguage ?? 'All'); // 'All' | a language the listed teachers declare
  const [selectedCountry, setSelectedCountry] = useState(() => savedFilters?.selectedCountry ?? 'All');
  const [selectedCurriculum, setSelectedCurriculum] = useState(() => savedFilters?.selectedCurriculum ?? 'All');
  const [selectedClass, setSelectedClass] = useState(() => savedFilters?.selectedClass ?? 'All');
  const [specialNeedsOnly, setSpecialNeedsOnly] = useState(() => savedFilters?.specialNeedsOnly ?? false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [selectedStage, setSelectedStage] = useState(() => savedFilters?.selectedStage ?? 'All'); // 'All' | 'Primary' | 'WAEC_JAMB' | 'Phonics' | 'STEM' | 'Commercial'
  const [selectedSubject, setSelectedSubject] = useState(() => savedFilters?.selectedSubject ?? 'All');
  // Exam-body filter (7 Dec 2026): a SEPARATE axis from subjects — the
  // bodies the teacher declared preparation for (EXAM_BODIES in
  // utils/teacherApplication.js; the record's sanitised examBodies).
  const [selectedExamBody, setSelectedExamBody] = useState(() => savedFilters?.selectedExamBody ?? 'All');
  const [selectedExperience, setSelectedExperience] = useState(() => savedFilters?.selectedExperience ?? 'All');
  const [selectedGrade, setSelectedGrade] = useState(() => savedFilters?.selectedGrade ?? 'All'); // 'All' | 'Grade A' | 'Grade B' — via the ONE shared grade module
  const [selectedAvailability, setSelectedAvailability] = useState(() => savedFilters?.selectedAvailability ?? []); // subset of ['evenings','weekends'] — declared-grid facets only (utils/availability)
  const [rateFilterTier, setRateFilterTier] = useState(() => savedFilters?.rateFilterTier ?? 'All'); // 'All' | 'under_3500' | '3500_5000' | 'above_5000' | 'custom'
  const [maxHourlyRate, setMaxHourlyRate] = useState(() => savedFilters?.maxHourlyRate ?? 15000); // in standard NGN units
  const [sortBy, setSortBy] = useState(() => savedFilters?.sortBy ?? 'recommended'); // 'recommended' | 'rate_asc' | 'rate_desc' | 'rating' | 'experience'
  const [viewMode, setViewMode] = useState(() => savedFilters?.viewMode ?? 'grid'); // 'grid' | 'list'

  // Goal seed application: each seed identity applies exactly once —
  // the filter set resets to defaults, then the goal's subject or
  // stage lands, so the visitor sees the goal's own result set (and
  // its honest empty state), not a leftover-filter intersection. The
  // seed's request level is kept for the empty state's request
  // routing; the continuity save below then persists the applied
  // filters like any other filter change.
  const lastDirectorySeedAtRef = useRef(null);
  const seedRequestLevelRef = useRef(null);
  useEffect(() => {
    if (!directorySeed || directorySeed.at === lastDirectorySeedAtRef.current) return;
    lastDirectorySeedAtRef.current = directorySeed.at;
    seedRequestLevelRef.current = typeof directorySeed.requestLevel === 'string' ? directorySeed.requestLevel : null;
    setSearchQuery('');
    setSelectedMode('all');
    setSelectedCity('All');
    setSelectedStage('All');
    setSelectedSubject('All');
    setSelectedExamBody('All');
    setSelectedCountry('All');
    setSelectedCurriculum('All');
    setSelectedClass('All');
    setSelectedLanguage('All');
    setSpecialNeedsOnly(false);
    setSelectedExperience('All');
    setSelectedGrade('All');
    setSelectedAvailability([]);
    setRateFilterTier('All');
    setMaxHourlyRate(15000);
    setSortBy('recommended');
    if (typeof directorySeed.examBody === 'string' && directorySeed.examBody) {
      // Homepage browse-grid seed (8 Dec 2026, homepage design
      // replacement): the subjects/skills/exam cards on the homepage
      // hand the directory a one-shot seed — an exam-prep card seeds
      // its exam body on the exam axis, exactly as a goal card seeds
      // its subject or stage. The reset above has already cleared
      // every other filter, so the visitor lands on this body's own
      // result set (and its honest empty state).
      setSelectedExamBody(directorySeed.examBody);
    } else if (typeof directorySeed.subject === 'string' && directorySeed.subject) {
      setSelectedSubject(directorySeed.subject);
    } else if (typeof directorySeed.stage === 'string' && directorySeed.stage) {
      setSelectedStage(directorySeed.stage);
    }
  }, [directorySeed]);

  const toggleAvailabilityFacet = (facetId) => {
    setSelectedAvailability(prev =>
      prev.includes(facetId) ? prev.filter(f => f !== facetId) : [...prev, facetId]
    );
  };

  // Fallback currency formatters if not passed via props
  const safeConvertMinor = (ngnMinor, curr) => {
    if (convertMinor) return convertMinor(ngnMinor, curr);
    return ngnMinor;
  };

  const safeFormatCurrency = (amountInMinor, curr = selectedCurrency) => {
    if (formatCurrency) return formatCurrency(amountInMinor, curr);
    const val = amountInMinor / 100;
    return `₦${val.toLocaleString()}`;
  };

  // Fetch live tutors from database API
  const fetchTutors = useCallback(async () => {
    setLoading(true);
    setFetchError('');
    try {
      const res = await fetch('/api/teachers');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          // Gate to complete, authentic educators with real profiles
          const completeOnly = data.filter(t => 
            t.name && t.name.trim().length >= 3 && 
            Array.isArray(t.subjects) && t.subjects.length > 0 &&
            Number(t.rate) > 0
          );
          if (completeOnly.length > 0) {
            const normalized = completeOnly.map(t => ({
              ...t,
              id: t.uid || t.id,
              subjects: t.subjects || [],
              curricula: t.curricula || t.curriculums || [],
              rate: Number(t.rate) > 0 ? Number(t.rate) : 400000,
              // Unrated stays unrated (null) — never defaulted to 5 stars.
              rating: (t.rating != null && Number.isFinite(Number(t.rating))) ? Number(t.rating) : null,
              reviewsCount: t.reviewsCount || 0
            }));
            setTeachers(normalized);
          } else if (Array.isArray(initialTeachers) && initialTeachers.length > 0) {
            setTeachers(initialTeachers);
          } else {
            // Honest empty state — never seed/demo tutors presented as real.
            setTeachers([]);
            setFetchError('No tutors are available right now. Please retry shortly.');
          }
        }
      } else {
        throw new Error('Failed to load tutors from database');
      }
    } catch (err) {
      console.warn('TutorDirectory database fetch failed:', err);
      if (Array.isArray(initialTeachers) && initialTeachers.length > 0) {
        setTeachers(initialTeachers);
        setFetchError('Unable to refresh the live tutor list. Displaying the records already loaded.');
      } else {
        setTeachers([]);
        setFetchError('Unable to load the tutor list. Please check your connection and retry.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!serverPaginated) fetchTutors();
  }, [fetchTutors, serverPaginated]);

  // ── Server-paginated mode ─────────────────────────────────────────────
  // Pages come from GET /api/teachers?page=…&pageSize=24 with every
  // filter applied server-side BEFORE pagination, so the counts and the
  // page slicing always reflect the filtered set — and the browser never
  // downloads the whole catalogue.
  const DIRECTORY_PAGE_SIZE = 24;
  const [directoryPage, setDirectoryPage] = useState(1);
  const [directoryTotal, setDirectoryTotal] = useState(0);
  const [directoryRefreshTick, setDirectoryRefreshTick] = useState(0);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [debouncedMaxRate, setDebouncedMaxRate] = useState(15000);
  const lastDirectoryFilterKeyRef = useRef(null);

  // Session continuity: persist the filter set as it changes.
  useEffect(() => {
    saveDirectoryFilters({
      searchQuery, selectedMode, selectedCity, selectedStage, selectedSubject,
      selectedExperience, selectedGrade, selectedExamBody, rateFilterTier, maxHourlyRate, sortBy, viewMode,
      selectedAvailability, selectedLanguage, selectedCountry,
      selectedCurriculum, selectedClass, specialNeedsOnly,
    }, directoryPage);
  }, [searchQuery, selectedMode, selectedCity, selectedStage, selectedSubject,
      selectedExperience, selectedGrade, selectedExamBody, rateFilterTier, maxHourlyRate, sortBy,
      viewMode, directoryPage, selectedAvailability, selectedLanguage,
      selectedCountry, selectedCurriculum, selectedClass, specialNeedsOnly]);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(searchQuery), 350);
    return () => clearTimeout(id);
  }, [searchQuery]);

  useEffect(() => {
    const id = setTimeout(() => setDebouncedMaxRate(maxHourlyRate), 300);
    return () => clearTimeout(id);
  }, [maxHourlyRate]);

  // Dual pricing: the price tiers are denominated per audience — ₦
  // bands for local viewers, USD bands for international ones. A tier
  // id from the other audience's set (e.g. restored from saved filters
  // after signing in abroad) means "no price filter" here, never a
  // mismatched band.
  const USD_TIER_IDS = ['under_15', '15_30', 'above_30'];
  // Live FX: client-side USD band filtering/sorting converts at the
  // server's resolved rate when it has landed — the same rate the
  // server filters and books by; until then the constant inside the
  // helpers applies, as it did before this build.
  const fx = useFxRates();
  const effectiveRateTier = viewerInternational
    ? (USD_TIER_IDS.includes(rateFilterTier) ? rateFilterTier : 'All')
    : (USD_TIER_IDS.includes(rateFilterTier) ? 'All' : rateFilterTier);

  const directoryFilterKey = JSON.stringify([
    debouncedSearch, selectedMode, selectedCity, selectedStage, selectedSubject, selectedExamBody,
    selectedExperience, selectedGrade, effectiveRateTier, debouncedMaxRate, sortBy,
    selectedAvailability.join(','), viewerInternational, selectedLanguage,
    selectedCountry, selectedCurriculum, selectedClass, specialNeedsOnly
  ]);

  useEffect(() => {
    if (!serverPaginated) return;
    // Any filter change restarts at page 1: reset and let the page change
    // re-run this effect, so a filter change produces exactly one fetch.
    if (lastDirectoryFilterKeyRef.current !== directoryFilterKey) {
      lastDirectoryFilterKeyRef.current = directoryFilterKey;
      if (directoryPage !== 1) {
        setDirectoryPage(1);
        return;
      }
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      setFetchError('');
      try {
        const params = new URLSearchParams();
        params.set('page', String(directoryPage));
        params.set('pageSize', String(DIRECTORY_PAGE_SIZE));
        if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
        if (selectedSubject !== 'All') params.set('subject', selectedSubject);
        if (selectedExamBody !== 'All') params.set('examBody', selectedExamBody);
        if (selectedMode !== 'all') params.set('mode', selectedMode);
        if (selectedCity !== 'All') params.set('city', selectedCity);
        if (selectedLanguage !== 'All') params.set('language', selectedLanguage);
        if (selectedCountry !== 'All') params.set('country', selectedCountry);
        if (selectedCurriculum !== 'All') params.set('curriculum', selectedCurriculum);
        if (selectedClass !== 'All') params.set('class', selectedClass);
        if (specialNeedsOnly) params.set('specialNeeds', '1');
        if (selectedStage !== 'All') params.set('stage', selectedStage);
        if (selectedExperience !== 'All') params.set('experience', selectedExperience);
        if (selectedGrade !== 'All') params.set('grade', selectedGrade);
        if (selectedAvailability.length > 0) params.set('availability', selectedAvailability.join(','));
        // Rate tiers map onto the endpoint's minor-unit range params.
        // International viewers filter in USD: the bounds are USD cents
        // and the server compares each teacher's effective international
        // rate (own USD rate, else converted ₦ rate) — see
        // server/lib/teacherDirectory.js. rateCurrency rides along on
        // every international request so rate sorts use the same basis.
        if (viewerInternational) params.set('rateCurrency', 'USD');
        if (effectiveRateTier === 'under_3500') params.set('rateMax', '350000');
        else if (effectiveRateTier === '3500_5000') { params.set('rateMin', '350001'); params.set('rateMax', '500000'); }
        else if (effectiveRateTier === 'above_5000') params.set('rateMin', '500001');
        else if (effectiveRateTier === 'under_15') params.set('rateMax', '1500');
        else if (effectiveRateTier === '15_30') { params.set('rateMin', '1501'); params.set('rateMax', '3000'); }
        else if (effectiveRateTier === 'above_30') params.set('rateMin', '3001');
        else if (effectiveRateTier === 'custom') params.set('rateMax', String(debouncedMaxRate * 100));
        else if (!viewerInternational && debouncedMaxRate < 15000) params.set('rateMax', String(debouncedMaxRate * 100));
        if (sortBy && sortBy !== 'recommended') params.set('sort', sortBy);
        const res = await fetch(`/api/teachers?${params.toString()}`);
        if (!res.ok) throw new Error('Failed to load tutors from database');
        const data = await res.json();
        if (cancelled) return;
        const records = Array.isArray(data?.teachers) ? data.teachers : [];
        setTeachers(records.map(t => ({
          ...t,
          id: t.uid || t.id,
          subjects: t.subjects || [],
          curricula: t.curricula || t.curriculums || [],
          rate: Number(t.rate) > 0 ? Number(t.rate) : 400000,
          // Unrated stays unrated (null) — never defaulted to 5 stars.
          rating: (t.rating != null && Number.isFinite(Number(t.rating))) ? Number(t.rating) : null,
          reviewsCount: t.reviewsCount || 0
        })));
        setDirectoryTotal(Number.isFinite(Number(data?.total)) ? Number(data.total) : 0);
      } catch (err) {
        if (cancelled) return;
        console.warn('TutorDirectory page fetch failed:', err);
        setTeachers([]);
        setDirectoryTotal(0);
        setFetchError('Unable to load the tutor list. Please check your connection and retry.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // Filter states are tracked through directoryFilterKey; the raw
    // states are read at fetch time on purpose.
  }, [serverPaginated, directoryPage, directoryFilterKey, directoryRefreshTick]);

  const directoryTotalPages = Math.max(1, Math.ceil(directoryTotal / DIRECTORY_PAGE_SIZE));

  const directoryPageNumbers = useMemo(() => {
    const total = directoryTotalPages;
    const current = directoryPage;
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const wanted = new Set([1, 2, total - 1, total, current - 1, current, current + 1]);
    const sorted = [...wanted].filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
    const out = [];
    let prev = 0;
    for (const p of sorted) {
      if (prev && p - prev > 1) out.push('…');
      out.push(p);
      prev = p;
    }
    return out;
  }, [directoryTotalPages, directoryPage]);

  const goToDirectoryPage = (nextPage) => {
    const target = Math.min(Math.max(1, nextPage), directoryTotalPages);
    if (target === directoryPage) return;
    setDirectoryPage(target);
    const el = document.getElementById('directory');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  const handleRefresh = () => {
    if (serverPaginated) {
      setDirectoryRefreshTick(t => t + 1);
    } else {
      fetchTutors();
    }
  };

  // Distinct list of subjects dynamically extracted from loaded teachers.
  // The defaults are the canonical catalogue (utils/subjectCatalogue.js) —
  // every offered subject is individually filterable, including the
  // 2 Dec 2026 expansion groups, even before any teacher offers them
  // (an unstaffed subject filters to the honest empty state, which
  // routes to the request-a-tutor flow).
  const availableSubjects = useMemo(() => {
    const defaultList = [...ALL_SUBJECTS];
    if (serverPaginated) {
      // The full catalogue is not loaded in this mode, so the options are
      // the standard list plus the 'Others' bucket — teachers whose
      // subjects sit outside the standard list (the server applies the
      // same rule Marketplace uses for its Others filter).
      return ['All', ...defaultList, 'Others'];
    }
    const extracted = new Set(defaultList);
    (teachers || []).forEach(t => {
      if (Array.isArray(t.subjects)) {
        t.subjects.forEach(s => {
          if (s && s.trim()) extracted.add(s.trim());
        });
      }
    });
    return ['All', ...Array.from(extracted)];
  }, [teachers, serverPaginated]);

  // The subject <select> renders the catalogue grouped (optgroups in
  // catalogue order). Subjects seen on real teachers but outside the
  // catalogue (free-form entries) collect into a trailing "More Subjects"
  // group; 'Others' (server mode's bucket) stays a standalone option.
  const subjectOptionGroups = useMemo(() => {
    const available = new Set(availableSubjects);
    const groups = SUBJECT_GROUPS
      .map(g => ({ label: g.label, subjects: g.subjects.filter(s => available.has(s)) }))
      .filter(g => g.subjects.length > 0);
    const extras = availableSubjects.filter(
      s => s !== 'All' && s !== 'Others' && !ALL_SUBJECTS.includes(s)
    );
    if (extras.length > 0) groups.push({ label: 'More Subjects', subjects: extras });
    return groups;
  }, [availableSubjects]);

  // Filtering and Sorting Pipeline
  // Language options: the distinct languages the listed teachers
  // declare on their own records (never a hardcoded list — a language
  // nobody teaches in must not appear).
  const languageOptions = useMemo(() => {
    // Every teaching language in the taxonomy (with its countries
    // shown in the label), plus any language a listed tutor declares
    // that the taxonomy does not name yet.
    const known = new Set(LANGUAGE_OPTIONS.map((l) => l.name.toLowerCase()));
    const extras = new Set();
    (Array.isArray(teachers) ? teachers : []).forEach(t => {
      const langs = Array.isArray(t?.languages) ? t.languages : (t?.languages ? [t.languages] : []);
      langs.forEach(l => {
        const v = String(l || '').trim();
        if (v && !known.has(v.toLowerCase())) extras.add(v);
      });
    });
    return [
      ...LANGUAGE_OPTIONS,
      ...[...extras].sort((a, b) => a.localeCompare(b)).map((name) => ({ name, countries: '' })),
    ];
  }, [teachers]);

  const filteredAndSortedTutors = useMemo(() => {
    // Server-paginated mode: the server already applied every filter and
    // the sort before slicing this page — render the page as delivered.
    if (serverPaginated) return [...(teachers || [])];
    let list = [...(teachers || [])];

    // STRICT VETTING & ADMIN APPROVAL GATE:
    // Teachers must be approved by admin before appearing on cards.
    list = list.filter(t => {
      if (!t) return false;
      const isApproved = (t.status === 'verified' || t.status === 'active' || t.verified === true) &&
                         t.status !== 'pending_approval' && 
                         t.status !== 'onboarding' && 
                         t.status !== 'rejected' && 
                         t.status !== 'needs_revision';
      return isApproved;
    });

    // 0. Filter by Lesson Delivery Mode (home vs online)
    // Strictly enforce: if a teacher did not choose home tutoring, DO NOT make them available for home lessons.
    if (selectedMode === 'home') {
      list = list.filter(t => Array.isArray(t.lessonModes) && t.lessonModes.includes('home'));
    } else if (selectedMode === 'online') {
      list = list.filter(t => t.online !== false || (Array.isArray(t.lessonModes) && t.lessonModes.includes('online')));
    }

    // 0.25. Filter by declared availability facets (Phase 6): evenings /
    // weekends read from the teacher's OWN stored weekly grid via the
    // shared matcher — a record whose public mapping carries the
    // display-default grid is flagged undeclared and never matches.
    if (selectedAvailability.length > 0) {
      list = list.filter(t => matchesAvailability(t, selectedAvailability));
    }

    // 0.5. Filter by City / Hub
    if (selectedCity !== 'All') {
      const cLower = selectedCity.toLowerCase();
      list = list.filter(t => {
        const cities = Array.isArray(t.cities) ? t.cities.map(c => c.toLowerCase()) : [];
        const hoods = Array.isArray(t.neighborhoods) ? t.neighborhoods.map(h => h.toLowerCase()) : [];
        const loc = String(t.location || '').toLowerCase();

        if (cLower === 'lagos_island') {
          return hoods.some(h => h.includes('lekki') || h.includes('ikoyi') || h.includes('victoria') || h.includes('ajah')) || loc.includes('island') || cities.includes('lagos');
        }
        if (cLower === 'lagos_mainland') {
          return hoods.some(h => h.includes('ikeja') || h.includes('gbagada') || h.includes('maryland') || h.includes('surulere') || h.includes('yaba')) || loc.includes('mainland') || cities.includes('lagos');
        }
        if (cLower === 'abuja') {
          return cities.includes('abuja') || hoods.some(h => h.includes('wuse') || h.includes('maitama') || h.includes('gwarinpa')) || loc.includes('abuja');
        }
        if (cLower === 'portharcourt') {
          return cities.includes('port harcourt') || hoods.some(h => h.includes('gra') || h.includes('peter odili')) || loc.includes('port harcourt') || loc.includes('rivers');
        }
        if (cLower === 'online') {
          return t.online !== false || cities.includes('online');
        }
        return true;
      });
    }

    // 0.75. Find Tutors DNG bar axes (Modesayo, 30 Dec 2026):
    // tutor country, curriculum, class/grade, teaching language and
    // special-needs support — the same taxonomy matchers the server
    // applies, so legacy and server-paginated modes agree.
    if (selectedCountry !== 'All') {
      list = list.filter(t => matchesCountryFilter(t, selectedCountry));
    }
    if (selectedCurriculum !== 'All') {
      list = list.filter(t => matchesCurriculumFilter(t, selectedCurriculum));
    }
    if (selectedClass !== 'All') {
      list = list.filter(t => matchesGradeLevel({
        curricula: Array.isArray(t.curricula) ? t.curricula : [],
        subjects: Array.isArray(t.subjects) ? t.subjects : [],
        gradeLevels: Array.isArray(t.gradeLevels) ? t.gradeLevels : [],
      }, selectedClass));
    }
    if (specialNeedsOnly) {
      list = list.filter(t => matchesSpecialNeedsFilter(t));
    }
    if (selectedLanguage !== 'All') {
      list = list.filter(t => matchesLanguageOption(t, selectedLanguage));
    }

    // 1. Text Search across name, bio, subjects, curricula, location
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(t => {
        const nameMatch = (t.name || '').toLowerCase().includes(q);
        const userMatch = (t.username || '').toLowerCase().includes(q);
        const bioMatch = (t.bio || '').toLowerCase().includes(q);
        const locationMatch = (t.location || '').toLowerCase().includes(q);
        const subjectMatch = Array.isArray(t.subjects) && t.subjects.some(s => s.toLowerCase().includes(q));
        const currMatch = Array.isArray(t.curricula) && t.curricula.some(c => c.toLowerCase().includes(q));
        return nameMatch || userMatch || bioMatch || locationMatch || subjectMatch || currMatch;
      });
    }

    // 1.5. Quick Filter by Stage / Category Pill
    if (selectedStage !== 'All') {
      list = list.filter(t => {
        const curricula = Array.isArray(t.curricula) ? t.curricula : [];
        const subjects = Array.isArray(t.subjects) ? t.subjects : [];
        const examBodies = Array.isArray(t.examBodies) ? t.examBodies : [];
        const terms = [...curricula, ...subjects, ...examBodies].map(x => String(x).toLowerCase());
        if (selectedStage === 'Primary') {
          // Declaration precedence (12 Dec 2026 audit, mirrors the
          // server matchesStageFilter): declared Grade Levels 1–6
          // decide the Primary pill; curricula may name boards only.
          const declared = Array.isArray(t.gradeLevels) ? t.gradeLevels.filter(id => id === 'early' || /^[1-9]$|^1[0-2]$/.test(String(id))) : [];
          if (declared.length > 0) return declared.some(id => id !== 'early' && parseInt(id, 10) <= 6);
          return terms.some(x => x.includes('primary') || x.includes('eyfs') || x.includes('common entrance') || x.includes('numeracy') || x.includes('phonics'));
        }
        if (selectedStage === 'WAEC_JAMB') {
          return terms.some(x => x.includes('waec') || x.includes('jamb') || x.includes('neco') || x.includes('high school') || x.includes('igcse'));
        }
        if (selectedStage === 'Phonics') {
          return terms.some(x => x.includes('phonics') || x.includes('reading') || x.includes('literacy') || x.includes('diction'));
        }
        if (selectedStage === 'STEM') {
          return terms.some(x => x.includes('physics') || x.includes('chemistry') || x.includes('biology') || x.includes('science') || x.includes('coding') || x.includes('robotics') || x.includes('mathematics'));
        }
        if (selectedStage === 'Commercial') {
          return terms.some(x => x.includes('economics') || x.includes('commerce') || x.includes('business') || x.includes('accounting') || x.includes('government'));
        }
        return true;
      });
    }

    // 2. Filter by Subject
    if (selectedSubject !== 'All') {
      list = list.filter(t => {
        if (!Array.isArray(t.subjects)) return false;
        return t.subjects.some(s => s.toLowerCase() === selectedSubject.toLowerCase());
      });
    }

    // 2.5. Filter by examination — every board in the 54-country
    // directory (directoryTaxonomy), matched on declared exam bodies
    // then the tutor's own curricula/subjects words, as server-side.
    if (selectedExamBody !== 'All') {
      list = list.filter(t => matchesExamFilter(t, selectedExamBody));
    }

    // 3. Filter by Experience Level
    if (selectedGrade !== 'All') {
      list = list.filter(tutor => getTeacherGrade(tutor).grade === selectedGrade);
    }
    if (selectedExperience !== 'All') {
      list = list.filter(t => {
        const exp = getTutorExperience(t);
        // Unknown experience matches NO experience bucket — an unstated
        // value must never be swept into a bucket by a fallback.
        if (!exp) return false;
        if (selectedExperience === 'senior') return exp.level === 'senior';
        if (selectedExperience === 'intermediate') return exp.level === 'intermediate';
        if (selectedExperience === 'foundation') return exp.level === 'foundation';
        return true;
      });
    }

    // 4. Filter by Hourly Rate — in the viewer's audience currency:
    // international viewers filter on the effective USD rate (own USD
    // rate, else converted ₦ rate), the same basis the server applies.
    if (effectiveRateTier !== 'All') {
      list = list.filter(t => {
        if (viewerInternational) {
          const usd = effectiveRateUsdMinor(t, fx?.usdPerNgn);
          if (usd === null) return false;
          if (effectiveRateTier === 'under_15') return usd <= 1500;
          if (effectiveRateTier === '15_30') return usd > 1500 && usd <= 3000;
          if (effectiveRateTier === 'above_30') return usd > 3000;
          return true;
        }
        const rateInNaira = (Number(t.rate) || 400000) / 100;
        if (effectiveRateTier === 'under_3500') return rateInNaira <= 3500;
        if (effectiveRateTier === '3500_5000') return rateInNaira > 3500 && rateInNaira <= 5000;
        if (effectiveRateTier === 'above_5000') return rateInNaira > 5000;
        if (effectiveRateTier === 'custom') return rateInNaira <= maxHourlyRate;
        return true;
      });
    } else if (!viewerInternational && maxHourlyRate < 15000) {
      list = list.filter(t => {
        const rateInNaira = (Number(t.rate) || 400000) / 100;
        return rateInNaira <= maxHourlyRate;
      });
    }

    // 5. Sorting
    list.sort((a, b) => {
      if (sortBy === 'rate_asc' || sortBy === 'rate_desc') {
        const rateOf = (t) => viewerInternational
          ? (effectiveRateUsdMinor(t, fx?.usdPerNgn) || 0)
          : (Number(t.rate) || 0);
        return sortBy === 'rate_asc' ? rateOf(a) - rateOf(b) : rateOf(b) - rateOf(a);
      }
      if (sortBy === 'rating') {
        // Missing rating sorts as 0/unrated — never as a fabricated 5.
        return (b.rating || 0) - (a.rating || 0);
      }
      if (sortBy === 'experience') {
        const expA = getTutorExperience(a);
        const expB = getTutorExperience(b);
        const weight = { senior: 3, intermediate: 2, foundation: 1 };
        // Unknown experience weighs 0 — below every stated level.
        return (weight[expB?.level] || 0) - (weight[expA?.level] || 0);
      }
      // 'recommended': prioritize verified status, then rating, then reviews count
      const scoreA = (a.verified ? 100 : 0) + (a.rating || 0) * 10 + (a.reviewsCount || 0);
      const scoreB = (b.verified ? 100 : 0) + (b.rating || 0) * 10 + (b.reviewsCount || 0);
      return scoreB - scoreA;
    });

    return list;
  }, [teachers, searchQuery, selectedMode, selectedCity, selectedStage, selectedSubject, selectedExamBody, selectedExperience, selectedGrade, effectiveRateTier, viewerInternational, maxHourlyRate, sortBy, serverPaginated, selectedAvailability, selectedLanguage, selectedCountry, selectedCurriculum, selectedClass, specialNeedsOnly, fx]);

  // Reset all filters
  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedMode('all');
    setSelectedCity('All');
    setSelectedStage('All');
    setSelectedSubject('All');
    setSelectedExamBody('All');
    setSelectedCountry('All');
    setSelectedCurriculum('All');
    setSelectedClass('All');
    setSelectedLanguage('All');
    setSpecialNeedsOnly(false);
    setSelectedExperience('All');
    setSelectedGrade('All');
    setSelectedAvailability([]);
    setRateFilterTier('All');
    setMaxHourlyRate(15000);
    setSortBy('recommended');
  };

  const activeFilterCount = [
    searchQuery !== '', selectedMode !== 'all', selectedCity !== 'All',
    selectedStage !== 'All', selectedSubject !== 'All', selectedExamBody !== 'All',
    selectedCountry !== 'All', selectedCurriculum !== 'All', selectedClass !== 'All',
    selectedExperience !== 'All', selectedGrade !== 'All', effectiveRateTier !== 'All',
    (!viewerInternational && maxHourlyRate < 15000),
    selectedAvailability.length > 0, selectedLanguage !== 'All', specialNeedsOnly,
  ].filter(Boolean).length;
  const isFiltered = activeFilterCount > 0;

  return (
    <section id="directory" className={`${isNested ? '' : 'bg-white'} scroll-mt-24`}>
    {/* Phase 2 reskin (7 Dec 2026): the standalone directory wears the
        Phase 1 concept language — a full-bleed white canvas with the
        content in a max-w-7xl container at the homepage's section
        rhythm (py-16 sm:py-20), concept-green actives, ink headings,
        mist filter surfaces. Nested use (parent dashboard) keeps its
        original geometry and simply inherits the host background.
        Behaviour — filters, search, sort, pagination — is unchanged. */}
    <div className={`${isNested ? 'pt-4 pb-16' : 'py-16 sm:py-20'} px-4 sm:px-8 md:px-16 lg:px-24 max-w-7xl mx-auto`}>

      {/* Find Tutors page (Modesayo Okeniyi, 30 Dec 2026: exactly
          like DNG — heading, filter simultaneously by country,
          curriculum, examination board, skills, USD rate and special
          needs support; all countries, all exams, all languages).
          EduVistar colours only: deep blue #104760 actions, sky blue
          #33A8DC accents, black ink. */}
      {!isNested && (
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div className="min-w-0">
            <h1 className="font-heading font-extrabold tracking-tight text-4xl sm:text-5xl text-concept-ink">
              Meet our verified African tutors
            </h1>
            <p className="font-sans text-base sm:text-lg text-brand-charcoal/70 mt-3 max-w-3xl">
              Filter simultaneously by country, curriculum, examination board, skills, USD rate, and special needs support.
            </p>
          </div>
          <label className="flex items-center gap-2 shrink-0">
            <span className="font-sans text-sm text-brand-charcoal/70">Indicative currency:</span>
            <select
              value={selectedCurrency}
              onChange={(e) => onCurrencyChange && onCurrencyChange(e.target.value)}
              disabled={!onCurrencyChange}
              aria-label="Indicative currency"
              className="min-h-[48px] rounded-xl border border-black/15 bg-white px-3 py-2.5 font-sans text-sm font-bold text-concept-ink focus:outline-none focus:border-[#33A8DC] cursor-pointer disabled:cursor-default"
            >
              {['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'CAD'].map(code => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* Database Fetch Warning Notice if any */}
      {fetchError && (
        <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-800 text-xs flex items-center justify-between">
          <span>{fetchError}</span>
          <button
            type="button"
            onClick={handleRefresh}
            className="font-bold underline ml-3 cursor-pointer inline-flex items-center min-h-[44px] px-2 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Primary filter bar: Subject or Skill · Tutor Country ·
          Curriculum / Exam · Class / Grade · Teaching Language ·
          Search Tutors */}
      <div className="bg-white border border-black/10 rounded-[1.75rem] p-4 sm:p-5 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_1fr_auto] gap-3 items-end">
          <div className="space-y-1.5 min-w-0">
            <label htmlFor="find-tutors-subject" className="block font-sans text-[13px] font-semibold text-[#104760]">Subject or Skill</label>
            <select
              id="find-tutors-subject"
              value={selectedSubject}
              onChange={(e) => setSelectedSubject(e.target.value)}
              className="w-full min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
            >
              <option value="All">All Subjects &amp; Skills</option>
              {subjectOptionGroups.map(group => (
                <optgroup key={group.label} label={group.label}>
                  {group.subjects.map(sub => (
                    <option key={sub} value={sub}>{sub}</option>
                  ))}
                </optgroup>
              ))}
              {availableSubjects.includes('Others') && (
                <option value="Others">Others</option>
              )}
            </select>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label htmlFor="find-tutors-country" className="block font-sans text-[13px] font-semibold text-[#104760]">Tutor Country</label>
            <select
              id="find-tutors-country"
              value={selectedCountry}
              onChange={(e) => setSelectedCountry(e.target.value)}
              className="w-full min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
            >
              <option value="All">All Countries</option>
              <optgroup label="Africa — all 54 countries">
                {AFRICAN_COUNTRY_OPTIONS.map(country => (
                  <option key={country} value={country}>{country}</option>
                ))}
              </optgroup>
              <optgroup label="Rest of the world">
                {WORLD_COUNTRY_OPTIONS.map(country => (
                  <option key={country} value={country}>{country}</option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label htmlFor="find-tutors-curriculum-exam" className="block font-sans text-[13px] font-semibold text-[#104760]">Curriculum / Exam</label>
            <select
              id="find-tutors-curriculum-exam"
              value={selectedExamBody !== 'All' ? `exam:${selectedExamBody}` : (selectedCurriculum !== 'All' ? `curr:${selectedCurriculum}` : 'All')}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('exam:')) { setSelectedExamBody(v.slice(5)); setSelectedCurriculum('All'); }
                else if (v.startsWith('curr:')) { setSelectedCurriculum(v.slice(5)); setSelectedExamBody('All'); }
                else { setSelectedExamBody('All'); setSelectedCurriculum('All'); }
              }}
              className="w-full min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
            >
              <option value="All">All Curricula &amp; Exams</option>
              <optgroup label="Curricula">
                {CURRICULA.filter(c => c !== 'Not sure').map(curr => (
                  <option key={curr} value={`curr:${curr}`}>{curr}</option>
                ))}
              </optgroup>
              {EXAM_OPTION_GROUPS.map(group => (
                <optgroup key={group.label} label={group.label}>
                  {group.exams.map(exam => (
                    <option key={exam} value={`exam:${exam}`}>{exam}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label htmlFor="find-tutors-class" className="block font-sans text-[13px] font-semibold text-[#104760]">Class / Grade</label>
            <select
              id="find-tutors-class"
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
            >
              {GRADE_LEVEL_OPTIONS.map(option => (
                <option key={option.id} value={option.id}>
                  {option.id === 'All' ? 'All Grades & Levels' : option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 min-w-0">
            <label htmlFor="find-tutors-language" className="block font-sans text-[13px] font-semibold text-[#104760]">Teaching Language</label>
            <select
              id="find-tutors-language"
              value={selectedLanguage}
              onChange={(e) => setSelectedLanguage(e.target.value)}
              className="w-full min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
            >
              <option value="All">Any Language</option>
              {languageOptions.map(lang => (
                <option key={lang.name} value={lang.name}>
                  {lang.countries ? `${lang.name} — ${lang.countries}` : lang.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              handleRefresh();
              const el = document.getElementById('find-tutors-results');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
            className="min-h-[52px] w-full lg:w-auto px-6 rounded-full bg-[#104760] hover:bg-[#0B3141] text-white font-sans font-bold text-sm shadow-md transition-colors cursor-pointer inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <Search className="w-4 h-4" /> Search Tutors
          </button>
        </div>
      </div>

      {/* Second row: search by name · Price · More filters · AI
          Tutor Matchmaker · Reset Filters (n) · Sort by */}
      <div className="flex flex-wrap items-center gap-3 mt-4">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-brand-charcoal/40 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name or keyword"
            aria-label="Search by name or keyword"
            className="w-full min-h-[52px] rounded-full border border-black/15 bg-white pl-11 pr-12 py-3 font-sans text-sm text-brand-charcoal placeholder:text-brand-charcoal/45 focus:outline-none focus:border-[#33A8DC]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-brand-charcoal/40 hover:text-brand-charcoal cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <select
          value={effectiveRateTier}
          onChange={(e) => setRateFilterTier(e.target.value)}
          aria-label="Price"
          className="min-h-[52px] rounded-full border border-black/15 bg-white px-4 py-3 font-sans text-sm font-semibold text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
        >
          <option value="All">{viewerInternational ? 'Price: Any ($5 – $150)' : 'Price: Any'}</option>
          {viewerInternational ? (
            <>
              <option value="under_15">Price: Under $15 / hr</option>
              <option value="15_30">Price: $15 – $30 / hr</option>
              <option value="above_30">Price: Above $30 / hr</option>
            </>
          ) : (
            <>
              <option value="under_3500">Price: Under ₦3,500 / hr</option>
              <option value="3500_5000">Price: ₦3,500 – ₦5,000 / hr</option>
              <option value="above_5000">Price: ₦5,000+ / hr</option>
              <option value="custom">Price: Custom maximum</option>
            </>
          )}
        </select>

        <button
          type="button"
          onClick={() => setShowMoreFilters(v => !v)}
          aria-expanded={showMoreFilters}
          className={`min-h-[52px] px-4 rounded-full border font-sans text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
            showMoreFilters
              ? 'bg-[#104760] text-white border-[#104760]'
              : 'bg-white text-brand-charcoal border-black/15 hover:border-[#33A8DC]'
          }`}
        >
          <Filter className="w-4 h-4" /> More filters
        </button>

        {onRequestTutor && (
          <button
            type="button"
            onClick={() => onRequestTutor(selectedSubject !== 'All' && selectedSubject !== 'Others' ? selectedSubject : undefined)}
            className="min-h-[52px] px-4 rounded-full border border-[#33A8DC]/60 bg-[#EAF6FC] hover:bg-[#33A8DC]/20 text-[#104760] font-sans text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Sparkles className="w-4 h-4 text-[#104760]" /> AI Tutor Matchmaker
          </button>
        )}

        {isFiltered && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="min-h-[52px] px-2 font-sans text-sm font-bold text-[#104760] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Filters ({activeFilterCount})
          </button>
        )}

        <label className="flex items-center gap-2 ml-auto">
          <span className="font-sans text-sm text-brand-charcoal/70">Sort by:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort by"
            className="min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm font-semibold text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
          >
            <option value="recommended">Our top picks</option>
            <option value="rate_asc">Rate: Low to High</option>
            <option value="rate_desc">Rate: High to Low</option>
            <option value="rating">Highest Rated</option>
            <option value="experience">Most Experienced</option>
          </select>
        </label>
      </div>

      {/* More filters: delivery mode, stage, experience, location
          hub, availability, special needs support, view + refresh */}
      {showMoreFilters && (
        <div className="bg-white border border-black/10 rounded-[1.75rem] p-4 sm:p-5 shadow-sm mt-4 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-sans text-[13px] font-semibold text-[#104760] mr-1">Mode:</span>
            {[
              { id: 'all', label: 'All Tutors' },
              { id: 'home', label: 'Home Tutoring (In-Person)' },
              { id: 'online', label: 'Online Classes (Global)' },
            ].map(mode => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setSelectedMode(mode.id)}
                aria-pressed={selectedMode === mode.id}
                className={`min-h-[48px] px-4 rounded-full font-sans font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors ${
                  selectedMode === mode.id
                    ? 'bg-[#104760] text-white'
                    : 'bg-concept-mist text-brand-charcoal border border-black/10 hover:border-[#33A8DC]'
                }`}
              >
                {mode.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSpecialNeedsOnly(v => !v)}
              aria-pressed={specialNeedsOnly}
              className={`min-h-[48px] px-4 rounded-full font-sans font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors ${
                specialNeedsOnly
                  ? 'bg-[#104760] text-white'
                  : 'bg-[#EAF6FC] text-[#104760] border border-[#33A8DC]/60 hover:bg-[#33A8DC]/20'
              }`}
            >
              Special needs support
            </button>
          </div>

          <ScrollSliderRow rowClassName="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:overflow-x-auto scrollbar-none">
            {[
              { id: 'All', label: 'All Educators' },
              { id: 'Primary', label: 'Primary (Ages 6-11)' },
              { id: 'WAEC_JAMB', label: 'WAEC & JAMB Prep' },
              { id: 'Phonics', label: 'Phonics & Early Reading' },
              { id: 'STEM', label: 'Sciences & STEM' },
              { id: 'Commercial', label: 'Commercial & Arts' },
            ].map(pill => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setSelectedStage(pill.id)}
                aria-pressed={selectedStage === pill.id}
                className={`min-h-[48px] inline-flex items-center px-4 rounded-full font-sans font-bold text-[11px] uppercase tracking-wider whitespace-nowrap cursor-pointer transition-colors ${
                  selectedStage === pill.id
                    ? 'bg-[#104760] text-white'
                    : 'bg-concept-mist text-brand-charcoal/80 border border-black/5 hover:border-[#33A8DC]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </ScrollSliderRow>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="find-tutors-experience" className="block font-sans text-[13px] font-semibold text-[#104760]">Experience Tier</label>
              <select
                id="find-tutors-experience"
                value={selectedExperience}
                onChange={(e) => setSelectedExperience(e.target.value)}
                className="w-full min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
              >
                <option value="All">All Experience Levels</option>
                <option value="senior">Master / Senior (5+ Years)</option>
                <option value="intermediate">Senior Educator (3-5 Years)</option>
                <option value="foundation">Foundation Tutor (1-2 Years)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="find-tutors-hub" className="block font-sans text-[13px] font-semibold text-[#104760]">Location Hub</label>
              <select
                id="find-tutors-hub"
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                className="w-full min-h-[52px] rounded-xl border border-black/15 bg-white px-3 py-3 font-sans text-sm text-brand-charcoal focus:outline-none focus:border-[#33A8DC] cursor-pointer"
              >
                <option value="All">All Locations &amp; Hubs</option>
                <option value="Lagos_Island">Lagos: Island (Lekki / Ikoyi / Ajah)</option>
                <option value="Lagos_Mainland">Lagos: Mainland (Ikeja / Gbagada / Yaba)</option>
                <option value="Abuja">Abuja (Wuse / Maitama / Gwarinpa)</option>
                <option value="PortHarcourt">Port Harcourt (GRA / Peter Odili)</option>
                <option value="Online">Online Only (Worldwide)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <span className="block font-sans text-[13px] font-semibold text-[#104760]">Availability</span>
              <div className="flex flex-wrap gap-2">
                {AVAILABILITY_FACETS.map(facet => {
                  const active = selectedAvailability.includes(facet.id);
                  return (
                    <button
                      key={facet.id}
                      type="button"
                      onClick={() => toggleAvailabilityFacet(facet.id)}
                      aria-pressed={active}
                      className={`min-h-[52px] px-4 rounded-xl font-sans font-bold text-xs uppercase tracking-wider cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#104760] text-white'
                          : 'bg-concept-mist text-brand-charcoal border border-black/5 hover:border-[#33A8DC]'
                      }`}
                    >
                      {facet.label} <span className="normal-case font-medium opacity-80">({facet.detail})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <p className="font-sans text-[11px] text-brand-charcoal/55 leading-relaxed">
            Availability and special needs support only show tutors whose own profile states them. A tutor who has not published a schedule is never listed as available.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-black/5">
            <div className="flex items-center bg-white border border-black/10 rounded-full p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`min-w-[44px] min-h-[44px] p-2 rounded-full transition-colors cursor-pointer ${viewMode === 'grid' ? 'bg-[#104760] text-white' : 'text-brand-charcoal/60 hover:bg-concept-mist'}`}
                title="Grid view"
                aria-label="Grid view"
              >
                <LayoutGrid className="w-4 h-4 mx-auto" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`min-w-[44px] min-h-[44px] p-2 rounded-full transition-colors cursor-pointer ${viewMode === 'list' ? 'bg-[#104760] text-white' : 'text-brand-charcoal/60 hover:bg-concept-mist'}`}
                title="List view"
                aria-label="List view"
              >
                <List className="w-4 h-4 mx-auto" />
              </button>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="min-h-[48px] px-4 rounded-full bg-white border border-black/15 font-sans text-xs font-bold text-brand-charcoal inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className={`w-3.5 h-3.5 text-[#104760] ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            {onRequestTutor && (
              <button
                type="button"
                onClick={() => onRequestTutor()}
                className="min-h-[48px] px-4 rounded-full bg-[#104760] hover:bg-[#0B3141] text-white font-sans font-bold text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" /> Request a Tutor Match
              </button>
            )}
          </div>
        </div>
      )}

      {/* Custom rate slider when "custom" price is picked */}
      {effectiveRateTier === 'custom' && (
        <div className="mt-4 p-4 bg-concept-mist border border-black/5 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="w-full sm:w-2/3 space-y-1">
            <div className="flex justify-between text-xs font-sans">
              <span className="text-brand-charcoal/70">Max Budget Limit:</span>
              <span className="font-heading font-extrabold text-concept-ink">
                {safeFormatCurrency(safeConvertMinor(maxHourlyRate * 100, selectedCurrency))} / hour
              </span>
            </div>
            <input
              type="range"
              min="2000"
              max="15000"
              step="500"
              value={maxHourlyRate}
              onChange={(e) => setMaxHourlyRate(parseInt(e.target.value, 10))}
              className="w-full accent-[#104760] cursor-pointer"
              aria-label="Maximum hourly rate"
            />
            <div className="flex justify-between text-[10px] font-mono text-brand-charcoal/40">
              <span>₦2,000/hr</span>
              <span>₦8,500/hr</span>
              <span>₦15,000/hr</span>
            </div>
          </div>
          <span className="text-2xs font-sans text-brand-charcoal/60 sm:text-right max-w-xs">
            Filtering educators matching up to {safeFormatCurrency(safeConvertMinor(maxHourlyRate * 100, selectedCurrency))} per hour.
          </span>
        </div>
      )}

      {/* Results count */}
      <div id="find-tutors-results" className="flex flex-wrap items-center gap-2 mt-6 mb-6 scroll-mt-28">
        <span className="font-sans text-sm text-brand-charcoal/70">
          {serverPaginated ? (
            <>Showing <b className="text-concept-ink font-bold">{filteredAndSortedTutors.length}</b> of <b className="text-concept-ink font-bold">{directoryTotal}</b> available {directoryTotal === 1 ? 'tutor' : 'tutors'}</>
          ) : (
            <>Showing <b className="text-concept-ink font-bold">{filteredAndSortedTutors.length}</b> available {filteredAndSortedTutors.length === 1 ? 'tutor' : 'tutors'}</>
          )}
        </span>
        {selectedCountry !== 'All' && (
          <span className="bg-[#EAF6FC] text-[#104760] text-[11px] font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1">
            {selectedCountry}
            <button type="button" onClick={() => setSelectedCountry('All')} aria-label="Clear country filter" className="cursor-pointer min-w-[24px] min-h-[24px]">×</button>
          </span>
        )}
        {selectedExamBody !== 'All' && (
          <span className="bg-[#EAF6FC] text-[#104760] text-[11px] font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1">
            {selectedExamBody}
            <button type="button" onClick={() => setSelectedExamBody('All')} aria-label="Clear exam filter" className="cursor-pointer min-w-[24px] min-h-[24px]">×</button>
          </span>
        )}
        {selectedLanguage !== 'All' && (
          <span className="bg-[#EAF6FC] text-[#104760] text-[11px] font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1">
            {selectedLanguage}
            <button type="button" onClick={() => setSelectedLanguage('All')} aria-label="Clear language filter" className="cursor-pointer min-w-[24px] min-h-[24px]">×</button>
          </span>
        )}
      </div>

      {/* Tutor Cards Display View */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-pulse">
          {[1, 2, 3, 4, 5, 6].map(n => (
            <div key={n} className="bg-white border border-black/5 rounded-[2rem] p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 bg-concept-mist rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-concept-mist rounded w-2/3" />
                  <div className="h-3 bg-concept-mist rounded w-1/3" />
                </div>
              </div>
              <div className="h-3 bg-concept-mist rounded w-full" />
              <div className="h-3 bg-concept-mist rounded w-4/5" />
              <div className="h-10 bg-concept-mist rounded-xl w-full mt-4" />
            </div>
          ))}
        </div>
      ) : filteredAndSortedTutors.length === 0 ? (
        /* Empty State */
        <div className="bg-white border border-black/5 rounded-[2.5rem] p-10 md:p-14 text-center max-w-xl mx-auto shadow-sm">
          <div className="w-16 h-16 rounded-3xl bg-concept-green/10 text-concept-green flex items-center justify-center mx-auto mb-4">
            <Search className="w-8 h-8" />
          </div>
          {selectedSubject !== 'All' && selectedSubject !== 'Others' ? (
            <>
              <h3 className="font-heading font-bold text-xl text-concept-ink mb-2">No {selectedSubject} Tutors Match Yet</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mb-6 leading-relaxed">
                No tutors currently match your filters for {selectedSubject}. Tell us exactly what you need — we will match you as soon as a suitable tutor is available, and requests like yours tell us who to recruit next.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {onRequestTutor && (
                  <button
                    type="button"
                    onClick={() => {
                      // Arriving via a goal (Phase 6): the seed's
                      // request level travels with the subject so the
                      // form opens pre-selected on both.
                      const level = seedRequestLevelRef.current;
                      if (level) onRequestTutor({ subjects: [selectedSubject], level });
                      else onRequestTutor(selectedSubject);
                    }}
                    className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider shadow-md shadow-concept-green/25 transition-all cursor-pointer"
                  >
                    Request a {selectedSubject} Tutor
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-white border border-black/15 text-brand-charcoal hover:bg-concept-mist font-sans font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
                >
                  Reset All Filters
                </button>
              </div>
            </>
          ) : selectedStage !== 'All' && requestLevelForStage(selectedStage) && onRequestTutor ? (
            <>
              <h3 className="font-heading font-bold text-xl text-concept-ink mb-2">No {selectedStage === 'WAEC_JAMB' ? 'WAEC & JAMB' : selectedStage.replace('_', ' ')} Tutors Match Yet</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mb-6 leading-relaxed">
                No tutors currently match your filters in this category. Tell us exactly what you need — we will match you as soon as a suitable tutor is available, and requests like yours tell us who to recruit next.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onRequestTutor({
                    subjects: [],
                    level: seedRequestLevelRef.current || requestLevelForStage(selectedStage),
                  })}
                  className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider shadow-md shadow-concept-green/25 transition-all cursor-pointer"
                >
                  Request a Tutor
                </button>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-white border border-black/15 text-brand-charcoal hover:bg-concept-mist font-sans font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
                >
                  Reset All Filters
                </button>
              </div>
            </>
          ) : (
            <>
              <h3 className="font-heading font-bold text-xl text-concept-ink mb-2">No Matching Tutors Found</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mb-6 leading-relaxed">
                We couldn't find any tutors matching your selected subject, experience level, or budget parameters. Try clearing your filters or broadening your search terms.
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider shadow-md shadow-concept-green/25 transition-all cursor-pointer"
              >
                Reset All Filters
              </button>
            </>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        /* GRID VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-fade-up">
          {filteredAndSortedTutors.map((tutor) => (
            <TeacherCard
              key={tutor.id || tutor.uid}
              tutor={tutor}
              selectedCurrency={selectedCurrency}
              formatCurrency={formatCurrency}
              convertMinor={convertMinor}
              onBookClick={onBookClick}
              onTeacherSelect={onTeacherSelect}
              onWatchVideo={onWatchVideo}
              viewerInternational={viewerInternational}
            />
          ))}
        </div>
      ) : (
        /* LIST VIEW */
        <div className="space-y-4 animate-fade-up">
          {filteredAndSortedTutors.map((tutor) => {
            const exp = getTutorExperience(tutor);
            const tutorId = tutor.username || tutor.uid || tutor.id;
            const convertedRate = safeConvertMinor(Number(tutor.rate) || 400000, selectedCurrency);

            return (
              <div
                key={tutor.id || tutor.uid}
                className="bg-white border border-black/5 hover:border-concept-green/40 rounded-2xl p-5 sm:p-6 shadow-sm hover:shadow-md transition-all duration-300 flex flex-col md:flex-row md:items-center justify-between gap-5 group"
              >
                <div className="flex items-start sm:items-center gap-4 flex-1 min-w-0">
                  <div className="relative shrink-0">
                    <img
                      src={getTeacherAvatar(tutor.avatar, tutor.name)}
                      alt={tutor.name || 'Tutor'}
                      loading="lazy"
                      className="w-16 h-16 rounded-full object-cover object-top border-2 border-concept-mist group-hover:scale-105 transition-transform"
                      onError={handleAvatarError(tutor.name)}
                    />
                    {tutor.online !== false && (
                      <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 rounded-full border-2 border-white shadow-xs" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <h4 
                        onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
                        className="font-heading font-bold text-lg text-concept-ink group-hover:text-concept-green transition-colors truncate cursor-pointer"
                      >
                        {tutor.name}
                      </h4>
                      {/* No "Identity Verified & Vetted" icon (9 Dec
                          2026): the platform runs no identity/document
                          checks — documents were retired — so the icon
                          overclaimed as well as cluttered. */}
                      <span className="font-mono text-2xs text-brand-charcoal/40 hidden sm:inline">
                        @{tutor.username || 'tutor'}
                      </span>
                    </div>

                    {/* Metadata line */}
                    <div className="flex items-center gap-2 text-xs text-brand-charcoal/60 mb-2 font-sans flex-wrap">
                      {/* Honest rating (Phase 3): a numeric rating renders ONLY
                          when real reviews back it. An unrated teacher shows
                          "New Educator · No reviews yet" — never a default 5.0. */}
                      {(tutor.reviewsCount || 0) > 0 && tutor.rating != null ? (
                        <>
                          <span className="flex items-center gap-1 text-amber-700 font-bold">
                            <Star className="w-3.5 h-3.5 fill-current" />
                            {Number(tutor.rating).toFixed(1)}
                          </span>
                          <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                          <span>{tutor.reviewsCount} review{tutor.reviewsCount === 1 ? '' : 's'}</span>
                        </>
                      ) : (
                        <>
                          <span className="font-medium text-concept-green">New Educator</span>
                          <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                          <span>No reviews yet</span>
                        </>
                      )}
                      {(tutor.completedSessionsCount || 0) > 0 && (
                        <>
                          <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                          <span>{tutor.completedSessionsCount} lesson{tutor.completedSessionsCount === 1 ? '' : 's'} taught</span>
                        </>
                      )}
                      {(tutor.studentsTaught || 0) > 0 && (
                        <>
                          <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                          <span>{tutor.studentsTaught} student{tutor.studentsTaught === 1 ? '' : 's'} taught</span>
                        </>
                      )}
                      {exp && (
                        <>
                          <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                          <span className="font-medium text-brand-charcoal">{exp.label}</span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                      <span className="text-brand-charcoal/60 truncate">{tutor.location || 'Nigeria'}</span>
                    </div>

                    {/* Delivery modes strip. The Trust Shield chip
                        and its audit modal were removed from parent
                        surfaces 9 Dec 2026 — verification machinery is
                        not parent-facing content. */}
                    <div className="flex items-center gap-1.5 flex-wrap mb-2 font-sans">
                      <span className="font-mono text-[9px] uppercase tracking-wider px-2 py-0.5 rounded-md bg-concept-mist text-brand-charcoal font-bold border border-black/5 flex items-center gap-1">
                        {Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') ? '🏡 Home' : ''}
                        {Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') && (tutor.lessonModes?.includes('online') || tutor.online !== false) ? ' + ' : ''}
                        {(tutor.lessonModes?.includes('online') || tutor.online !== false || !Array.isArray(tutor.lessonModes) || !tutor.lessonModes.includes('home')) ? '💻 Online' : ''}
                      </span>
                    </div>

                    {/* Bio snippet */}
                    {tutor.bio && (
                      <p className="font-sans text-xs text-brand-charcoal/70 line-clamp-1 mb-2 max-w-2xl">
                        {tutor.bio}
                      </p>
                    )}

                    {/* Subjects */}
                    <div className="flex flex-wrap gap-1.5 items-center">
                      {(tutor.subjects && tutor.subjects.length > 0 ? tutor.subjects : ['Private Tutoring']).map((sub, i) => (
                        <span 
                          key={i} 
                          className="font-sans text-[10px] font-medium px-2 py-0.5 rounded-md bg-concept-mist border border-black/5 text-brand-charcoal"
                        >
                          {sub}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Right Column: Rate & CTAs */}
                <div className="flex md:flex-col items-center md:items-end justify-between md:justify-center gap-3 shrink-0 pt-4 md:pt-0 border-t md:border-t-0 border-black/5">
                  <div className="text-left md:text-right">
                    {(() => {
                      const listIntlUsd = viewerInternational ? teacherRateUsdMinor(tutor) : null;
                      const listIntlNgn = listIntlUsd !== null ? usdMinorToNgnMinor(listIntlUsd, fx?.usdPerNgn) : null;
                      return listIntlUsd !== null ? (
                        <>
                          <span className="font-heading font-extrabold text-xl sm:text-2xl text-concept-ink block leading-none">
                            {formatUsdMinor(listIntlUsd)}
                          </span>
                          <span className="font-mono text-[9px] text-brand-charcoal/50 uppercase">/ hour · international rate</span>
                          {listIntlNgn !== null && (
                            <span className="font-sans text-[10px] text-brand-charcoal/55 block mt-1">
                              ≈ ₦{(listIntlNgn / 100).toLocaleString('en-US')} · charged in ₦
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="font-heading font-extrabold text-xl sm:text-2xl text-concept-ink block leading-none">
                            {safeFormatCurrency(convertedRate, selectedCurrency)}
                          </span>
                          <span className="font-mono text-[9px] text-brand-charcoal/50 uppercase">/ hour</span>
                        </>
                      );
                    })()}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onBookClick && onBookClick(tutor)}
                      className="btn-magnetic min-h-[44px] py-2 px-5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider shadow-md shadow-concept-green/25 transition-all cursor-pointer flex items-center gap-1.5"
                    >
                      <Calendar className="w-3.5 h-3.5" /> Book
                    </button>
                    <button
                      type="button"
                      onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
                      className="min-h-[44px] inline-flex items-center justify-center py-2 px-4 rounded-full border border-black/15 hover:border-concept-green/50 hover:bg-concept-mist text-brand-charcoal font-sans font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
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

      {/* Page controls — server-paginated mode only. The server slices
          the filtered set, so these pages always cover the full result
          count shown above, not just the records on screen. */}
      {serverPaginated && directoryTotalPages > 1 && (
        <nav className="mt-10 flex items-center justify-center gap-2 flex-wrap" aria-label="Directory pages">
          <button
            type="button"
            disabled={directoryPage <= 1 || loading}
            onClick={() => goToDirectoryPage(directoryPage - 1)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-black/10 text-xs font-sans font-bold text-brand-charcoal hover:border-concept-green/50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ← Prev
          </button>
          {directoryPageNumbers.map((p, i) => (
            p === '…' ? (
              <span key={`gap-${i}`} className="px-1 text-brand-charcoal/40 text-xs">…</span>
            ) : (
              <button
                key={p}
                type="button"
                disabled={loading}
                onClick={() => goToDirectoryPage(p)}
                aria-current={p === directoryPage ? 'page' : undefined}
                className={`min-w-[44px] min-h-[44px] px-2.5 py-2 rounded-xl text-xs font-heading font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                  p === directoryPage
                    ? 'bg-concept-green text-white shadow-sm'
                    : 'bg-white border border-black/10 text-brand-charcoal hover:border-concept-green/50'
                }`}
              >
                {p}
              </button>
            )
          ))}
          <button
            type="button"
            disabled={directoryPage >= directoryTotalPages || loading}
            onClick={() => goToDirectoryPage(directoryPage + 1)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-black/10 text-xs font-sans font-bold text-brand-charcoal hover:border-concept-green/50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Next →
          </button>
        </nav>
      )}

      {/* Escrow Trust Assurance Footer Banner */}
      <div className="mt-14 bg-concept-deep text-white rounded-[2.5rem] p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6 shadow-md">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center shrink-0 text-concept-gold">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h4 className="font-heading font-bold text-base text-white">
              Escrow on every lesson
            </h4>
            <p className="font-sans text-xs text-white/80 mt-0.5 max-w-xl leading-relaxed">
              Lesson funds are held in escrow until the lesson completes. If a lesson doesn't happen, the fee is not released to the tutor.
            </p>
          </div>
        </div>

        <a
          href="#protocol"
          className="shrink-0 inline-flex items-center min-h-[44px] font-heading font-bold text-xs uppercase tracking-wider text-white border border-white/20 hover:border-white px-5 py-2.5 rounded-full transition-all"
        >
          How It Works →
        </a>
      </div>

      {/* Group lessons (8 Dec 2026): bookable classes sit below the
          tutor grid as their own card type. */}
      <GroupClassesSection onBookGroupClass={onBookGroupClass} />

      {/* No verification machinery renders here (Emmanuel, 9 Dec
          2026): no grade badges or explainers, no Trust Shield chip
          or audit modal — parents simply meet tutors who completed
          the full application. Grades and trust facts remain derived
          and visible on teacher/admin surfaces only. */}

    </div>
    </section>
  );
}

// ── Teacher grid card ─────────────────────────────────────────────────────
// The single card design rendered by the directory grid above and by the
// homepage showcase (TutorShowcase imports it from here so the two
// surfaces can never drift apart). It reads only card-level fields, so a
// full public record and a slim showcase/directory record render
// identically. (Defined after the directory itself: the card markup
// lives with the directory that owns the design.)
//
// CONCEPT MATCH + UNIFORM GEOMETRY (Emmanuel, 7 Dec 2026): the card now
// wears the AI Studio concept's design — large portrait photo with the
// intro-video pill overlaid, green location line, star rating, big name,
// muted qualification line, dot-separated subjects, grey bio line — and
// every card in a grid row is the SAME height: the photo aspect is
// fixed, each text block owns a fixed number of lines (name 2,
// qualification 1, subjects 2, bio 2, empty content leaves the slot
// reserved), optional elements (intro pill, online dot) overlay the
// photo, and the price + actions footer is pinned to the card's foot
// with mt-auto. Content is the teacher's real record throughout —
// nothing is invented to fill a slot.
export function TeacherCard({
  tutor,
  fxEquivalent = null,
  selectedCurrency = 'NGN',
  formatCurrency,
  convertMinor,
  onBookClick,
  onTeacherSelect,
  onWatchVideo,
  // Dual pricing: for an international viewer, a teacher who set a USD
  // rate headlines THAT rate (a real price, not a conversion); the ₦
  // amount they will actually be charged rides beneath it.
  viewerInternational = false
}) {
  const safeConvertMinor = (ngnMinor, curr) => {
    if (convertMinor) return convertMinor(ngnMinor, curr);
    return ngnMinor;
  };

  const safeFormatCurrency = (amountInMinor, curr = selectedCurrency) => {
    if (formatCurrency) return formatCurrency(amountInMinor, curr);
    const val = amountInMinor / 100;
    return `₦${val.toLocaleString()}`;
  };

  // Live FX: the "≈ ₦X · charged in ₦" line under a USD headline rate
  // converts at the server's resolved rate when it has landed.
  const fx = useFxRates();
  const tutorId = tutor.username || tutor.uid || tutor.id;

  // Concept-card content, all from the teacher's real record:
  const hasVideo = hasPlayableIntroVideo(tutor);
  const hasRealPhoto = isRealTeacherAvatar(tutor.avatar);
  const locationLine = (typeof tutor.location === 'string' && tutor.location.trim())
    ? tutor.location.trim()
    : (Array.isArray(tutor.cities) ? tutor.cities.filter(Boolean).join(', ') : '');
  const qualificationLine = getTeacherQualificationLine(tutor);
  const subjectList = Array.isArray(tutor.subjects) ? tutor.subjects.filter(Boolean) : [];
  // Honest rating: a numeric rating renders ONLY when real reviews
  // back it — an unrated teacher shows "No reviews yet", never a
  // default 5.0.
  const hasReviews = (tutor.reviewsCount || 0) > 0 && tutor.rating != null;
  // No Trust Shield count on the card (9 Dec 2026): the trust facts
  // stay derived on the record for teacher/admin surfaces, but the
  // parent-facing card carries no verification score.
  const convertedRate = safeConvertMinor(Number(tutor.rate) || 400000, selectedCurrency);
  const intlUsdRate = viewerInternational ? teacherRateUsdMinor(tutor) : null;
  const intlChargedNgn = intlUsdRate !== null ? usdMinorToNgnMinor(intlUsdRate, fx?.usdPerNgn) : null;

  return (
    <article className="group relative flex h-full flex-col rounded-3xl border border-stone-200/70 bg-white shadow-[0_1px_2px_rgba(17,23,20,0.05)] transition-shadow duration-300 hover:shadow-[0_18px_44px_-18px_rgba(6,63,46,0.35)]">
      {/* ── Photo: fixed 6:5 aspect on every card. The intro-video
          pill and the online dot OVERLAY the photo, so their absence
          never shifts the layout. No real photo → the initials panel
          (never a stock face, never the stored coverImage). ── */}
      <div className="relative aspect-[6/5] shrink-0 overflow-hidden rounded-t-3xl bg-concept-mist">
        {hasRealPhoto ? (
          <img
            src={getTeacherAvatar(tutor.avatar, tutor.name)}
            alt={tutor.name || 'Tutor'}
            loading="lazy"
            onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
            className="absolute inset-0 h-full w-full cursor-pointer object-cover object-top transition-transform duration-500 group-hover:scale-[1.03]"
            onError={handleAvatarError(tutor.name)}
          />
        ) : (
          <div
            role="img"
            aria-label={tutor.name || 'Tutor'}
            onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
            className="absolute inset-0 flex cursor-pointer items-center justify-center bg-gradient-to-br from-concept-green to-concept-deep"
          >
            <span className="font-heading text-7xl font-extrabold tracking-wide text-white/90">{getInitials(tutor.name)}</span>
          </div>
        )}
        {tutor.online !== false && (
          <span
            className="absolute right-3 top-3 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white"
            title="Online & Available"
          />
        )}
        {hasVideo && (
          <button
            type="button"
            onClick={() => onWatchVideo ? onWatchVideo(tutor) : onTeacherSelect && onTeacherSelect(tutorId)}
            className="absolute bottom-3 left-3 inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-white/95 px-4 py-2 text-xs font-semibold text-stone-800 shadow-md transition-colors hover:bg-white"
            title="View teacher's intro video"
            aria-label="View teacher's intro video"
          >
            <Play className="h-3.5 w-3.5 shrink-0 fill-orange-600 text-orange-600" />
            <span>Intro Video</span>
          </button>
        )}
      </div>

      {/* ── Body: fixed-slot structure. Every block owns its height —
          name 2 lines, qualification 1, subjects 2, bio 2 — and
          missing content leaves the slot reserved, so a row of cards
          lines up exactly. ── */}
      <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
        {/* Location (green, the teacher's real location) + rating.
            The row is two lines tall whether or not reviews exist. */}
        <div className="flex min-h-[2.5rem] items-start justify-between gap-3">
          <p
            className="min-w-0 flex-1 truncate pt-[3px] text-[13px] font-medium leading-5 text-concept-green"
            title={locationLine || undefined}
          >
            {locationLine || ' '}
          </p>
          <div className="shrink-0 text-right">
            {hasReviews ? (
              <>
                <span className="flex items-center justify-end gap-1 text-[15px] font-bold leading-5 text-stone-800">
                  <Star className="h-4 w-4 fill-concept-green text-concept-green" />
                  {Number(tutor.rating).toFixed(1)}
                </span>
                <span className="block text-[11px] leading-5 text-stone-400">
                  {tutor.reviewsCount} review{tutor.reviewsCount === 1 ? '' : 's'}
                </span>
              </>
            ) : (
              <span className="block pt-[3px] text-[11px] leading-5 text-stone-400">No reviews yet</span>
            )}
          </div>
        </div>

        {/* Real teaching record (SabiTeach adoption, 9 Dec 2026):
            completed lessons and distinct students taught, both
            derived server-side from real sessions and rendered ONLY
            when above zero — a new teacher shows neither, never a
            fabricated "0 lessons". */}
        {((tutor.completedSessionsCount || 0) > 0 || (tutor.studentsTaught || 0) > 0) && (
          <p className="text-[11px] leading-5 text-stone-500">
            {(tutor.completedSessionsCount || 0) > 0 && (
              <span>{tutor.completedSessionsCount} lesson{tutor.completedSessionsCount === 1 ? '' : 's'} taught</span>
            )}
            {(tutor.completedSessionsCount || 0) > 0 && (tutor.studentsTaught || 0) > 0 && (
              <span aria-hidden="true"> · </span>
            )}
            {(tutor.studentsTaught || 0) > 0 && (
              <span>{tutor.studentsTaught} student{tutor.studentsTaught === 1 ? '' : 's'} taught</span>
            )}
          </p>
        )}

        {/* Name — clamped at two lines, slot always two lines tall. */}
        <div className="flex items-start gap-1.5">
          <h4
            onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
            className="line-clamp-2 min-h-[3.375rem] min-w-0 flex-1 cursor-pointer font-heading text-xl font-extrabold leading-[1.35] text-concept-ink transition-colors hover:text-concept-green"
            title={tutor.name}
          >
            {tutor.name}
          </h4>
          {/* No "Identity Verified & Vetted" icon beside the name
              (9 Dec 2026) — see the list card note: no identity or
              document checks exist to back the claim. */}
        </div>

        {/* No grade badge on parent-facing cards (Emmanuel, 9 Dec
            2026): parents see none of the grading machinery — the
            grade stays derived on the record and visible in admin
            and teacher surfaces only. The slot the badge occupied
            is gone; the card simply starts with the teacher. */}

        {/* Qualification — one fixed line, the record's own words. */}
        <p
          className="mt-2.5 h-5 truncate text-[13px] leading-5 text-stone-500"
          title={qualificationLine || undefined}
        >
          {qualificationLine || ' '}
        </p>

        {/* Subjects — bold, dot-separated, exactly two lines. */}
        <p className="line-clamp-2 mt-2 min-h-[3rem] text-[15px] font-semibold leading-6 text-concept-ink">
          {subjectList.join(' · ')}
        </p>

        {/* Bio — the teacher's own words, exactly two lines. */}
        <p className="line-clamp-2 mt-1.5 min-h-[3rem] text-sm leading-6 text-stone-500">
          {tutor.bio || ''}
        </p>

        {/* Card Actions Footer — pinned to the card's foot (mt-auto):
            the real rate and Book Lesson sit at the same height on
            every card in the row, with View Profile beneath. The price block reserves its
            third line (FX equivalent / charged-in-₦ honesty line) so
            its height never varies either. */}
        <div className="mt-auto pt-4">
          <div className="flex items-center justify-between gap-3 border-t border-stone-100 pt-4">
            <div className="min-w-0 overflow-hidden">
              {intlUsdRate !== null ? (
                <>
                  <span className="block whitespace-nowrap font-heading text-xl font-extrabold leading-6 text-concept-ink">
                    {formatUsdMinor(intlUsdRate)}
                  </span>
                  <span className="block text-[9px] font-semibold uppercase leading-4 tracking-wider text-stone-400">
                    / hour · international rate
                  </span>
                  {/* The honesty line: the USD rate is the teacher's
                      real price for international parents, and the
                      charge still lands in ₦ — the exact ₦ it converts
                      to is shown, never hidden behind the dollar. */}
                  <span className="block h-4 text-[10px] leading-4 text-stone-400">
                    {intlChargedNgn !== null ? `≈ ₦${(intlChargedNgn / 100).toLocaleString('en-US')} · charged in ₦` : ''}
                  </span>
                </>
              ) : (
                <>
                  <span className="block whitespace-nowrap font-heading text-xl font-extrabold leading-6 text-concept-ink">
                    {safeFormatCurrency(convertedRate, selectedCurrency)}
                  </span>
                  <span className="block text-[9px] font-semibold uppercase leading-4 tracking-wider text-stone-400">
                    / hour
                  </span>
                  {/* Indicative £/$ equivalent (homepage showcase only):
                      derived from the teacher's real rate on record —
                      when no real rate exists the prop is null and the
                      reserved line renders empty. Display aid only;
                      the charge is always in ₦. */}
                  <span className="block h-4 text-[10px] leading-4 text-stone-400">
                    {fxEquivalent && (<>{fxEquivalent}</>)}
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => onBookClick && onBookClick(tutor)}
              className="min-h-[44px] py-2.5 px-5 rounded-full bg-concept-green font-heading text-xs font-bold uppercase tracking-wider text-white shadow-sm transition-colors hover:bg-concept-deep whitespace-nowrap shrink-0 cursor-pointer"
            >
              Book Lesson
            </button>
          </div>

          <div className="mt-1 flex min-h-[44px] items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
              className="min-h-[44px] py-2.5 px-4 rounded-full border border-stone-200 font-heading text-xs font-bold uppercase tracking-wider text-concept-green transition-colors hover:border-concept-green whitespace-nowrap cursor-pointer"
              title="View Full Public Profile"
            >
              View Profile
            </button>

          </div>
        </div>
      </div>
    </article>
  );
}
