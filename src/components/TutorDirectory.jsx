import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  Search, 
  Filter, 
  Star, 
  ShieldCheck, 
  CheckCircle2, 
  Award, 
  Clock, 
  Calendar, 
  X, 
  RotateCcw,
  Play,
  LayoutGrid,
  List,
  BookOpen,
  Briefcase,
  Home,
  Laptop,
  MapPin,
  Sparkles,
  GraduationCap
} from 'lucide-react';
import { getTeacherAvatar, handleAvatarError } from '../utils/avatar';
import ScrollSliderRow from './ScrollSliderRow';
import { getDirectoryFilters, saveDirectoryFilters } from '../utils/continuity';
import { getTeacherGrade, GRADE_EXPLAINER } from '../utils/teacherGrade';
import { hasPlayableIntroVideo } from '../utils/teacherGrade';
import { getTutorExperience } from '../utils/tutorExperience';
import { SUBJECT_GROUPS, ALL_SUBJECTS } from '../utils/subjectCatalogue';
import { EXAM_BODIES } from '../utils/teacherApplication';
import { AVAILABILITY_FACETS, matchesAvailability } from '../utils/availability';
import { requestLevelForStage } from '../utils/goals';
import { TeacherGradeBadge, HowGradesWork } from './TeacherGradeBadge';
import TrustShieldModal from './TrustShieldModal';
import { teacherRateUsdMinor, effectiveRateUsdMinor, formatUsdMinor, usdMinorToNgnMinor } from '../utils/dualPricing';
import { useFxRates } from '../utils/useFxRates';

export default function TutorDirectory({
  teachers: initialTeachers = [],
  selectedCurrency = 'NGN',
  onBookClick,
  formatCurrency,
  convertMinor,
  onTeacherSelect,
  onWatchVideo,
  onRequestTutor,
  isNested = false,
  showGradesExplainer = true,
  // Goal-first entry (Phase 6): a homepage goal card hands the
  // directory a one-shot seed — { subject } or { stage }, an optional
  // requestLevel for the empty state's request-a-tutor routing, and a
  // fresh `at` identity per click so each click applies exactly once.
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
  viewerInternational = false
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
  const [showFiltersMobile, setShowFiltersMobile] = useState(false);
  const [trustModalTutor, setTrustModalTutor] = useState(null);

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
    setSelectedExperience('All');
    setSelectedGrade('All');
    setSelectedAvailability([]);
    setRateFilterTier('All');
    setMaxHourlyRate(15000);
    setSortBy('recommended');
    if (typeof directorySeed.subject === 'string' && directorySeed.subject) {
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
      selectedAvailability,
    }, directoryPage);
  }, [searchQuery, selectedMode, selectedCity, selectedStage, selectedSubject,
      selectedExperience, selectedGrade, selectedExamBody, rateFilterTier, maxHourlyRate, sortBy,
      viewMode, directoryPage, selectedAvailability]);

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
    selectedAvailability.join(','), viewerInternational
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
        const terms = [...curricula, ...subjects].map(x => String(x).toLowerCase());
        if (selectedStage === 'Primary') {
          return terms.some(x => x.includes('primary') || x.includes('eyfs') || x.includes('common entrance') || x.includes('numeracy'));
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

    // 2.5. Filter by Exam Body — the teacher's declared preparation
    // bodies (record field examBodies), the same exact-per-body rule
    // the server applies (server/lib/teacherDirectory.js). A teacher
    // with no declared bodies matches no exam-body filter.
    if (selectedExamBody !== 'All') {
      list = list.filter(t => {
        if (!Array.isArray(t.examBodies)) return false;
        return t.examBodies.some(b => String(b).toLowerCase() === selectedExamBody.toLowerCase());
      });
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
  }, [teachers, searchQuery, selectedMode, selectedCity, selectedStage, selectedSubject, selectedExamBody, selectedExperience, selectedGrade, effectiveRateTier, viewerInternational, maxHourlyRate, sortBy, serverPaginated, selectedAvailability, fx]);

  // Reset all filters
  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedMode('all');
    setSelectedCity('All');
    setSelectedStage('All');
    setSelectedSubject('All');
    setSelectedExamBody('All');
    setSelectedExperience('All');
    setSelectedGrade('All');
    setSelectedAvailability([]);
    setRateFilterTier('All');
    setMaxHourlyRate(15000);
    setSortBy('recommended');
  };

  const isFiltered = searchQuery !== '' || selectedMode !== 'all' || selectedCity !== 'All' || selectedStage !== 'All' || selectedSubject !== 'All' || selectedExamBody !== 'All' || selectedExperience !== 'All' || selectedGrade !== 'All' || effectiveRateTier !== 'All' || (!viewerInternational && maxHourlyRate < 15000) || selectedAvailability.length > 0;

  return (
    <section id="directory" className={`${isNested ? 'pt-4 pb-16' : 'py-20'} px-4 sm:px-8 md:px-16 lg:px-24 bg-brand-cream max-w-7xl mx-auto scroll-mt-24`}>
      
      {/* Directory Header Banner */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10 pb-6 border-b border-brand-moss/10">
        <div>
          <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-2">
            DATABASE REGISTRY
          </span>
          <h2 className="font-heading font-extrabold text-3xl sm:text-4xl text-brand-moss tracking-tight">
            Tutor Directory — Grades in the Open
          </h2>
          <p className="font-sans text-xs sm:text-sm text-brand-charcoal/70 mt-1 max-w-xl leading-relaxed">
            Other platforms say "verified". We show you the checklist: every tutor here completed the full application — the staged questions, a written interview answer and an intro video — and carries a public grade: Grade B, or Grade A for teachers who also completed the EduVistar Academy course. Every lesson is paid through escrow, released only after the lesson happens.
          </p>
        </div>

        {/* View Toggle & Count Pill */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:flex items-center bg-white border border-brand-moss/10 rounded-xl p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`p-2 rounded-lg text-xs transition-colors cursor-pointer ${
                viewMode === 'grid' 
                  ? 'bg-brand-moss text-white shadow-xs' 
                  : 'text-brand-charcoal/60 hover:text-brand-moss hover:bg-brand-moss/5'
              }`}
              title="Grid view"
              aria-label="Grid view"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`p-2 rounded-lg text-xs transition-colors cursor-pointer ${
                viewMode === 'list' 
                  ? 'bg-brand-moss text-white shadow-xs' 
                  : 'text-brand-charcoal/60 hover:text-brand-moss hover:bg-brand-moss/5'
              }`}
              title="List view"
              aria-label="List view"
            >
              <List className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className="flex items-center justify-center gap-1.5 min-h-[44px] max-sm:min-w-[44px] px-3 py-2 bg-white border border-brand-moss/10 rounded-xl text-xs font-mono font-medium text-brand-moss hover:border-brand-clay/50 transition-colors shadow-xs cursor-pointer disabled:opacity-50"
            title="Refresh database records"
          >
            <RotateCcw className={`w-3.5 h-3.5 text-brand-clay ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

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

      {/* Control Strip: Search Bar, Filters & Sort */}
      <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-5 sm:p-6 mb-8 shadow-sm space-y-5">
        
        {/* Primary Delivery Mode Switcher (Home vs Online) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-brand-cream/50 border border-brand-moss/10 rounded-2xl">
          <ScrollSliderRow rowClassName="grid grid-cols-1 gap-1.5 sm:flex sm:items-center sm:overflow-x-auto scrollbar-none">
            <span className="font-mono text-[10px] uppercase tracking-wider text-brand-charcoal/60 font-bold mr-1 hidden sm:inline">
              Mode:
            </span>
            {[
              { id: 'all', label: '🌐 All Tutors' },
              { id: 'home', label: '🏡 Home Tutoring (In-Person)' },
              { id: 'online', label: '💻 Online Classes (Global)' }
            ].map(mode => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setSelectedMode(mode.id)}
                className={`min-h-[44px] flex items-center justify-center sm:justify-start py-2 px-2.5 sm:px-3.5 rounded-xl font-heading font-bold text-xs uppercase tracking-wider whitespace-normal text-center sm:whitespace-nowrap sm:text-left transition-all cursor-pointer ${
                  selectedMode === mode.id
                    ? 'bg-brand-moss text-white shadow-xs'
                    : 'bg-white text-brand-moss hover:bg-brand-moss/5 border border-brand-moss/10'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </ScrollSliderRow>

          {/* Quick Concierge Match Callout Button */}
          {onRequestTutor && (
            <button
              type="button"
              onClick={() => onRequestTutor()}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] py-2 px-3.5 bg-brand-clay hover:bg-brand-clay/90 text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider shadow-xs transition-all cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" /> Request a Tutor Match
            </button>
          )}
        </div>

        {/* Top Search & Toggle Row */}
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          
          {/* Main Search Input */}
          <div className="relative flex-1">
            <Search className="w-4.5 h-4.5 text-brand-moss/40 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by tutor name, subject (e.g. Mathematics, WAEC), or keyword..."
              className="w-full min-h-[48px] bg-brand-cream/30 border border-brand-moss/15 rounded-xl pl-11 pr-12 py-3 text-xs sm:text-sm text-brand-charcoal placeholder:text-brand-charcoal/40 focus:outline-none focus:border-brand-clay transition-colors"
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

          {/* Sort By Dropdown */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-2xs uppercase tracking-wider text-brand-charcoal/50 font-bold hidden md:inline">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="min-h-[48px] bg-brand-cream/40 border border-brand-moss/15 rounded-xl px-3 py-3 text-xs font-sans text-brand-moss focus:outline-none focus:border-brand-clay cursor-pointer"
            >
              <option value="recommended">Recommended & Verified</option>
              <option value="rate_asc">Rate: Low to High</option>
              <option value="rate_desc">Rate: High to Low</option>
              <option value="rating">Highest Rated</option>
              <option value="experience">Most Experienced</option>
            </select>

            {/* Mobile filters drawer toggle */}
            <button
              type="button"
              onClick={() => setShowFiltersMobile(!showFiltersMobile)}
              className={`sm:hidden min-w-[48px] min-h-[48px] p-3 rounded-xl border flex items-center justify-center transition-colors ${
                isFiltered || showFiltersMobile ? 'bg-brand-clay text-white border-brand-clay' : 'bg-brand-cream/40 border-brand-moss/15 text-brand-moss'
              }`}
              aria-label="Toggle filters"
            >
              <Filter className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Stage / Level Category Pills */}
        <ScrollSliderRow rowClassName="flex flex-wrap items-center gap-2 pb-1 pt-1 sm:flex-nowrap sm:overflow-x-auto scrollbar-none">
          {[
            { id: 'All', label: 'All Educators' },
            { id: 'Primary', label: '🎒 Primary (Ages 6-11)' },
            { id: 'WAEC_JAMB', label: '🎓 WAEC & JAMB Prep' },
            { id: 'Phonics', label: '📖 Phonics & Early Reading' },
            { id: 'STEM', label: '🔬 Sciences & STEM' },
            { id: 'Commercial', label: '📈 Commercial & Arts' }
          ].map(pill => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setSelectedStage(pill.id)}
              className={`min-h-[44px] inline-flex items-center px-3.5 py-1.5 rounded-full font-heading font-bold text-[11px] uppercase tracking-wider whitespace-nowrap transition-all duration-200 cursor-pointer ${
                selectedStage === pill.id
                  ? 'bg-brand-moss text-white shadow-xs'
                  : 'bg-brand-cream/80 hover:bg-brand-cream text-brand-moss/80 border border-brand-moss/10'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </ScrollSliderRow>

        {/* Filter Controls Row (Responsive Grid: 4 Pillars) */}
        <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-brand-moss/5 ${showFiltersMobile ? 'block' : 'hidden sm:grid'}`}>
          
          {/* 1. Filter by Subject */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-brand-moss font-bold flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-brand-clay" /> Subject Track
            </label>
            <select
              value={selectedSubject}
              onChange={(e) => setSelectedSubject(e.target.value)}
              className="w-full min-h-[48px] bg-brand-cream/30 border border-brand-moss/15 rounded-xl px-3 py-2.5 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay cursor-pointer"
            >
              <option value="All">All Specialized Subjects</option>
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

          {/* 1b. Filter by Exam Body — a separate axis from subjects:
              the exam bodies the teacher declared preparation for in
              their application (EXAM_BODIES, utils/teacherApplication).
              This is where exam prep (WAEC, JAMB, IGCSE…) is filtered —
              never as a subject. */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-brand-moss font-bold flex items-center gap-1.5">
              <GraduationCap className="w-3.5 h-3.5 text-brand-clay" /> Exam Preparation
            </label>
            <select
              value={selectedExamBody}
              onChange={(e) => setSelectedExamBody(e.target.value)}
              className="w-full min-h-[48px] bg-brand-cream/30 border border-brand-moss/15 rounded-xl px-3 py-2.5 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay cursor-pointer"
            >
              <option value="All">All Exam Bodies</option>
              {EXAM_BODIES.map(body => (
                <option key={body} value={body}>{body}</option>
              ))}
            </select>
          </div>

          {/* 2. Filter by Experience Level */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-brand-moss font-bold flex items-center gap-1.5">
              <Briefcase className="w-3.5 h-3.5 text-brand-clay" /> Experience Tier
            </label>
            <select
              value={selectedExperience}
              onChange={(e) => setSelectedExperience(e.target.value)}
              className="w-full min-h-[48px] bg-brand-cream/30 border border-brand-moss/15 rounded-xl px-3 py-2.5 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay cursor-pointer"
            >
              <option value="All">All Experience Levels</option>
              <option value="senior">Master / Senior (5+ Years / Grade A)</option>
              <option value="intermediate">Senior Educator (3-5 Years / Grade B)</option>
              <option value="foundation">Foundation Tutor (1-2 Years)</option>
            </select>
          </div>

          {/* 2b. Filter by Teacher Grade (shared grade module) */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-brand-moss font-bold flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-brand-clay" /> Teacher Grade
            </label>
            <select
              value={selectedGrade}
              onChange={(e) => setSelectedGrade(e.target.value)}
              className="w-full min-h-[48px] bg-brand-cream/30 border border-brand-moss/15 rounded-xl px-3 py-2.5 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay cursor-pointer"
            >
              <option value="All">All Grades</option>
              {GRADE_EXPLAINER.map(e => (
                <option key={e.grade} value={e.grade}>
                  {e.grade === 'Grade A' ? '★' : e.grade === 'Grade B' ? '✓' : '◐'} {e.label}
                </option>
              ))}
            </select>
          </div>

          {/* 3. Filter by Hourly Rate Tier */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-brand-moss font-bold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-brand-clay" /> Hourly Rate Budget
            </label>
            <select
              value={effectiveRateTier}
              onChange={(e) => setRateFilterTier(e.target.value)}
              className="w-full min-h-[48px] bg-brand-cream/30 border border-brand-moss/15 rounded-xl px-3 py-2.5 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay cursor-pointer"
            >
              <option value="All">Any Hourly Rate</option>
              {viewerInternational ? (
                <>
                  <option value="under_15">Under $15 / hr</option>
                  <option value="15_30">$15 – $30 / hr</option>
                  <option value="above_30">Above $30 / hr</option>
                </>
              ) : (
                <>
                  <option value="under_3500">Under ₦3,500 / hr</option>
                  <option value="3500_5000">₦3,500 – ₦5,000 / hr</option>
                  <option value="above_5000">₦5,000+ / hr (Master Tier)</option>
                  <option value="custom">Custom Maximum Slider</option>
                </>
              )}
            </select>
          </div>

          {/* 4. Filter by City & Neighborhood Hub */}
          <div className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-brand-moss font-bold flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-brand-clay" /> Location Hub
            </label>
            <select
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
              className="w-full min-h-[48px] bg-brand-cream/30 border border-brand-moss/15 rounded-xl px-3 py-2.5 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay cursor-pointer"
            >
              <option value="All">All Locations & Hubs</option>
              <option value="Lagos_Island">Lagos: Island (Lekki / Ikoyi / Ajah)</option>
              <option value="Lagos_Mainland">Lagos: Mainland (Ikeja / Gbagada / Yaba)</option>
              <option value="Abuja">Abuja (Wuse / Maitama / Gwarinpa)</option>
              <option value="PortHarcourt">Port Harcourt (GRA / Peter Odili)</option>
              <option value="Online">Online Only (Worldwide)</option>
            </select>
          </div>
        </div>

        {/* Availability facets (Phase 6): evenings / weekends, read from
            each tutor's own published weekly schedule — the grid they
            set in onboarding and their dashboard. A tutor who has not
            published times for a facet never appears under it. */}
        <div className={`pt-2 border-t border-brand-moss/5 ${showFiltersMobile ? 'block' : 'hidden sm:block'}`}>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <span className="font-mono text-[10px] uppercase tracking-wider text-brand-moss font-bold flex items-center gap-1.5 shrink-0">
              <Calendar className="w-3.5 h-3.5 text-brand-clay" /> Availability
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {AVAILABILITY_FACETS.map(facet => {
                const active = selectedAvailability.includes(facet.id);
                return (
                  <button
                    key={facet.id}
                    type="button"
                    onClick={() => toggleAvailabilityFacet(facet.id)}
                    aria-pressed={active}
                    className={`min-h-[44px] py-2 px-4 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
                      active
                        ? 'bg-brand-moss text-white shadow-xs'
                        : 'bg-brand-cream/50 text-brand-moss hover:bg-brand-moss/5 border border-brand-moss/10'
                    }`}
                  >
                    {facet.id === 'evenings' ? '🌙' : '📅'} {facet.label} <span className="normal-case font-sans font-medium opacity-80">({facet.detail})</span>
                  </button>
                );
              })}
            </div>
          </div>
          <p className="font-sans text-[11px] text-brand-charcoal/55 mt-2 leading-relaxed">
            Availability filters only show tutors who published these times in their weekly schedule — a tutor who has not published a schedule is never listed as available.
          </p>
        </div>

        {/* Custom Rate Slider Drawer when "custom" is picked */}
        {effectiveRateTier === 'custom' && (
          <div className="p-4 bg-brand-cream/30 border border-brand-moss/10 rounded-2xl animate-fade-in flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="w-full sm:w-2/3 space-y-1">
              <div className="flex justify-between text-xs font-sans">
                <span className="text-brand-charcoal/70">Max Budget Limit:</span>
                <span className="font-heading font-extrabold text-brand-moss">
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
                className="w-full accent-brand-clay cursor-pointer"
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

        {/* Active Filter Chips Bar & Results Count */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-brand-moss/5 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-sans text-xs text-brand-charcoal/60">
              {serverPaginated ? (
                <>Showing <b className="text-brand-moss font-bold">{filteredAndSortedTutors.length}</b> of <b className="text-brand-moss font-bold">{directoryTotal}</b> available {directoryTotal === 1 ? 'tutor' : 'tutors'}</>
              ) : (
                <>Showing <b className="text-brand-moss font-bold">{filteredAndSortedTutors.length}</b> available {filteredAndSortedTutors.length === 1 ? 'tutor' : 'tutors'}</>
              )}
            </span>

            {isFiltered && (
              <>
                <span className="text-brand-charcoal/30">·</span>
                {selectedMode !== 'all' && (
                  <span className="bg-brand-moss/10 text-brand-moss text-[11px] font-medium px-2.5 py-0.5 rounded-full flex items-center gap-1 font-bold">
                    Mode: {selectedMode === 'home' ? 'Home Tutoring' : 'Online Classes'}
                    <button type="button" onClick={() => setSelectedMode('all')} className="hover:text-brand-clay cursor-pointer">×</button>
                  </span>
                )}
                {selectedCity !== 'All' && (
                  <span className="bg-brand-moss/10 text-brand-moss text-[11px] font-medium px-2.5 py-0.5 rounded-full flex items-center gap-1 font-bold">
                    Hub: {selectedCity.replace('_', ' ')}
                    <button type="button" onClick={() => setSelectedCity('All')} className="hover:text-brand-clay cursor-pointer">×</button>
                  </span>
                )}
                {selectedStage !== 'All' && (
                  <span className="bg-brand-moss/10 text-brand-moss text-[11px] font-medium px-2.5 py-0.5 rounded-full flex items-center gap-1 font-bold">
                    Stage: {selectedStage.replace('_', ' & ')}
                    <button type="button" onClick={() => setSelectedStage('All')} className="hover:text-brand-clay cursor-pointer">×</button>
                  </span>
                )}
                {selectedSubject !== 'All' && (
                  <span className="bg-brand-moss/10 text-brand-moss text-[11px] font-medium px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    Subject: {selectedSubject}
                    <button type="button" onClick={() => setSelectedSubject('All')} className="hover:text-brand-clay cursor-pointer">×</button>
                  </span>
                )}
                {selectedExperience !== 'All' && (
                  <span className="bg-brand-moss/10 text-brand-moss text-[11px] font-medium px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    Exp: {selectedExperience}
                    <button type="button" onClick={() => setSelectedExperience('All')} className="hover:text-brand-clay">×</button>
                  </span>
                )}
                {effectiveRateTier !== 'All' && (
                  <span className="bg-brand-moss/10 text-brand-moss text-[11px] font-medium px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    Rate: {effectiveRateTier.replace('_', ' ')}
                    <button type="button" onClick={() => setRateFilterTier('All')} className="hover:text-brand-clay">×</button>
                  </span>
                )}
                {selectedAvailability.map(facetId => (
                  <span key={facetId} className="bg-brand-moss/10 text-brand-moss text-[11px] font-medium px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    Available: {facetId === 'evenings' ? 'Evenings' : 'Weekends'}
                    <button type="button" onClick={() => toggleAvailabilityFacet(facetId)} className="hover:text-brand-clay">×</button>
                  </span>
                ))}
              </>
            )}
          </div>

          {isFiltered && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-xs text-brand-clay hover:underline font-bold flex items-center gap-1 cursor-pointer min-h-[44px] px-2 -my-2"
            >
              <RotateCcw className="w-3 h-3" /> Reset Filters
            </button>
          )}
        </div>

      </div>

      {/* Tutor Cards Display View */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-pulse">
          {[1, 2, 3, 4, 5, 6].map(n => (
            <div key={n} className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 bg-brand-moss/10 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-brand-moss/10 rounded w-2/3" />
                  <div className="h-3 bg-brand-moss/10 rounded w-1/3" />
                </div>
              </div>
              <div className="h-3 bg-brand-moss/10 rounded w-full" />
              <div className="h-3 bg-brand-moss/10 rounded w-4/5" />
              <div className="h-10 bg-brand-moss/10 rounded-xl w-full mt-4" />
            </div>
          ))}
        </div>
      ) : filteredAndSortedTutors.length === 0 ? (
        /* Empty State */
        <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-10 md:p-14 text-center max-w-xl mx-auto shadow-sm">
          <div className="w-16 h-16 rounded-3xl bg-brand-clay/10 text-brand-clay flex items-center justify-center mx-auto mb-4">
            <Search className="w-8 h-8" />
          </div>
          {selectedSubject !== 'All' && selectedSubject !== 'Others' ? (
            <>
              <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">No {selectedSubject} Tutors Match Yet</h3>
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
                    className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
                  >
                    Request a {selectedSubject} Tutor
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-white border border-brand-moss/15 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
                >
                  Reset All Filters
                </button>
              </div>
            </>
          ) : selectedStage !== 'All' && requestLevelForStage(selectedStage) && onRequestTutor ? (
            <>
              <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">No {selectedStage === 'WAEC_JAMB' ? 'WAEC & JAMB' : selectedStage.replace('_', ' ')} Tutors Match Yet</h3>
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
                  className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
                >
                  Request a Tutor
                </button>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-white border border-brand-moss/15 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
                >
                  Reset All Filters
                </button>
              </div>
            </>
          ) : (
            <>
              <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">No Matching Tutors Found</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mb-6 leading-relaxed">
                We couldn't find any tutors matching your selected subject, experience level, or budget parameters. Try clearing your filters or broadening your search terms.
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="btn-magnetic min-h-[48px] py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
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
              onTrustClick={setTrustModalTutor}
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
                className="bg-white border border-brand-moss/10 hover:border-brand-clay/40 rounded-2xl p-5 sm:p-6 shadow-sm hover:shadow-md transition-all duration-300 flex flex-col md:flex-row md:items-center justify-between gap-5 group"
              >
                <div className="flex items-start sm:items-center gap-4 flex-1 min-w-0">
                  <div className="relative shrink-0">
                    <img
                      src={getTeacherAvatar(tutor.avatar, tutor.name)}
                      alt={tutor.name || 'Tutor'}
                      loading="lazy"
                      className="w-16 h-16 rounded-full object-cover border-2 border-brand-cream/80 group-hover:scale-105 transition-transform"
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
                        className="font-heading font-bold text-lg text-brand-moss group-hover:text-brand-clay transition-colors truncate cursor-pointer"
                      >
                        {tutor.name}
                      </h4>
                      {tutor.verified && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" title="Identity Verified & Vetted" />
                      )}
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
                          <span className="font-medium text-brand-moss">New Educator</span>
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
                      {exp && (
                        <>
                          <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                          <span className="font-medium text-brand-moss">{exp.label}</span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
                      <span className="text-brand-charcoal/60 truncate">{tutor.location || 'Nigeria'}</span>
                    </div>

                    {/* Delivery & Trust Shield Strip */}
                    <div className="flex items-center gap-1.5 flex-wrap mb-2 font-sans">
                      <span className="font-mono text-[9px] uppercase tracking-wider px-2 py-0.5 rounded-md bg-brand-moss/5 text-brand-moss font-bold border border-brand-moss/10 flex items-center gap-1">
                        {Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') ? '🏡 Home' : ''}
                        {Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') && (tutor.lessonModes?.includes('online') || tutor.online !== false) ? ' + ' : ''}
                        {(tutor.lessonModes?.includes('online') || tutor.online !== false || !Array.isArray(tutor.lessonModes) || !tutor.lessonModes.includes('home')) ? '💻 Online' : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => setTrustModalTutor(tutor)}
                        className="font-mono text-[9px] uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 flex items-center gap-1 hover:bg-emerald-100 transition-colors cursor-pointer"
                        title="Click to view security audit"
                      >
                        <ShieldCheck className="w-3 h-3 text-emerald-600" />
                        <span>{Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') ? 'Trust Shield 4/4' : 'Trust Shield 3/3'}</span>
                      </button>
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
                          className="font-sans text-[10px] font-medium px-2 py-0.5 rounded-md bg-brand-cream/60 border border-brand-moss/10 text-brand-moss"
                        >
                          {sub}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Right Column: Rate & CTAs */}
                <div className="flex md:flex-col items-center md:items-end justify-between md:justify-center gap-3 shrink-0 pt-4 md:pt-0 border-t md:border-t-0 border-brand-moss/5">
                  <div className="text-left md:text-right">
                    {(() => {
                      const listIntlUsd = viewerInternational ? teacherRateUsdMinor(tutor) : null;
                      const listIntlNgn = listIntlUsd !== null ? usdMinorToNgnMinor(listIntlUsd, fx?.usdPerNgn) : null;
                      return listIntlUsd !== null ? (
                        <>
                          <span className="font-heading font-extrabold text-xl sm:text-2xl text-brand-moss block leading-none">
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
                          <span className="font-heading font-extrabold text-xl sm:text-2xl text-brand-moss block leading-none">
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
                      className="btn-magnetic min-h-[44px] py-2 px-4 rounded-xl bg-brand-clay hover:bg-brand-clay/95 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
                    >
                      <Calendar className="w-3.5 h-3.5" /> Book
                    </button>
                    <button
                      type="button"
                      onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
                      className="min-h-[44px] inline-flex items-center justify-center py-2 px-3.5 rounded-xl border border-brand-moss/15 hover:border-brand-moss/40 hover:bg-brand-moss/5 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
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
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-brand-moss/10 text-xs font-heading font-bold text-brand-moss hover:border-brand-clay/50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
                    ? 'bg-brand-moss text-white shadow-xs'
                    : 'bg-white border border-brand-moss/10 text-brand-moss hover:border-brand-clay/50'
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
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-brand-moss/10 text-xs font-heading font-bold text-brand-moss hover:border-brand-clay/50 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Next →
          </button>
        </nav>
      )}

      {/* Escrow Trust Assurance Footer Banner */}
      <div className="mt-14 bg-brand-moss text-brand-cream rounded-[2.5rem] p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6 shadow-md">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center shrink-0 text-brand-clay">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h4 className="font-heading font-bold text-base text-white">
              Escrow on every lesson
            </h4>
            <p className="font-sans text-xs text-brand-cream/80 mt-0.5 max-w-xl leading-relaxed">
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

      {/* EduVista Trust Shield Modal */}
      {/* How grades work — visible to every parent browsing. Suppressed
          where the host page already renders the same canonical explainer
          (the public homepage's Teacher Grade section renders
          GRADE_EXPLAINER directly), so a page never shows it twice. */}
      {showGradesExplainer && (
        <div className="mt-8"><HowGradesWork /></div>
      )}

      {trustModalTutor && (
        <TrustShieldModal
          isOpen={!!trustModalTutor}
          onClose={() => setTrustModalTutor(null)}
          tutor={trustModalTutor}
        />
      )}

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
export function TeacherCard({
  tutor,
  fxEquivalent = null,
  selectedCurrency = 'NGN',
  formatCurrency,
  convertMinor,
  onBookClick,
  onTeacherSelect,
  onWatchVideo,
  onTrustClick,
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
  const exp = getTutorExperience(tutor);
  const tutorId = tutor.username || tutor.uid || tutor.id;
  const convertedRate = safeConvertMinor(Number(tutor.rate) || 400000, selectedCurrency);
  const intlUsdRate = viewerInternational ? teacherRateUsdMinor(tutor) : null;
  const intlChargedNgn = intlUsdRate !== null ? usdMinorToNgnMinor(intlUsdRate, fx?.usdPerNgn) : null;

  return (
    <div
      className="bg-white border border-brand-moss/10 hover:border-brand-clay/40 rounded-[2rem] p-6 shadow-sm hover:shadow-md transition-all duration-300 flex flex-col justify-between group overflow-hidden"
    >
      <div>
        {/* Top Header: Avatar, Name, Trust Badge & Hourly Rate.
            The row WRAPS (3 Dec 2026 card-overflow fix): the name
            block holds a floor width, so when a card is too narrow
            for name + rate side by side — above all when the
            showcase's indicative-FX line widens the rate block — the
            rate drops to its own line instead of crushing the name
            to a letter and an ellipsis. */}
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4 min-w-0">
          <div className="flex items-center gap-3 min-w-[11rem] flex-1">
            <div className="relative shrink-0">
              <img
                src={getTeacherAvatar(tutor.avatar, tutor.name)}
                alt={tutor.name || 'Tutor'}
                loading="lazy"
                className="w-14 h-14 rounded-full object-cover border-2 border-brand-cream/80 shadow-xs group-hover:scale-105 transition-transform"
                onError={handleAvatarError(tutor.name)}
              />
              {tutor.online !== false && (
                <span 
                  className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 rounded-full border-2 border-white shadow-xs" 
                  title="Online & Available" 
                />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <h4
                  onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
                  className="font-heading font-bold text-base text-brand-moss group-hover:text-brand-clay transition-colors line-clamp-2 leading-snug cursor-pointer min-w-0"
                  title={tutor.name}
                >
                  {tutor.name}
                </h4>
                {tutor.verified && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" title="Identity Verified & Vetted" />
                )}
              </div>
              <p className="font-mono text-2xs text-brand-charcoal/50 truncate block" title={`@${tutor.username}`}>
                @{tutor.username || (tutor.name ? tutor.name.toLowerCase().replace(/\s+/g, '') : 'tutor')}
              </p>
            </div>
          </div>

          {/* Hourly Rate Display — the block may shrink and the
              rate may wrap: a nowrap rate in a shrink-0 block
              overflowed narrow cards and clipped at the edge.
              ml-auto keeps it right-aligned when the header wrap
              drops it to its own line (see header note above). */}
          <div className="text-right min-w-0 pl-2 ml-auto">
            {intlUsdRate !== null ? (
              <>
                <span className="font-heading font-extrabold text-lg sm:text-xl text-brand-moss block leading-none break-words">
                  {formatUsdMinor(intlUsdRate)}
                </span>
                <span className="font-mono text-[9px] text-brand-charcoal/50 uppercase block mt-1">/ hour · international rate</span>
                {/* The honesty line: the USD rate is the teacher's real
                    price for international parents, and the charge still
                    lands in ₦ — the exact ₦ it converts to is shown,
                    never hidden behind the dollar figure. */}
                {intlChargedNgn !== null && (
                  <span className="font-sans text-[10px] text-brand-charcoal/55 block mt-1 leading-snug">
                    ≈ ₦{(intlChargedNgn / 100).toLocaleString('en-US')} · charged in ₦
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="font-heading font-extrabold text-lg sm:text-xl text-brand-moss block leading-none break-words">
                  {safeFormatCurrency(convertedRate, selectedCurrency)}
                </span>
                <span className="font-mono text-[9px] text-brand-charcoal/50 uppercase block mt-1">/ hour</span>
                {/* Indicative £/$ equivalent (homepage showcase only,
                    passed in by TutorShowcase): derived from the teacher's
                    real rate on record — when no real rate exists the
                    prop is null and nothing renders here. Display aid
                    only; the charge is always in ₦. */}
                {fxEquivalent && (
                  <span className="font-sans text-[10px] text-brand-charcoal/55 block mt-1 leading-snug">
                    {fxEquivalent}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* Clean Metadata Line (Anti-Pill Discipline) */}
        <div className="flex items-center gap-2 text-xs text-brand-charcoal/60 mb-2 font-sans">
          {/* Honest rating (Phase 3): a numeric rating renders ONLY when
              real reviews back it. An unrated teacher shows "New Educator ·
              No reviews yet" — never a default 5.0. */}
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
              <span className="font-medium text-brand-moss">New Educator</span>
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
          {exp && (
            <>
              <span aria-hidden="true" className="text-brand-charcoal/30">·</span>
              <span className="font-medium text-brand-moss">{exp.label}</span>
            </>
          )}
        </div>

        {/* Delivery Mode & Trust Shield Badges */}
        <div className="flex items-center gap-1.5 flex-wrap mb-3 font-sans">
          <span className="font-mono text-[9px] uppercase tracking-wider px-2 py-0.5 rounded-md bg-brand-moss/5 text-brand-moss font-bold border border-brand-moss/10 flex items-center gap-1">
            {Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') ? '🏡 Home' : ''}
            {Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') && (tutor.lessonModes?.includes('online') || tutor.online !== false) ? ' + ' : ''}
            {(tutor.lessonModes?.includes('online') || tutor.online !== false || !Array.isArray(tutor.lessonModes) || !tutor.lessonModes.includes('home')) ? '💻 Online' : ''}
            {tutor.location ? ` · ${tutor.location.split(',')[0]}` : ''}
          </span>

          <button
            type="button"
            onClick={() => onTrustClick && onTrustClick(tutor)}
            className="font-mono text-[9px] uppercase tracking-wider px-2 py-1.5 rounded-md bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 flex items-center gap-1 hover:bg-emerald-100 transition-colors cursor-pointer"
            title="Click to view security audit"
          >
            <ShieldCheck className="w-3 h-3 text-emerald-600" />
            <span>{Array.isArray(tutor.lessonModes) && tutor.lessonModes.includes('home') ? 'Trust Shield 4/4' : 'Trust Shield 3/3'}</span>
          </button>
        </div>

        {/* Biography Snippet */}
        {tutor.bio && (
          <p className="font-sans text-xs text-brand-charcoal/75 leading-relaxed line-clamp-2 mb-4">
            {tutor.bio}
          </p>
        )}

        {/* Specialized Subjects List */}
        <div className="mb-4">
          <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/40 font-bold block mb-1.5">
            SPECIALIZATIONS
          </span>
          <div className="flex flex-wrap gap-1.5">
            {(tutor.subjects && tutor.subjects.length > 0 ? tutor.subjects : ['Private Tutoring']).slice(0, 3).map((sub, i) => (
              <span 
                key={i} 
                className="font-sans text-[11px] font-medium px-2 py-0.5 rounded-lg bg-brand-cream/60 border border-brand-moss/10 text-brand-moss"
              >
                {sub}
              </span>
            ))}
            {(tutor.subjects || []).length > 3 && (
              <span className="font-mono text-[10px] text-brand-charcoal/40 self-center">
                +{tutor.subjects.length - 3} more
              </span>
            )}
          </div>
        </div>

        {/* Curricula Line */}
        <div className="text-2xs font-sans text-brand-charcoal/60 mb-5 flex items-center gap-1.5">
          <Award className="w-3.5 h-3.5 text-brand-clay shrink-0" />
          <span className="truncate">
            Curriculum: {Array.isArray(tutor.curricula) ? tutor.curricula.slice(0, 2).join(', ') : 'WAEC, Cambridge'}
          </span>
        </div>
      </div>

      {/* Teacher Grade — prominent, with the WHY one tap away */}
      <div className="mb-3">
        <TeacherGradeBadge teacher={tutor} />
      </div>

      {/* Card Actions Footer — Book Lesson and View Profile share
          a wrapping flex row (3 Dec 2026 card-overflow fix): each
          button holds a floor width wide enough for its full
          label, so the pair sits two-up only where the card can
          actually fit both labels, and stacks full-width below
          that. The previous two-up grid forced each button to
          half the card at EVERY width — at the ~260px lg card
          (and with zero slack even at ~347px) the nowrap labels
          clipped ("BOOK LESSO…") or spilled past the button edge.
          The intro-video action keeps its own full-width row. */}
      <div className="pt-4 border-t border-brand-moss/5">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onBookClick && onBookClick(tutor)}
            className="btn-magnetic flex-1 min-w-[8.75rem] min-h-[44px] py-2.5 px-3 rounded-xl bg-brand-clay hover:bg-brand-clay/95 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-sm transition-all text-center cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Calendar className="w-3.5 h-3.5 shrink-0" /> Book Lesson
          </button>

          <button
            type="button"
            onClick={() => onTeacherSelect && onTeacherSelect(tutorId)}
            className="flex-1 min-w-[8.75rem] min-h-[44px] py-2.5 px-3 rounded-xl border border-brand-moss/15 hover:border-brand-moss/40 hover:bg-brand-moss/5 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center"
            title="View Full Public Profile"
          >
            View Profile
          </button>
        </div>

        {hasPlayableIntroVideo(tutor) && (
          <button
            type="button"
            onClick={() => onWatchVideo ? onWatchVideo(tutor) : onTeacherSelect && onTeacherSelect(tutorId)}
            className="mt-2 w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] py-2.5 px-3 rounded-xl border border-brand-moss/15 hover:border-brand-clay hover:text-brand-clay text-brand-moss font-heading font-bold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
            title="View teacher's intro video"
            aria-label="View teacher's intro video"
          >
            <Play className="w-3.5 h-3.5 fill-current shrink-0" />
            <span>View teacher's intro video</span>
          </button>
        )}
      </div>
    </div>
  );
}
